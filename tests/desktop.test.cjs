'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');
const P=require('../desktop/policy.cjs');const F=require('../desktop/feed.cjs');const {Vault,protectedStorage}=require('../desktop/vault.cjs');const N=require('../desktop/network.cjs');const A=N.API;
test('canonical operations and no host injection',()=>{for(const id of ['getMe','listTasks','listNotifications','listUsers'])assert.equal(P.operationFor(A.operations,A.request(id)).origin,'https://api.tasky.online');const req=A.request('getTask',{path:{task_id:55}});assert.equal(P.operationFor(A.operations,req).pathname,'/v2/tasks/55');assert.throws(()=>P.operationFor(A.operations,{...req,url:'https://example.test/v2/tasks/55'}));assert.throws(()=>P.operationFor(A.operations,{...req,method:'DELETE'}));assert.throws(()=>P.operationFor(A.operations,{...req,url:'https://api.tasky.online/v2/tasks/55/files/5'}));assert.throws(()=>P.apiUrl('https://api.tasky.online/v2/tasks/%2f55'));for(const ip of ['127.0.0.1','10.1.1.1','192.168.0.1','169.254.169.254','100.64.0.1','172.31.0.1'])assert.equal(P.publicIPv4(ip),false);assert.equal(P.publicIPv4('8.8.8.8'),true);assert.throws(()=>P.publicUrl('https://localhost/a.png'));assert.throws(()=>P.publicUrl('https://127.1/a.png'));assert.throws(()=>P.publicUrl('https://[::1]/a.png'));assert.equal(P.taskLink('https://example.tasky.online/tasks/393094'),'https://example.tasky.online/tasks/393094');assert.equal(P.taskLink('https://example.tasky.online.evil.test/tasks/393094'),null);});
function identity(id,user){return {account:{id,name:'Workspace '+id,domain:'d'+id},user:{id:user,name:'Employee '+user},apikey:{id:'fixture-key',scopes:['tasks:read','notifications:read','account:read','comments:read']}};}
function fakeStorage(backend='gnome_libsecret'){const key=crypto.randomBytes(32);return {isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>backend,encryptString(text){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),data=Buffer.concat([cipher.update(text),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]);},decryptString(bytes){const decipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString();}};}
test('encrypted profile isolation, restart and fail closed',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-vault-')),file=path.join(dir,'vault.enc'),storage=fakeStorage();try{const v=new Vault(file,storage,'linux');const a=v.accept('fixture-token-a',identity(1,11));v.transaction(()=>{v.get(a).uiState={search:'alpha'};});const b=v.accept('fixture-token-b',identity(2,22));assert.notEqual(a,b);assert.equal(v.get(b).uiState.search,undefined);assert.equal(v.get(a).uiState.search,'alpha');assert.equal(v.snapshot().profiles.some(x=>Object.hasOwn(x,'token')),false);assert.equal(fs.readFileSync(file).includes(Buffer.from('fixture-token-a')),false);const reload=new Vault(file,storage,'linux');assert.equal(reload.active().id,b);reload.accept('fixture-token-a',identity(1,11),a);assert.equal(reload.active().uiState.search,'alpha');assert.throws(()=>reload.accept('fixture-token-a',identity(2,22),a));assert.equal(reload.active().id,a);const before=fs.readFileSync(file);const weak=new Vault(file,fakeStorage('basic_text'),'linux');assert.equal(protectedStorage(fakeStorage('basic_text'),'linux'),false);assert.equal(weak.persistent,false);weak.accept('ephemeral',identity(3,33));assert.deepEqual(fs.readFileSync(file),before);const locked=new Vault(file,fakeStorage(),'linux');assert.equal(locked.persistent,false);locked.accept('other',identity(4,44));assert.deepEqual(fs.readFileSync(file),before);}finally{fs.rmSync(dir,{recursive:true,force:true});}});
const ev=(id,date,owner_id=11,task_id=99,type='task_comment_created',data={text:'note '+id})=>({id,date,owner_id,task_id,type,title:'action '+id,data});
test('notification baseline, ties, active/archive dedupe, enrichment and acknowledge',async()=>{const old=ev('a','2026-12-05 10:00:00'),tie=ev('b','2026-12-05 10:00:00'),next=ev('c','2026-12-05 10:00:01',22,99,'task_comment_created',{comment_id:'66f1c0a2b3e4d5f6a7b8c9d0'});let phase=0;const get=async(op,args)=>{if(op==='listUsers')return {users:[{id:11,name:'One'},{id:22,name:'Two'}]};if(op==='listComments')return {comments:[{id:'66f1c0a2b3e4d5f6a7b8c9d0',text:'full comment'}]};assert.equal(op,'listNotifications');assert.equal(args.query.limit,20);return {events:phase===0?[old]:args.query.category==='active'?[next,tie,old]:[tie,old],linked:{tasks:[{id:99,title:'Task name'}]}};};const feed={};let scan=await F.scanFeed(get,feed);assert.equal(scan.fresh.length,0);F.mergeFeed(feed,scan,[]);phase=1;scan=await F.scanFeed(get,feed);assert.equal(scan.fresh.length,2);const data=await F.enrichFeed(get,identity(1,11),scan,P.settings({enabled:true}));assert.equal(data[1].comment,'full comment');assert.equal(data[1].actor,'Two');assert.equal(data[0].task,'#99 Task name');assert.equal(F.mergeFeed(feed,scan,data),2);assert.equal(F.mergeFeed(feed,scan,data),0);assert.match(P.groupSummary(feed.pending),/full comment/);scan=await F.scanFeed(get,feed);assert.equal(scan.fresh.length,0);P.acknowledge(feed,1);assert.equal(feed.pending.length,1);assert.equal(feed.pending[0].id,'c');P.acknowledge(feed,2);assert.equal(feed.pending.length,0);});
test('image size and version policy',()=>{const {iconPng}=require('../desktop/icon.cjs');for(const size of [16,24,32,48,64,128,256,512,1024])assert.deepEqual(N.boundedImage(iconPng(size)),{w:size,h:size});assert.throws(()=>N.boundedImage(Buffer.from('<svg></svg>')));const huge=iconPng(32);huge.writeUInt32BE(50000,16);assert.throws(()=>N.boundedImage(huge));assert.equal(P.newer('v0.6.1','0.6.0'),true);assert.equal(P.newer('v0.6.0','0.6.0'),false);assert.equal(P.newer('v0.7.0-beta.1','0.6.0'),false);});

test('unread-only delivery skips read events and checks deferred items again',async()=>{
    const deferred={...ev('queued','2026-12-05 10:00:00'),seq:2,readed:1};
    const stillUnread={...ev('waiting','2026-12-05 10:00:01'),seq:3,readed:0};
    const fresh={...ev('new','2026-12-05 10:00:03'),readed:0};
    const alreadyRead={...ev('read','2026-12-05 10:00:04'),readed:1};
    const feed={baseline:true,watermark:'2026-12-05 10:00:02',sequence:3,alertedSequence:1,pending:[deferred,stillUnread]};
    const get=async(op,{query}={})=>{
        if(op==='listUsers')return {users:[]};
        assert.equal(op,'listNotifications');
        assert.equal(query.created_from,deferred.date);
        return {events:query.category==='active'?[alreadyRead,fresh,stillUnread]:[deferred]};
    };
    const scan=await F.scanFeed(get,feed,F.unannouncedEvents(feed));
    const me=identity(1,11);
    const unrestricted=await F.enrichFeed(get,me,scan,P.settings());
    assert.deepEqual(unrestricted.map(event=>event.id),['new','read']);
    const unread=await F.enrichFeed(get,me,scan,P.settings({unreadOnly:true}));
    F.discardReadPending(feed,scan);
    F.mergeFeed(feed,scan,unread);
    assert.deepEqual(F.unannouncedEvents(feed).map(event=>event.id),['waiting','new']);
    assert.equal(feed.watermark,alreadyRead.date);
});

test('unified transport: credentials only on canonical first hop, server-provided media uses OS route',async()=>{
    const calls=[];let guards=0;
    const request=async(url,headers)=>{calls.push({url:url.href,headers});return calls.length===1?{status:302,headers:{get:k=>k==='location'?'https://cdn.example.test/p.png':null},body:null}:{status:200,headers:{get:()=>null},body:null};};
    await N.publicResponse('https://api.tasky.online/v2/tasks/5513/files/9033',{firstAuthenticated:true,headers:{'X-Api-Key':'fixture-token'},request,guard:async()=>{guards++;}});
    assert.equal(guards,0);assert.equal(calls[0].headers['X-Api-Key'],'fixture-token');assert.equal(calls[1].headers['X-Api-Key'],undefined);
    await assert.rejects(N.publicResponse('https://cdn.example.test/p.png',{onlyTasky:true,request}),/External preview requires user action/);
    await assert.rejects(N.publicResponse('https://cdn.example.test/p.png',{trustedSource:true,request:async()=>({status:302,headers:{get:()=> 'https://127.0.0.1/p.png'},body:null})}),/Private host rejected/);
    assert.throws(()=>N.mediaHeaders(new URL('https://media.tasky.online/a.png'),0,true,{'X-Api-Key':'fixture-token'}),/Invalid authenticated/);
});
test('direct DNS accepts routed synthetic and global IPv6 addresses without manual settings, proxies resolve remotely',async()=>{
    const url=new URL('https://cdn.example.test/p.png');const resolveProxy=async()=> 'DIRECT';
    for(const address of ['198.18.12.34','198.19.1.2','2606:4700::1111','8.8.8.8'])await N.guardExternal(url,{resolveProxy,resolveHost:async()=>({endpoints:[{address}]})});
    for(const address of ['127.0.0.1','10.1.1.1','192.168.0.1','169.254.169.254','100.64.0.1','::1','fe80::1','fd00::1'])await assert.rejects(N.guardExternal(url,{resolveProxy,resolveHost:async()=>({endpoints:[{address}]})}),/Проверьте настройки сети/);
    await N.guardExternal(url,{resolveProxy:async()=> 'PROXY 127.0.0.1:7890',resolveHost:async()=>{throw Error('must not resolve locally');}});
    assert.throws(()=>P.publicUrl('https://198.18.12.34/p.png'));assert.throws(()=>P.publicUrl('https://[::1]/p.png'));assert.doesNotThrow(()=>P.publicUrl('https://[2606:4700::1111]/p.png'));
});
test('update handoff: manual, opted-in background and unstarted cold launch',()=>{
    const U=require('../desktop/updater.cjs');
    assert.equal(U.installOnDownload(true,false),true);
    assert.equal(U.installOnDownload(false,true),true);
    assert.equal(U.installOnDownload(false,false),false);
    assert.equal(U.installOnStartup(true,false),true);
    assert.equal(U.installOnStartup(true,undefined),true); // previous ready.json
    assert.equal(U.installOnStartup(true,true),false); // cancelled/already started
    assert.equal(U.installOnStartup(false,false),false);
});

test('desktop updates validate release asset, size, digest and redirect hosts',async()=>{
    const U=require('../desktop/updater.cjs'),{Readable}=require('node:stream');const bytes=Buffer.from('fixture installer'),digest=crypto.createHash('sha256').update(bytes).digest('hex'),tag='v0.7.0',name='mwTasky-Windows-x64.exe',url='https://github.com/mwar-ru/mwTasky/releases/download/'+tag+'/'+name;
    const data={tag_name:tag,draft:false,prerelease:false,assets:[{name,state:'uploaded',size:bytes.length,digest:'sha256:'+digest,browser_download_url:url}]};
    const info=U.releaseInfo(data,'0.6.3','win32',false);assert.equal(info.newer,true);assert.equal(info.asset.digest,digest);assert.equal(U.releaseInfo({...data,assets:[{...data.assets[0],digest:null}]},'0.6.3','win32',false).asset,null);assert.throws(()=>U.releaseInfo({...data,prerelease:true},'0.6.3','win32',false));assert.throws(()=>U.releaseUrl('https://evil.example.test/a.exe'));
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-update-'));try{const request=async()=>({status:200,headers:{get:()=>null},body:Readable.from([bytes])});const phases=[];const file=await U.download(info.asset,dir,{request,onProgress:p=>phases.push(p),onVerify:()=>phases.push("verify")});assert.deepEqual(phases,[100,"verify"]);assert.equal(await U.cachedFile(info.asset,dir),file);assert.equal(await U.verify(file,info.asset),true);fs.writeFileSync(file,Buffer.alloc(bytes.length));assert.equal(await U.cachedFile(info.asset,dir),null);await assert.rejects(U.verify(file,info.asset),/SHA-256/);await assert.rejects(U.download(info.asset,dir,{request:async()=>({status:200,headers:{get:()=>null},body:Readable.from([Buffer.alloc(bytes.length)])})}),/SHA-256/);await assert.rejects(U.download(info.asset,dir,{request:async()=>({status:302,headers:{get:()=> 'https://evil.example.test/a.exe'},body:null})}),/release host/);
    const imageName='mwTasky-Linux-x64.AppImage';
    const imageInfo=U.releaseInfo({...data,assets:[{...data.assets[0],name:imageName,browser_download_url:'https://github.com/mwar-ru/mwTasky/releases/download/'+tag+'/'+imageName}]},'0.6.3','linux',true);
    assert.equal(imageInfo.canInstall,true);assert.ok(imageInfo.asset);
    const image=path.join(dir,'test.AppImage');fs.writeFileSync(image,'old',{mode:0o700});
    const imageFile=await U.download(imageInfo.asset,dir,{request});
    fs.writeFileSync(imageFile,Buffer.alloc(bytes.length));
    await assert.rejects(U.replaceAppImage(image,imageFile,imageInfo.asset),/SHA-256/);
    assert.equal(fs.readFileSync(image,'utf8'),'old');
    fs.writeFileSync(imageFile,bytes);
    await U.replaceAppImage(image,imageFile,imageInfo.asset);assert.deepEqual(fs.readFileSync(image),bytes);
    if(process.platform!=='win32')assert.equal(fs.statSync(image).mode&0o777,0o700);
    assert.equal(fs.readdirSync(dir).some(n=>n.endsWith('.part')),false);
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('transfer rate uses a monotonic rolling window and bounded updates',()=>{
    const {TransferMeter}=require('../desktop/updater.cjs');const m=new TransferMeter(10000,0);
    assert.equal(m.sample(100,100,100),null);
    assert.deepEqual(m.sample(1000,1000,2000),{receivedBytes:1000,totalBytes:10000,bytesPerSecond:1000,lastDataAt:2000});
    assert.equal(m.sample(2000,2000,3000).bytesPerSecond,1000);
    assert.equal(m.sample(4000,6000,7000).bytesPerSecond,600);
    assert.equal(m.sample(10000,6100,7100).receivedBytes,10000);
});

test('canonical channel uses only mwTasky release names',async()=>{
    const U=require('../desktop/updater.cjs'),{Readable}=require('node:stream');
    const tag='v0.7.0',digest='a'.repeat(64),name='mwTasky-Windows-x64.exe';
    const asset={name,state:'uploaded',size:123,digest:'sha256:'+digest,browser_download_url:'https://github.com/mwar-ru/mwTasky/releases/download/'+tag+'/'+name};
    const data={tag_name:tag,assets:[asset]};
    assert.equal(U.releaseInfo(data,'0.6.24','win32',false).asset.name,name);
    assert.equal(U.releaseInfo({...data,assets:[{...asset,browser_download_url:asset.browser_download_url.replace('/mwar-ru/','/other/')} ]},'0.6.24','win32',false).asset,null);
    const urls=[];const result=await U.getRelease('0.6.25','win32',false,{request:async url=>{urls.push(url.href);return {status:200,body:Readable.from([Buffer.from(JSON.stringify(data))])};}});
    const direct='https://github.com/mwar-ru/mwTasky/releases/latest/download/release.json';
    const api='https://api.github.com/repos/mwar-ru/mwTasky/releases/latest';
    assert.deepEqual(urls,[direct]);assert.equal(result.asset.name,name);
    const fallback=[];
    const legacy=await U.getRelease('0.6.25','win32',false,{request:async url=>{
        fallback.push(url.href);
        return url.href===direct?{status:404,body:null}:{status:200,body:Readable.from([Buffer.from(JSON.stringify(data))])};
    }});
    assert.deepEqual(fallback,[direct,api]);assert.deepEqual(legacy.asset,result.asset);
    const hops=[];
    const redirected=await U.getRelease('0.6.25','win32',false,{request:async url=>{
        hops.push(url.href);
        if(hops.length===1)return {status:302,body:null,headers:{get:()=>'/mwar-ru/mwTasky/releases/download/'+tag+'/release.json'}};
        if(hops.length===2)return {status:302,body:null,headers:{get:()=>'https://release-assets.githubusercontent.com/abc'}};
        return {status:200,body:Readable.from([Buffer.from(JSON.stringify(data))])};
    }});
    assert.equal(hops.length,3);assert.ok(!hops.includes(api));assert.deepEqual(redirected.asset,result.asset);
    assert.equal(U.releaseInfo({...data,assets:[{...asset,name:'mwTaskyAndroid-Windows-x64.exe',browser_download_url:asset.browser_download_url.replace('mwTasky-Windows','mwTaskyAndroid-Windows')}]},'0.6.25','win32',false).asset,null);
    const missing=[];await assert.rejects(U.getRelease('0.6.25','win32',false,{request:async url=>{missing.push(url.href);return {status:404,body:null};}}),/HTTP 404/);assert.deepEqual(missing,[direct,api]);
    await assert.rejects(U.getRelease('0.6.24','win32',false,{request:async()=>({status:302,headers:{get:()=> 'https://api.github.com/repos/other/mwTasky/releases/latest'},body:null})}),/Invalid release API redirect/);
});

test('notification schedule: local weekday, overnight, anchored cycles and delayed delivery',()=>{
    const S=require('../desktop/schedule.cjs');const at=(y,m,d,h=12,min=0)=>new Date(y,m-1,d,h,min);
    const week={mode:'week',days:[1,2,3,4,5],start:480,end:900};
    assert.equal(S.allowed(week,at(2026,12,7,7,59)),false);
    assert.equal(S.allowed(week,at(2026,12,7,8)),true);
    assert.equal(S.allowed(week,at(2026,12,7,14,59)),true);
    assert.equal(S.allowed(week,at(2026,12,7,15)),false);
    assert.equal(S.allowed(week,at(2026,12,6,10)),false);
    const night={...week,start:1320,end:360,days:[5]};
    assert.equal(S.allowed(night,at(2026,12,11,22)),true);
    assert.equal(S.allowed(night,at(2026,12,12,5,59)),true);
    assert.equal(S.allowed(night,at(2026,12,12,6)),false);
    const cycle={...week,mode:'cycle',work:2,rest:3,anchor:'2026-12-03'};
    for(const [d,expected] of [[2,false],[3,true],[4,true],[5,false],[6,false],[7,false],[8,true],[9,true],[10,false]])assert.equal(S.allowed(cycle,at(2026,12,d,12)),expected,'day '+d);
    const two={...cycle,rest:2};assert.equal(S.allowed(two,at(2026,12,7,12)),true);
    assert.equal(S.allowed({...two,start:480,end:480},at(2026,12,7,0)),true);
    assert.equal(S.allowed({mode:'always'},at(2026,12,6,2)),true);
    assert.deepEqual(P.settings({schedule:cycle}).schedule,S.normalize(cycle));
    // Pending events created while outside working hours are not considered delivered.
    const pending={sequence:5,alertedSequence:3,pending:[{seq:4},{seq:5}]};
    assert.equal(S.hasUnannounced(pending),true);assert.equal(S.hasUnannounced({...pending,alertedSequence:5}),false);
    assert.equal(S.hasUnannounced({sequence:5,pending:[{seq:5}]}),false); // migration: no replay
    assert.equal(S.hasUnannounced({sequence:5,alertedSequence:3,pending:[],overflowThrough:5}),true);
    assert.equal(S.hasUnannounced({...pending,pending:[]}),false);
});


test('notification validation fallback preserves cursor and returns task title',async()=>{
 const old=ev('a','2026-12-05 10:00:00'),next=ev('b','2026-12-05 10:01:00');let rejected=0;
 const get=async(op,args)=>{if(op==='getTask')return {task:{id:99,title:'Resolved name'}};if(op==='listUsers')return {users:[]};assert.equal(op,'listNotifications');assert.equal(args.query.limit,20);if(args.query.created_from){rejected++;const e=Error('validation');e.status=422;throw e;}return {events:[next,old],linked:{tasks:[]}};};
 const prev={baseline:true,watermark:old.date,atWatermark:[old.id]};const scan=await F.scanFeed(get,prev);assert.equal(rejected,2);assert.equal(scan.fresh.length,1);const events=await F.enrichFeed(get,identity(1,11),scan,P.settings({enabled:true}));assert.equal(events[0].task,'#99 Resolved name');assert.equal(prev.watermark,old.date);
});
test('external profile config merges settings only and leaves device data and key local',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-shared-'));try{
 const token='tasky_ab12cd_fixture_secret_1234567890',a={accountId:7,userId:8,keyId:'key-9',accountName:'Workspace',userName:'User',token,uiState:{recentDoneHours:36,drafts:{99:{text:'private draft'}}},feed:{settings:{enabled:true,seconds:60},pending:[{id:'secret event'}]},extras:{collapsed:{hidden:true}},sharedConfig:{folder:dir}};
 C.sync(a);const file=path.join(dir,C.fileName(a)),raw=fs.readFileSync(file,'utf8');assert.ok(!raw.includes(token)&&!raw.includes('private draft')&&!raw.includes('secret event'));assert.equal(JSON.parse(raw).profile.keyPrefix,'ab12cd…');
 const b={...structuredClone(a),uiState:{},feed:{settings:{enabled:false},pending:[]},sharedConfig:{folder:dir}};assert.equal(C.sync(b).changed,true);assert.equal(b.uiState.recentDoneHours,36);assert.equal(b.feed.settings.enabled,true);
 a.uiState.autoImagePreviews=false;C.sync(a);b.feed.settings.seconds=120;C.sync(b);C.sync(a);assert.equal(a.feed.settings.seconds,120);assert.equal(b.uiState.autoImagePreviews,false);assert.equal(a.uiState.drafts['99'].text,'private draft');assert.equal(a.feed.pending[0].id,'secret event');
 const changed=C.mergeUI(a.uiState,{recentDoneHours:36},{recentDoneHours:72});assert.equal(changed.recentDoneHours,72);assert.equal(changed.autoImagePreviews,false);
 const appearance={mode:'dark',first:'#9d174d',second:'#84cc16',gradient:true,intensity:73,cardSpread:60,noise:true,noiseIntensity:80,pattern:'grid',patternElements:true};a.uiState=C.mergeUI(a.uiState,a.uiState,{...a.uiState,appearance});assert.deepEqual(a.uiState.appearance,appearance);C.sync(a);C.sync(b);assert.deepEqual(b.uiState.appearance,appearance);assert.deepEqual(a.uiState.appearance,appearance);assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).settings.ui.appearance,appearance);
 fs.writeFileSync(file,'bad');assert.throws(()=>C.sync(a));assert.equal(fs.readFileSync(file,'utf8'),'bad');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('old shared config imports last and named filters without freezing relative windows',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-filter-'));
 try{
    const a={accountId:7,userId:8,keyId:'preset',token:'tasky_fake_filter_test',uiState:{},feed:{settings:{}},sharedConfig:{folder:dir}};
    C.sync(a);
    const file=path.join(dir,C.fileName(a)),legacy=JSON.parse(fs.readFileSync(file,'utf8'));
    delete legacy.settings.ui.filterShelf;
    fs.writeFileSync(file,JSON.stringify(legacy));
    const filter={category:'active',created_period:'week',task_created_from:'2026-03-01 10:00'};
    a.uiState.filterShelf={notifications:{last:filter,saved:[{name:'Week',filter}]}};
    C.sync(a);
    const b={...structuredClone(a),uiState:{},sharedConfig:{folder:dir}};
    C.sync(b);
    assert.deepEqual(b.uiState.filterShelf,a.uiState.filterShelf);
    assert.equal(b.uiState.filterShelf.notifications.last.created_period,'week');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('shared config key hint migrates without changing identity or settings',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-key-hint-'));try{
 const p={accountId:7,userId:18,keyId:'hint-fixture',accountName:'Workspace',userName:'User',token:'tasky_x7y8z9_more_fixture_secret',uiState:{recentDoneHours:36},feed:{},sharedConfig:{folder:dir}};
 C.sync(p);const file=path.join(dir,C.fileName(p)),old=JSON.parse(fs.readFileSync(file,'utf8'));old.profile.keyPrefix='task…';fs.writeFileSync(file,JSON.stringify(old));
 assert.equal(C.sync(p).changed,false);const next=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(next.profile.keyPrefix,'x7y8z9…');assert.deepEqual(next.identity,old.identity);assert.deepEqual(next.settings,old.settings);assert.equal(C.fileName(p),path.basename(file));assert.ok(!fs.readFileSync(file,'utf8').includes(p.token));
 const short={...p,keyId:'short-key',token:'tasky_x7',sharedConfig:{folder:dir}};C.sync(short);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,C.fileName(short)),'utf8')).profile.keyPrefix,'(hidden)');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('legacy shared config receives the already saved appearance before reading it back',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-shared-migration-'));try{
 const appearance={mode:'dark',first:'#173c75',second:'#bf5c91',gradient:true,intensity:67,cardSpread:60,noise:true,noiseIntensity:43,pattern:'illustrations',patternElements:true};
 const a={accountId:7,userId:18,keyId:'migration-fixture',accountName:'Workspace',userName:'User',token:'migration-secret-long-token',uiState:{recentDoneHours:36,appearance,drafts:{99:{text:'private draft'}}},feed:{settings:{enabled:true,seconds:60}},sharedConfig:{folder:dir}};
 // Simulate the precise old schema and old saved merge base. The previous
 // release exported all other UI settings but never exported appearance.
 C.sync(a);const file=path.join(dir,C.fileName(a)),legacy=JSON.parse(fs.readFileSync(file,'utf8'));
 legacy.schema=1;delete legacy.settings.ui.appearance;delete legacy.settings.ui.feedDisplay;delete legacy.settings.ui.userPresets;delete a.sharedConfig.base.ui.appearance;delete a.sharedConfig.base.ui.feedDisplay;delete a.sharedConfig.base.ui.userPresets;
 legacy.settings.ui.recentDoneHours=48;fs.writeFileSync(file,JSON.stringify(legacy));
 // A previously linked PC with an unsynchronized local theme and a stale
 // legacy base. Even changed legacy sections must not overwrite the file on
 // the first migration sync. Its unsynchronized private drafts stay local.
 const late={...structuredClone(a),uiState:{recentDoneHours:99,appearance:{...appearance,first:'#ff0000',pattern:'dots'},drafts:{77:{text:'other draft'}}},feed:{settings:{enabled:false,seconds:120}}};
 a.uiState.recentDoneHours=72; // local legacy edit: existing remote section wins

 C.sync(a);const migrated=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.equal(migrated.schema,6);assert.deepEqual(migrated.settings.ui.appearance,appearance);assert.deepEqual(a.uiState.appearance,appearance);assert.equal(a.uiState.recentDoneHours,48);assert.equal(a.uiState.drafts['99'].text,'private draft');
 assert.deepEqual(a.sharedConfig.base.ui.appearance,appearance);const bytes=fs.readFileSync(file,'utf8');C.sync(a);assert.equal(fs.readFileSync(file,'utf8'),bytes);
 C.sync(late);assert.deepEqual(late.uiState.appearance,appearance);assert.equal(late.uiState.recentDoneHours,48);assert.equal(late.feed.settings.enabled,true);assert.equal(late.uiState.drafts['77'].text,'other draft');assert.equal(fs.readFileSync(file,'utf8'),bytes);
 // The later device can now make real changes and both devices converge.
 late.uiState.appearance={...appearance,second:'#223344'};C.sync(late);C.sync(a);assert.equal(a.uiState.appearance.second,'#223344');
 // Changes must be exported on the very next save, and imported on another PC.
 a.uiState.appearance={...appearance,noiseIntensity:0,noise:false,patternElements:false};C.sync(a);
 assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).settings.ui.appearance,a.uiState.appearance);
 const b={...structuredClone(a),uiState:{},sharedConfig:{folder:dir}};C.sync(b);assert.deepEqual(b.uiState.appearance,a.uiState.appearance);
 // Stale renderers saving a different section cannot undo a remote palette.
 const readBase=structuredClone(b.uiState);a.uiState.appearance={...appearance,first:'#123abc'};C.sync(a);C.sync(b);
 b.uiState=C.mergeUI(b.uiState,readBase,{...readBase,recentDoneHours:60});C.sync(b);assert.equal(b.uiState.appearance.first,'#123abc');assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).settings.ui.recentDoneHours,60);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Windows installer receives silent upgrade and restart arguments',async()=>{
 const U=require('../desktop/updater.cjs'),{EventEmitter}=require('node:events');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-silent-'));try{const file=path.join(dir,'update.exe'),bytes=Buffer.from('fixture'),asset={size:bytes.length,digest:crypto.createHash('sha256').update(bytes).digest('hex')};fs.writeFileSync(file,bytes);let launched=false;await U.launchWindowsUpdate(file,asset,{spawn:(f,args,opts)=>{assert.equal(f,file);assert.deepEqual(args,['--updated','/S','--force-run']);assert.equal(opts.shell,false);assert.equal(opts.detached,true);const c=new EventEmitter();c.unref=()=>{launched=true;};queueMicrotask(()=>c.emit('spawn'));return c;}});assert.equal(launched,true);fs.writeFileSync(file,'invalid');await assert.rejects(U.launchWindowsUpdate(file,asset,{spawn:()=>{throw Error('must not launch');}}));}finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('timer notice: verified active run, pause/resume, dismissal and profile isolation',async()=>{
    const T=require('../desktop/timer-notice.cjs');let now=1765100000000,scope={id:'a',epoch:1,token:'fixture',userId:10,scopes:['tasks:read','tasks:write']},stored=null,active=null,task={id:5513,title:'Fixture',resp_id:10,state:'open',work_time:120,start_stamp:null},mutations=[],renders=[];
    const response=data=>({status:200,text:JSON.stringify(data)});
    const controller=new T.TimerNoticeController({scope:()=>scope,clock:()=>now,read:()=>stored,save:(_,state)=>{stored=state;},render:(_,state)=>renders.push(state),changed:()=>{},request:async(s,op,args)=>{
        assert.equal(s.id,scope.id);
        if(op==='getActiveTimer')return response({timer:active});
        if(op==='getTask')return response({task});
        assert.equal(op,'taskTimer');assert.equal(args.path.task_id,5513);mutations.push(args.body.action);
        if(args.body.action==='pause'){active=null;task={...task,start_stamp:null,work_time:150};return response({timer:{task_id:5513,running:false,work_time:150,total_time:150,start_stamp:null}});}
        now+=1000;task={...task,start_stamp:Math.floor(now/1000)};active={task_id:5513,title:'Fixture',work_time:task.work_time,start_stamp:task.start_stamp,total_time:task.work_time};return response({timer:{...active,running:true}});
    }});
    await controller.refresh(true);assert.equal(stored,null); // no notification just because a task exists
    task.start_stamp=Math.floor(now/1000)-30;active={task_id:5513,title:'Fixture',work_time:120,start_stamp:task.start_stamp,total_time:150};
    await controller.refresh(true);const first=stored;assert.equal(controller.elapsed(),150);now+=4000;assert.equal(controller.elapsed(),154);
    await controller.dismiss(scope,first);assert.deepEqual(stored,first); // ongoing dismissal is not a pause
    assert.equal(await controller.action(scope,first,'pause'),true);const paused=stored;assert.equal(paused.stamp,0);assert.equal(paused.work,150);
    assert.equal(await controller.action(scope,first,'pause'),false);assert.equal(await controller.action(scope,paused,'start'),true);assert.ok(stored.stamp>0);assert.notEqual(stored.run,first.run);
    const second=stored;active={task_id:999,title:'Other',work_time:0,start_stamp:Math.floor(now/1000),total_time:0};assert.equal(await controller.action(scope,second,'pause'),false);assert.deepEqual(mutations,['pause','start']);
    active=null;task.start_stamp=null;await controller.refresh(true);const stopped=stored;assert.equal(stopped.stamp,0);await controller.dismiss(scope,paused);assert.deepEqual(stored,stopped); // stale paused notice cannot dismiss a new run
    await controller.dismiss(scope,stopped);assert.equal(stored,null);await controller.refresh(true);assert.equal(stored,null);
    active={task_id:5513,title:'Fixture',work_time:150,start_stamp:Math.floor(now/1000)+1,total_time:150};task.start_stamp=active.start_stamp;await controller.refresh(true);const running=stored;const staleScope=scope;scope={...scope,id:'b',epoch:2,token:'other'};controller.reset();assert.equal(await controller.action(staleScope,running,'pause'),false);assert.equal(controller.visible,null);
    assert.throws(()=>T.activeState({}));assert.equal(T.pausedState(first,{task:{...task,state:'done'}},10),null);assert.equal(T.pausedState(first,{task:{...task,resp_id:11}},10),null);
    assert.equal(T.canAct('start',paused,{id:999,stamp:1}),false);assert.ok(renders.length>4);
});

test('schema 2 feed-mode migration preserves existing settings and keeps description drafts private',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-feed-migration-'));try{
 const a={accountId:7,userId:18,keyId:'feed-fixture',token:'tasky_feed_fixture_long_token',uiState:{feedDisplay:'full',descriptionDrafts:{99:{text:'private-description',base:'1:123:456',updatedAt:1}}},sharedConfig:{folder:dir}};
 C.sync(a);const file=path.join(dir,C.fileName(a)),legacy=JSON.parse(fs.readFileSync(file,'utf8'));legacy.schema=2;delete legacy.settings.ui.railFeedDisplay;delete legacy.settings.ui.feedDisplay;delete legacy.settings.ui.userPresets;delete a.sharedConfig.base.ui.feedDisplay;delete a.sharedConfig.base.ui.userPresets;fs.writeFileSync(file,JSON.stringify(legacy));
 C.sync(a);const migrated=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(migrated.schema,6);assert.equal(migrated.settings.ui.feedDisplay,'full');assert.ok(!JSON.stringify(migrated).includes('private-description'));
 const b={...structuredClone(a),uiState:{feedDisplay:'compact'},sharedConfig:{folder:dir}};C.sync(b);assert.equal(b.uiState.feedDisplay,'full');b.uiState.feedDisplay='compact';C.sync(b);C.sync(a);assert.equal(a.uiState.feedDisplay,'compact');assert.equal(a.uiState.descriptionDrafts['99'].text,'private-description');
 assert.equal(a.uiState.railFeedDisplay,'compact');
 b.uiState.railFeedDisplay='full';C.sync(b);C.sync(a);
 assert.equal(a.uiState.feedDisplay,'compact');assert.equal(a.uiState.railFeedDisplay,'full');
 a.uiState.railNotifications={category:'archive',readed:1,created_period:'threeMonths'};
 a.uiState.sharedFeeds=true;C.sync(a);C.sync(b);
 assert.equal(b.uiState.sharedFeeds,true);
 a.uiState.searchAliases='Авито = АВТ\nЧаттер = Chat';C.sync(a);C.sync(b);
 assert.equal(b.uiState.searchAliases,a.uiState.searchAliases);
 b.uiState.searchAliases='';C.sync(b);C.sync(a);
 assert.equal(a.uiState.searchAliases,'');
 const field='65a1f0c2e4b0a1b2c3d4e5f7';
 b.uiState.taskDisplay={author:true,events:false,assignee:false,custom:[field,field,'invalid']};
 C.sync(b);C.sync(a);
 assert.equal(a.uiState.taskDisplay.author,true);
 assert.equal(a.uiState.taskDisplay.assignee,false);
 assert.equal(a.uiState.taskDisplay.events,false);
 assert.deepEqual(a.uiState.taskDisplay.custom,[field]);
 assert.equal(a.uiState.taskDisplay.activity,true);
 assert.equal(b.uiState.notifications.category,'active');
 assert.deepEqual(b.uiState.railNotifications,a.uiState.railNotifications);
 b.uiState.sharedFeeds=false;C.sync(b);C.sync(a);
 assert.equal(a.uiState.sharedFeeds,false);assert.equal(a.uiState.railNotifications.category,'archive');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});


test('schema 3 migration synchronizes custom user presets without private directory data',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-user-presets-'));try{
 const presets=[{name:'Релиз',userIds:[17,22]}];
 const a={accountId:7,userId:18,keyId:'preset-fixture',token:'tasky_preset_fixture_long_token',uiState:{feedDisplay:'full',userPresets:presets},sharedConfig:{folder:dir}};
 C.sync(a);const file=path.join(dir,C.fileName(a)),legacy=JSON.parse(fs.readFileSync(file,'utf8'));legacy.schema=3;delete legacy.settings.ui.userPresets;delete a.sharedConfig.base.ui.userPresets;fs.writeFileSync(file,JSON.stringify(legacy));
 C.sync(a);const migrated=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(migrated.schema,6);assert.deepEqual(migrated.settings.ui.userPresets,presets);assert.equal(migrated.settings.ui.feedDisplay,'full');
 const b={...structuredClone(a),uiState:{userPresets:[{name:'Stale',userIds:[7]}]},sharedConfig:{folder:dir}};C.sync(b);assert.deepEqual(b.uiState.userPresets,presets);
 const before=structuredClone(a.uiState);b.uiState.userPresets=[{name:'Поддержка',userIds:[19],email:'private@example.test'},{name:'Мой отдел',userIds:[18]}];C.sync(b);C.sync(a);
 assert.deepEqual(a.uiState.userPresets,[{name:'Поддержка',userIds:[19]}]);assert.ok(!fs.readFileSync(file,'utf8').includes('private@example.test'));
 a.uiState=C.mergeUI(a.uiState,before,{...before,recentDoneHours:60});C.sync(a);assert.equal(a.uiState.userPresets[0].name,'Поддержка');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('AI provider settings export only public fields and keep the built-in prompt implicit',()=>{
 const C=require('../desktop/profile-config.cjs');
 const ai=C.cleanUI({}).ai;
 assert.equal(ai.providers.length,2);
 assert.deepEqual(ai.prompts,[]);
 const p={uiState:{ai:{...ai,providers:[{...ai.providers[0],model:'demo',token:'provider-secret'}],chats:['private conversation']}}};
 const config=C.collect(p);
 assert.equal(config.ui.ai.providers[0].model,'demo');
 assert.ok(!JSON.stringify(config).includes('provider-secret'));
 assert.ok(!JSON.stringify(config).includes('private conversation'));
});

test('cloud model transports send provider credentials separately from request bodies',async t=>{
    const {request}=require('../desktop/ai-provider.cjs');
    const bodyText='{"prompt":"пример"}';
    for(const [url,path,header,value] of [
        ['https://api.f5ai.ru/v2','responses','X-Auth-Token','fixture'],
        ['https://api.openai.com/v1','responses','Authorization','Bearer fixture'],
        ['https://generativelanguage.googleapis.com/v1beta','models/demo:streamGenerateContent?alt=sse','x-goog-api-key','fixture']
    ]){
        const body='data: {"text":"тест"}\r\n\r\n';
        const mocked=t.mock.method(globalThis,'fetch',async(target,options)=>{
            assert.equal(target,url+'/'+path);
            assert.equal(options.body,bodyText);
            assert.deepEqual(options.headers,{'Content-Type':'application/json',[header]:value});
            assert.equal(options.redirect,'error');
            return new Response(body,{status:200});
        });
        try{
            const profile={aiSecrets:{[JSON.stringify(['demo',url])]:'fixture'}};
            let received='';
            const reply=await request({provider:'demo',action:'cloud',url,path,bodyText,stream:true,capture:true},profile,undefined,null,chunk=>received+=chunk);
            assert.equal(received,body);
            assert.equal(reply.status,200);
        }finally{mocked.mock.restore();}
    }
});

test('llama.cpp probes only the selected model behind a proxy',async t=>{
    const {request}=require('../desktop/ai-provider.cjs');
    t.mock.method(globalThis,'fetch',async target=>{
        const url=new URL(target);
        assert.equal(url.pathname,'/props');
        assert.equal(url.searchParams.get('model'),'fast/test +1');
        assert.equal(url.searchParams.get('autoload'),'false');
        return Response.json({default_generation_settings:{n_ctx:131072}});
    });
    const data=await request({provider:'local',url:'http://localhost:8080/v1',action:'props',model:'fast/test +1'}, {},undefined);
    assert.equal(data.default_generation_settings.n_ctx,131072);
});

test('resume the verified release across restarts, redirects and ignored ranges',async()=>{
    const U=require('../desktop/updater.cjs'),{Readable}=require('node:stream');
    const data=Buffer.from('0123456789'),tag='v0.9.1',name='mwTasky-Windows-x64.exe';
    const asset={name,tag,size:data.length,digest:crypto.createHash('sha256').update(data).digest('hex'),
        url:'https://github.com/mwar-ru/mwTasky/releases/download/'+tag+'/'+name};
    const reply=(status,bytes,headers={})=>({status,headers:{get:key=>headers[key]??null},body:Readable.from([bytes])});
    for(const mode of ['resume','expired','ignored','invalid','416','corrupt']){
        const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-resume-'));
        try{
            await assert.rejects(U.download(asset,dir,{retries:0,request:async()=>reply(200,data.subarray(0,4))}),/interrupted/);
            assert.equal(await U.partialSize(asset,dir),4);
            assert.equal(await U.cachedFile(asset,dir),null);
            const ranges=[],progress=[];
            const request=async(u,headers)=>{
                ranges.push(headers.Range);
                if(ranges.length===1)return reply(302,Buffer.alloc(0),{location:'https://release-assets.githubusercontent.com/asset'});
                if(mode==='expired'&&ranges.length===2)return reply(403,Buffer.alloc(0));
                if(mode==='expired'&&ranges.length===3)assert.equal(u.href,asset.url);
                if(!headers.Range||mode==='ignored')return reply(200,data);
                if(mode==='416')return reply(416,Buffer.alloc(0));
                if(mode==='invalid')return reply(206,data.subarray(3),{'content-range':'bytes 3-9/10'});
                return reply(206,mode==='corrupt'?Buffer.alloc(6):data.subarray(4),{'content-range':'bytes 4-9/10','content-length':'6'});
            };
            const task=U.download(asset,dir,{request,onProgress:p=>progress.push(p)});
            if(mode==='corrupt')await assert.rejects(task,/SHA-256/);
            else assert.deepEqual(fs.readFileSync(await task),data);
            assert.deepEqual(ranges.slice(0,2),['bytes=4-','bytes=4-']);
            if(mode==='expired')assert.deepEqual(ranges.slice(2),['bytes=4-']);
            if(mode==='invalid'||mode==='416')assert.deepEqual(ranges.slice(2),[undefined]);
            assert.equal(progress[0],40);
            assert.equal(await U.partialSize(asset,dir),0);
        }finally{fs.rmSync(dir,{recursive:true,force:true});}
    }
    assert.equal(new U.TransferMeter(10000,0,8000).sample(8500,1000).bytesPerSecond,500);
});

test('sound preferences carry a local path and fallback tone without file contents',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-sounds-'));
 try{
    const a={accountId:7,userId:18,keyId:'sound-demo',token:'tasky_sound_fixture_long_token',uiState:{},sharedConfig:{folder:dir}};
    C.sync(a);
    const file=path.join(dir,C.fileName(a)),legacy=JSON.parse(fs.readFileSync(file,'utf8'));
    delete legacy.settings.ui.sounds;
    fs.writeFileSync(file,JSON.stringify(legacy));
    a.uiState.sounds={enabled:true,volume:47,events:{mention:{tone:6,file:'/sounds/ping.wav',audio:'not-shared'}}};
    C.sync(a);
    const b={...structuredClone(a),uiState:{},sharedConfig:{folder:dir}};
    C.sync(b);
    assert.deepEqual(b.uiState.sounds.events.mention,{tone:6,file:'/sounds/ping.wav'});
    assert.equal(b.uiState.sounds.volume,47);
    assert.equal(b.uiState.sounds.enabled,true);
    assert.equal(fs.readFileSync(file,'utf8').includes('not-shared'),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('mobile dock mode survives shared configuration round trips',()=>{
 const C=require('../desktop/profile-config.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-dock-'));
 try{
    const a={accountId:7,userId:18,keyId:'dock-fixture',token:'tasky_dock_fixture_long_token',uiState:{},sharedConfig:{folder:dir}};
    C.sync(a);
    a.uiState.timerDockMode='collapsed';
    C.sync(a);
    const b={...structuredClone(a),uiState:{},sharedConfig:{folder:dir}};
    C.sync(b);
    assert.equal(b.uiState.timerDockMode,'collapsed');
    for(const mode of ['hidden','expanded']){
        b.uiState.timerDockMode=mode;
        C.sync(b);C.sync(a);
        assert.equal(a.uiState.timerDockMode,mode);
    }
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('project stage changes and personal participant additions have distinct notification filters',()=>{
 const me=179,kind=(type,data)=>P.category({type,data,owner_id:62},me);
 assert.equal(kind('project_moved',{project_id:1234,old_id:7868,new_id:7873}),'stage');
 assert.equal(kind('task_projects_changed',{old_val:[{id:7,stage_id:5}],new_val:[{id:7,stage_id:6}]}),'stage');
 assert.notEqual(kind('task_status_changed_actived',{new_val:'open'}),'stage');
 assert.notEqual(kind('project_added',{stage_id:6}),'stage');
 assert.equal(kind('task_coworker_attach',{users:[4647,'179',161],coworker_id:4647}),'joined');
 assert.equal(kind('coworkers_added',{users:[{user_id:179}]}),'joined');
 assert.equal(kind('coworker_attach',{coworker_id:179}),'joined');
 assert.notEqual(kind('coworker_attach',{users:[62,61]}),'joined');
 assert.notEqual(kind('coworker_detach',{users:[179]}),'joined');
 assert.notEqual(kind('coworkers_changed',{old_val:[179],new_val:[179,62]}),'joined');
 assert.equal(P.feedTone({type:'coworker_attach',data:{users:[62,179]}},me),'joined');
 assert.equal(P.feedTone({type:'project_moved',data:{old_id:10,new_id:20}},me),'stage');
 assert.ok(P.settings({types:['tasks']}).types.includes('stage'));
 assert.deepEqual(P.settings({types:['tasks'],typeVersion:2}).types,['tasks']);
});
