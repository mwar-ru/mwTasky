'use strict';
// Only confirmed Tasky state is shown. No dependency on feed settings or schedule.
const pos=n=>Number.isSafeInteger(n)&&n>0;
const work=n=>Number.isSafeInteger(n)&&n>=0;
const title=(t,id)=>typeof t==='string'&&t.trim()?t.slice(0,300):'Задача #'+id;
function activeState(data){
    if(!data||!Object.hasOwn(data,'timer'))throw Error('Invalid timer response');
    const t=data.timer;if(t===null)return null;
    if(!t||!pos(t.task_id)||!pos(t.start_stamp)||!work(t.work_time))throw Error('Invalid timer response');
    return {id:t.task_id,title:title(t.title,t.task_id),work:t.work_time,stamp:t.start_stamp,run:t.start_stamp};
}
function pausedState(old,data,userId){
    const t=data?.task;
    if(!old||!t||t.id!==old.id||t.resp_id!==userId||t.state!=='open'||!work(t.work_time))return null;
    if(pos(t.start_stamp))throw Error('Tasky timer state changed');
    return {id:t.id,title:title(t.title,t.id),work:t.work_time,stamp:0,run:old.run??old.stamp};
}
function canAct(action,shown,active){
    if(!shown||!pos(shown.id))return false;
    if(action==='pause')return pos(shown.stamp)&&active?.id===shown.id&&active.stamp===shown.stamp;
    return action==='start'&&shown.stamp===0&&active===null;
}
const sameRun=(a,b)=>!!a&&!!b&&a.id===b.id&&a.stamp===b.stamp&&(a.run??a.stamp)===(b.run??b.stamp);
function duration(n){n=Math.max(0,Math.floor(n)||0);return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':');}
function elapsed(s,now=Date.now()){return s.work+(s.stamp?Math.max(0,Math.floor(now/1000)-s.stamp):0);}
// scope() returns a snapshot, including the native generation; request() must bind
// all calls to that snapshot, not to whichever connection happens to be active later.
class TimerNoticeController {
    constructor({scope,request,read,save,render,changed,clock=()=>Date.now()}){
        Object.assign(this,{scope,request,read,save,render,changed,clock});this.queue=Promise.resolve();this.next=0;this.queued=false;this.lastRead=0;this.epoch=null;this.visible=null;this.anchor=null;
    }
    reset(){this.next=0;this.lastRead=0;this.epoch=null;this.visible=null;this.anchor=null;this.render(null,null);}
    current(s){const c=this.scope();return !!s&&!!c&&c.id===s.id&&c.epoch===s.epoch&&c.token===s.token;}
    enqueue(fn){const result=this.queue.then(fn);this.queue=result.catch(()=>{});return result;}
    prepare(s){if(this.epoch!==s.epoch){this.epoch=s.epoch;this.lastRead=0;}}
    async get(s,op,args={}){if(!this.current(s))throw Error('Connection changed');const result=await this.request(s,op,args);if(!this.current(s))throw Error('Connection changed');if(result.status<200||result.status>=300){const e=Error('Tasky HTTP '+result.status);e.status=result.status;throw e;}return JSON.parse(result.text);}
    elapsed(){return this.visible?(this.visible.stamp&&this.anchor?this.anchor.total+Math.floor(Math.max(0,this.clock()-this.anchor.at)/1000):elapsed(this.visible,this.clock())):0;}
    commit(s,state,total){if(!this.current(s))return;const old=this.read(s);if(JSON.stringify(old||null)!==JSON.stringify(state||null))this.save(s,state);this.visible=state;this.anchor=state?.stamp?{total:work(total)&&total>=state.work?total:elapsed(state,this.clock()),at:this.clock()}:null;this.render(s,state);}
    async apply(s,data,started){
        if(!this.current(s))return;this.prepare(s);if(started<this.lastRead)return;
        let state=activeState(data);const old=this.read(s);
        if(!state&&old){try{state=pausedState(old,await this.get(s,'getTask',{path:{task_id:old.id}}),s.userId);}catch(e){if(![403,404].includes(e.status))throw e;}}
        if(!this.current(s)||started<this.lastRead)return;this.lastRead=started;this.commit(s,state,data.timer?.total_time);
    }
    observe(s,data,started){if(!this.current(s))return Promise.resolve();this.next=this.clock()+15000;return this.enqueue(()=>this.apply(s,data,started));}
    refresh(force=false){
        const s=this.scope();if(!s||!s.scopes?.includes('tasks:read')||this.queued||!force&&this.clock()<this.next)return Promise.resolve();
        this.queued=true;this.next=this.clock()+15000;
        return this.enqueue(async()=>{if(!this.current(s))return;this.prepare(s);const started=this.clock();try{await this.apply(s,await this.get(s,'getActiveTimer'),started);}catch(e){if(this.current(s)){if([401,403].includes(e.status))this.commit(s,null);if(e.status===429)this.next=this.clock()+60000;}}}).finally(()=>{this.queued=false;});
    }
    dismiss(s,shown){return this.enqueue(()=>{if(this.current(s)&&shown?.stamp===0&&sameRun(this.read(s),shown))this.commit(s,null);});}
    action(s,shown,action){return this.enqueue(async()=>{
        if(!this.current(s)||!s.scopes?.includes('tasks:write')||!sameRun(this.read(s),shown))return false;
        this.prepare(s);this.lastRead=this.clock();
        const active=activeState(await this.get(s,'getActiveTimer'));
        if(!canAct(action,shown,active)){this.next=0;return false;}
        if(action==='start'&&!pausedState(shown,await this.get(s,'getTask',{path:{task_id:shown.id}}),s.userId)){this.commit(s,null);return false;}
        const t=(await this.get(s,'taskTimer',{path:{task_id:shown.id},body:{action}})).timer;
        if(!t||t.task_id!==shown.id||!work(t.work_time)||typeof t.running!=='boolean'||t.running&&!pos(t.start_stamp))throw Error('Invalid timer response');
        this.lastRead=this.clock();this.commit(s,{id:shown.id,title:shown.title,work:t.work_time,stamp:t.running?t.start_stamp:0,run:t.running?t.start_stamp:(shown.run??shown.stamp)},t.total_time);this.changed(s,shown.id);this.next=0;return true;
    });}
}
module.exports={activeState,pausedState,canAct,sameRun,duration,elapsed,TimerNoticeController};
