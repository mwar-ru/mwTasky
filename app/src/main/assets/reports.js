'use strict';
(() => {
    const defaults = () => ({preset:'current', query:{}});
    const presets = ['department','previous','current','custom'];
    const states = ['open','done','review','deferred'];
    const dateKeys = ['created_from','created_to','closed_from','closed_to'];
    const validId = x => Number.isSafeInteger(Number(x)) && Number(x)>0;
    function normalize(value) {
        const source=value&&typeof value==='object'?value:{}, q=source.query||{}, query={};
        if(Array.isArray(q['group_id[]'])) query['group_id[]']=[...new Set(q['group_id[]'].filter(validId).map(Number))].slice(0,100);
        if(Array.isArray(q['state[]'])) query['state[]']=[...new Set(q['state[]'].filter(x=>states.includes(x)))];
        for(const key of dateKeys) if(typeof q[key]==='string'&&q[key].length<=25&&q[key])query[key]=q[key];
        return {preset:presets.includes(source.preset)?source.preset:'current',query};
    }
    function month(now, offset=0){
        const y=now.getFullYear(),m=now.getMonth()+offset;
        const fmt=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
        return {closed_from:fmt(new Date(y,m,1)),closed_to:fmt(new Date(y,m+1,0))};
    }
    function plan(value, groupId, now=new Date()){
        const {preset,query}=normalize(value);
        if(preset==='custom')return [query];
        if(!validId(groupId))return [];
        const base={'group_id[]':[Number(groupId)]};
        if(preset==='department')return [base];
        if(preset==='previous')return [{...base,'state[]':['done'],...month(now,-1)}];
        return [{...base,'state[]':['open']},{...base,'state[]':['done'],...month(now)}];
    }
    function merge(parts){
        const users=new Map(),total={tasks:0,work_time:0};
        const number=x=>Number.isFinite(Number(x))?Number(x):0;
        for(const part of parts){
            total.tasks+=number(part.total?.tasks);total.work_time+=number(part.total?.work_time);
            for(const row of part.users||[]){
                const key=String(row.user_id), old=users.get(key)||{...row,tasks:0,work_time:0,task_ids:[]};
                old.tasks+=number(row.tasks);old.work_time+=number(row.work_time);
                old.task_ids=[...new Set([...old.task_ids,...(row.task_ids||[])])];users.set(key,old);
            }
        }
        return {total,users:[...users.values()].sort((a,b)=>b.work_time-a.work_time)};
    }
    const api={defaults,normalize,month,plan,merge};
    if(typeof module!=='undefined'&&module.exports)module.exports=api;else window.TaskyReports=api;
})();
