'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../app/src/main/assets/reports.js');
test('current month covers active tasks of any age and done tasks only in month',()=>assert.deepEqual(R.plan(R.defaults(),3,new Date(2026,0,15)),[{'group_id[]':[3],'state[]':['open']},{'group_id[]':[3],'state[]':['done'],closed_from:'2026-01-01',closed_to:'2026-01-31'}]));
test('previous month rolls over at January and leap February',()=>{assert.deepEqual(R.month(new Date(2026,0,1),-1),{closed_from:'2025-12-01',closed_to:'2025-12-31'});assert.equal(R.month(new Date(2024,2,1),-1).closed_to,'2024-02-29');});
test('department preset, no department, custom filter',()=>{assert.deepEqual(R.plan({preset:'department'},4),[{'group_id[]':[4]}]);assert.deepEqual(R.plan(R.defaults(),null),[]);assert.deepEqual(R.plan({preset:'custom',query:{'state[]':['done'],'group_id[]':[5,5]}},null),[{'state[]':['done'],'group_id[]':[5]}]);});
test('merge disjoint reports by user',()=>{const r=R.merge([{total:{tasks:2,work_time:50},users:[{user_id:1,group_id:3,tasks:2,work_time:50,task_ids:[1,2]}]},{total:{tasks:1,work_time:70},users:[{user_id:1,group_id:3,tasks:1,work_time:70,task_ids:[3]}]}]);assert.deepEqual(r.total,{tasks:3,work_time:120});assert.deepEqual(r.users[0].task_ids,[1,2,3]);assert.equal(r.users[0].work_time,120);});

test('relative calendar ranges use local Monday, month and year boundaries',()=>{
    const now=new Date(2026,0,1,0,1,12);
    const starts={today:'2026-01-01',week:'2025-12-29',month:'2026-01-01',threeMonths:'2025-11-01',sixMonths:'2025-08-01',year:'2026-01-01'};
    for(const [key,date] of Object.entries(starts))assert.deepEqual(R.bounds(key,now),[date+' 00:00:00','2026-01-01 00:01:12']);
    assert.deepEqual(R.bounds('lastWeek',now),['2025-12-22 00:00:00','2025-12-28 23:59:59']);
    assert.deepEqual(R.bounds('lastMonth',new Date(2024,2,2)),['2024-02-01 00:00:00','2024-02-29 23:59:59']);
    assert.deepEqual(R.bounds('lastYear',now),['2025-01-01 00:00:00','2025-12-31 23:59:59']);
    assert.equal(R.bounds('week',new Date(2026,0,4))[0],'2025-12-29 00:00:00');
});
test('replaying a filter recalculates only relative date pairs',()=>{
    const query={created_period:'week',closed_from:'2025-01-01 10:15'};
    const request=day=>R.plan({preset:'custom',query},1,new Date(2026,0,day,13,35))[0];
    assert.deepEqual(request(5),{created_from:'2026-01-05 00:00:00',created_to:'2026-01-05 13:35:00',closed_from:query.closed_from});
    assert.equal(request(12).created_from,'2026-01-12 00:00:00');
    assert.equal(query.created_period,'week');
    const feed=R.resolveDates({task_created_period:'lastMonth',created_period:'today'},new Date(2026,2,2));
    assert.deepEqual(feed,{task_created_from:'2026-02-01 00:00:00',task_created_to:'2026-02-28 23:59:59',created_from:'2026-03-02 00:00:00',created_to:'2026-03-02 00:00:00'});
});
