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

test('AI reruns workspace search across pages, sorts before limiting and isolates chats',async()=>{
    const source=require('node:fs').readFileSync(require.resolve('../app/src/main/assets/app.js'),'utf8');
    const part=(from,to)=>{
        const start=source.indexOf(from),end=source.indexOf(to,start);
        assert.ok(start>=0&&end>start,from);
        return source.slice(start,end);
    };
    const task=(id,title,day,state='open')=>({id,title,state,created_at:'2026-01-0'+day+' 10:00:00'});
    let pages=[[task(1,'Авито',1),task(2,'Другое',4),task(3,'Avito',4,'done')],[task(4,'Объявления',3)]];
    const reads=[],filter={filters:{limit:30},mine:false,preset:'all',query:''};
    const env={structuredClone,activeProfileId:'p',route:{name:'tasks',query:'Avito',searchBase:{}},taskFilters:filter,
        preferences:{searchAliases:'Авито = Объявления',taskDisplay:{custom:[]}},
        me:{account:{}},closedClockOffset:null,activityCache:new Map(),stateNames:{},userName:String,dateText:String,
        hasDepartmentFilter:()=>false,taskFilterPlan:(_,f)=>({query:f.filters}),directory:async()=>{},
        workspaceDomain:()=>false,can:()=>false,A:{operations:{listComments:{},getTaskFeed:{}},
            nextPage:(_,result,q)=>q.cursor?null:{...q,cursor:'next'}},
        call:async(op,{path,query},fresh)=>{
            assert.equal(fresh,true);
            if(op==='listTasks'){
                assert.equal(query.limit,30);
                return {tasks:pages[query.cursor?1:0],total:pages.flat().length};
            }
            assert.equal(op,'getTask');reads.push(path.task_id);
            return {task:pages.flat().find(t=>t.id===path.task_id)};
        }};
    const api=require('node:vm').runInNewContext([
        part('function searchDocument(','function openSearchResult('),
        part('function parseClosedTime(','function rememberRecentTransition('),
        part('function taskSearchAccept(','async function tasksScreen('),
        part('async function readSelection(','const aiRelatedCache='),
        part('function aiStable(','function aiScopeDescription('),
        part('function aiSearchTasks(','async function aiAnalyze('),
        '({aiCollect,aiScope,aiKey,aiSearchChange,aiSelectionDelta,aiEnrichmentEnabled})'
    ].join('\n'),env);
    const scope=api.aiScope(),run=(limit=0)=>api.aiCollect(scope,limit,()=>true,()=>{});
    assert.equal(scope.search,'Avito');
    assert.equal(api.aiEnrichmentEnabled({scope},{autoEnrich:true}),false);
    assert.equal(api.aiEnrichmentEnabled({scope,autoEnrich:true},{autoEnrich:false}),true);
    assert.equal(api.aiEnrichmentEnabled({scope:{page:'tasks'}},{autoEnrich:true}),true);
    assert.equal(api.aiEnrichmentEnabled({scope:{page:'chat'}},{autoEnrich:true}),false);
    const primary={task:{id:123}},extra={task:{id:234},context_source:'related'};
    const enriched=[{records:[primary,extra]},{records:[extra]}];
    assert.equal(api.aiSearchChange(enriched,[primary]),null);
    assert.equal(api.aiSelectionDelta(enriched,[{task:extra.task}],true).length,1);
    env.route.query='Другой';
    assert.notEqual(api.aiKey(scope),api.aiKey(api.aiScope()));
    delete env.route.searchBase;
    assert.notEqual(api.aiKey(scope),api.aiKey(api.aiScope()));
    await run(1);assert.deepEqual(reads.splice(0),[4]);
    const old=await run();assert.deepEqual(reads.splice(0),[4,1,3]);
    pages=[[task(1,'Авито',1),task(2,'Другой',4)],[task(5,'Avito',5)]];
    const fresh=await run();assert.deepEqual(reads.splice(0),[5,1]);
    const history=[{records:old}];
    assert.deepEqual(Array.from(api.aiSearchChange(history,fresh).search_task_ids),[5,1]);
    assert.deepEqual(Array.from(api.aiSelectionDelta(history,fresh)).filter(x=>x.task).map(x=>x.task.id),[5]);
    assert.equal(api.aiSearchChange([{records:fresh}],fresh),null);
    const done={...scope,filter:{...scope.filter,filters:{limit:30,'state[]':['done']}}};
    assert.notEqual(api.aiKey(scope),api.aiKey(done));
    pages=[[task(1,'Авито',1)],[task(6,'Avito',3,'done')]];
    await api.aiCollect(done,0,()=>true,()=>{});
    assert.deepEqual(reads.splice(0),[6]);
    assert.deepEqual(Array.from(api.aiSearchChange([{records:fresh}],fresh.filter(x=>x.task?.id===1)).search_task_ids),[1]);
    pages=[[],[]];
    assert.equal((await run()).length,0);
    assert.equal(api.aiSearchChange(history,[]).search_task_ids.length,0);
});

test('task context reads only local unread notifications of one task across both folders',async()=>{
    const source=require('node:fs').readFileSync(require.resolve('../app/src/main/assets/app.js'),'utf8');
    const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
    const writes=[],watch={pages:new Map(),local:new Set(['2'])};
    const env={feedWatch:watch,can:()=>true,toast:()=>{},errText:String,
        activityDate:()=>'',notificationCommentId:()=>null,
        unreadHere:e=>!e.readed&&!watch.local.has(String(e.id)),
        call:async(op,{query:q})=>{
            assert.equal(op,'listNotifications');assert.equal(q.readed,0);
            const ids=q.category==='archive'?[4]:q.before_id?[5]:[1,2,3,6];
            return {events:ids.map(id=>({id,task_id:id===3?8:7,readed:id===6?1:0})),
                next_before_id:q.category==='active'&&!q.before_id?10:null};
        },
        native:async(op,{action,ids})=>{assert.equal(op,'deviceNotifications');assert.equal(action,'markRead');writes.push(...ids);},
        updateReadViews:(w,ids)=>ids.forEach(id=>w.local.add(id))};
    const mark=require('node:vm').runInNewContext([
        part('const readingTaskNotices=', 'function entityMenu('),
        part('async function unreadForTask(', 'function updateReadViews('),
        part('async function markTaskNotices(', 'function threadReadTracker('),
        'readContextTask'
    ].join('\n'),env);
    await Promise.all([mark(7),mark(7)]);
    await mark(7);
    assert.deepEqual(writes.sort(),['1','4','5']);
});

test('timer intervals and edits follow task history without modifying raw events',()=>{
    const source=require('fs').readFileSync(require.resolve('../app/src/main/assets/app.js'),'utf8');
    const code=source.slice(source.indexOf('const timerHistory='),source.indexOf('function eventFileTiles('));
    const {timerRows,timerEventTitle,eventFiles}=require('vm').runInNewContext(code+';({timerRows,timerEventTitle,eventFiles})',
        {A,eventLabel:type=>type,activityDate:()=>''});
    const row=(type,n,id=1)=>({item:{type,task_id:id,data:{work_time:n}},fingerprint:''});
    const titles=(rows,thread=true,seed)=>Array.from(timerRows(rows,thread,seed),r=>timerEventTitle(r.item));
    const start=row('timer_start',0),pause=row('timer_pause',60360),edit=row('timer_edit',60960);
    assert.deepEqual(titles([start,pause,edit]),['timer_start · 00:00:00\ntimer_pause · 00:00:00 → 16:46:00','timer_edit: 16:46:00 → 16:56:00']);
    assert.deepEqual(titles([start,row('files'),row('timer_pause',60)]),['timer_start · 00:00:00',null,'timer_pause · 00:00:00 → 00:01:00']);
    assert.deepEqual(titles([start,row('timer_edit',60,2)],false),['timer_start · 00:00:00','timer_edit: 00:01:00']);
    assert.deepEqual(titles([row('timer_edit',0)],true,{kind:'pause',after:60}),['timer_edit: 00:01:00 → 00:00:00']);
    assert.deepEqual(edit.item.data,{work_time:60960});
    assert.equal(eventFiles({type:'files',data:{files:[{id:214125},null,{id:0}]}}).length,1);
});

test('deadline events use the changed endpoint and preserve explicit nulls',()=>{
    const source=require('fs').readFileSync(require.resolve('../app/src/main/assets/app.js'),'utf8');
    const fn=(a,b)=>source.slice(source.indexOf('function '+a+'('),source.indexOf('function '+b+'('));
    const format=require('vm').runInNewContext(fn('dateText','deadlineTime')+fn('emptyHistoryValue','peopleEventChange')+
        fn('deadlineHistoryTitle','fieldEventChange')+';deadlineHistoryTitle');
    const d={changed:'to',old_at:null,new_at:'2026-12-16 13:44:00',complete_at:'2026-12-16 13:44:00',complete_from:null};
    assert.equal(format(d),'Срок установлен: 16.12.2026 13:44');
    assert.equal(format({...d,old_at:'2026-12-15'}),'Срок изменён: 15.12.2026 → 16.12.2026 13:44');
    assert.equal(format({...d,old_at:d.new_at,new_at:null}),'Срок снят (было: 16.12.2026 13:44)');
    assert.equal(format({changed:'from',complete_from:'2026-12-12',complete_at:d.new_at}),'Начало срока установлено: 12.12.2026');
    assert.equal(format({old_val:null,new_val:d.new_at}),format(d));
});
