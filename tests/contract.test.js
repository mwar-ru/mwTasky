const test=require('node:test'),assert=require('node:assert/strict'),A=require('../app/src/main/assets/api.js');
const task_id=5513,project_id=301,stage_id=1204,file_id=9031,user_id=17,comment_id='66f1c0a2b3e4d5f6a7b8c9d0';
const all={getMe:{},getAccount:{},listUsers:{},setUserPhoto:{path:{user_id},photo:{id:'photo',mime:'image/png'}},deleteUserPhoto:{path:{user_id}},listCustomFields:{},listTasks:{query:{'state[]':['open','done'],'resp_id[]':[10,17],cfields:{abc:[12,13],def:'value'},sort:{complete_at:'asc'},limit:30}},createTask:{body:{title:'Тест',resp_id:10,cfields:{abc:12}}},searchTasks:{query:{query:'договор'}},getTask:{path:{task_id}},updateTask:{path:{task_id},body:{state:'done',complete_at:'',cfields:{abc:null}}},deleteTask:{path:{task_id}},uploadTaskFile:{path:{task_id},files:[{id:'one'}]},downloadTaskFile:{path:{task_id,file_id},filename:'отчёт.pdf'},deleteTaskFile:{path:{task_id,file_id}},moveTaskStage:{path:{task_id},body:{project_id,stage_id,position:'top'}},changeTaskProjects:{path:{task_id},body:{add:[{project_id,stage_id}],remove:[302]}},createSubtask:{path:{task_id},body:{title:'Подзадача'}},taskTimer:{path:{task_id},body:{action:'edit',work_time:5400}},getActiveTimer:{},getTaskFeed:{path:{task_id},query:{before_id:comment_id}},listComments:{path:{task_id}},addComment:{path:{task_id},body:{text:'Привет',reply_id:comment_id},files:[{id:'a'},{id:'b'}]},deleteComment:{path:{task_id,comment_id}},listNotifications:{query:{category:'archive',readed:0,'types[]':['task_comment_created']}},listProjects:{query:{favorite:1,sort:{created_at:'desc'}}},createProject:{body:{name:'Проект',favorite:true,color:'#123abc'}},listStageTasks:{path:{project_id,stage_id},query:{'state[]':['open','review'],limit:100}},searchProjects:{query:{query:'сайт'}},getWorktimeReport:{query:{'group_id[]':[3],'state[]':['open'],created_from:'2026-09-01'}},getProjectReport:{path:{project_id},query:{closed_from:'2026-09-01'}}};
test('spec contract is exhaustive: 31 operations and 13 scopes',()=>{assert.equal(Object.keys(A.operations).length,31);assert.equal(A.spec.components.schemas.Scope.enum.length,13);assert.deepEqual(Object.keys(all).sort(),Object.keys(A.operations).sort());assert.equal(A.spec.components.securitySchemes.ApiKey.name,'X-Api-Key');assert.equal(A.BASE,'https://api.tasky.online/v2');});
for(const [id,args] of Object.entries(all))test('request '+id,()=>{const r=A.request(id,args),o=A.operations[id],url=new URL(r.url);assert.equal(r.method,o.method);assert.equal(url.origin,'https://api.tasky.online');assert.equal(url.pathname,'/v2'+o.path.replace(/\{([^}]+)\}/g,(_,n)=>args.path[n]));assert.ok(!r.headers);assert.ok(!r.auth);assert.ok(!r.url.includes('account_id'));if(args.body&&!args.files)assert.deepEqual(JSON.parse(r.body.text),args.body);if(args.files)assert.equal(r.body.type,'multipart/form-data');if(args.photo)assert.equal(r.body.type,'image/png');});
test('Tasky bracket encoding including nested custom multiselect',()=>{const u=new URL(A.request('listTasks',all.listTasks).url);assert.deepEqual(u.searchParams.getAll('state[]'),['open','done']);assert.deepEqual(u.searchParams.getAll('cfields[abc][]'),['12','13']);assert.equal(u.searchParams.get('sort[complete_at]'),'asc');assert.equal(u.searchParams.get('cfields[def]'),'value');});
test('comments allow JSON, reply and multipart attachment-only',()=>{const a=A.request('addComment',{path:{task_id},body:{text:'Текст',reply_id:comment_id}});assert.equal(a.body.type,'application/json');const r=A.request('addComment',{path:{task_id},files:[{id:'a'}]});assert.deepEqual(r.body.fields,[{name:'files[]',fileId:'a'}]);assert.throws(()=>A.request('addComment',{path:{task_id},body:{}}));});
test('schema validation: strict integers, mandatory fields, enums, offsets and limits',()=>{assert.throws(()=>A.request('getTask',{path:{task_id:1.5}}));assert.throws(()=>A.request('getTask',{path:{task_id:'10'}}));assert.throws(()=>A.request('createTask',{body:{}}));assert.throws(()=>A.request('updateTask',{path:{task_id},body:{state:'unknown'}}));assert.throws(()=>A.request('listTasks',{query:{limit:61}}));assert.throws(()=>A.request('listTasks',{query:{offset:990,limit:30}}));assert.throws(()=>A.request('deleteComment',{path:{task_id,comment_id:'bad'}}));assert.throws(()=>A.request('taskTimer',{path:{task_id},body:{action:'edit',work_time:3600000}}));assert.throws(()=>A.request('setUserPhoto',{path:{user_id},photo:{id:'a',mime:'image/gif'}}));});
test('cursor, before_id and offset pagination',()=>{assert.deepEqual(A.nextPage('listTasks',{next_cursor:'abc'},{limit:30,offset:0},30),{limit:30,offset:undefined,cursor:'abc'});assert.deepEqual(A.nextPage('listComments',{next_before_id:comment_id},{limit:20},20),{limit:20,before_id:comment_id});assert.equal(A.nextPage('listTasks',{next_cursor:null,total:1000},{limit:30,offset:0},30),null);assert.deepEqual(A.nextPage('searchTasks',{total:40},{query:'test',limit:20},20),{query:'test',limit:20,offset:20});assert.deepEqual(A.nextPage('listTasks',{total:1200,next_cursor:null},{sort:{abc:'asc'},offset:960,limit:30},30),{sort:{abc:'asc'},offset:990,limit:10});assert.equal(A.nextPage('listTasks',{total:1200,next_cursor:null},{sort:{abc:'asc'},offset:990,limit:10},10),null);});
test('partial PATCH and duration',()=>{assert.deepEqual(A.changes({title:'same',complete_at:'2026-09-01'},{title:'same',complete_at:'',state:'done'}),{complete_at:'',state:'done'});assert.equal(A.duration(3599999),'999:59:59');});

test('workspace lookup matches Cyrillic, Latin, aliases and visible text',()=>{
    const source=require('node:fs').readFileSync(require.resolve('../app/src/main/assets/app.js'),'utf8');
    const matcher=require('node:vm').runInNewContext(source.slice(source.indexOf('function searchFold('),source.indexOf('function openSearchResult('))+'\nsearchMatcher');
    for(const global of [false,true]){
        const rank=(q,title,aliases='',visible='')=>matcher(q,global,aliases)({item:{id:123},title,visible});
        for(const [a,b] of [['Авито','Avito'],['Chatter','Чаттер'],['План релиза','plan reliza']]){
            assert.ok(rank(a,b));assert.ok(rank(b,a));
        }
        assert.ok(rank('заказ АВТ','заказ Avito','Авито = АВТ'));
        assert.ok(rank('Avito','АВТ','Авито = АВТ'));
        assert.equal(rank('АВТ','Avito'),0);
        assert.ok(rank('Чаттер','задача','','Chatter'));
        assert.ok(rank('#123','задача'));
        assert.equal(rank('ь','Тест'),0);
    }
});

test('search sorts the whole selection before paging and never uses deadlines',()=>{
    const src=require('node:fs').readFileSync(require.resolve('../app/src/main/assets/app.js'),'utf8');
    const order=require('node:vm').runInNewContext('const closedClockOffset=null;'+src.slice(src.indexOf('function parseClosedTime('),src.indexOf('function rememberRecentTransition('))+src.slice(src.indexOf('function sortSearchTasks('),src.indexOf('function openSearchResult('))+';sortSearchTasks');
    const stamp=d=>'2026-03-'+String(d).padStart(2,'0')+' 12:00:00';
    const rows=Array.from({length:35},(_,i)=>({item:{id:i+1,state:'open',created_at:stamp(1)}}));
    rows[0].item.complete_at=stamp(31);
    rows[32].item.created_at=stamp(2);
    rows[33].item.state='done';rows[33].item.closed_at=stamp(30);
    rows[34].item.state='done';rows[34].item.closed_at=stamp(29);
    rows[1].item.modified_at=stamp(5);
    const ids=items=>Array.from(order(items),x=>x.item.id);
    assert.equal(ids(rows)[0],33);
    assert.deepEqual(ids(rows).slice(-2),[34,35]);
    assert.deepEqual(ids(rows.slice(-2)),[34,35]);
    for(const {item} of rows)item.modified_at??=item.created_at;
    assert.equal(ids(rows)[0],2);
});
