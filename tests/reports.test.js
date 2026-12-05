'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../app/src/main/assets/reports.js');
test('current month covers active tasks of any age and done tasks only in month',()=>assert.deepEqual(R.plan(R.defaults(),3,new Date(2026,0,15)),[{'group_id[]':[3],'state[]':['open']},{'group_id[]':[3],'state[]':['done'],closed_from:'2026-01-01',closed_to:'2026-01-31'}]));
test('previous month rolls over at January and leap February',()=>{assert.deepEqual(R.month(new Date(2026,0,1),-1),{closed_from:'2025-12-01',closed_to:'2025-12-31'});assert.equal(R.month(new Date(2024,2,1),-1).closed_to,'2024-02-29');});
test('department preset, no department, custom filter',()=>{assert.deepEqual(R.plan({preset:'department'},4),[{'group_id[]':[4]}]);assert.deepEqual(R.plan(R.defaults(),null),[]);assert.deepEqual(R.plan({preset:'custom',query:{'state[]':['done'],'group_id[]':[5,5]}},null),[{'state[]':['done'],'group_id[]':[5]}]);});
test('merge disjoint reports by user',()=>{const r=R.merge([{total:{tasks:2,work_time:50},users:[{user_id:1,group_id:3,tasks:2,work_time:50,task_ids:[1,2]}]},{total:{tasks:1,work_time:70},users:[{user_id:1,group_id:3,tasks:1,work_time:70,task_ids:[3]}]}]);assert.deepEqual(r.total,{tasks:3,work_time:120});assert.deepEqual(r.users[0].task_ids,[1,2,3]);assert.equal(r.users[0].work_time,120);});
