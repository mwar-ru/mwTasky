'use strict';
const P=require('./policy.cjs');
// Only GET operations, including enrichment. The watermark also advances over read events.
function eventDate(raw){if(typeof raw!=='string')throw Error('Unknown event date');const m=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(raw);if(!m)throw Error('Unknown event date');return m[1]+' '+m[2];}
async function scanFeed(get,previous={},recheck=[]){
    const baseline=!previous.baseline,prior=previous.watermark||'',seen=new Set(previous.atWatermark||[]),fresh=new Map(),names=new Map(),at=new Set(seen);let watermark=prior;
    const unread=new Map();
    const since=recheck.reduce((date,event)=>!date||event.date<date?event.date:date,prior);
    for(const category of ['active','archive']){
        let cursor,useDate=!!since&&(!baseline||recheck.length>0),useLimit=true;const cursors=new Set();
        for(let page=0;;page++){
            if(page>=100)throw Error('Too many new events; retained cursor for next poll');
            const query={category,...(useLimit?{limit:20}:{}),...(useDate?{created_from:since}:{}),...(cursor?{before_id:cursor}:{})};
            let result;for(;;){try{result=await get('listNotifications',{query});break;}catch(e){if(e.status!==422)throw e;if(useDate){useDate=false;delete query.created_from;}else if(useLimit){useLimit=false;delete query.limit;}else throw e;}}
            if(!Array.isArray(result.events))throw Error('Invalid notification response');
            for(const task of Object.values(result.linked?.tasks||{}))if(P.pos(task?.id)&&task.title)names.set(task.id,P.clip(task.title,300));
            let reached=false;
            for(const raw of result.events){const id=raw.id,date=eventDate(raw.date);if(typeof id!=='string'||!id||id.length>128)throw Error('Unknown event ID');const e={...raw,date};if(date>watermark){watermark=date;at.clear();}if(date===watermark)at.add(id);
                if(since&&date<since){reached=true;break;}
                unread.set(id,unread.get(id)!==false&&(raw.readed===0||raw.readed==='0'));
                if(!baseline&&(date>prior||date===prior&&!seen.has(id)))fresh.set(id,e);
            }
            // Baseline records only the newest timestamp and all IDs tied at that timestamp.
            if(reached||baseline&&!recheck.length&&result.events.length&&eventDate(result.events.at(-1).date)<watermark)break;
            cursor=result.next_before_id;if(!cursor)break;if(typeof cursor!=='string'||cursors.has(cursor))throw Error('Invalid notification cursor');cursors.add(cursor);
        }
    }
    if(at.size>10000)throw Error('Too many events at the same timestamp');
    return {baseline:true,watermark,atWatermark:[...at],fresh:[...fresh.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id)),names,unread};
}
async function enrichFeed(get,identity,scan,settings){
    const scopes=identity.apikey.scopes,events=scan.fresh.filter(e=>settings.types.includes(P.category(e,identity.user.id))&&(!settings.unreadOnly||scan.unread.get(e.id))),people=new Map([[identity.user.id,P.clip(identity.user.name,160)]]),comments=new Map();
    if(events.length&&scopes.includes('account:read')){try{const users=await get('listUsers');for(const u of users.users||[])people.set(u.id,P.clip(u.name,160));}catch(e){if(e.retryAfter)throw e;}}
    if(scopes.includes('comments:read')){let lookups=0;for(const e of events){const cid=P.commentId(e),tid=e.task_id;if(!cid||P.comment(e)||!P.pos(tid)||comments.has(tid)||lookups>=10)continue;lookups++;
        try{const values=new Map();let cursor;for(let page=0;page<3;page++){const res=await get('listComments',{path:{task_id:tid},query:{limit:50,...(cursor?{before_id:cursor}:{})}});for(const c of res.comments||[])values.set(c.id,P.clip(c.text,8000));const needed=events.filter(x=>x.task_id===tid&&P.commentId(x)&&!P.comment(x));if(needed.every(x=>values.has(P.commentId(x))))break;const next=res.next_before_id;if(!next||next===cursor)break;cursor=next;}comments.set(tid,values);}catch(e){if(e.retryAfter)throw e;}
    }}
    if(scopes.includes('tasks:read')){const attempted=new Set();for(const e of events){if(!P.pos(e.task_id)||scan.names.has(e.task_id)||attempted.size>=10||attempted.has(e.task_id))continue;attempted.add(e.task_id);try{const data=await get('getTask',{path:{task_id:e.task_id}});if(data.task?.title)scan.names.set(e.task_id,P.clip(data.task.title,300));}catch(e){if(e.retryAfter)throw e;}}}
    return events.map(e=>({id:e.id,date:e.date,type:P.clip(e.type,100),title:({joined:'Вас добавили в участники',stage:'Изменён этап проекта'})[P.noticeKind(e,identity.user.id)]||P.clip(e.title,300)||P.clip(e.type,100),task_id:P.pos(e.task_id)?e.task_id:0,task:P.pos(e.task_id)?`#${e.task_id}`+(scan.names.has(e.task_id)?' '+scan.names.get(e.task_id):''):'Tasky',actor:people.get(e.owner_id)||(P.pos(e.owner_id)?`Сотрудник #${e.owner_id}`:'Tasky'),comment:P.comment(e)||comments.get(e.task_id)?.get(P.commentId(e))||''}));
}
function mergeFeed(feed,scan,events){feed.pending=feed.pending||[];const ids=new Set(feed.pending.map(e=>e.id));let added=0;for(const event of events){if(ids.has(event.id))continue;ids.add(event.id);feed.sequence=(feed.sequence||0)+1;feed.pending.push({...event,seq:feed.sequence});added++;}feed.baseline=scan.baseline;feed.watermark=scan.watermark;feed.atWatermark=scan.atWatermark;P.trimPending(feed);return added;}
function unannouncedEvents(feed){
    const through=feed.alertedSequence??feed.sequence??0;
    return (feed.pending||[]).filter(event=>event.seq>through);
}
function discardReadPending(feed,scan){
    const through=feed.alertedSequence??feed.sequence??0;
    feed.pending=(feed.pending||[]).filter(event=>event.seq<=through||scan.unread.get(event.id));
}
module.exports={scanFeed,enrichFeed,mergeFeed,eventDate,unannouncedEvents,discardReadPending};
