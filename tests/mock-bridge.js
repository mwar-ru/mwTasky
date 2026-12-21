/* Fake Tasky contract server for GitHub Actions checks and the isolated demo. No live network. */
(() => {
const S=window.TaskySpec||null;
// Synthetic vectors for renderer tests and demo only; these are not Tasky's icon mappings.
if(window.createTaskyProjectIconRenderer){window.TaskyProjectIcons=window.createTaskyProjectIconRenderer({
 41:{viewBox:[0,0,24,24],paths:[{d:'M3 4H21V17H3ZM7 20H17V22H7Z'}]},
 42:{viewBox:[0,0,24,24],paths:[{d:'M7 2H17Q19 2 19 4V20Q19 22 17 22H7Q5 22 5 20V4Q5 2 7 2ZM7 5V18H17V5Z'}]}
});}
const scopes=['account:read','users:pii','users:write','tasks:read','tasks:write','tasks:delete','comments:read','comments:write','comments:delete','projects:read','projects:write','notifications:read','reports:read'];
let me={apikey:{id:'3f9a1c02b7e45d18',scopes},account:{id:2118,domain:'d2118',name:'Студия Север'},user:{id:10,name:'Иван Петров',role:'admin',group_id:3}};
let users=[{id:10,name:'Иван Петров',role:'admin',group_id:3,position:'Руководитель',login:'ivan@example.test',photo:'https://example.test/ivan.png?v=1'},{id:17,name:'Анна Смирнова',role:'user',group_id:3,position:'Дизайнер',login:'anna@example.test',photo:'https://example.test/a.jpg'},{id:22,name:'Максим Орлов',role:'user',position:'Разработчик',group_id:4}];
const avatarFixtures=["data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAABRElEQVR4nO3Yuw3CQBCEYXdDQgARASFFUAGiGSqgBAJogVIQqQNKMJZOugCju73dsdePkSY07P+ZjOpVN5Ne5V5AgHfB6ACH7Sq98QKy6X0wMICidCwDAFDXQwxWgLHebjABIPVGgx4ArLcYlgqA16sNiwT0VK8zEEAAAQbA53mFjAACCCBAZ4ADFCVgwG6zzuZ2n3EAhKvdsrB0ffeZ+DqcAcZfYGgAcPFdTBUQR4CrQZdBwHQBCcPjdPw7eH1fgMFevxWAMlgCAH+vO9YTUDf7862duj583AcQbsep6+OGA/wcjnvfL7p0C6MYkLjdAsIS6eGBxJeUGsoA6cMRkF36e4oMBYDsVSBAbpACJCexAKFBBBDegwMkBiSgjwEAjvUSQwbgXp81zBrg3i0xzBfgXiw0EDBOgHur3EAAAQQQ4Av4AsYsHusYX7/rAAAAAElFTkSuQmCC", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAABRUlEQVR4nO3YrRHCQBDF8fSCReBogAZQVICEKpBUQBHQAnVE4qLwKDJzMycIc7e3+5LNx5t5MrD/X3BUn6ae9Cr3AgK8C0YHOO1W6Y0XkE3vg4EBFKVjGQCAuh5isAKM9XaDCQCpNxr0AGC9xbBUALxebVgkoKd6nYEAAggwAN7PG2QEEEAAAToDHKAoAQO2m3U2t/uMAyBc7ZaFpeu7z8TX4Qww/gJDA4CL72KqgDgCXA26DAKmC0gYHsfD38Hr+wIM9vqtAJTBEgD4e92xnoCmPu8v7dT14eM+gHA7Tl0fNxzg53Dc637VpVsYxYDE7RYQlkgPDyS+pNRQBkgfjoDs0t9TZCgAZK8CAXKDFCA5iQUIDSKA8B4cIDEgAX0MAHCslxgyAPf6rGHWAPduiWG+APdioYGAcQLcW+UGAggggABfwBfiOPZSmNWgqQAAAABJRU5ErkJggg==", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAABQklEQVR4nO3Yuw3CQBCEYfqBwBmiEiogogCaoAKKgBYoBZE6IHADWDrpAozu9nbnvH6MNKFh/89kbF5dO+tt3AsI8C6YHODQbNObLiCbXoOBARSlYxkAgLoeYrACjPV2gwkAqTca9ABgvcWwVgC8Xm1YJaBSvc5AAAEEGACf5w0yAggggACdAQ5QlIAB+2aXzR0+4wAIV4dlYen64TPxdTgDjL/A2ADg4ruYKyCOAFeDLoOA+QIShsfp+Hfw+lqA0V6/FYAyWAIAf6871hPQtc3l3E9dHz7uAwi349T1ceMBfg7Hve9XXbqFUQxI3O4BYYn08EDiS0oNZYD04QjILv09RYYCQPYqECA3SAGSk1iA0CACCO/BARIDElBjAIBjvcSQAbjXZw2LBrh3SwzLBbgXCw0ETBPg3io3EEAAAQT4Ar6ObuC5YubXHwAAAABJRU5ErkJggg=="];
let groups=[{id:3,name:'Дизайн'},{id:4,name:'Разработка'}];
let fields=[{id:'65a1f0c2e4b0a1b2c3d4e5f7',name:'Приоритет',type:'select',enums:[{id:1482,name:'Высокий',color:'2563eb'},{id:1483,name:'Обычный',color:'#16a34a'}],projects:[],descr:'Срочность задачи'},{id:'65a1f0c2e4b0a1b2c3d4e5f8',name:'Оценка',type:'number',projects:[301],enums:[]}];
let projects=[{id:301,name:'Редизайн сайта',prev:'Обновление клиентского портала',open_tasks:4,fav:1,stages:[{id:1204,name:'План',sort:0},{id:1205,name:'В работе',sort:1},{id:1206,name:'Готово',sort:2}]},{id:302,name:'Мобильный клиент',open_tasks:3,fav:0,stages:[{id:1210,name:'План',sort:0},{id:1211,name:'В работе',sort:1}]}];
let taskList=[{id:5513,title:'Подготовить договор для клиента',body_markdown:'Согласовать условия с **юристами**.\n\n- Проверить сроки\n- Уточнить бюджет у [@Анна Смирнова](user:17).',state:'open',resp_id:10,created_by:17,coworkers:[17],projects:[{project_id:301,stage_id:1204,sort:31000}],complete_at:'2026-12-08 18:00:00',complete_from:null,created_at:'2026-12-01 10:00:00',comments:1,verifiable:0,subtasks:[5514],files:{9031:{id:9031,name:'договор.pdf',mime:'application/pdf',size:413000,owner_id:10}},work_time:3600,start_stamp:null,cfields:{'65a1f0c2e4b0a1b2c3d4e5f7':1482},cfields_named:[{id:'65a1f0c2e4b0a1b2c3d4e5f7',name:'Приоритет',value:1482,value_name:'Высокий'}]},{id:5514,title:'Согласовать макеты главной страницы',state:'open',parent_id:5513,resp_id:10,created_by:17,coworkers:[],projects:[{project_id:301,stage_id:1205}],complete_at:'2026-12-09 12:00:00',body_markdown:'Финальные правки по макету.',subtasks:[],files:{},work_time:900,comments:0,cfields:{},created_at:'2026-12-02 10:00:00'},{id:5515,title:'Проверить интеграцию API',state:'review',resp_id:17,created_by:10,projects:[{project_id:302,stage_id:1211}],complete_at:'2026-12-11 17:00:00',body_markdown:'Проверить обработку ошибок.',subtasks:[],files:{},comments:0,work_time:1800,coworkers:[],cfields:{}},{id:5516,title:'Составить план релиза',state:'open',resp_id:10,created_by:10,projects:[{project_id:302,stage_id:1210}],complete_at:'2026-12-15 18:00:00',subtasks:[],files:{},work_time:0,comments:0,coworkers:[],cfields:{}}];
// Relative fixture dates keep the interactive demo useful after publication.
function fixtureDate(offset, time='18:00') {
 const date=new Date(); date.setDate(date.getDate()+offset);
 return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0')+' '+time+':00';
}
taskList[0].complete_at=fixtureDate(2); taskList[1].complete_at=fixtureDate(3,'12:00');
taskList[2].complete_at=fixtureDate(1,'17:00'); taskList[2].verifiable=1;
taskList[3].complete_at=fixtureDate(7);
projects.push({id:303,name:'Внутренние задачи',prev:'Работа команды и документы',open_tasks:2,fav:0,stages:[{id:1220,name:'Задачи',sort:0},{id:1221,name:'В работе',sort:1},{id:1222,name:'Готово',sort:2}]});
taskList.push(
 {id:5517,title:'Передать материалы клиенту',state:'done',resp_id:10,created_by:17,projects:[{project_id:303,stage_id:1222}],complete_at:fixtureDate(-2),closed_at:fixtureDate(-2,'16:30'),body_markdown:'Материалы переданы, получение подтверждено.',subtasks:[],files:{},comments:0,work_time:2400,coworkers:[],cfields:{}},
 {id:5520,title:'Проверить отправленные документы',state:'done',resp_id:10,created_by:17,projects:[{project_id:303,stage_id:1222}],closed_at:new Date(Date.now()-3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' '),subtasks:[],files:{},comments:0,work_time:900,coworkers:[],cfields:{}},
 {id:5518,title:'Вернуться к плану следующего месяца',state:'deferred',resp_id:10,created_by:10,projects:[{project_id:303,stage_id:1220}],complete_at:fixtureDate(14),delay_at:fixtureDate(5,'09:00'),body_markdown:'Обсудить план после завершения текущего этапа.',subtasks:[],files:{},comments:0,work_time:0,coworkers:[],cfields:{}},
 {id:5519,title:'Согласовать доступы к рабочему пространству',state:'open',resp_id:17,created_by:10,projects:[{project_id:303,stage_id:1221}],complete_at:fixtureDate(-1,'17:00'),body_markdown:'Уточнить состав участников и доступы.',subtasks:[],files:{},comments:0,work_time:600,coworkers:[],cfields:{}}
);
let comments=[{id:'66f1c0a2b3e4d5f6a7b8c9d0',owner_id:17,text:'Согласовала первый вариант. **Можно проверять.**',reactions:{like:[10]},created_at:fixtureDate(-1,'14:30')}];
taskList[0].files[9033]={id:9033,name:'скриншот.png',mime:'image/png',size:42000,owner_id:17};
taskList[0].files[9033].remote_hash='fixture-image-hash-9033';
taskList[0].body_markdown+='\n\n![Макет в описании](https://cdn.example.test/files/fixture-image-hash-9033.png)\n\n[Макет как файл](https://api.tasky.online/v2/tasks/5513/files/9033)\n\n```python\nif ready:\n    do_work()\n\treturn 1\n```';
comments[0].text+='\n\n![Скриншот](https://api.tasky.online/v2/tasks/5513/files/9033)\n\n[Скриншот как файл](https://api.tasky.online/v2/tasks/5513/files/9033)\n\n[Инструкция](https://example.test/guide_(new))\n\n[Изображение по ссылке](https://example.test/picture.png)';
const fullFeedCommentId='66f1c0a2b3e4d5f6a7b8c9fa';
const fullFeedComment='**Проверьте договор**\n\n[mention=17|Анна Смирнова] — подробности события.\n\n'+('Длинный текст уведомления. '.repeat(30))+'\n\n```\nvalue = 1\n```\n\nКонец полного комментария без сокращения.';
comments.push({id:fullFeedCommentId,owner_id:17,text:fullFeedComment,reactions:{},created_at:'2026-12-04 09:00:00'});
let timer=null,hasToken=false,nextTask=Math.max(...taskList.map(task=>task.id))+1,nextProject=304,nextComment=1;
const importedFiles=new Map();let importedSequence=0,uploadedSequence=9100,nextPickedFiles=null;

window.__requests=[];
window.__avatarRequests=[];
window.__nativeRequests=[];
const omittedDoneRows=new Set();
let failTimerRead=false,failCommentWrite=false,failProfileSwitch=null,contextProfileId=null,omitImageUrl=false;let mockUpdateState={phase:'idle'};
const PROFILE_IDS={primary:'11111111-1111-4111-8111-111111111111',secondary:'22222222-2222-4222-8222-222222222222',readonly:'33333333-3333-4333-8333-333333333333'};
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
function captureData(){return {users,groups,fields,projects,taskList,comments,timer,nextTask,nextProject,nextComment,failTimerRead};}
function useData(data){({users,groups,fields,projects,taskList,comments,timer,nextTask,nextProject,nextComment,failTimerRead}=data);}
const fixtureColors=['#2563eb','#d97706','#16a34a'];
function colorProjects(items){items.forEach((project,i)=>{project.color=fixtureColors[i%3];project.icon=41+i;project.stages?.forEach((stage,j)=>stage.color=fixtureColors[(j+1)%3]);});}
colorProjects(projects);
const primaryData=captureData();
const secondaryData={
 users:[
  {id:71,name:'Мария Волкова',role:'admin',group_id:8,position:'Руководитель команды',login:'maria@example.test',photo:'https://example.test/maria.png?v=1'},
  {id:83,name:'Алексей Соколов',role:'user',group_id:8,position:'Аналитик',login:'alexey@example.test',photo:'https://example.test/alexey.png?v=1'},
  {id:95,name:'Ольга Морозова',role:'user',group_id:9,position:'Разработчик'}
 ],
 groups:[{id:8,name:'Аналитика'},{id:9,name:'Разработка'}],
 fields:[{id:'75a1f0c2e4b0a1b2c3d4e5f7',name:'Приоритет',type:'select',enums:[{id:2482,name:'Высокий'},{id:2483,name:'Обычный'}],projects:[],descr:'Срочность задачи'}],
 projects:[
  {id:701,name:'Исследование клиентов',prev:'Отдельное пространство команды Восток',open_tasks:2,fav:1,stages:[{id:2204,name:'План',sort:0},{id:2205,name:'В работе',sort:1},{id:2206,name:'Готово',sort:2}]},
  {id:702,name:'Запуск сервиса',open_tasks:1,fav:0,stages:[{id:2210,name:'План',sort:0},{id:2211,name:'В работе',sort:1}]}
 ],
 taskList:[
  {id:8811,title:'Провести интервью с клиентами',body_markdown:'Подготовить вопросы вместе с [@Алексей Соколов](user:83).',state:'open',resp_id:71,created_by:83,coworkers:[83],projects:[{project_id:701,stage_id:2204}],complete_at:fixtureDate(2),created_at:fixtureDate(-2,'10:00'),comments:1,verifiable:0,subtasks:[],files:{},work_time:1200,start_stamp:null,cfields:{}},
  {id:8812,title:'Собрать результаты исследования',body_markdown:'Сводный отчёт команды Восток.',state:'open',resp_id:71,created_by:71,coworkers:[],projects:[{project_id:701,stage_id:2205}],complete_at:fixtureDate(4),created_at:fixtureDate(-1,'11:00'),comments:0,subtasks:[],files:{},work_time:300,start_stamp:null,cfields:{}},
  {id:8813,title:'Подготовить запуск сервиса',body_markdown:'Проверить список готовности.',state:'review',resp_id:83,created_by:71,coworkers:[],projects:[{project_id:702,stage_id:2211}],complete_at:fixtureDate(1),comments:0,verifiable:1,subtasks:[],files:{},work_time:600,start_stamp:null,cfields:{}}
 ],
 comments:[{id:'76f1c0a2b3e4d5f6a7b8c9d0',owner_id:83,text:'Вопросы для интервью готовы.',reactions:{like:[71]},created_at:fixtureDate(-1,'14:00')}],
 timer:null,nextTask:8814,nextProject:703,nextComment:100,failTimerRead:false
};
colorProjects(secondaryData.projects);
const fixtures={
 primary:{id:PROFILE_IDS.primary,me:clone(me),data:primaryData,avatarIndex:0},
 secondary:{id:PROFILE_IDS.secondary,me:{apikey:{id:'4f9a1c02b7e45d18',scopes:[...scopes]},account:{id:4317,domain:'d4317',name:'Команда Восток'},user:{id:71,name:'Мария Волкова',role:'admin',group_id:8}},data:secondaryData,avatarIndex:2},
 readonly:{id:PROFILE_IDS.readonly,me:{...clone(me),apikey:{id:'3f9a1c02b7e45d19',scopes:['tasks:read','projects:read']}},data:primaryData,avatarIndex:0}
};
const fixtureTokens={'fixture-token':'primary','fixture-token-2':'secondary','fixture-token-readonly':'readonly'};
const local={profiles:{},activeProfileId:null,legacyFixture:null,legacyActive:false,uiStates:{},timerHistory:{},extras:{},clock:Date.UTC(2026,11,4,10,0,0)};
const revoked=new Set(),identityChanges=new Map(),delayRules=[],holdRules=[],held=[];
const initialLocalState=window.__fixtureLocalState;
const legacyAuthenticated=hasToken;
function profileRecord(id=local.activeProfileId){return id&&Object.prototype.hasOwnProperty.call(local.profiles,String(id))?local.profiles[String(id)]:null;}
function withProfile(record,action){
 if(!record||!fixtures[record.fixture])throw Error('Сохранённый профиль не найден');
 const fixture=fixtures[record.fixture],previous=captureData(),previousMe=me,previousProfile=contextProfileId;
 useData(fixture.data);me=clone(fixture.me);me.user={...me.user,...users.find(user=>user.id===me.user.id)};contextProfileId=record.id;
 try{return action();}finally{Object.assign(fixture.data,captureData());useData(previous);me=previousMe;contextProfileId=previousProfile;}
}
function activeFixture(action,id=local.activeProfileId){const record=profileRecord(id);if(!record)throw Error('Нет активного профиля');return withProfile(record,action);}
function peerId(){return users.find(user=>user.id!==me.user.id)?.id||me.user.id;}
function avatarFor(fixture,userId){
 const user=fixture.data.users.find(item=>item.id===Number(userId));
 if(!user?.photo)return null;
 if(user.photo.includes('new.png')||user.photo.includes('changed-'))return avatarFixtures[fixture.avatarIndex===2?1:2];
 return avatarFixtures[user.id===fixture.me.user.id?fixture.avatarIndex:1];
}
function summaryFor(record){
 const fixture=fixtures[record.fixture],user=fixture.data.users.find(item=>item.id===fixture.me.user.id)||fixture.me.user;
 return {id:record.id,accountId:fixture.me.account.id,accountName:fixture.me.account.name,accountDomain:fixture.me.account.domain,userId:user.id,userName:user.name,keyId:fixture.me.apikey.id,avatarDataUrl:avatarFor(fixture,user.id),lastUsedAt:record.lastUsedAt};
}
function summaries(){return Object.values(local.profiles).map(record=>clone(record.summary)).sort((a,b)=>b.lastUsedAt-a.lastUsedAt||a.id.localeCompare(b.id));}
function refreshSummaryPhotos(accountId,userId){for(const record of Object.values(local.profiles)){const f=fixtures[record.fixture];if(f.me.account.id===accountId&&f.me.user.id===userId)record.summary=summaryFor(record);}}
function setActive(id){local.activeProfileId=profileRecord(id)?.id||null;local.legacyActive=false;hasToken=!!local.activeProfileId;}
function profileSnapshot(){return {hasToken:!!profileRecord()||!!(local.legacyActive&&local.legacyFixture),profiles:summaries(),activeProfileId:local.activeProfileId,legacyPending:!!local.legacyFixture};}
function saveProfile(fixtureKey){
 const fixture=fixtures[fixtureKey];
 let record=Object.values(local.profiles).find(item=>{const f=fixtures[item.fixture];return f.me.account.id===fixture.me.account.id&&f.me.user.id===fixture.me.user.id&&f.me.apikey.id===fixture.me.apikey.id;});
 if(!record){record={id:fixture.id,fixture:fixtureKey,lastUsedAt:0,summary:null};local.profiles[record.id]=record;}
 record.lastUsedAt=++local.clock;record.summary=summaryFor(record);setActive(record.id);return record;
}
function authFailure(message='Некорректный API-ключ',status=401){return response({error:{code:status===401?'invalid_api_key':'unavailable',message}},status);}
function connectProfile(fixtureKey){
 if(!fixtures[fixtureKey]||revoked.has(fixtureKey))return authFailure();
 const candidate={id:fixtures[fixtureKey].id,fixture:fixtureKey};
 const result=withProfile(candidate,()=>response(me));
 const record=saveProfile(fixtureKey);
 // Fixture credentials are one-to-one with fixture keys. Only the exact old
 // credential, not another key for the same account/user, completes migration.
 if(local.legacyFixture===fixtureKey)local.legacyFixture=null;
 return {...result,profileId:record.id};
}
function connectLegacy(){
 if(!local.legacyFixture)throw Error('Старое подключение не найдено');
 return connectProfile(local.legacyFixture);
}

// Mirror the native whitelist: invalid known values reject the whole write.
function sanitizeState(value){
 const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
 const fail=()=>{throw Error('Некорректные настройки интерфейса');};
 const object=v=>{if(!v||typeof v!=='object'||Array.isArray(v))fail();return v;};
 const string=(v,max)=>{if(typeof v!=='string'||v.length>max)fail();return v;};
 const integer=(v,min=1)=>{if(!Number.isSafeInteger(v)||v<min)fail();return v;};
 const choice=(v,allowed)=>{if(!allowed.includes(v))fail();return v;};
 const array=(v,max,read)=>{if(!Array.isArray(v)||v.length>max)fail();return v.map(read);};
 const states=['open','review','done','deferred'];
 const stateArray=v=>array(v,4,item=>choice(item,states));
 const idArray=v=>array(v,100,item=>integer(item));
 const dates=['complete_from','complete_to','created_from','created_to','closed_from','closed_to'];
 function readSort(value,project){const source=object(value),entries=Object.entries(source),result={};if(entries.length>1)fail();for(const [key,direction]of entries){if(!(project?key==='created_at':['created_at','created_by','resp_id','status','complete_at','closed_at'].includes(key)||/^[a-f0-9]{24}$/.test(key)))fail();result[key]=choice(direction,['asc','desc']);}return result;}
 function scalar(value){if(typeof value==='string')return string(value,500);if(typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean')return value;return fail();}
 function fields(value){const source=object(value),result={};if(Object.keys(source).length>20)fail();for(const [key,entry]of Object.entries(source)){if(!/^[a-f0-9]{24}$/.test(key))fail();result[key]=Array.isArray(entry)?array(entry,100,scalar):scalar(entry);}return result;}
 function filters(value,project){const source=object(value),result={};if(project){if(own(source,'id'))result.id=integer(source.id);if(own(source,'favorite'))result.favorite=choice(source.favorite,[0,1]);if(own(source,'users[]'))result['users[]']=idArray(source['users[]']);}else{for(const key of ['id[]','resp_id[]','created_by[]','projects[]', 'resp_group_ids', 'author_group_ids'])if(own(source,key))result[key]=idArray(source[key]);if(own(source,'state[]'))result['state[]']=stateArray(source['state[]']);for(const key of dates)if(own(source,key))result[key]=string(source[key],32);if(own(source,'cfields'))result.cfields=fields(source.cfields);}if(own(source,'sort'))result.sort=readSort(source.sort,project);return result;}
 object(value);if(new TextEncoder().encode(JSON.stringify(value)).length>256*1024)throw Error('Настройки превышают 256 КиБ');
 const out={};if(own(value,'version'))out.version=choice(value.version,[1]);if(own(value,'autoImagePreviews')){if(typeof value.autoImagePreviews!=='boolean')fail();out.autoImagePreviews=value.autoImagePreviews;}if(own(value,'recentDoneHours')){const hours=integer(value.recentDoneHours,0);if(hours>168)fail();out.recentDoneHours=hours;}
 if(own(value,'appearance')){const a=object(value.appearance),clean={};if(own(a,'mode'))clean.mode=choice(a.mode,['system','light','dark']);for(const key of ['first','second','light','dark'])if(own(a,key)){const c=string(a[key],7);if(!/^#[a-f0-9]{6}$/i.test(c))fail();clean[key]=c.toLowerCase();}if(own(a,'gradient')){if(typeof a.gradient!=='boolean')fail();clean.gradient=a.gradient;}for(const key of ['intensity','cardSpread','patternBrightness'])if(own(a,key)){const percent=integer(a[key],0);if(percent>100)fail();clean[key]=percent;}if(own(a,'noise')){if(typeof a.noise!=='boolean')fail();clean.noise=a.noise;}if(own(a,'noiseIntensity')){const strength=integer(a.noiseIntensity,0);if(strength>100)fail();clean.noiseIntensity=strength;}if(own(a,'boardMinimap')){if(typeof a.boardMinimap!=='boolean')fail();clean.boardMinimap=a.boardMinimap;}if(own(a,'smallCommentImages')){if(typeof a.smallCommentImages!=='boolean')fail();clean.smallCommentImages=a.smallCommentImages;}if(own(a,'smallDescriptionImages')){if(typeof a.smallDescriptionImages!=='boolean')fail();clean.smallDescriptionImages=a.smallDescriptionImages;}if(own(a,'patternElements')){if(typeof a.patternElements!=='boolean')fail();clean.patternElements=a.patternElements;}if(own(a,'pattern'))clean.pattern=choice(a.pattern,['none','dots','grid','diagonal','waves','diamonds','illustrations']);out.appearance=clean;}
 if(own(value,'tasks')){const source=object(value.tasks),result={};if(own(source,'mine')){if(typeof source.mine!=='boolean')fail();result.mine=source.mine;}if(own(source,'preset'))result.preset=choice(source.preset,['all','mine_active','overdue','review','done','deferred','custom']);if(own(source,'query'))result.query=string(source.query,200);if(own(source,'filters'))result.filters=filters(source.filters,false);out.tasks=result;}
 if(own(value,'projects')){const source=object(value.projects),result={};if(own(source,'query'))result.query=string(source.query,200);if(own(source,'filters'))result.filters=filters(source.filters,true);out.projects=result;}
 if(own(value,'reports')){const r=object(value.reports),q=object(r.query||{}),next={};if(own(q,'group_id[]'))next['group_id[]']=idArray(q['group_id[]']);if(own(q,'state[]'))next['state[]']=stateArray(q['state[]']);for(const key of ['created_from','created_to','closed_from','closed_to'])if(own(q,key))next[key]=string(q[key],25);out.reports={preset:choice(r.preset,['department','previous','current','custom']),query:next};}
 if(own(value,'notifications')){const source=object(value.notifications),result={};if(own(source,'category'))result.category=choice(source.category,['active','archive']);if(own(source,'readed'))result.readed=choice(source.readed,[0,1]);if(own(source,'types[]'))result['types[]']=array(source['types[]'],30,item=>string(item,80));if(own(source,'owner_id[]'))result['owner_id[]']=idArray(source['owner_id[]']);for(const key of ['created_from','created_to','task_created_from','task_created_to'])if(own(source,key))result[key]=string(source[key],32);out.notifications=result;}
 if(own(value,'boards')){const source=object(value.boards),result={};if(Object.keys(source).length>30)fail();for(const [key,entry]of Object.entries(source)){if(!/^[1-9][0-9]*$/.test(key)||!Number.isSafeInteger(Number(key)))fail();const board=object(entry),next={};if(own(board,'mode'))next.mode=choice(board.mode,['board','list']);if(own(board,'stageId'))next.stageId=board.stageId===null?null:integer(board.stageId);if(own(board,'stageIds'))next.stageIds=array(board.stageIds,1000,v=>integer(v));if(own(board,'states'))next.states=stateArray(board.states);result[key]=next;}out.boards=result;}
 // Mirror UiStatePolicy.periods: keep the identifier, never stale bounds.
 function readPeriods(source,target,keys){
  if(!source||!target)return;
  for(const key of keys){
   const field=key+'_period';
   if(!own(source,field))continue;
   target[field]=choice(source[field],['today','week','lastWeek','month','lastMonth','threeMonths','sixMonths','year','lastYear']);
   delete target[key+'_from'];delete target[key+'_to'];
  }
 }
 readPeriods(value.tasks?.filters,out.tasks?.filters,['created','closed','complete']);
 readPeriods(value.reports?.query,out.reports?.query,['created','closed']);
 readPeriods(value.notifications,out.notifications,['created','task_created']);
 for(const key of ['feedDisplay','railFeedDisplay'])if(own(value,key))out[key]=choice(value[key],['compact','full']);
 if(own(value,'taskDisplay'))out.taskDisplay=window.TaskyPreferences.normalize({taskDisplay:value.taskDisplay}).taskDisplay;
 if(own(value,'sharedFeeds'))out.sharedFeeds=choice(value.sharedFeeds,[false,true]);
 if(own(value,'railNotifications'))out.railNotifications=window.TaskyPreferences.normalize({railNotifications:value.railNotifications}).railNotifications;
 if(own(value,'timerDockMode'))out.timerDockMode=choice(value.timerDockMode,['expanded','collapsed','hidden']);
 if(own(value,'filterShelf'))out.filterShelf=window.TaskyPreferences.normalize({filterShelf:value.filterShelf}).filterShelf;
 if(own(value,'ai'))out.ai=window.TaskyPreferences.normalize({ai:value.ai}).ai;
 if(own(value,'userPresets')){const names=new Set();out.userPresets=array(value.userPresets,30,item=>{const preset=object(item),name=string(preset.name,80).trim(),key=name.toLowerCase(),userIds=[...new Set(array(preset.userIds,100,v=>integer(v)))];if(!name||key==='мой отдел'||names.has(key)||!userIds.length)fail();names.add(key);return {name,userIds};});}
 if(own(value,'recentTaskIds'))out.recentTaskIds=array(value.recentTaskIds,12,item=>integer(item));
 if(own(value,'drafts')){const source=object(value.drafts),result={};if(Object.keys(source).length>20)fail();for(const [key,entry]of Object.entries(source)){if(!/^[1-9][0-9]*$/.test(key)||!Number.isSafeInteger(Number(key)))fail();const draft=object(entry),next={};if(own(draft,'text'))next.text=string(draft.text,8000);if(own(draft,'replyId')){if(draft.replyId!==null&&(typeof draft.replyId!=='string'||!/^[a-f0-9]{24}$/.test(draft.replyId)))fail();next.replyId=draft.replyId;}if(own(draft,'updatedAt'))next.updatedAt=integer(draft.updatedAt,0);result[key]=next;}out.drafts=result;}
 return out;
}
function exportLocalState(){return clone({version:1,profiles:summaries(),activeProfileId:local.activeProfileId,legacyFixture:local.legacyFixture,legacyActive:local.legacyActive,uiStates:local.uiStates,timerHistory:local.timerHistory,extras:local.extras,clock:local.clock});}
function importLocalState(value){
 const source=value&&typeof value==='object'?clone(value):{};
 local.profiles={};local.activeProfileId=null;local.legacyFixture=fixtures[source.legacyFixture]?source.legacyFixture:null;local.legacyActive=false;local.uiStates={};local.timerHistory={};local.extras=clone(source.extras||{});local.clock=Number.isSafeInteger(source.clock)?source.clock:Date.UTC(2026,11,4,10,0,0);
 for(const summary of Array.isArray(source.profiles)?source.profiles:[]){
  const fixtureKey=Object.keys(fixtures).find(key=>{const f=fixtures[key];return f.me.account.id===summary.accountId&&f.me.user.id===summary.userId&&f.me.apikey.id===summary.keyId;});
  if(!fixtureKey||typeof summary.id!=='string'||!summary.id||summary.id==='__proto__')continue;
  const record={id:summary.id,fixture:fixtureKey,lastUsedAt:Number.isSafeInteger(summary.lastUsedAt)?summary.lastUsedAt:++local.clock};record.summary=summaryFor(record);local.profiles[record.id]=record;local.clock=Math.max(local.clock,record.lastUsedAt);
  try{if(source.uiStates?.[record.id])local.uiStates[record.id]=sanitizeState(source.uiStates[record.id]);}catch{}
  if(Number.isSafeInteger(source.timerHistory?.[record.id])&&source.timerHistory[record.id]>0)local.timerHistory[record.id]=source.timerHistory[record.id];
 }
 setActive(source.activeProfileId);
 if(!local.activeProfileId&&source.legacyActive===true&&local.legacyFixture){local.legacyActive=true;hasToken=true;}
 window.__fixtureTimerStorage=local.timerHistory;return profileSnapshot();
}
function operationName(command,p){return command==='send'?p.operation:command==='profiles'||command==='uiState'||command==='timerHistory'?command+':'+(p.action||'list'):command;}
function matchRule(rules,operation,profileId){const index=rules.findIndex(rule=>rule.operation===operation&&(!rule.profileId||rule.profileId===profileId));return index<0?null:rules.splice(index,1)[0];}

const epochSeconds=()=>Math.floor(Date.now()/1000);
function activeTimerResponse(){
 if(!timer)return null;
 const task=taskList.find(item=>item.id===timer.task_id);
 if(!task||task.resp_id!==me.user.id||!task.start_stamp){timer=null;return null;}
 return {task_id:task.id,title:task.title,start_stamp:task.start_stamp,
  work_time:task.work_time||0,total_time:(task.work_time||0)+Math.max(0,epochSeconds()-task.start_stamp)};
}
function pauseFixtureTask(task){
 if(task.start_stamp)task.work_time=(task.work_time||0)+Math.max(0,epochSeconds()-task.start_stamp);
 task.start_stamp=null;
 if(timer?.task_id===task.id)timer=null;
}

function listItem(task) {
 const keys=['id','parent_id','parent','subtasks','access','state','title','resp_id','created_by','work_time','start_stamp','delay_at','rotate','projects','cfields','coworkers','closed_at','complete_at','created_at'];
 return Object.fromEntries(keys.filter(key=>task[key]!==undefined).map(key=>[key,task[key]]));
}
function dateBound(value, end) {
 return value && value.length===10 ? value+(end?' 23:59:59':' 00:00:00') : value;
}
const linked=()=>({projects:projects.map(({id,name,color,icon})=>({id,name,color,icon})),stages:projects.flatMap(p=>p.stages.map(s=>({...s,project_id:p.id})))});
const linkedTask=t=>({projects:linked().projects,stages:Object.fromEntries(projects.map(p=>[p.id,p.stages])),subtasks:(t.subtasks||[]).map(id=>taskList.find(t=>t.id===id)).filter(Boolean)});
const response=(data,status=200)=>({status,text:JSON.stringify(data),ms:15});
function execute(p){window.__requests.push({...p,profileId:contextProfileId,accountId:me.account.id});const scope=window.TaskyAPI?.operations?.[p.operation]?.scope;if(scope&&!me.apikey.scopes.includes(scope))return response({error:{code:'forbidden',message:'Недостаточно прав ключа'}},403);if(p.operation==='addComment'&&failCommentWrite){failCommentWrite=false;return response({error:{code:'unavailable',message:'Не удалось отправить комментарий. Попробуйте ещё раз.'}},503);}const u=new URL(p.url),id=p.operation||'getMe',taskId=Number(u.pathname.split('/')[3]),t=taskList.find(t=>t.id===taskId);const body=p.body?.text?JSON.parse(p.body.text):{};
 switch(id){
 case 'getMe':return response(me);case 'getAccount':return response({account:{...me.account,state:1,plan:'pro'},disallow:[]});case 'listUsers':return response({users,groups});case 'listCustomFields':return response({custom_fields:fields});
 case 'listTasks':case 'searchTasks':{
  const search=id==='searchTasks';
  const items=taskList.filter(task=>{
   const state=u.searchParams.getAll('state[]'),resp=u.searchParams.getAll('resp_id[]'),ids=u.searchParams.getAll('id[]'),authors=u.searchParams.getAll('created_by[]'),projectIds=u.searchParams.getAll('projects[]'),query=u.searchParams.get('query');
   if(search)return !query||task.title.toLowerCase().includes(query.toLowerCase())||String(task.id).includes(query);
   if(task.state==='done'&&state.includes('done')&&omittedDoneRows.has(contextProfileId+':'+task.id))return false;
   if(state.length&&!state.includes(task.state)||resp.length&&!resp.includes(String(task.resp_id))||ids.length&&!ids.includes(String(task.id))||authors.length&&!authors.includes(String(task.created_by)))return false;
   if(projectIds.length&&!task.projects?.some(link=>projectIds.includes(String(link.project_id))))return false;
   for(const [filter,field] of [['complete','complete_at'],['created','created_at'],['closed','closed_at']]){
    const from=dateBound(u.searchParams.get(filter+'_from'),false),to=dateBound(u.searchParams.get(filter+'_to'),true);
    if((from||to)&&(!task[field]||from&&task[field]<from||to&&task[field]>to))return false;
   }
   return true;
  });
  if(u.searchParams.get('sort[closed_at]')==='desc')items.sort((a,b)=>String(b.closed_at||'').localeCompare(String(a.closed_at||'')));
  const cursor=u.searchParams.get('cursor'),offset=search?Number(u.searchParams.get('offset')||0):cursor?(Number(cursor.replace('page',''))-1)*2:0;
  const size=search?Math.min(20,Number(u.searchParams.get('limit')||20)):u.searchParams.getAll('id[]').length?Math.min(100,Number(u.searchParams.get('limit')||30)):Math.min(2,Number(u.searchParams.get('limit')||2));
  return response({total:search?items.length:Math.max(0,items.length-offset),tasks:items.slice(offset,offset+size).map(listItem),linked:linked(),next_cursor:!search&&offset+size<items.length?'page'+(Math.floor((offset+size)/2)+1):null});
 }
 case 'getTask':return t?response({task:t,access:3.5,linked:linkedTask(t)}):response({error:{code:'not_found',message:'Не найдено'}},404);
 case 'createTask':case 'createSubtask':{while(taskList.some(task=>task.id===nextTask))nextTask++;const nt={id:nextTask++,title:body.title,body_markdown:body.body||'',state:'open',resp_id:body.resp_id||null,created_by:me.user.id,complete_at:body.complete_at||null,coworkers:body.coworkers||[],projects:(body.projects||[]).map(id=>({project_id:id,stage_id:projects.find(p=>p.id===id)?.stages[0].id})),parent_id:id==='createSubtask'?taskId:body.parent_id,comments:0,subtasks:[],files:{},cfields:body.cfields||{}};taskList.push(nt);if(id==='createSubtask'&&t)t.subtasks.push(nt.id);return response({task:nt},201);}
 case 'updateTask':{const before=t.state;Object.assign(t,body);if(body.body!==undefined)t.body_markdown=body.body;if(body.state&&body.state!==before){t.closed_at=body.state==='done'?new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' '):null;if(body.state==='done')pauseFixtureTask(t);}return response({task:t,changed:Object.keys(body)});}
 case 'deleteTask':taskList=taskList.filter(t=>t.id!==taskId);return response({task_id:taskId,deleted:true});
 case 'getActiveTimer':
  if(failTimerRead){failTimerRead=false;throw Error('Fixture connection unavailable');}
  return response({timer:activeTimerResponse()});
 case 'taskTimer':{
  if(!t)return response({error:{code:'not_found',message:'Не найдено'}},404);
  let changed=true;
  if(body.action==='start'){
   if(t.state!=='open'||t.resp_id!==me.user.id)return response({error:{code:'forbidden',message:'Запустить таймер может ответственный в открытой задаче'}},403);
   if(timer&&timer.task_id!==taskId)return response({error:{code:'timer_conflict',reason:'already_running',task_id:timer.task_id,message:'Таймер уже идёт в другой задаче'}},409);
   changed=!t.start_stamp;
   if(!t.start_stamp)t.start_stamp=epochSeconds();
   timer={task_id:taskId};
  }else if(body.action==='pause'){
   changed=!!t.start_stamp;pauseFixtureTask(t);
  }else if(body.action==='edit'||body.action==='clear'){
   if(t.start_stamp)return response({error:{code:'timer_conflict',message:'Сначала остановите таймер'}},409);
   const value=body.action==='clear'?0:body.work_time;
   changed=t.work_time!==value;t.work_time=value;
  }
  return response({timer:{task_id:taskId,running:!!t.start_stamp,blocked:false,
   work_time:t.work_time||0,start_stamp:t.start_stamp||null,
   total_time:(t.work_time||0)+(t.start_stamp?Math.max(0,epochSeconds()-t.start_stamp):0)},changed});
 }
 case 'listComments':return response({comments,next_before_id:null});case 'addComment':{let text=body.text||p.body?.fields?.find(x=>x.name==='text')?.value||'Вложение';for(const field of p.body?.fields||[]){const f=importedFiles.get(contextProfileId+':'+field.fileId);if(field.name==='files[]'&&f?.complete){const id=uploadedSequence++;const inline=/^image\/(jpeg|png|gif)$/.test(f.mime);const url=inline?'https://cdn.example.test/files/'+id+'.'+(f.name.split('.').pop()||'png'):'https://api.tasky.online/v2/tasks/'+t.id+'/files/'+id;t.files[id]={id,name:f.name,mime:f.mime,size:f.size,...(inline?{url}:{})};text+='\n\n'+(inline?'!':'')+'['+f.name+']('+url+')';}}const comment={id:String(nextComment++).padStart(24,'0'),owner_id:me.user.id,text,created_at:fixtureDate(0,'23:59'),reactions:{}};comments.unshift(comment);t.comments=comments.length;return response({comment},201);}case 'deleteComment':comments=comments.filter(c=>c.id!==u.pathname.split('/').pop());return response({deleted:true});case 'getTaskFeed':return response({events:[...(window.__fixtureActivity?.[taskId]||[]),{id:'66f1c0a2b3e4d5f6a7b8c9d1',type:'resp_changed',owner_id:peerId(),created_at:'2026-12-02 13:15:00',data:{old_val:peerId(),new_val:me.user.id}},{id:'66f1c0a2b3e4d5f6a7b8c9d3',type:'fields_deleted',owner_id:peerId(),created_at:'2026-12-02 13:14:00',data:{}},{id:'66f1c0a2b3e4d5f6a7b8c9d4',type:'timer_pause',owner_id:peerId(),created_at:'2026-12-02 13:13:00',data:{}}],next_before_id:null});
 case 'uploadTaskFile':{const f=importedFiles.get(contextProfileId+':'+p.body?.fields?.find(x=>x.name==='file')?.fileId);const id=f?.complete?uploadedSequence++:9032;t.files[id]=f?.complete?{id,name:f.name,mime:f.mime,size:f.size,cdn_id:1,remote_id:String(514646+id),remote_hash:"fixture-hash-"+id,...(!omitImageUrl&&/^image\//.test(f.mime)?{url:'https://cdn.example.test/files/'+id+'.'+(f.name.split('.').pop()||'png')}:{})}:{id,name:'тест.pdf',mime:'application/pdf',size:17000};return response({file:t.files[id]},201);}case 'downloadTaskFile':return {saved:true};case 'deleteTaskFile':delete t.files[u.pathname.split('/').pop()];return response({deleted:true});
 case 'listProjects':case 'searchProjects':{
  const selected=u.searchParams.get('id'),q=u.searchParams.get('query'),fav=u.searchParams.get('favorite');
  const pp=projects.filter(p=>(!selected||String(p.id)===selected)&&(!q||p.name.toLowerCase().includes(q.toLowerCase()))&&(fav===null||String(p.fav)===fav));
  const offset=u.searchParams.get('cursor')==='projects-page2'?2:0;
  if(selected||id==='searchProjects')return response({total:pp.length,projects:pp,next_cursor:null});
  return response({total:Math.max(0,pp.length-offset),projects:pp.slice(offset,offset+2),next_cursor:!offset&&pp.length>2?'projects-page2':null});
 }
 case 'createProject':{const pr={id:nextProject++,name:body.name,open_tasks:0,fav:body.favorite?1:0,stages:[{id:1300+nextProject,name:'План',sort:0}]};projects.push(pr);return response({project:pr,stages:pr.stages},201);}
 case 'listStageTasks':{const pid=Number(u.pathname.split('/')[3]),sid=Number(u.pathname.split('/')[5]),selectedStates=u.searchParams.getAll('state[]'),items=taskList.filter(t=>t.projects?.some(x=>x.project_id===pid&&x.stage_id===sid)&&(!selectedStates.length||selectedStates.includes(t.state)));return response({tasks:items.map(listItem),total:items.length,linked:linked(),next_cursor:null});}
 case 'moveTaskStage':{const link=t.projects.find(l=>l.project_id===body.project_id);link.stage_id=body.stage_id;return response({task_id:taskId,...body});}
 case 'changeTaskProjects':t.projects=t.projects.filter(x=>!(body.remove||[]).includes(x.project_id));for(const x of body.add||[]){const link=t.projects.find(y=>y.project_id===x.project_id);if(link){if(x.stage_id)link.stage_id=x.stage_id;}else t.projects.push({project_id:x.project_id,stage_id:x.stage_id||projects.find(p=>p.id===x.project_id).stages[0].id});}return response({task_id:taskId,projects:t.projects,linked:linkedTask(t)});
 case 'listNotifications':
  if(window.__fixturePairedComments){
   const cursor='66f1c0a2b3e4d5f6a7b8c9c1',second=u.searchParams.get('before_id')===cursor;
   const evt=(id,type,comment_id,readed=0)=>({id,type,task_id:5513,owner_id:17,readed,
      date:'2026-12-17 09:00:00',title:type.endsWith('mention')?'Упоминание':'Добавлен комментарий',
      data:{comment_id,text:'Текст сообщения'}});
   const events=second?[evt('mention1','task_comment_mention',101),evt('mention2','comment_mention',102,1)]:
      [evt('add1','task_comment_created','101'),evt('other','comment_created',103),evt('add2','comment_created',102)];
   return response({events,linked:linked(),next_before_id:second?null:cursor});
  }
  if(window.__fixtureUnreadPages){
   const cursor='66f1c0a2b3e4d5f6a7b8c9c1';
   const second=u.searchParams.get('before_id')===cursor;
   const ids=second?['page-one','page-two']:['page-one'];
   const events=ids.map(id=>({id,readed:0,type:'task_event',title:id,date:'2026-12-18 08:04:00'}));
   if(!second)events.push(...window.__fixtureExtraNotifications);
   return response({events,linked:linked(),next_before_id:second?null:cursor});
  }
  if(window.__fixturePeriodPages&&u.searchParams.has('created_from')){
   if(u.searchParams.get('limit')!=='30')return response({error:{message:'Допустимый размер страницы — 30'}},422);
   const cursors=[null,'66f1c0a2b3e4d5f6a7b8c9d2','66f1c0a2b3e4d5f6a7b8c9d1'];
   const page=cursors.indexOf(u.searchParams.get('before_id'));
   if(page<0)return response({error:{message:'Неизвестная страница'}},422);
   // The final page overlaps the previous one by one notification.
   const events=Array.from({length:page===2?2:30},(_,i)=>{
    const n=(page===2?59:30*page)+i;
    return {id:(1000-n).toString(16).padStart(24,'0'),title:'Событие '+n,type:'resp_changed',owner_id:n===28?10:n>=29&&n<=32?17:n===33||n===34?10:null,readed:1,task_id:n>=28&&n<=30?5513:n===31?5516:n===32?5513:n===33||n===34?5516:null,date:'2026-12-04 10:00:00'};
   });
   return response({events,linked:linked(),next_before_id:cursors[page+1]||null});
  }
  return response({events:[...(window.__fixtureExtraNotifications||[]),{id:'66f1c0a2b3e4d5f6a7b8c9d2',title:'Вас упомянули в комментарии',type:'task_comment_mention',task_id:taskList[0]?.id,owner_id:peerId(),readed:0,date:'2026-12-04 09:00:00',data:{comment_id:fullFeedCommentId,text:'**Проверьте договор**\n\n[mention=17|Анна Смирнова] — подробности события.\n\nДлинный текст уведомления.'}}],linked:{...linked(),tasks:taskList.map(({id,title})=>({id,title}))},next_before_id:null});case 'getWorktimeReport':{const states=u.searchParams.getAll('state[]'),groups=u.searchParams.getAll('group_id[]'),from=u.searchParams.get('closed_from'),to=u.searchParams.get('closed_to');const rows=users.filter(person=>!groups.length||groups.includes(String(person.group_id))).map(person=>{const tasks=taskList.filter(t=>t.resp_id===person.id&&(!states.length||states.includes(t.state))&&(!from||t.closed_at&&t.closed_at.slice(0,10)>=from.slice(0,10))&&(!to||t.closed_at&&t.closed_at.slice(0,10)<=to.slice(0,10)));return {user_id:person.id,group_id:person.group_id,tasks:tasks.length,work_time:tasks.reduce((sum,t)=>sum+(t.work_time||0),0),task_ids:tasks.map(t=>t.id)};}).filter(r=>r.tasks);return response({users:rows,total:{tasks:rows.reduce((n,r)=>n+r.tasks,0),work_time:rows.reduce((n,r)=>n+r.work_time,0)}});}
 case 'getProjectReport':return response({total:{tasks:12,work_time:43200},users:[{user_id:me.user.id,group_id:me.user.group_id,tasks:8,work_time:28800,task_ids:taskList.filter(task=>task.resp_id===me.user.id).slice(0,2).map(task=>task.id)},{user_id:peerId(),group_id:me.user.group_id,tasks:4,work_time:14400,task_ids:taskList.filter(task=>task.resp_id===peerId()).slice(0,1).map(task=>task.id)}],...(id==='getProjectReport'?{project_id:Number(u.pathname.split('/').pop()),active_tasks:4,tasks:taskList}: {})});
 case 'setUserPhoto':case 'deleteUserPhoto':{const user=users.find(person=>person.id===Number(u.pathname.split('/')[4]));user.photo=id==='setUserPhoto'?'https://example.test/new.png':null;refreshSummaryPhotos(me.account.id,user.id);return response({user:{id:user.id,photo:user.photo}});}
 default:return response({error:{code:'unknown',message:id}},400);
 }}


function handleNative(command,p,capturedProfileId,capturedLegacyFixture=null){
 switch(command){
 case 'interfaceScale':
    if(p.percent!==undefined)window.__interfaceScale=p.percent;
    return {percent:window.__interfaceScale||100};
 case 'boot':return {...profileSnapshot(),appVersion:'9.8.7',historyFrom:'9.8.5',openUpdateHistory:window.__fixtureJustUpdated===true};
 case 'connectionNotice':
  if(p.action==='device')return {os:'Android',version:'15',architecture:'arm64-v8a',model:'Fixture',persistent:true,savedUrl:window.__fixtureEndpoint};
  if(p.action==='clear'){delete window.__fixtureEndpoint;return {cleared:true};}
  if(!p.confirmed||p.url!=='https://example.org/receive?source=app')return {status:0};
  window.__fixtureEndpoint=p.url||window.__fixtureEndpoint;
  (window.__testReports??=[]).push(p.body);return {status:204};
 case 'login':return connectProfile(fixtureTokens[p.token]);
 case 'profiles':{
  const action=p.action||'list';
  if(action==='list')return profileSnapshot();
  if(action==='legacy')return connectLegacy();
  if(action==='removeLegacy'){
   const active=local.legacyActive&&!local.activeProfileId;
   local.legacyFixture=null;local.legacyActive=false;
   if(active)setActive(null);
   return profileSnapshot();
  }
  if(typeof p.id!=='string'||!p.id)throw Error('Не указан сохранённый профиль');
  const record=profileRecord(p.id);if(!record)throw Error('Сохранённый профиль не найден');
  if(action==='reveal'){window.__fixtureRevealedProfile=record.id;return {revealed:true};}
  if(action==='switch'){
   if(failProfileSwitch){const failure=failProfileSwitch;failProfileSwitch=null;return authFailure(failure.message,failure.status);}
   return connectProfile(record.fixture);
  }
  if(action==='remove'){
   delete local.profiles[record.id];delete local.uiStates[record.id];delete local.timerHistory[record.id];delete local.extras[record.id];
   if(local.activeProfileId===record.id)setActive(null);
   return profileSnapshot();
  }
  throw Error('Invalid profiles action');
 }
 case 'logout':setActive(null);return {done:true,...profileSnapshot()};
 case 'send':{
  if(!capturedProfileId&&capturedLegacyFixture&&p.operation==='getMe'){
   if(local.activeProfileId||!local.legacyActive||local.legacyFixture!==capturedLegacyFixture)throw Error('Подключение изменено');
   return connectLegacy();
  }
  const record=profileRecord(capturedProfileId);
  if(!record||revoked.has(record.fixture))return authFailure();
  if(p.operation==='getMe'&&identityChanges.has(record.id)){
   const candidate=identityChanges.get(record.id);identityChanges.delete(record.id);
   const accountId=candidate.accountId??record.summary.accountId,userId=candidate.userId??record.summary.userId;
   if(accountId!==record.summary.accountId||userId!==record.summary.userId){
    window.__requests.push({...p,profileId:record.id,accountId:record.summary.accountId});
    const message='Учётная запись ключа изменилась. Выберите подключение заново.';
    if(local.activeProfileId===record.id){setActive(null);window.taskySessionInvalidated?.(message);}
    throw Error(message);
   }
  }
  return withProfile(record,()=>execute(p));
 }
 case 'avatar':{
  const record=profileRecord(capturedProfileId),fixture=record&&fixtures[record.fixture];
  const user=fixture?.data.users.find(item=>item.id===Number(p.user_id));
  window.__avatarRequests.push({profileId:capturedProfileId,user_id:p.user_id,photo:user?.photo||null});
  const allowed=fixture&&!revoked.has(record.fixture)&&(Number(p.user_id)===fixture.me.user.id||fixture.me.apikey.scopes.includes('account:read'));
  return {data_url:allowed?avatarFor(fixture,p.user_id):null};
 }
 case 'uiState':{
  const record=profileRecord(capturedProfileId);
  if(p.action==='read')return {state:clone(record?local.uiStates[record.id]||{}:{})};
  if(!record)throw Error('Нет активного профиля');
  if(p.action==='write'){const next=sanitizeState(p.state);local.uiStates[record.id]=next;return {saved:true};}
  throw Error('Invalid uiState action');
 }
 case 'timerHistory':{
  const record=profileRecord(capturedProfileId);
  if(p.action==='read')return {task_id:record?local.timerHistory[record.id]??null:null};
  if(!record)throw Error('Нет активного профиля');
  if(p.action==='write'){
   if(!Number.isSafeInteger(p.task_id)||p.task_id<=0)throw Error('Invalid timer history id');
   local.timerHistory[record.id]=p.task_id;return {saved:true};
  }
  if(p.action==='clear'){delete local.timerHistory[record.id];return {saved:true};}
  throw Error('Invalid timer history action');
 }
 case 'previewImage':if(p.resolveImage)return {image_url:p.url||'https://api.tasky.online/v2/tasks/'+p.task_id+'/files/'+p.file_id};return {data_url:"data:image/png;base64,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"};
 case 'takeNotificationInbox':{const show=mockNotificationInbox;mockNotificationInbox=false;return {show};}
 case 'profileConfig':{const record=profileRecord(capturedProfileId);if(!record)throw Error('No active connection');const extra=local.extras[record.id]||(local.extras[record.id]={});if(p.action==='choose')extra.sharedConfig={enabled:true,folder:'OneDrive / Tasky (демо)',file:'mwTaskyAndroid-demo.json'};if(p.action==='disconnect')delete extra.sharedConfig;return clone(extra.sharedConfig||{enabled:false,folder:'',file:'',error:''});}
 case 'desktopSettings':{if(p.action==='write')window.__demoDesktopPrefs={closeToTray:!!p.closeToTray,autoStart:!!p.autoStart,autoCheckUpdates:p.autoCheckUpdates!==false,autoDownloadUpdates:p.autoDownloadUpdates===true,autoInstallUpdates:p.autoInstallUpdates===true};return {trayAvailable:true,storageWarning:'Демонстрационные данные; системные настройки не меняются.',...(window.__demoDesktopPrefs||{closeToTray:true,autoStart:false,autoCheckUpdates:true,autoDownloadUpdates:false,autoInstallUpdates:false})};}
 case 'networkDiagnostics':return {online:true,proxy:'direct',apiStatus:200,lastError:''};
 case 'retryNetwork':return {done:true};
 case 'timerDock':case 'projectIconImport':case 'deviceNotifications':{const record=profileRecord(capturedProfileId);if(!record)throw Error('Нет активного профиля');const extra=local.extras[record.id]||(local.extras[record.id]={});if(command==='timerDock'){if(p.action==='write')extra.collapsed=clone(p.collapsed);return {collapsed:extra.collapsed||null};}if(command==='projectIconImport'){if(p.action==='write')extra.catalogue=clone(p.catalogue);if(p.action==='clear')extra.catalogue={};return {catalogue:extra.catalogue||{}};}if(p.action==='localReads')return {ids:extra.readIds||[]};if(p.action==='markRead'){extra.readIds=[...new Set([...(extra.readIds||[]),...p.ids])];return {ok:true};}if(p.action==='write')extra.settings=clone(p.settings);return {settings:extra.settings||{enabled:false,fast:false,seconds:900,typeVersion:2,types:['comments','mentions','joined','stage','tasks','other']},pending:[],overflow:0,permission:true,fastRunning:!!extra.settings?.fast,lastPoll:''};}
 case 'pick':{if(nextPickedFiles){const batch=nextPickedFiles;nextPickedFiles=null;return batch.map(f=>{const file={id:'picked-'+(++importedSequence),name:f.name,mime:f.mime,size:f.size??32,complete:true};importedFiles.set(capturedProfileId+':'+file.id,file);return {id:file.id,name:file.name,mime:file.mime,size:file.size};});}const selected=[{id:'file-1',name:p.photo?'фото.png':'тест.pdf',mime:p.photo?'image/png':'application/pdf',size:17000}];if(p.multiple)selected.push({id:'file-2',name:'данные.txt',mime:'text/plain',size:12});return selected;}
 case 'updates':{
    if(p.action==='settings')return window.__mockUpdatePrefs||{autoCheckUpdates:true,autoDownloadUpdates:false,autoInstallUpdates:false};
    if(p.action==='configure'){
        window.__mockUpdatePrefs={autoCheckUpdates:p.autoCheckUpdates===true,autoDownloadUpdates:p.autoDownloadUpdates===true,autoInstallUpdates:p.autoInstallUpdates===true};
        return window.__mockUpdatePrefs;
    }
    if(p.action==='releaseDates')return {dates:{'9.8.7':'2026-12-10T12:15:00Z','9.8.6':'2026-12-09T12:20:00Z'},more:false};
    if(p.action==='history')return {markdown:'# mwTasky v9.8.7\n\n- **Новые функции**\n\n# mwTasky v9.8.6\n\n- Исправления'};
    if(p.action==='historySeen'){window.__fixtureJustUpdated=false;return {};}
    if(p.action==='status')return {...mockUpdateState};
    if(p.action==='install'){window.__updateInstalls=(window.__updateInstalls||0)+1;mockUpdateState={...mockUpdateState,phase:'installing'};return {done:true};}
    window.__updateChecks=(window.__updateChecks||0)+1;
    mockUpdateState=window.__updateChecks===1?{phase:'current',version:'9.8.7'}:{phase:'available',version:'9.8.8'};
    return {done:true};
 }
 case 'copy':window.__lastCopiedText=p.text;return {done:true};
 case 'takeTaskLink':{const url=window.__pendingTaskLink||null;window.__pendingTaskLink=null;return {url};}
 case 'openWeb':window.__lastOpenedWeb=p.url;return {done:true};
 case 'linkSettings':window.__linkSettingsOpened=true;return {done:true};
 case 'importFile':{if(p.action==='begin'){const id='import-'+(++importedSequence);importedFiles.set(capturedProfileId+':'+id,{id,name:p.name,mime:p.mime,size:p.size,written:0,complete:false});return {id};}const f=importedFiles.get(capturedProfileId+':'+p.id);if(!f)throw Error('Missing fixture file');if(p.action==='append'){if(f.written!==p.offset)throw Error('Wrong offset');f.written+=atob(p.data).length;if(f.written>f.size)throw Error('Wrong size');return {written:f.written};}if(p.action==='finish'&&f.written===f.size){f.complete=true;return {id:f.id,name:f.name,mime:f.mime,size:f.size};}throw Error('Invalid import');}
 case 'release':for(const id of p.ids||[])importedFiles.delete(capturedProfileId+':'+id);return {done:true};
 default:throw Error('Unknown '+command);
 }
}
let mockNotificationInbox=false;
window.__taskyFixture={
 readIds(){return clone(local.extras[local.activeProfileId]?.readIds||[]);},
 openNotification(){mockNotificationInbox=true;return window.taskyNotificationAvailable?.();},
 profileIds:clone(PROFILE_IDS),
 openLink(url){window.__pendingTaskLink=url;window.taskyLinkAvailable?.();},
 seedProfiles(options={}){importLocalState({});saveProfile('secondary');if(options.includeReadonly)saveProfile('readonly');saveProfile('primary');return profileSnapshot();},
 seedLegacy(options={}){
  const fixture=options.fixture||'primary';if(!fixtures[fixture])throw Error('Unknown legacy fixture');
  local.legacyFixture=fixture;
  if(options.active!==false){setActive(null);local.legacyActive=true;hasToken=true;}
  return profileSnapshot();
 },
 setLegacyRevoked(enabled=true){if(!local.legacyFixture)throw Error('No legacy fixture');enabled?revoked.add(local.legacyFixture):revoked.delete(local.legacyFixture);},
 legacyPending(){return !!local.legacyFixture;},
 changeIdentityOnNextMe(next,profileId=local.activeProfileId){
  if(!profileRecord(profileId)||!next||typeof next!=='object')throw Error('Invalid identity fixture');
  for(const key of ['accountId','userId'])if(next[key]!==undefined&&(!Number.isSafeInteger(next[key])||next[key]<=0))throw Error('Invalid identity fixture');
  identityChanges.set(profileId,{accountId:next.accountId,userId:next.userId});
 },
 activeProfileId(){return local.activeProfileId;},
 profiles(){return summaries();},
 preferences(profileId=local.activeProfileId){return clone(local.uiStates[profileId]||{});},
 exportLocalState,localState:exportLocalState,importLocalState,
 failNextProfileSwitch(status=401){failProfileSwitch={status,message:'Не удалось подключиться к сохранённому аккаунту'};},
 failNextCommentWrite(){failCommentWrite=true;},
 omitImageUrl(value=true){omitImageUrl=!!value;},
 updateState(value){mockUpdateState={...value};},
 nextPick(files){nextPickedFiles=clone(files);},
 setRevoked(profileId,enabled=true){const record=profileRecord(profileId);if(!record)throw Error('Unknown fixture profile');enabled?revoked.add(record.fixture):revoked.delete(record.fixture);},
 delayNext(operation,ms=250,profileId=null){delayRules.push({operation,ms,profileId});},
 holdNext(operation,profileId=null){holdRules.push({operation,profileId});},
 pendingResponses(){return held.length;},
 heldResponses(){return held.map(({id,operation,profileId})=>({id,operation,profileId}));},
 releaseHeld(){const waiting=held.splice(0);for(const item of waiting)item.finish();return waiting.length;},
 remoteStart(id,elapsed=0,profileId=local.activeProfileId){return activeFixture(()=>{
  if(timer){const previous=taskList.find(item=>item.id===timer.task_id);if(previous)pauseFixtureTask(previous);}
  const task=taskList.find(item=>item.id===Number(id));
  if(!task||task.resp_id!==me.user.id||task.state!=='open')throw Error('Invalid remote timer fixture');
  task.start_stamp=epochSeconds()-elapsed;timer={task_id:task.id};
 },profileId);},
 remotePause(profileId=local.activeProfileId){return activeFixture(()=>{if(timer){const task=taskList.find(item=>item.id===timer.task_id);if(task)pauseFixtureTask(task);}},profileId);},
 elapse(seconds,profileId=local.activeProfileId){return activeFixture(()=>{if(timer){const task=taskList.find(item=>item.id===timer.task_id);if(task)task.start_stamp-=seconds;}},profileId);},
 failNextTimerRead(profileId=local.activeProfileId){return activeFixture(()=>{failTimerRead=true;},profileId);},
 omitDoneRow(id,hidden=true,profileId=local.activeProfileId){const key=profileId+':'+Number(id);if(hidden)omittedDoneRows.add(key);else omittedDoneRows.delete(key);},
 upsertUser(user,profileId=local.activeProfileId){return activeFixture(()=>{const existing=users.find(item=>item.id===user.id);if(existing)Object.assign(existing,clone(user));else users.push(clone(user));},profileId);},
 remoteEditTask(id,patch,profileId=local.activeProfileId){return activeFixture(()=>{const t=taskList.find(item=>item.id===Number(id));if(!t)throw Error('Unknown fixture task');Object.assign(t,clone(patch));},profileId);},
 remoteState(id,state,closedAt=null,profileId=local.activeProfileId){return activeFixture(()=>{const t=taskList.find(item=>item.id===Number(id));if(!t)throw Error('Unknown fixture task');t.state=state;t.closed_at=state==='done'?(closedAt||new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' ')):null;if(state==='done')pauseFixtureTask(t);},profileId);},
 setResponsible(id,userId,profileId=local.activeProfileId){return activeFixture(()=>{const task=taskList.find(item=>item.id===Number(id));if(task){if(task.resp_id!==userId)pauseFixtureTask(task);task.resp_id=userId;}},profileId);},
 deleteTask(id,profileId=local.activeProfileId){return activeFixture(()=>{taskList=taskList.filter(item=>item.id!==Number(id));},profileId);},
 history(profileId=local.activeProfileId){return profileRecord(profileId)?local.timerHistory[profileId]??null:null;},
 setHistory(id,profileId=local.activeProfileId){if(!profileRecord(profileId))throw Error('No fixture profile');if(id===null)delete local.timerHistory[profileId];else if(Number.isSafeInteger(id)&&id>0)local.timerHistory[profileId]=id;else throw Error('Invalid history fixture');},
 task(id,profileId=local.activeProfileId){return profileRecord(profileId)?activeFixture(()=>clone(taskList.find(item=>item.id===Number(id))||null),profileId):null;},
 changePhoto(id,profileId=local.activeProfileId){return activeFixture(()=>{const user=users.find(item=>item.id===Number(id));if(user){user.photo='https://example.test/changed-'+id+'.png?v=2';refreshSummaryPhotos(me.account.id,user.id);}},profileId);}
};
// Importing is explicit and independent of the app module's in-memory state.
importLocalState(initialLocalState);
// Compatibility for older CI snippets; new demos use seedProfiles() instead.
if(legacyAuthenticated&&!profileRecord())saveProfile('primary');
window.TaskyNative={call(id,command,payload){
 let p;try{p=JSON.parse(payload);}catch(error){setTimeout(()=>window.taskyReply(id,false,String(error)),0);return;}
 const profileId=local.activeProfileId,legacyFixture=local.legacyActive?local.legacyFixture:null,operation=operationName(command,p);
 window.__nativeRequests.push({id,command,operation,profileId,expectedProfileId:p.expectedProfileId??null,action:p.action||null,...(command==='timerDock'?{collapsed:p.collapsed??null}:{}),...(command==='previewImage'?{thumbnail:!!p.thumbnail,file_id:p.file_id??null,local_file_id:p.local_file_id??null,allowExternal:!!p.allowExternal,url:p.url??null}:{})});
 const sessionBound=['send','avatar','timerHistory','uiState','pick','importFile','release','logout','copy','previewImage','deviceNotifications','projectIconImport','timerDock','profileConfig','connectionNotice'].includes(command);
 const hasExpected=Object.prototype.hasOwnProperty.call(p,'expectedProfileId');
 const bootstrap=command==='send'&&p.method==='GET'&&p.url==='https://api.tasky.online/v2/me';
 const inactiveRead=!profileId&&((['uiState','timerHistory'].includes(command)&&p.action==='read')||['logout','release','copy'].includes(command));
 if(sessionBound&&(hasExpected?p.expectedProfileId!==profileId:!bootstrap&&!inactiveRead)){
  setTimeout(()=>window.taskyReply(id,false,'Подключение изменено'),0);return;
 }
 const finish=()=>{try{window.taskyReply(id,true,handleNative(command,p,profileId,legacyFixture));}catch(error){window.taskyReply(id,false,String(error));}};
 if(matchRule(holdRules,operation,profileId)){held.push({id,operation,profileId,finish});return;}
 const delay=matchRule(delayRules,operation,profileId);
 setTimeout(finish,delay?Math.max(0,Math.min(10000,Number(delay.ms)||0)):15);
}};
})();
