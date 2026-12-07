'use strict';
const DAY=86400000;
function dayNumber(text){
    if(typeof text!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(text)||text.startsWith('0000-'))return null;
    const d=new Date(text+'T00:00:00Z');
    return Number.isFinite(+d)&&d.toISOString().slice(0,10)===text?Math.floor(+d/DAY):null;
}
function civilDay(date){const d=new Date(0);d.setUTCFullYear(date.getFullYear(),date.getMonth(),date.getDate());return Math.floor(+d/DAY);}
function localDate(date){return [String(date.getFullYear()).padStart(4,'0'),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');}
function normalize(input={},now=new Date()){
    input=input&&typeof input==='object'?input:{};
    const mode=['always','week','cycle'].includes(input.mode)?input.mode:'always';
    const bounded=(n,min,max,fallback)=>Number.isInteger(n)&&n>=min&&n<=max?n:fallback;
    const days=Array.isArray(input.days)?[1,2,3,4,5,6,7].filter(n=>input.days.includes(n)):[1,2,3,4,5];
    return {mode,start:bounded(input.start,0,1439,480),end:bounded(input.end,0,1439,900),days,work:bounded(input.work,1,365,2),rest:bounded(input.rest,1,365,2),anchor:dayNumber(input.anchor)===null?localDate(now):input.anchor};
}
function allowed(input,now=new Date()){
    const s=normalize(input,now);if(s.mode==='always')return true;
    const minute=now.getHours()*60+now.getMinutes();let day=civilDay(now);
    if(s.start<s.end){if(minute<s.start||minute>=s.end)return false;}
    else if(s.start>s.end){if(minute<s.end)day--;else if(minute<s.start)return false;}
    // Equal start/end means the entire calendar day.
    if(s.mode==='week')return s.days.includes((new Date(day*DAY).getUTCDay()+6)%7+1);
    const delta=day-dayNumber(s.anchor);return delta>=0&&delta%(s.work+s.rest)<s.work;
}
function hasUnannounced(feed){return (feed.pending||[]).some(e=>e.seq>(feed.alertedSequence??feed.sequence??0))||(feed.overflowThrough||0)>(feed.alertedSequence??feed.sequence??0);}
module.exports={normalize,allowed,hasUnannounced};
