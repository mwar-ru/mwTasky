'use strict';
const {app,BrowserWindow,Tray,Menu,Notification,dialog,clipboard,shell,safeStorage,ipcMain,protocol,session,nativeImage,powerMonitor,nativeTheme}=require('electron');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {Vault}=require('./vault.cjs');
const P=require('./policy.cjs');
const N=require('./network.cjs');
const F=require('./feed.cjs');
const U=require('./updater.cjs');
const C=require('./profile-config.cjs');
const T=require('./timer-notice.cjs');
const {iconPng}=require('./icon.cjs');
const A=N.API, HOME='tasky://app/index.html';
const ASSETS=path.join(__dirname,'../app/src/main/assets');
const FILES=new Set(['index.html','style.css','desktop.css','spec.js','project-icons.js','api.js','avatars.js','reports.js','ui-state.js','app.js','desktop-menu.js']);
const SCOPED=new Set(['commentStop','send','avatar','timerHistory','uiState','pick','importFile','clipboardFiles','release','logout','copy','previewImage','deviceNotifications','projectIconImport','timerDock','profileConfig','aiProvider','aiStop','trayTask','soundFile','connectionNotice']);
const PROTOCOL='mwtaskyandroid';
function parseIncoming(args){for(const arg of args||[]){try{if(arg.startsWith(PROTOCOL+':')){const u=new URL(arg);if(u.host==='task'&&u.searchParams.get('url')){const link=P.taskLink(u.searchParams.get('url'));if(link)return link;}}const link=P.taskLink(arg);if(link)return link;}catch{}}return null;}
function validateIcons(catalogue){if(!catalogue||typeof catalogue!=='object'||Array.isArray(catalogue)||Object.keys(catalogue).length>2000||Buffer.byteLength(JSON.stringify(catalogue))>2*1024*1024)throw Error('Invalid project icon catalogue');const out={};for(const [key,item] of Object.entries(catalogue)){if(!/^[1-9]\d{0,3}$/.test(key)||+key>2000||!item)throw Error('Invalid icon');if(item.png){if(!/^icofont-[a-z0-9-]{1,100}$/.test(item.name)||item.png.length>16000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.png))throw Error('Invalid icon');const bytes=Buffer.from(item.png.slice(22),'base64');if(bytes.toString('hex',0,8)!=='89504e470d0a1a0a')throw Error('Invalid PNG');const {w,h}=N.boundedImage(bytes);if(w>96||h>96)throw Error('Icon too large');out[key]={png:item.png,name:item.name};}else{if(!Array.isArray(item.viewBox)||item.viewBox.length!==4||!item.viewBox.every((v,i)=>Number.isFinite(v)&&(i<2||v>0))||!Array.isArray(item.paths)||!item.paths.length||item.paths.length>64)throw Error('Invalid vector');out[key]={viewBox:item.viewBox,paths:item.paths.map(v=>{if(typeof v.d!=='string'||v.d.length>65536||!/^\s*[Mm][MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]*$/.test(v.d))throw Error('Invalid vector path');if(v.stroke&&(!Number.isFinite(v.width)||v.width<=0||v.width>1000))throw Error('Invalid stroke');return v.stroke?{d:v.d,stroke:true,width:v.width}:{d:v.d};})};}}return out;}
function run(options={}){
    if(app.isPackaged&&Object.keys(options).length)throw Error('Runtime overrides are disabled in packaged app');
    // Keep the existing encrypted vault and storage paths when changing the display name.
    if(app.isPackaged){const root=app.getPath('appData'),legacy=path.join(root,'mwTaskyAndroid'),fresh=path.join(root,'mwTasky');const storage=fs.existsSync(legacy)?legacy:fresh;fs.mkdirSync(storage,{recursive:true});app.setPath('userData',storage);app.setName('mwTasky');}
    const transport=options.transport||N.fetchApi;
    protocol.registerSchemesAsPrivileged([{scheme:'tasky',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
    if(process.platform==='win32')app.setAppUserModelId('ru.mwar.mwtaskyandroid.desktop');
    if(!options.test&&!app.requestSingleInstanceLock()){app.quit();return {ready:Promise.resolve(null)};}
    let win=null,tray=null,vault=null,quitting=false,quittingRequested=false,photoSources=new Map(),avatarCache=new Map(),avatarPending=new Map(),files=new Map(),imports=new Map();
    const importRoot=path.join(app.getPath('userData'),'attachment-cache');
    let testNotice=null,uiReadBase=null,lastSharedPoll=0,timerNotification=null,timerRetryAt=0;
    const taskWindows=new Map();
    const aiRequests=new Map(),commentRequests=new Map();
    let generation=0,controller=new AbortController(),authBusy=false,dialogBusy=false,polling=false,nextPoll=0,pollTimer,notification=null,notificationInbox=false,taskUrl=parseIncoming(process.argv),updateBusy=false,updateTimer=null,updateNotice=null,updateProgress=null,lastUpdateNotice="",lastNetworkError="",wasOnline=true;
    const signal=(kind,value)=>{if(win&&!win.isDestroyed())win.webContents.send('tasky:signal',kind,value);};
    function snapshot(){return vault.snapshot();}
    function ensureWindow(){if(!win||win.isDestroyed())return;win.show();if(win.isMinimized())win.restore();win.focus();}
    function closeNotice(){if(notification){notification.superseded=true;try{notification.object.close();}catch{}notification=null;}}
    function timerScope(){const p=vault?.active();return p?{id:p.id,epoch:generation,token:p.token,userId:p.userId,domain:p.accountDomain,scopes:p.scopes||[]}:null;}
    function closeTimerNotice(){if(timerNotification){const old=timerNotification;timerNotification=null;old.superseded=true;try{old.object.close();}catch{}}}
    function openTimerTask(scope,state){if(!timerController.current(scope))return;const domain=scope.domain||'';const host=domain.endsWith('.tasky.online')?domain:domain+'.tasky.online';const url=P.taskLink('https://'+host+'/tasks/'+state.id);if(url)taskUrl=url;ensureWindow();if(url)signal('link');}
    function runTimerAction(scope,state,action){void timerController.action(scope,state,action).catch(e=>{if(timerController.current(scope)){ensureWindow();dialog.showErrorBox('Таймер задачи',publicError(e));}}).finally(()=>{void timerController.refresh(true);});}
    function showTimerNotice(scope,state){
        if(scope&&!timerController.current(scope))return;syncTray();if(!state||!scope){closeTimerNotice();return;}
        if(options.test||!Notification.isSupported()||Date.now()<timerRetryAt)return;
        const writable=scope.scopes.includes('tasks:write'),running=state.stamp>0,key=scope.id+':'+JSON.stringify(state)+':'+writable;
        if(timerNotification?.key===key)return;
        closeTimerNotice();
        try{
            const object=new Notification({title:'#'+state.id+' '+state.title,body:(running?'Таймер работает':'На паузе')+' · '+T.duration(timerController.elapsed()),icon:nativeImage.createFromBuffer(iconPng(64)),silent:true,timeoutType:'never',urgency:'normal',actions:writable?[{type:'button',text:running?'Пауза':'Возобновить'}]:[]});
            const record={object,key,superseded:false,acted:false};timerNotification=record;
            object.on('click',()=>{record.acted=true;openTimerTask(scope,state);});
            object.on('action',details=>{if(details?.actionIndex!==0||!writable||record.superseded||record.acted)return;record.acted=true;runTimerAction(scope,state,running?'pause':'start');});
            object.on('close',details=>{if(record.superseded)return;const userDismissed=process.platform==='win32'?details?.reason==='userCanceled':true;
                // On Windows a timeout can leave the notification in Action Center.
                if(!userDismissed&&!record.acted)return;
                setTimeout(()=>{if(record.superseded||timerNotification!==record)return;timerNotification=null;if(!record.acted&&!running&&userDismissed)void timerController.dismiss(scope,state).catch(()=>{});},350).unref();
            });
            object.on('failed',()=>{if(timerNotification===record){timerNotification=null;timerRetryAt=Date.now()+60000;}});object.show();
        }catch{timerNotification=null;timerRetryAt=Date.now()+60000;}
    }
    const timerController=new T.TimerNoticeController({scope:timerScope,
        request:(scope,operation,args)=>transport(A.request(operation,args),scope.token,controller.signal),
        read:scope=>vault.get(scope.id)?.extras?.timerNotice||null,
        save:(scope,state)=>vault.transaction(()=>{const e=vault.get(scope.id).extras||={};if(state)e.timerNotice=state;else delete e.timerNotice;}),
        render:showTimerNotice,
        changed:(scope,taskId)=>{if(timerController.current(scope)){vault.transaction(()=>{(vault.get(scope.id).extras||={}).lastTimerTaskId=taskId;});signal('timerChanged');}}
    });
    function appPrefs(){let autoStart=!!vault.state.appSettings?.autoStart;if(app.isPackaged){try{if(process.platform==='win32')autoStart=app.getLoginItemSettings({path:process.execPath,args:['--hidden']}).openAtLogin;else if(process.platform==='linux')autoStart=fs.existsSync(autostartFile())&&fs.readFileSync(autostartFile(),'utf8').includes('X-mwTaskyAndroid-Owned=true');}catch{}}return {showMenuBar:vault.state.appSettings?.showMenuBar!==false,closeToTray:vault.state.appSettings?.closeToTray!==false,autoStart,autoCheckUpdates:vault.state.appSettings?.autoCheckUpdates!==false,autoDownloadUpdates:vault.state.appSettings?.autoDownloadUpdates===true,autoInstallUpdates:vault.state.appSettings?.autoInstallUpdates===true};}
    let dockTask=null;
    function syncTray(){if(!tray||tray.isDestroyed())return;const p=vault.active(),count=(p?.feed?.pending?.length||0)+(p?.feed?.overflow||0),scope=timerScope();
        const dock=dockTask?.profile===p?.id?dockTask:null;
        const live=timerController.visible;
        const state=live?.stamp?live:(dock||live);
        const seconds=!state?0:state===live?timerController.elapsed():dock.total;
        const name=state?Array.from(state.title).slice(0,30).join('')+(Array.from(state.title).length>30?'…':''):'';
        const text=state?name+' · '+T.duration(seconds):'';
        tray.setToolTip('mwTasky'+(count?' · '+count:'')+(text?' · '+text:''));
        const actions=[];
        if(state&&scope){
            actions.push({label:text.replaceAll('&','&&'),click:()=>openTimerTask(scope,state)});
            if(scope.scopes.includes('tasks:write'))actions.push({
                label:state.stamp?'Ⅱ  Пауза таймера':'▶  Запустить таймер',enabled:state===live||state.canStart,
                click:()=>{
                    if(!timerController.current(scope))return;
                    if(state===live)runTimerAction(scope,state,state.stamp?'pause':'start');
                    else if(dockTask===dock)signal('startDockTask',{profile:p.id,id:state.id});
                }
            });
            if(state===live){
                actions.push({label:'Показать уведомление таймера',click:()=>{closeTimerNotice();timerRetryAt=0;showTimerNotice(scope,state);}});
                if(!state.stamp)actions.push({label:'Скрыть таймер на паузе',click:()=>{void timerController.dismiss(scope,state).catch(()=>{});}});
            }
        }
        tray.setContextMenu(Menu.buildFromTemplate([{label:'Открыть mwTasky',click:ensureWindow},...actions,{label:'Уведомления'+(count?' ('+count+')':''),click:()=>{notificationInbox=true;ensureWindow();signal('notification');}},{label:'Обновления',click:openUpdateSettings},{type:'separator'},{label:'Выход',click:()=>requestQuit()}]));}
    function removeFile(id){const pending=imports.get(id),file=files.get(id);imports.delete(id);files.delete(id);const target=pending?.path||(file?.temporary?file.path:null);if(target)try{fs.unlinkSync(target);}catch{}}
    function clearFiles(){for(const id of [...imports.keys(),...files.keys()])removeFile(id);}
    const metadata=({id,name,mime,size})=>({id,name,mime,size});
    const validMime=mime=>typeof mime==='string'&&mime.length<=120&&/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(mime);
    function beginImport(p){const mime=validMime(p.mime)?p.mime.toLowerCase():'application/octet-stream',name=P.safeName(p.name);if(!Number.isSafeInteger(p.size)||p.size<0||p.size>N.fileLimit(mime)||files.size+imports.size>=50)throw Error('File selection limit');const id=crypto.randomUUID(),target=path.join(importRoot,id);fs.mkdirSync(importRoot,{recursive:true,mode:0o700});fs.closeSync(fs.openSync(target,'wx',0o600));imports.set(id,{id,path:target,name,mime,size:p.size,written:0,temporary:true});return {id};}
    function appendImport(p){const item=imports.get(p.id);if(!item||p.offset!==item.written||typeof p.data!=='string'||p.data.length>524288||!p.data.length||p.data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(p.data))throw Error('Invalid file chunk');const bytes=Buffer.from(p.data,'base64');if(item.written+bytes.length>item.size)throw Error('File size limit');fs.appendFileSync(item.path,bytes);item.written+=bytes.length;return {written:item.written};}
    function finishImport(p){const item=imports.get(p.id);if(!item||item.written!==item.size)throw Error('Invalid file size');const st=fs.statSync(item.path);if(st.size!==item.size)throw Error('Invalid file size');imports.delete(p.id);files.set(p.id,{...item,mtimeMs:st.mtimeMs});return metadata(item);}
    function resetSession(){
        for(const entry of taskWindows.values())entry.window.destroy();
        taskWindows.clear();
        dockTask=null;clearFiles();uiReadBase=null;lastSharedPoll=0;controller.abort();aiRequests.clear();controller=new AbortController();generation++;timerController.reset();timerRetryAt=0;photoSources=new Map();avatarCache=new Map();avatarPending=new Map();files=new Map();nextPoll=0;closeNotice();syncTray();const p=vault.active();if(p?.photo)photoSources.set(p.userId,p.photo);if(p?.sharedConfig?.folder)syncShared(p.id,false);}
    function syncShared(id,notify=true){const p=vault.get(id);if(!p?.sharedConfig?.folder)return;try{const candidate=structuredClone(p);const result=C.sync(candidate);const before=JSON.stringify([p.uiState,p.feed?.settings,p.sharedConfig]);if(before!==JSON.stringify([candidate.uiState,candidate.feed?.settings,candidate.sharedConfig]))vault.transaction(()=>{const q=vault.get(id);q.uiState=candidate.uiState;q.feed=candidate.feed;q.sharedConfig=candidate.sharedConfig;});if(result.changed&&vault.active()?.id===id){nextPoll=0;if(!P.settings(vault.get(id).feed?.settings).enabled)closeNotice();if(notify)signal('profileConfigChanged');}}catch(e){try{const error='Не удалось синхронизировать внешний конфиг. Проверьте папку, доступ и формат файла.';if(p.sharedConfig.error!==error){vault.transaction(()=>{vault.get(id).sharedConfig.error=error;});}}catch{}}}
    function scoped(p,command){const current=vault.active();const expected=p.expectedProfileId;const bootMe=command==='send'&&p.operation==='getMe'&&expected==null;const noProfile=['logout','release'].includes(command)||(['uiState','timerHistory'].includes(command)&&p.action==='read');if(!current){if(noProfile&&expected==null)return null;throw Error('No active connection');}if(expected!==current.id&&!bootMe)throw Error('Connection changed');return current;}
    function checkScope(id,epoch){if(generation!==epoch||vault.active()?.id!==id)throw Error('Connection changed');}
    function registerPhotos(data,operation){const all=[...(Array.isArray(data?.users)?data.users:[]),...(data?.user?[data.user]:[])];for(const u of all){if(!P.pos(u.id)||!Object.hasOwn(u,'photo'))continue;const source=typeof u.photo==='string'?u.photo:'';if(photoSources.get(u.id)!==source||operation==='setUserPhoto'){photoSources.set(u.id,source);avatarCache.delete(u.id);}}
        const p=vault.active();if(p){const own=all.find(u=>u.id===p.userId&&Object.hasOwn(u,'photo'));if(own){const source=P.clip(own.photo,4096);if(p.photo!==source){vault.transaction(()=>{const q=vault.get(p.id);q.photo=source;q.avatarDataUrl=null;});if(source)void hydrateOwn();}}if(operation==='deleteUserPhoto'&&data?.user?.id===p.userId){photoSources.delete(p.userId);avatarCache.delete(p.userId);}}}
    async function avatar(userId,id,epoch){if(!P.pos(userId))return {data_url:null};const src=photoSources.get(userId);if(!src)return {data_url:null};const hit=avatarCache.get(userId);if(hit&&hit.src===src&&Date.now()<hit.expires)return {data_url:hit.data};if(avatarPending.has(userId))return avatarPending.get(userId);const pending=avatarPending;
        const work=(async()=>{let data=null;try{data=await N.preview(nativeImage,src,{avatar:true,signal:controller.signal});}catch(e){lastNetworkError=publicError(e);}checkScope(id,epoch);if(photoSources.get(userId)!==src)return {data_url:null};avatarCache.set(userId,{src,data,expires:Date.now()+(data?600000:15000)});while(avatarCache.size>48)avatarCache.delete(avatarCache.keys().next().value);return {data_url:data};})();pending.set(userId,work);try{return await work;}finally{if(pending.get(userId)===work)pending.delete(userId);}}
    async function hydrateOwn(){const p=vault.active();if(!p||!p.photo)return;const id=p.id,epoch=generation,photo=p.photo;try{const {data_url}=await avatar(p.userId,id,epoch);checkScope(id,epoch);if(data_url&&vault.get(id)?.photo===photo&&vault.get(id).avatarDataUrl!==data_url)vault.transaction(()=>{vault.get(id).avatarDataUrl=data_url;});}catch{}}
    async function authenticate(token,requested){if(authBusy)throw Error('Connection verification in progress');if(!P.token(token))throw Error('Invalid API key');authBusy=true;const epoch=generation;
        try{const response=await transport(A.request('getMe'),token,controller.signal);if(epoch!==generation)throw Error('Connection changed');if(response.status===200){const me=JSON.parse(response.text);if(!P.validMe(me))throw Error('Invalid /me response');const id=vault.accept(token,me,requested);resetSession();registerPhotos(me,'getMe');response.profileId=id;hydrateOwn();}return response;}finally{authBusy=false;}}
    async function openAttachment(file){
        const viewable=/\.(pdf|txt|csv|rtf|docx?|xlsx?|pptx?|od[tsp]|jpe?g|png|gif|webp|bmp|tiff?|mp[34]|mov|mkv|wav|ogg|flac|zip|7z)$/i.test(file);
        if(!viewable){shell.showItemInFolder(file);return {saved:true,shown:true};}
        const error=await shell.openPath(file);
        return {saved:true,opened:!error};
    }
    async function send(p,profile,epoch,signal=controller.signal){
        const id=profile.id,token=profile.token,started=Date.now();
        let folder,index,filename;
        if(p.download){
            if(p.method!=='GET'||!/^https:\/\/api\.tasky\.online\/v2\/tasks\/\d+\/files\/\d+$/.test(p.url))throw Error('Invalid attachment');
            folder=path.join(app.getPath('downloads'),'mwTasky');
            const records=path.join(app.getPath('userData'),'download-records');
            await Promise.all([fsp.mkdir(folder,{recursive:true}),fsp.mkdir(records,{recursive:true})]);
            index=path.join(records,crypto.createHash('sha256').update(id+'|'+p.url).digest('hex'));
            try{
                const name=await fsp.readFile(index,'utf8');
                if(name===path.basename(name)&&name!=='.'&&name!=='..'){
                    const cached=path.join(folder,name);
                    if((await fsp.lstat(cached)).isFile()){checkScope(id,epoch);return openAttachment(cached);}
                }
            }catch(e){if(e.code!=='ENOENT')throw e;}
            filename=P.safeName(p.download.name);
        }
        checkScope(id,epoch);
        const result=await transport(p,token,signal,files);checkScope(id,epoch);
        if(result.response){
            if(!index)throw Error('Invalid attachment');
            const parsed=path.parse(filename);
            for(let i=0;;i++){
                const name=i?parsed.name+' ('+i+')'+parsed.ext:filename;
                const file=path.join(folder,name);
                try{await (await fsp.open(file,'wx',0o600)).close();}catch(e){if(e.code==='EEXIST')continue;throw e;}
                try{await N.saveDownload(result.response,file,controller.signal);}catch(e){await fsp.unlink(file).catch(()=>{});throw e;}
                await fsp.writeFile(index,name,{mode:0o600});
                checkScope(id,epoch);return openAttachment(file);
            }
        }
        if(result.status>=200&&result.status<300){let data;try{data=JSON.parse(result.text);}catch{}if(data){if(p.operation==='getMe'){if(!P.validMe(data))throw Error('Invalid /me response');if(!vault.observe(id,data)){vault.logout();resetSession();signal('invalidated','The key identity has changed. Choose a connection again.');throw Error('Connection identity changed');}result.profileId=id;}registerPhotos(data,p.operation);if(p.operation==='getActiveTimer')void timerController.observe(timerScope(),data,started).catch(()=>{});if(['taskTimer','updateTask','deleteTask'].includes(p.operation))void timerController.refresh(true);if(p.operation==='getMe')void hydrateOwn();if(['setUserPhoto','deleteUserPhoto'].includes(p.operation)){const m=/\/users\/(\d+)\/photo$/.exec(p.url);if(m&&p.operation==='deleteUserPhoto'){photoSources.delete(+m[1]);avatarCache.delete(+m[1]);if(+m[1]===profile.userId)vault.transaction(()=>{const q=vault.get(id);q.photo='';q.avatarDataUrl=null;});}}}}
        return result;
    }
    function deviceSnapshot(profile){const f=profile.feed||{};return {settings:P.settings(f.settings),pending:f.pending||[],overflow:f.overflow||0,lastPoll:f.lastPoll||'',error:f.error||'',permission:Notification.isSupported(),fastRunning:P.settings(f.settings).enabled,checking:polling,lastAttempt:f.lastAttempt||''};}
    async function poll(){const p=vault?.active();if(!p||polling||!P.settings(p.feed?.settings).enabled||Date.now()<nextPoll)return;const id=p.id,epoch=generation,version=p.feed?.configVersion||0,cfg=P.settings(p.feed?.settings),sig=controller.signal;polling=true;nextPoll=Date.now()+cfg.seconds*1000;try{vault.transaction(()=>{(vault.get(id).feed||={}).lastAttempt=new Date().toLocaleString('ru-RU');});}catch{}
        const stillCurrent=()=>generation===epoch&&vault.active()?.id===id&&(vault.get(id)?.feed?.configVersion||0)===version;
        const get=async(op,args={})=>{checkScope(id,epoch);const r=await transport(A.request(op,args),p.token,sig);checkScope(id,epoch);if(r.status===429){const e=Error('Tasky rate limit');e.retryAfter=Math.max(30,Math.min(3600,Number(r.retryAfter)||60));throw e;}if(r.status!==200){let fields='';try{fields=Object.keys(JSON.parse(r.text)?.error?.fields||{}).filter(k=>/^[a-zA-Z0-9_\[\].-]{1,60}$/.test(k)).slice(0,8).join(', ');}catch{}const e=Error('Tasky HTTP '+r.status+' ('+op+(args.query?.category?' '+args.query.category:'')+(fields?'; поля: '+fields:'')+')');e.status=r.status;if(r.status===401||r.status===403)e.retryAfter=900;throw e;}return JSON.parse(r.text);};
        try{const identity=await get('getMe');if(!P.validMe(identity)||!P.sameIdentity(p,identity))throw Error('Connection identity changed; open the app to verify the key');if(!identity.apikey.scopes.includes('notifications:read')){const e=Error('Missing notifications:read');e.retryAfter=900;throw e;}
            const old=structuredClone(p.feed||{}),schedule=require('./schedule.cjs');
            const verifyPending=schedule.allowed(cfg.schedule);
            const recheck=verifyPending?F.unannouncedEvents(old):[];
            const scan=await F.scanFeed(get,old,recheck);
            if(!stillCurrent())return;
            const previouslyRead=new Set(vault.get(id).feed?.localReads||[]);
            scan.fresh=scan.fresh.filter(e=>!previouslyRead.has(e.id));
            if(scan.fresh.length)signal('feedArrived',{profile:id,events:scan.fresh.map(event=>{
                // Only pass the classification needed by the sound player, no comment or member list.
                const {id,date,owner_id,readed}=event;
                return {id,date,owner_id,readed,sound:P.feedTone(event,identity.user.id)};
            })});
            const events=await F.enrichFeed(get,identity,scan,{...cfg,unreadOnly:true});
            if(!stillCurrent())return;
            vault.transaction(()=>{
                const f=vault.get(id).feed||={};f.alertedSequence??=f.sequence||0;
                if(verifyPending)F.discardReadPending(f,scan);
                const read=new Set(f.localReads||[]);
                F.mergeFeed(f,scan,events.filter(e=>!read.has(e.id)));f.lastPoll=new Date().toLocaleString('ru-RU');f.error='';
            });
            syncTray();
            if(verifyPending&&schedule.hasUnannounced(vault.get(id).feed))publishNotice(id);}
        catch(e){if(stillCurrent()){if(e.retryAfter)nextPoll=Math.max(nextPoll,Date.now()+e.retryAfter*1000);try{vault.transaction(()=>{const f=vault.get(id).feed||={};f.error=publicError(e);});}catch{}}}finally{polling=false;}
    }
    function acknowledge(id,through){if(!vault.get(id))return;vault.transaction(()=>{P.acknowledge(vault.get(id).feed,through);});if(vault.active()?.id===id){syncTray();if(!vault.get(id).feed.pending.length&&!vault.get(id).feed.overflow)closeNotice();}}
    function publishNotice(id){const p=vault.get(id),f=p?.feed;if(!p||!f||vault.active()?.id!==id||!Notification.isSupported())return;
        const cfg=P.settings(f.settings);
        if(!cfg.enabled||!require('./schedule.cjs').allowed(cfg.schedule))return;
        const pending=F.unannouncedEvents(f);
        const overflow=0,count=pending.length;if(!count)return;
        closeNotice();const through=f.sequence||0;const object=new Notification({title:'\u0423 \u0432\u0430\u0441 '+count+' \u0443\u0432\u0435\u0434\u043e\u043c\u043b\u0435\u043d\u0438\u0439',body:P.groupSummary(pending,overflow).slice(0,3500),icon:nativeImage.createFromBuffer(iconPng(64)),timeoutType:'never',urgency:'normal'});const record={object,superseded:false};notification=record;
        object.on('click',()=>{if(vault.active()?.id!==id)return;notificationInbox=true;ensureWindow();signal('notification');});
        object.on('close',details=>{if(notification===record)notification=null;if(record.superseded||vault.active()?.id!==id)return;/* Linux and timed-out toasts must not acknowledge unseen events. */if(process.platform==='win32'&&details?.reason==='userCanceled'){try{acknowledge(id,through);}catch{}}});
        object.on('failed',()=>{try{vault.transaction(()=>{vault.get(id).feed.error='Системное уведомление не доставлено';});}catch{}});object.on('show',()=>{if(vault.get(id))try{vault.transaction(()=>{const feed=vault.get(id).feed;feed.alertedSequence=Math.max(feed.alertedSequence||0,through);});}catch{}});try{object.show();}catch{notification=null;}
    }
    function autostartFile(){const root=process.env.XDG_CONFIG_HOME&&path.isAbsolute(process.env.XDG_CONFIG_HOME)?process.env.XDG_CONFIG_HOME:path.join(os.homedir(),'.config');return path.join(root,'autostart','mwTaskyAndroid.desktop');}
    function setAutostart(enabled){if(options.test||!app.isPackaged)throw Error('Autostart is available in installed builds only');if(process.platform==='win32'){app.setLoginItemSettings({openAtLogin:enabled,path:process.execPath,args:['--hidden']});return;}if(process.platform!=='linux')throw Error('Unsupported platform');const file=autostartFile();const marker='X-mwTaskyAndroid-Owned=true';if(fs.existsSync(file)&&!fs.readFileSync(file,'utf8').includes(marker))throw Error('Existing autostart entry is not owned by this app');if(!enabled){if(fs.existsSync(file))fs.unlinkSync(file);return;}const target=process.env.APPIMAGE||process.execPath;if(!path.isAbsolute(target)||/[\r\n]/.test(target))throw Error('Invalid executable');const escaped=target.replace(/[%]/g,'%%').replace(/[\\"$`]/g,'\\$&');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`[Desktop Entry]\nType=Application\nName=mwTasky\nExec="${escaped}" --hidden\nTerminal=false\n${marker}\n`,{mode:0o600});}
    function openUpdateSettings(){ensureWindow();signal('openUpdateSettings');}
    function notifyUpdate(info,ready){if(!Notification.isSupported())return;const key=info.tag+(ready?':ready':':available');if(lastUpdateNotice===key)return;lastUpdateNotice=key;try{updateNotice=new Notification({title:'mwTasky — обновление',body:info.tag+(ready?' скачано. Нажмите для установки.':' доступно. Нажмите для просмотра.'),icon:nativeImage.createFromBuffer(iconPng(64))});updateNotice.on('click',openUpdateSettings);updateNotice.show();}catch{}}
    function markUpdateHistorySeen(){
        vault.transaction(()=>{vault.state.updateHistoryVersion=app.getVersion();});
    }
    function shouldOpenUpdateHistory(){
        if(!app.isPackaged)return false;
        const previous=vault.state.updateHistoryVersion;
        if(previous)return P.newer('v'+app.getVersion(),previous);
        // Older builds don't have a history marker. Preserve the upgrade
        // experience for existing profiles and installer handoffs.
        const existing=Array.isArray(vault.state.profiles)&&vault.state.profiles.length>0;
        if(existing||fs.existsSync(updateRecord))return true;
        try{markUpdateHistorySeen();}catch{}
        return false;
    }
    const updateCache=path.join(app.getPath('userData'),'update-cache'),updateRecord=path.join(updateCache,'ready.json');
    let updateState={phase:'idle'},updateReady=null;
    function updateStatus(phase,extra={}){updateState={phase,...extra};updateProgress=phase==='downloading'?extra.percent:null;signal('updateState');}
    function readyStatus(){if(updateReady)updateStatus('ready',{version:updateReady.info.tag,percent:100});else updateStatus('idle');}
    async function persistReady(info,installerStarted){
        await fsp.mkdir(updateCache,{recursive:true,mode:0o700});
        const tmp=updateRecord+'.'+crypto.randomUUID()+'.part';
        try{await fsp.writeFile(tmp,JSON.stringify({...info,installerStarted:installerStarted===true}),{mode:0o600,flag:'wx'});await fsp.rename(tmp,updateRecord);}
        finally{await fsp.unlink(tmp).catch(()=>{});}
    }
    async function rememberReady(info,file){await persistReady(info,false);updateReady={info,file,installerStarted:false};readyStatus();syncTray();}
    async function restoreReady(){
        if(!app.isPackaged||process.arch!=='x64')return;
        try{const st=await fsp.lstat(updateRecord);if(!st.isFile()||st.size>160*1024)throw Error('Invalid release record');const info=JSON.parse(await fsp.readFile(updateRecord,'utf8'));
            const asset=info?.asset,expected=process.platform==='win32'||process.platform==='linux'&&process.env.APPIMAGE?U.assetNames(process.platform,process.env.APPIMAGE):[];
            if(!expected.includes(asset?.name)||asset.tag!==info.tag||!P.newer(info.tag,app.getVersion()))throw Error('Invalid release record');
            const file=await U.cachedFile(asset,updateCache);if(!file)throw Error('Invalid update file');
            updateReady={info:{tag:asset.tag,current:app.getVersion(),newer:true,canInstall:true,asset,notes:P.clip(info.notes,32000),page:U.releasePage(asset.tag)},file,installerStarted:info.installerStarted===true};readyStatus();syncTray();
        }catch{await fsp.unlink(updateRecord).catch(()=>{});}
    }
    // Only freshly fetched in-memory metadata may authorize an install.
    // On restart the saved record must be confirmed online again.
    let checkedRelease=null,checkedAt=0;
    async function lookupRelease(reuse){
        if(reuse&&checkedRelease?.asset&&performance.now()-checkedAt<15*60*1000)return checkedRelease;
        const result=await U.getRelease(app.getVersion(),process.platform,process.env.APPIMAGE);
        checkedRelease=result;
        checkedAt=performance.now();
        return result;
    }
    async function installReady(){
        if(!updateReady)return false;
        const {info,file}=updateReady;
        updateStatus('verifying',{version:info.tag,percent:100});
        // A persisted local digest is not a publisher signature. Re-confirm it
        // against the authenticated GitHub release before running an installer.
        const live=await lookupRelease(true);
        if(!live.newer||!live.asset||['tag','name','size','digest'].some(key=>live.asset[key]!==info.asset[key])){updateReady=null;await fsp.unlink(updateRecord).catch(()=>{});throw Error('Release changed; check updates again');}
        try{await U.verify(file,live.asset);}catch(e){updateReady=null;await fsp.unlink(updateRecord).catch(()=>{});throw e;}
        if(await flushRenderer()===false)throw Error('Local storage not saved; retry update');
        if(quittingRequested||quitting)throw Error('Update unavailable while closing');
        updateStatus('installing',{version:info.tag});
        // Save the handoff marker before starting the updater; restore it on failure.
        const previous=updateReady.installerStarted;
        await persistReady(info,true);updateReady.installerStarted=true;
        try{
            if(process.platform==='win32')await U.launchWindowsUpdate(file,info.asset);
            else{const target=await U.replaceAppImage(process.env.APPIMAGE,file,info.asset);app.relaunch({execPath:target,args:[]});}
        }catch(e){updateReady.installerStarted=previous;await persistReady(info,previous);throw e;}
        try{updateNotice?.close();}catch{}await requestQuit(true);return true;
    }
    async function checkUpdates({silent=false,action='check'}={}){
        if(updateBusy||quittingRequested||quitting)return {done:false,busy:true};
        updateBusy=true;
        let downloading;
        try{
            if(updateReady){
                if(action==='install'||action==='startup'&&U.installOnStartup(true,updateReady.installerStarted)){
                    return {done:true,installing:await installReady()};
                }
                if(silent&&!updateReady.installerStarted){
                    readyStatus();notifyUpdate(updateReady.info,true);return {done:true};
                }
            }
            if(action==='startup')return {done:true};

            updateStatus('checking');
            const info=await lookupRelease(action==='install');
            const canInstall=app.isPackaged&&info.canInstall&&!!info.asset&&process.arch==='x64';
            if(!info.newer){
                updateReady=null;
                await fsp.unlink(updateRecord).catch(()=>{});
                updateStatus('current',{version:info.current});
                return {done:true};
            }
            if(updateReady?.info.tag===info.tag){
                readyStatus();return {done:true};
            }
            if(updateReady){
                updateReady=null;
                await fsp.unlink(updateRecord).catch(()=>{});
            }
            const existing=canInstall?await U.cachedFile(info.asset,updateCache):null;
            const prefs=appPrefs();
            if(canInstall&&(existing||action==='install'||silent&&prefs.autoDownloadUpdates)){
                if(!existing){
                    downloading=info.asset;
                    const receivedBytes=await U.partialSize(info.asset,updateCache);
                    updateStatus('downloading',{version:info.tag,percent:Math.floor(receivedBytes*100/info.asset.size),receivedBytes,totalBytes:info.asset.size,bytesPerSecond:0,lastDataAt:Date.now()});
                }
                const file=existing||await U.download(info.asset,updateCache,{
                    onProgress:(percent,detail)=>updateStatus('downloading',{version:info.tag,percent,...detail}),
                    onVerify:()=>updateStatus('verifying',{version:info.tag,percent:100})
                });
                await rememberReady(info,file);
                if(U.installOnDownload(action==='install',silent&&prefs.autoCheckUpdates&&prefs.autoDownloadUpdates&&prefs.autoInstallUpdates)){
                    return {done:true,installing:await installReady()};
                }
                if(silent)notifyUpdate(info,true);
            }else{
                const partial=canInstall?await U.partialSize(info.asset,updateCache):0;
                updateStatus('available',{version:info.tag,manualInstall:!canInstall,percent:partial?Math.floor(partial*100/info.asset.size):0,resumable:partial>0});
                if(action==='install'&&!canInstall)await shell.openExternal(info.page);
                else if(silent)notifyUpdate(info,false);
            }
            return {done:true};
        }catch(e){
            if(updateReady){readyStatus();if(silent)notifyUpdate(updateReady.info,true);}
            else{
                const partial=downloading?await U.partialSize(downloading,updateCache).catch(()=>0):0;
                updateStatus('error',{error:publicError(e),retryDownload:!!downloading,resumable:partial>0,percent:partial?Math.floor(partial*100/downloading.size):0});
            }
            throw e;
        }finally{updateBusy=false;syncTray();}
    }
    function retryNetwork(){avatarCache.clear();nextPoll=0;lastNetworkError='';void hydrateOwn();void poll();void timerController.refresh(true);signal('networkRestored');}
    async function networkDiagnostics(){const base=options.test?{online:true,proxy:'direct'}:await N.diagnostics();const profile=vault.active();let apiStatus=null;if(profile){try{const r=await transport(A.request('getMe'),profile.token,controller.signal);apiStatus=r.status;}catch(e){lastNetworkError=publicError(e);}}return {...base,apiStatus,lastError:lastNetworkError};}
    function publicError(e){let text=typeof e?.message==='string'?e.message:'Operation failed';for(const p of vault?.state.profiles||[])if(p.token)text=text.replaceAll(p.token,'[REDACTED]');if(text==='Private host rejected')return 'Ошибка сети: адрес изображения недоступен. Проверьте настройки сети.';if(/^Ошибка сети(?:[: (.]|$)/.test(text)&&!/[\/\\]|https?:/.test(text))return text.slice(0,250);const netCode=text.match(/(?:net::)?ERR_[A-Z0-9_]+/)?.[0];if(netCode)return 'Ошибка сети ('+netCode+'). Проверьте настройки сети.';if(/token|key|connection|profile|storage|vault|HTTP|limit|Invalid|Unsupported|unavailable|permission|expired|changed|dialog|network|rate|file|Image|Tasky|autostart|release/i.test(text)){// Never expose raw URLs or selected paths from exceptions.
        if(!/[\/\\]|https?:|[A-Za-z0-9]{64}/.test(text))return text.slice(0,250);
    }return 'Не удалось выполнить операцию. Проверьте подключение, разрешения и файлы.';}
    // Actual system clipboard only; IPC never accepts arbitrary local paths from a renderer.
    async function clipboardFiles(p,id,epoch){
        if(!win?.isFocused()&&!options.test)throw Error('Clipboard unavailable while window is inactive');
        const max=Number(p.max);if(!Number.isInteger(max)||max<0||max>10)throw Error('Invalid file selection limit');
        let uris=[],text='',image=null,items=null;
        try{if(typeof clipboard.read==='function'){const result=await clipboard.read();if(Array.isArray(result))items=result;}}catch{}
        if(items){
            for(const item of items){if(item.types.includes('text/uri-list')){const blob=await item.getType('text/uri-list');if(blob.size>65536)throw Error('File selection limit');uris.push(...(await blob.text()).split(/\r?\n/).filter(x=>x.startsWith('file://')));} }
            if(!uris.length){const item=items.find(i=>i.types.some(t=>['image/png','image/jpeg','image/webp','image/gif'].includes(t)));if(item){const mime=item.types.find(t=>['image/png','image/jpeg','image/webp','image/gif'].includes(t));const blob=await item.getType(mime);if(blob.size>N.fileLimit(mime))throw Error('Image file too large');image={mime,bytes:Buffer.from(await blob.arrayBuffer())};}else{const plain=items.find(i=>i.types.includes('text/plain'));if(plain){const blob=await plain.getType('text/plain');if(blob.size<=1024*1024)text=await blob.text();}}}
        }else{
            // Legacy Electron clipboard methods. Only native file-list formats, never text/plain paths.
            if(typeof clipboard.readBuffer==='function'){try{const raw=clipboard.readBuffer('text/uri-list');if(raw.length>65536)throw Error('File selection limit');uris=raw.toString('utf8').split(/\r?\n/).filter(x=>x.startsWith('file://'));}catch(e){if(/limit/i.test(e.message))throw e;}
                if(!uris.length&&process.platform==='win32'){try{const raw=clipboard.readBuffer('CF_HDROP');if(raw.length>20&&raw.length<=65536){const off=raw.readUInt32LE(0);if(off>=20&&off<raw.length&&raw.readUInt32LE(16)===1)uris=raw.subarray(off).toString('utf16le').split('\0').filter(Boolean).map(x=>require('node:url').pathToFileURL(x).href);}}catch{}}}
            if(!uris.length){if(typeof clipboard.readImage==='function'){const img=clipboard.readImage();if(img&&!img.isEmpty()){const size=img.getSize();if(size.width*size.height>40000000)throw Error('Image file too large');image={mime:'image/png',bytes:img.toPNG()};}}if(!image&&typeof clipboard.readText==='function')text=await clipboard.readText();}
        }
        checkScope(id,epoch);
        if(uris.length){const selected=[],seen=new Set();for(const uri of new Set(uris)){const raw=require('node:url').fileURLToPath(uri),real=await fsp.realpath(raw),key=process.platform==='win32'?real.toLowerCase():real;if(seen.has(key))continue;seen.add(key);if(selected.length>=max||files.size+imports.size+selected.length>=50)throw Error('File selection limit');const st=await fsp.stat(real),mime=N.mimeFor(real);if(!st.isFile()||st.size>N.fileLimit(mime))throw Error('Unsupported file or file too large');selected.push({id:crypto.randomUUID(),path:real,name:P.safeName(path.basename(real)),mime,size:st.size,mtimeMs:st.mtimeMs});}checkScope(id,epoch);for(const file of selected)files.set(file.id,file);return {files:selected.map(metadata)};}
        if(image){if(max===0)throw Error('File selection limit');const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'}[image.mime];const started=beginImport({name:'screenshot-'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+ext,mime:image.mime,size:image.bytes.length});try{const item=imports.get(started.id);fs.appendFileSync(item.path,image.bytes);item.written=image.bytes.length;return {files:[finishImport(started)]};}catch(e){removeFile(started.id);throw e;}}
        return {files:[],text:String(text||'').slice(0,100000)};
    }
    let revealing=false;
    async function revealKey(profileId){
        const owner=win,selected=vault.get(profileId),epoch=generation;
        const unavailable={notice:'Подтверждение не удалось. Проверьте настройку Windows Hello и используйте установленное приложение в Windows 11 или новее.'};
        if(process.platform!=='win32'||!app.isPackaged||Number(os.release().split('.')[2])<22000)return unavailable;
        if(!selected||!owner?.isFocused()||authBusy||revealing)return {notice:'Просмотр ключа сейчас недоступен.'};
        revealing=true;
        const key=selected.token;
        try{
            const result=await new Promise(resolve=>{
                require('node:child_process').execFile(path.join(process.resourcesPath,'hello.exe'),[],
                    {windowsHide:true,timeout:90000,maxBuffer:256,encoding:'utf8'},
                    (err,out)=>resolve(err?err.code===2?'cancel':'failed':out.trim()==='verified'?'ok':'failed'));
            });
            if(result==='cancel')return {revealed:false};
            if(result!=='ok')return unavailable;
            if(owner!==win||owner.isDestroyed()||!owner.isVisible()||owner.isMinimized()||
                owner.webContents.getURL()!==HOME||generation!==epoch||authBusy||
                vault.get(profileId)!==selected||selected.token!==key)return {revealed:false};
            await dialog.showMessageBox(owner,{type:'info',title:'mwTasky · Ключ подключения',
                message:selected.accountName+' · '+selected.userName,detail:key,buttons:['Закрыть'],cancelId:0});
            return {revealed:true};
        }finally{revealing=false;}
    }
    function menuVisible(fullscreen=win.isFullScreen()){
        return !fullscreen&&vault.state.appSettings?.showMenuBar!==false;
    }
    async function dispatch(command,p={},child=null){if(!p||typeof p!=='object'||Array.isArray(p)||Buffer.byteLength(JSON.stringify(p))>2*1024*1024)throw Error('Invalid bridge request');const profile=SCOPED.has(command)?scoped(p,command):vault.active(),id=profile?.id,epoch=generation;
        switch(command){
        case 'desktopMenuPalette':{
            if(!['light','dark','system'].includes(p.mode)||!['light','dark'].every(k=>p[k]&&['background','foreground'].every(c=>typeof p[k][c]==='string'&&/^#[0-9a-f]{6}$/i.test(p[k][c]))))throw Error('Invalid menu palette');
            if(nativeTheme.themeSource!==p.mode)nativeTheme.themeSource=p.mode;
            if(process.platform==='win32'&&typeof Menu.setHighlightColors==='function'){
                try{Menu.setHighlightColors({light:{background:p.light.background,foreground:p.light.foreground},dark:{background:p.dark.background,foreground:p.dark.foreground}});}catch{/* OS-managed menu stays available */}
            }
            return {saved:true};}
        case 'desktopMenuReady':{
            // Preserve the application menu and its native accelerators; hide
            // only the native bar once the renderer's own menu is available.
            if(!win||win.isDestroyed())throw Error('Window unavailable');
            win.setAutoHideMenuBar(false);win.setMenuBarVisibility(false);return {ready:true,visible:menuVisible()};}
        case 'interfaceScale':{
            if(!win||win.isDestroyed())throw Error('Window unavailable');
            if(p.percent!==undefined){
                if(!Number.isInteger(p.percent)||p.percent<75||p.percent>150)throw Error('Invalid zoom');
                win.webContents.setZoomFactor(p.percent/100);
            }
            return {percent:Math.round(win.webContents.getZoomFactor()*100)};
        }
        case 'desktopMenuAction':{
            if(!win||win.isDestroyed())throw Error('Window unavailable');const wc=win.webContents;
            switch(p.action){
                case 'quit':void requestQuit();break;
                case 'undo':wc.undo();break;case 'redo':wc.redo();break;
                case 'cut':wc.cut();break;case 'copy':wc.copy();break;case 'paste':wc.paste();break;case 'selectAll':wc.selectAll();break;
                case 'resetZoom':wc.setZoomFactor(1);break;
                case 'zoomIn':wc.setZoomLevel(Math.min(5,wc.getZoomLevel()+1));break;
                case 'zoomOut':wc.setZoomLevel(Math.max(-4,wc.getZoomLevel()-1));break;
                case 'togglefullscreen':win.setFullScreen(!win.isFullScreen());break;
                default:throw Error('Invalid desktop menu action');
            }return {done:true};}
        case 'taskWindow':return openTaskWindow(p);
        case 'boot':if(child){
            const state=snapshot();
            return {...state,profiles:state.profiles.filter(item=>item.id===child.profile),appVersion:app.getVersion(),openUpdateHistory:false};
        }
            return {...snapshot(),appVersion:app.getVersion(),openUpdateHistory:shouldOpenUpdateHistory(),historyFrom:vault.state.updateHistoryVersion||''};
        case 'connectionNotice':{
            const saved=vault.state.noticeUrl||'';
            if(p.action==='device')return {os:os.type(),version:os.release(),architecture:process.arch,
                savedUrl:saved,persistent:vault.persistent};
            if(p.action==='clear')return vault.transaction(()=>{delete vault.state.noticeUrl;return {cleared:true};});
            const url=p.url,body=p.body;
            let target;
            try{target=new URL(url);}catch{return {status:0};}
            if(p.confirmed!==true||typeof url!=='string'||typeof body!=='string'||Buffer.byteLength(body)>32768||
                url.length>4096||!/^https:\/\/[^/?#]/i.test(url)||target.username||target.password||/[\s\\#]/.test(url)||
                vault.state.profiles.some(x=>x.token&&body.includes(x.token)))return {status:0};
            const report=JSON.parse(body);
            if(report.app_name!=='mwTasky'||report.workspace_id!==profile.accountId||report.user_id!==profile.userId)return {status:0};
            checkScope(id,epoch);
            if(url!==saved)vault.transaction(()=>{vault.state.noticeUrl=url;});
            // Isolated from Tasky authentication, the Chromium cookie store and redirects.
            try{
                const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json; charset=utf-8'},
                    redirect:'manual',credentials:'omit',signal:AbortSignal.timeout(12000),body});
                void res.body?.cancel().catch(()=>{});
                return {status:res.status};
            }catch{throw Error('Webhook delivery failed');}
        }
        case 'login':return authenticate(String(p.token||'').trim(),null);
        case 'profiles':{
            if(p.action==='list')return snapshot();
            if(p.action==='switch'){const selected=vault.get(p.id);if(!selected)throw Error('Connection missing');return authenticate(selected.token,selected.id);}
            if(p.action==='remove'){if(authBusy)throw Error('Connection verification in progress');const was=id===p.id;const out=vault.remove(p.id);if(was)resetSession();return out;}
            if(p.action==='reveal')return revealKey(p.id);
            if(p.action==='legacy'||p.action==='removeLegacy')return snapshot();throw Error('Invalid profile action');}
        case 'logout':if(authBusy)throw Error('Connection verification in progress');vault.logout();resetSession();return {done:true};
        case 'commentStop':{
            const entry=commentRequests.get(p.job);
            if(entry&&entry.child===child&&entry.id===id&&entry.epoch===epoch)entry.stop.abort();
            return {};
        }
        case 'send':{
            const job=p.commentJob;
            let result;
            if(job){
                if(!/^[a-f0-9]{32}$/.test(job)||commentRequests.has(job)||!['addComment','uploadTaskFile'].includes(p.operation))throw Error('Invalid comment job');
                const stop=new AbortController();
                commentRequests.set(job,{child,id,epoch,stop});
                delete p.commentJob;
                try{result=await send(p,profile,epoch,AbortSignal.any([controller.signal,stop.signal]));}
                finally{commentRequests.delete(job);}
            }else result=await send(p,profile,epoch);
            if(epoch===generation&&p.method!=='GET'&&result.status>=200&&result.status<300){
                if(child)signal('taskChanged',id);
                for(const other of taskWindows.values())if(other!==child&&!other.window.isDestroyed())
                    other.window.webContents.send('tasky:signal','taskChanged',id);
            }
            return result;
        }
        case 'avatar':return avatar(p.user_id,id,epoch);
        case 'timerHistory':if(p.action==='read')return {task_id:profile?.extras?.lastTimerTaskId||null};if(p.action==='write'&&!P.pos(p.task_id))throw Error('Invalid task ID');if(!['write','clear'].includes(p.action))throw Error('Invalid action');return vault.transaction(()=>{const e=vault.get(id).extras||={};e.lastTimerTaskId=p.action==='write'?p.task_id:null;return {saved:true};});
        case 'aiStop':{
            const active=aiRequests.get(p.job);
            if(active)active.abort();
            return {};
        }
        case 'aiProvider':{
            const request=p.stream?new AbortController():null;
            if(request){
                if(typeof p.job!=='string'||!/^[a-f0-9-]{36}$/.test(p.job)||aiRequests.has(p.job))throw Error('Invalid AI job');
                aiRequests.set(p.job,request);
            }
            const requestSignal=request?AbortSignal.any([controller.signal,request.signal]):controller.signal;
            try{
                return await require('./ai-provider.cjs').request(p,profile,requestSignal,
                    (key,value)=>vault.transaction(()=>{const q=vault.get(id);q.aiSecrets||={};if(value)q.aiSecrets[key]=value;else delete q.aiSecrets[key];}),
                    chunk=>{if(!requestSignal.aborted&&generation===epoch&&vault.active()?.id===id)signal('aiChunk',{job:p.job,chunk});});
            }catch(error){
                const code=error.cause?.code||error.code||error.cause?.errors?.[0]?.code;
                if(typeof code==='string'&&/^[A-Z][A-Z0-9_]{1,60}$/.test(code))
                    throw Error('Ошибка сети ('+code+')');
                if(error instanceof TypeError&&/fetch failed|terminated/i.test(error.message))
                    throw Error('Ошибка сети: соединение с провайдером прервано');
                throw error;
            }finally{
                if(request&&aiRequests.get(p.job)===request)aiRequests.delete(p.job);
            }
        }
        case 'uiState':{
            if(p.action==='read'){
                if(!child&&profile?.sharedConfig?.folder)syncShared(id,false);
                const state=profile?.uiState||{};
                if(child)child.base=C.cleanUI(state);else uiReadBase=C.cleanUI(state);
                return {state};
            }
            if(p.action!=='write'||!p.state||typeof p.state!=='object'||Array.isArray(p.state)||Buffer.byteLength(JSON.stringify(p.state))>1024*1024)throw Error('Invalid saved state');
            const input=C.cleanUI(p.state),base=child?child.base:uiReadBase;
            if(child&&!base)throw Error('Task window not ready');
            vault.transaction(()=>{
                const q=vault.get(id),current=C.cleanUI(q.uiState);
                const merged=child?{...current}:q.sharedConfig?.folder?C.mergeUI(current,base||current,input):{...input};
                // Each renderer writes only drafts it has actually edited.
                for(const key of ['drafts','descriptionDrafts']){
                    const map={...current[key]},before=base?.[key]||{},after=input[key];
                    for(const k of new Set([...Object.keys(before),...Object.keys(after)])){
                        if(child&&k!==String(child.id)||JSON.stringify(before[k])===JSON.stringify(after[k]))continue;
                        if(after[k])map[k]=after[k];else if(JSON.stringify(map[k])===JSON.stringify(before[k]))delete map[k];
                    }
                    merged[key]=map;
                }
                q.uiState=merged;
            });
            if(child)child.base=input;else{uiReadBase=input;syncShared(id);}
            return {saved:true};
        }
        case 'profileConfig':{if(p.action==='read')return C.status(profile);if(p.action==='sync'){syncShared(id);return C.status(vault.get(id));}if(p.action==='disconnect'){vault.transaction(()=>{delete vault.get(id).sharedConfig;});return C.status(vault.get(id));}if(p.action!=='choose')throw Error('Invalid profile config action');if(dialogBusy)throw Error('File dialog already open');dialogBusy=true;try{const result=await dialog.showOpenDialog(win,{title:'Папка внешнего конфига профиля',properties:['openDirectory','createDirectory']});checkScope(id,epoch);if(result.canceled||!result.filePaths[0])return C.status(profile);const folder=await fsp.realpath(result.filePaths[0]);checkScope(id,epoch);vault.transaction(()=>{const q=vault.get(id);if(q.sharedConfig?.folder!==folder)q.sharedConfig={folder};});syncShared(id);return C.status(vault.get(id));}finally{dialogBusy=false;}}
        case 'trayTask':{
            const t=p.task;
            dockTask=t&&P.pos(t.id)&&typeof t.title==='string'&&Number.isFinite(t.total)?
                {profile:id,id:t.id,title:t.title.slice(0,300),total:Math.max(0,t.total),stamp:0,canStart:t.canStart===true}:null;
            syncTray();return {};
        }
        case 'soundFile':{
            const extensions=['mp3','wav','ogg','m4a','aac','flac','opus','webm'];
            if(p.pick){
                const result=await dialog.showOpenDialog(win,{title:'Выберите звук',properties:['openFile'],filters:[{name:'Аудио',extensions}]});
                checkScope(id,epoch);
                return result.canceled?{}:{path:result.filePaths[0]};
            }
            const file=p.path;
            if(typeof file!=='string'||!path.isAbsolute(file)||/^[\x5c/]{2}/.test(file)||!extensions.includes(path.extname(file).slice(1).toLowerCase()))throw Error('Invalid audio path');
            const st=await fsp.lstat(file);
            if(!st.isFile()||!st.size||st.size>5242880)throw Error('Invalid audio file');
            const handle=await fsp.open(file,'r');
            try{
                const data=Buffer.alloc(st.size);
                const {bytesRead}=await handle.read(data,0,data.length,0);
                if(bytesRead!==st.size||!(/^(ID3|RIFF|OggS|fLaC)/.test(data.toString('latin1',0,4))||data.toString('latin1',4,8)==='ftyp'||data[0]===255&&(data[1]&224)===224||data.toString('hex',0,4)==='1a45dfa3'))throw Error('Unsupported audio');
                checkScope(id,epoch);
                return {audio:data.toString('base64')};
            }finally{await handle.close();}
        }
        case 'timerDock':if(p.action==='write'){const c=p.collapsed;if(c!==null&&(!c||!P.pos(c.id)||typeof c.running!=='boolean'||!Number.isSafeInteger(c.work_time)||c.work_time<0||c.stamp!==null&&(!Number.isSafeInteger(c.stamp)||c.stamp<0)||c.hidden!==undefined&&typeof c.hidden!=='boolean'||c.state!=null&&!['open','done','review','deferred'].includes(c.state)))throw Error('Invalid timer state');vault.transaction(()=>{(vault.get(id).extras||={}).collapsed=c;});}else if(p.action!=='read')throw Error('Invalid action');return {collapsed:vault.get(id).extras?.collapsed||null};
        case 'projectIconImport':if(p.action==='write'||p.action==='clear'){const clean=p.action==='clear'?{}:validateIcons(p.catalogue);vault.transaction(()=>{(vault.get(id).extras||={}).icons=clean;});}else if(p.action!=='read')throw Error('Invalid action');return {catalogue:vault.get(id).extras?.icons||{}};
        case 'copy':if(typeof p.text!=='string'||p.text.length>100000)throw Error('Invalid clipboard text');clipboard.writeText(p.text);return {done:true};
        case 'openWeb':{const raw=String(p.url||''),url=new URL(raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||raw.length>8192)throw Error('Invalid web URL');await shell.openExternal(url.href);return {done:true};}
        case 'takeTaskLink':{const url=taskUrl;taskUrl=null;return {url};}
        case 'linkSettings':await dialog.showMessageBox(win,{message:'Ссылки Tasky',detail:'Вставьте HTTPS-ссылку на задачу в приложении. Автоматическое перенаправление HTTPS из браузера требует настройки владельцем домена. Для интеграций доступна схема mwtaskyandroid.'});return {done:true};
        case 'takeNotificationInbox':{const show=notificationInbox;notificationInbox=false;return {show};}
        case 'updates':
            if(p.action==='status')return updateState;
            if(p.action==='releaseDates')return U.releaseDates(p.page);
            if(p.action==='history')return {markdown:await fsp.readFile(path.join(__dirname,'../CHANGELOG.md'),'utf8')};
            if(p.action==='historySeen'){markUpdateHistorySeen();return {};}
            if(p.action==='settings')return appPrefs();
            if(p.action==='configure')return dispatch('desktopSettings',{...p,action:'write'});if(p.action&&!['check','install'].includes(p.action))throw Error('Invalid update action');return checkUpdates({action:p.action||'check'});
        case 'desktopSettings':{if(p.action==='read')return {...appPrefs(),trayAvailable:!!tray&&!tray.isDestroyed(),storageWarning:vault.warning,updateProgress};if(p.action!=='write')throw Error('Invalid settings action');const previous=appPrefs();if(p.autoStart!==undefined&&!!p.autoStart!==previous.autoStart)setAutostart(!!p.autoStart);const result=vault.transaction(()=>{vault.state.appSettings={showMenuBar:p.showMenuBar===undefined?previous.showMenuBar:p.showMenuBar!==false,closeToTray:p.closeToTray===undefined?previous.closeToTray:p.closeToTray!==false,autoStart:p.autoStart===undefined?previous.autoStart:!!p.autoStart,autoCheckUpdates:p.autoCheckUpdates===undefined?previous.autoCheckUpdates:p.autoCheckUpdates===true,autoDownloadUpdates:p.autoDownloadUpdates===undefined?previous.autoDownloadUpdates:p.autoDownloadUpdates===true,autoInstallUpdates:p.autoInstallUpdates===undefined?previous.autoInstallUpdates:p.autoInstallUpdates===true};return {...appPrefs(),trayAvailable:!!tray&&!tray.isDestroyed(),storageWarning:vault.warning};});
            if(result.showMenuBar!==previous.showMenuBar&&win&&!win.isDestroyed())signal('menuVisibility',menuVisible());
            return result;}
        case 'networkDiagnostics':return networkDiagnostics();
        case 'retryNetwork':retryNetwork();return {done:true};
        case 'deviceNotifications':{if(!profile)throw Error('No connection');
            if(p.action==='localReads')return {ids:profile.feed?.localReads||[]};
            if(p.action==='markRead'){
                if(!Array.isArray(p.ids)||p.ids.length>500||p.ids.some(v=>typeof v!=='string'||!v||v.length>128))throw Error('Invalid event IDs');
                vault.transaction(()=>{
                    const f=vault.get(id).feed||={};
                    const read=new Set([...(f.localReads||[]),...p.ids]);
                    f.localReads=[...read];
                    f.pending=(f.pending||[]).filter(e=>!read.has(e.id));
                });
                syncTray();
                if(!vault.get(id).feed.pending.length)closeNotice();
                const update={profile:id,ids:p.ids};
                if(child)signal('taskReads',update);
                for(const other of taskWindows.values())if(other!==child&&!other.window.isDestroyed())
                    other.window.webContents.send('tasky:signal','taskReads',update);
                return {ok:true};
            }
            if(p.action==='acknowledge'){const through=profile.feed?.sequence||0;acknowledge(id,through);return deviceSnapshot(vault.get(id));}if(p.action==='write'){vault.transaction(()=>{const f=vault.get(id).feed||={},before=P.settings(f.settings),cfg=P.settings(p.settings);f.settings=cfg;f.configVersion=(f.configVersion||0)+1;if(!before.enabled&&cfg.enabled){f.baseline=false;f.watermark='';f.atWatermark=[];}});syncShared(id);nextPoll=0;if(!P.settings(vault.get(id).feed.settings).enabled)closeNotice();else void poll();syncTray();}else if(p.action==='check'){nextPoll=0;await poll();checkScope(id,epoch);}else if(p.action==='test'){if(!Notification.isSupported())throw Error('System notification unavailable');const object=new Notification({title:'mwTasky',body:'Проверка системных уведомлений',icon:nativeImage.createFromBuffer(iconPng(64))});testNotice=object;object.on('failed',()=>{if(vault.get(id))try{vault.transaction(()=>{(vault.get(id).feed||={}).error='Системное уведомление не доставлено';});}catch{}});object.show();}else if(p.action!=='read')throw Error('Invalid action');return deviceSnapshot(vault.get(id));}
        case 'pick':{if(dialogBusy)throw Error('File dialog already open');dialogBusy=true;try{const result=await dialog.showOpenDialog(child?.window||win,{title:'Выбрать файлы',properties:['openFile',...(p.multiple?['multiSelections']:[])],filters:p.photo?[{name:'Изображения',extensions:['jpg','jpeg','png']}]:undefined});checkScope(id,epoch);if(result.canceled)return [];if(result.filePaths.length>10||files.size+imports.size+result.filePaths.length>50)throw Error('File selection limit');const selected=[];for(const raw of result.filePaths){const real=await fsp.realpath(raw),st=await fsp.stat(real),mime=N.mimeFor(real);if(!st.isFile()||st.size>N.fileLimit(mime)||p.photo&&!['image/png','image/jpeg'].includes(mime))throw Error('Unsupported file or file too large');selected.push({id:crypto.randomUUID(),path:real,name:P.safeName(path.basename(real)),mime,size:st.size,mtimeMs:st.mtimeMs});}checkScope(id,epoch);for(const file of selected)files.set(file.id,file);return selected.map(({id,name,mime,size})=>({id,name,mime,size}));}finally{dialogBusy=false;}}
        case 'importFile':if(p.action==='taskImage'){
            if(!P.pos(p.task_id)||!P.pos(p.file_id))throw Error('Invalid attachment ID');
            const address=P.BASE+'/tasks/'+p.task_id+'/files/'+p.file_id;
            const response=await N.publicResponse(address,{signal:controller.signal,firstAuthenticated:true,headers:{'X-Api-Key':profile.token}});
            const bytes=await N.readLimited(response.body,15*1024*1024);
            checkScope(id,epoch);
            if(!bytes.length)throw Error('Empty image');
            const temp=beginImport({name:p.name,mime:p.mime,size:bytes.length});
            try{const item=imports.get(temp.id);fs.writeFileSync(item.path,bytes);item.written=bytes.length;return finishImport(temp);}
            catch(error){fs.rmSync(imports.get(temp.id)?.path||path.join(importRoot,temp.id),{force:true});imports.delete(temp.id);throw error;}
        }if(p.action==='begin')return beginImport(p);if(p.action==='append')return appendImport(p);if(p.action==='finish')return finishImport(p);throw Error('Invalid file import action');
        case 'clipboardFiles':return clipboardFiles(p,id,epoch);
        case 'release':if(Array.isArray(p.ids))for(const id of p.ids.slice(0,50))removeFile(id);return {done:true};
        case 'previewImage':{if(p.local_file_id!==undefined){const f=files.get(p.local_file_id);if(!f||!Number.isSafeInteger(f.size)||f.size<1||f.size>15*1024*1024)throw Error('File selection expired');const st=await fsp.stat(f.path);if(!st.isFile()||st.size!==f.size||st.mtimeMs!==f.mtimeMs)throw Error('Selected file changed');const blob=await fs.openAsBlob(f.path,{type:f.mime});const bytes=Buffer.from(await blob.arrayBuffer());checkScope(id,epoch);if(bytes.length!==f.size)throw Error('Selected file changed');return {data_url:N.encodePreview(nativeImage,bytes,{thumbnail:true})};}const attachment=Object.hasOwn(p,'task_id');if(attachment&&(!P.pos(p.task_id)||!P.pos(p.file_id)))throw Error('Invalid file ID');const url=attachment?P.BASE+'/tasks/'+p.task_id+'/files/'+p.file_id:p.url;const data_url=await N.preview(nativeImage,url,{token:attachment?profile.token:null,attachment,onlyTasky:!attachment&&p.allowExternal!==true,thumbnail:p.thumbnail===true,resolveImage:p.resolveImage===true,signal:controller.signal});checkScope(id,epoch);return p.resolveImage===true?data_url:{data_url};}
        default:throw Error('Unknown bridge command');}
    }
    function childCommand(entry,command,p){
        if(entry.epoch!==generation||entry.profile!==vault.active()?.id||authBusy)throw Error('Connection changed');
        if(command==='send'){
            const prefix='/v2/tasks/'+entry.id;
            const url=new URL(p.url);
            if(p.method!=='GET'&&(url.origin!=='https://api.tasky.online'||!(url.pathname===prefix||url.pathname.startsWith(prefix+'/'))))
                throw Error('Action outside current task');
            return;
        }
        if(['commentStop','boot','taskWindow','avatar','uiState','copy','previewImage','pick','importFile','clipboardFiles','release','openWeb','timerHistory'].includes(command))return;
        if(['projectIconImport','timerDock'].includes(command)&&p.action==='read')return;
        if(command==='deviceNotifications'&&['localReads','markRead'].includes(p.action))return;
        throw Error('Unavailable in task window');
    }
    function openTaskWindow(p){
        const id=p.taskId,profile=vault.active();
        if(authBusy||!profile||profile.id!==p.expectedProfileId||!Number.isSafeInteger(id)||id<1)throw Error('Invalid task or connection');
        const existing=taskWindows.get(id)?.window;
        if(existing&&!existing.isDestroyed()){
            if(existing.isMinimized())existing.restore();
            if(p.readOnOpen)existing.webContents.send('tasky:signal','taskReadOnOpen');
            existing.show();existing.focus();return {opened:true};
        }
        const child=new BrowserWindow({parent:win,modal:false,title:'mwTasky · #'+id,width:1050,height:780,
            minWidth:360,minHeight:420,show:false,icon:nativeImage.createFromBuffer(iconPng()),
            webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,
                webSecurity:true,nodeIntegration:false,webviewTag:false,allowRunningInsecureContent:false,
                devTools:!app.isPackaged,additionalArguments:['--mwtasky-task='+id,'--mwtasky-panel='+(p.comments?'comments':'details'),
                    '--mwtasky-read='+(p.readOnOpen?'yes':'no')]}});
        const entry={id,window:child,profile:profile.id,epoch:generation};
        taskWindows.set(id,entry);
        const wc=child.webContents;
        child.setMenuBarVisibility(false);
        wc.setWindowOpenHandler(()=>({action:'deny'}));
        for(const name of ['will-navigate','will-redirect','will-attach-webview'])wc.on(name,e=>e.preventDefault());
        wc.on('before-input-event',(e,k)=>{
            if(k.type==='keyDown'&&(k.control||k.meta)&&k.code==='KeyR'){
                e.preventDefault();if(!k.isAutoRepeat)wc.send('tasky:signal','manualRefresh');
            }
        });
        child.once('ready-to-show',()=>{if(!child.isDestroyed())child.show();});
        child.on('close',e=>{
            if(quitting||entry.flushed)return;
            e.preventDefault();
            if(entry.closing)return;
            entry.closing=true;
            Promise.race([wc.executeJavaScript('Promise.resolve(window.taskyPersist?.())'),new Promise(resolve=>setTimeout(resolve,3000))])
                .catch(()=>{}).finally(()=>{entry.flushed=true;if(!child.isDestroyed())child.close();});
        });
        child.on('closed',()=>{if(taskWindows.get(id)===entry)taskWindows.delete(id);});
        return child.loadURL(HOME).then(()=>({opened:true}),error=>{if(!child.isDestroyed())child.destroy();throw error;});
    }
    function createWindow(){const icon=nativeImage.createFromBuffer(iconPng());win=new BrowserWindow({title:'mwTasky',width:1280,height:840,minWidth:320,minHeight:360,show:false,icon,webPreferences:{autoplayPolicy:'no-user-gesture-required',preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,allowRunningInsecureContent:false,devTools:!app.isPackaged}});const wc=win.webContents;
        win.on('enter-full-screen',()=>signal('menuVisibility',false));
        win.on('leave-full-screen',()=>signal('menuVisibility',menuVisible(false)));
        wc.on('before-input-event',(event,input)=>{
            if(input.type!=='keyDown'||input.alt||input.shift||input.isComposing)return;
            if(!(input.control||input.meta)||input.code!=='KeyR'&&input.key.toLowerCase()!=='r')return;
            event.preventDefault();
            if(!input.isAutoRepeat)signal('manualRefresh');
        });
        wc.setWindowOpenHandler(()=>({action:'deny'}));wc.on('will-navigate',e=>e.preventDefault());wc.on('will-redirect',e=>e.preventDefault());wc.on('will-attach-webview',e=>e.preventDefault());win.on('close',e=>{if(!quitting){e.preventDefault();if(appPrefs().closeToTray&&tray&&!tray.isDestroyed()){signal('pause');win.hide();}else void requestQuit();}});win.on('closed',()=>{win=null;});win.on('hide',()=>signal('pause'));win.on('minimize',()=>signal('pause'));win.on('show',()=>signal('resume'));win.on('restore',()=>signal('resume'));wc.on('did-finish-load',()=>{if(taskUrl)signal('link');if(notificationInbox)signal('notification');});win.once('ready-to-show',()=>{if(!process.argv.includes('--hidden')||!tray)win.show();});return win.loadURL(HOME);}
    async function flushRenderer(){if(win&&!win.isDestroyed())return Promise.race([win.webContents.executeJavaScript('Promise.resolve(window.taskyPersist?.()).then(()=>window.TaskyPreferences?.flush())'),new Promise(resolve=>setTimeout(()=>resolve(false),5000))]);}
    async function requestQuit(alreadyFlushed=false){if(quittingRequested)return;quittingRequested=true;if(alreadyFlushed!==true)try{await flushRenderer();}catch{}
        await Promise.allSettled([...taskWindows.values()].map(({window})=>Promise.race([
            window.webContents.executeJavaScript('Promise.resolve(window.taskyPersist?.())'),new Promise(resolve=>setTimeout(resolve,3000))])));
        quitting=true;app.quit();}
    const ready=app.whenReady().then(async()=>{
        vault=new Vault(path.join(app.getPath('userData'),'connections.enc'),options.safeStorage||safeStorage,process.platform);try{fs.rmSync(importRoot,{recursive:true,force:true});}catch{}
        // Before the renderer reads any settings, upgrade every linked config,
        // including inactive connections. A failed file sync is reported per
        // profile, and must not prevent startup or erase saved local settings.
        for(const profile of vault.snapshot().profiles)if(profile.id!==vault.active()?.id)syncShared(profile.id,false);
        resetSession();
        session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));session.defaultSession.setPermissionCheckHandler(()=>false);
        protocol.handle('tasky',async request=>{try{const u=new URL(request.url);if(u.host!=='app'||u.search||u.hash||request.method!=='GET'||!FILES.has(u.pathname.slice(1)))return new Response('Not found',{status:404});const name=u.pathname.slice(1),bytes=await fsp.readFile(path.join(ASSETS,name));const type=name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'application/javascript; charset=utf-8';return new Response(bytes,{headers:{'Content-Type':type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}});}catch{return new Response('Not found',{status:404});}});
        ipcMain.handle('tasky:request',async(event,command,parameters)=>{try{
            const sender=event.sender,child=[...taskWindows.values()].find(c=>!c.window.isDestroyed()&&c.window.webContents===sender);
            if(!win||(!child&&sender!==win.webContents)||event.senderFrame!==sender.mainFrame||event.senderFrame.url!==HOME)throw Error('Invalid bridge sender');
            if(child)childCommand(child,command,parameters||{});
            if(typeof command!=='string'||command.length>40)throw Error('Invalid command');return {ok:true,value:await dispatch(command,parameters,child)};}catch(e){const error=publicError(e);if(/Ошибка сети|HTTP|Media unavailable|network/i.test(error))lastNetworkError=error;return {ok:false,error};}});
        try{if(!options.test){tray=new Tray(nativeImage.createFromBuffer(iconPng(64)));tray.on('click',ensureWindow);tray.on('mouse-enter',syncTray);syncTray();}}catch{tray=null;}
        Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Файл',submenu:[{label:'Выход',accelerator:'CmdOrCtrl+Q',click:requestQuit}]},{label:'Правка',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},{label:'Вид',submenu:[{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]}]));
        if(app.isPackaged)app.setAsDefaultProtocolClient(PROTOCOL);
        await createWindow();hydrateOwn();if(!options.test){await restoreReady();if(updateReady&&U.installOnStartup(true,updateReady.installerStarted)){try{const result=await checkUpdates({silent:true,action:'startup'});if(result.installing)return win;}catch(e){lastNetworkError=publicError(e);}}wasOnline=require('electron').net.isOnline();pollTimer=setInterval(()=>{const online=require('electron').net.isOnline();if(online&&!wasOnline)retryNetwork();wasOnline=online;const active=vault.active();if(active?.sharedConfig?.folder&&Date.now()-lastSharedPoll>=15000){lastSharedPoll=Date.now();syncShared(active.id);}void poll();void timerController.refresh();if(timerController.visible?.stamp)syncTray();
            signal('feedTick');},5000);void poll();void timerController.refresh(true);const automatic=()=>{if(!quitting&&appPrefs().autoCheckUpdates)void checkUpdates({silent:true}).catch(e=>{lastNetworkError=publicError(e);});};updateTimer=setInterval(automatic,6*60*60*1000);setTimeout(automatic,20000).unref();powerMonitor.on('resume',()=>{retryNetwork();void timerController.refresh(true);signal('resume');});}return win;
    });
    app.on('second-instance',(_event,args)=>{const incoming=parseIncoming(args);if(incoming)taskUrl=incoming;ensureWindow();if(incoming)signal('link');});
    app.on('activate',()=>{if(!win&&!quitting)void createWindow();else ensureWindow();});
    app.on('window-all-closed',()=>{quitting=true;app.quit();});
    app.on('before-quit',()=>{quitting=true;controller.abort();clearFiles();if(pollTimer)clearInterval(pollTimer);if(updateTimer)clearInterval(updateTimer);closeNotice();closeTimerNotice();if(tray&&!tray.isDestroyed())tray.destroy();});
    return {ready,getWindow:()=>win,quit:requestQuit};
}
module.exports={run,parseIncoming,validateIcons};
