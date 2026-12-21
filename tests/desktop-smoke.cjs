'use strict';
// Executed inside the actual Electron process on the GitHub-hosted desktop runners.
const {app,nativeImage,Menu}=require('electron');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');
// The Linux CI display is Xvfb, not a hardware-accelerated desktop.
// This affects only the test entry point, before Electron becomes ready.
if(process.platform==='linux'){
    app.commandLine.appendSwitch('ozone-platform','x11');
    app.disableHardwareAcceleration();
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function validateScreenshot(image){
    if(image.isEmpty())throw Error('Screenshot is empty');
    const {width,height}=image.getSize();
    if(width<100||height<100)throw Error(`Screenshot dimensions too small: ${width}x${height}`);
    // Reject a solid/blank frame rather than treating it as a valid screenshot.
    const bitmap=image.resize({width:32,height:32}).toBitmap(),colors=new Set();
    for(let i=0;i+3<bitmap.length;i+=4){if(bitmap[i+3])colors.add(bitmap.readUInt32LE(i));if(colors.size>=8)return image;}
    throw Error('Screenshot contains no visible UI detail');
}
async function captureScreenshot(win){
    console.log('Capturing desktop screenshot');
    win.show();
    await delay(500);
    let last;
    for(let attempt=1;attempt<=4;attempt++){
        try{return validateScreenshot(await win.webContents.capturePage());}
        catch(e){last=e;console.warn(`Electron capturePage attempt ${attempt}/4: ${e.message}`);await delay(attempt*300);}
    }
    if(process.platform==='linux'){
        // Independent X11 capture of the actual test window, not a mock image.
        // GitHub's Linux matrix is x64; X11 window IDs are 32-bit values.
        const xid='0x'+win.getNativeWindowHandle().readUInt32LE(0).toString(16);
        const execFile=require('node:util').promisify(require('node:child_process').execFile);
        for(let attempt=1;attempt<=2;attempt++){
            try{
                console.log(`X11 screenshot fallback ${attempt}/2 (window ${xid})`);
                const {stdout}=await execFile('import',['-silent','-window',xid,'png:-'],{encoding:'buffer',timeout:10000,maxBuffer:32*1024*1024});
                return validateScreenshot(nativeImage.createFromBuffer(stdout));
            }catch(e){last=e;console.warn(`X11 screenshot attempt ${attempt}/2: ${e.message}`);await delay(500);}
        }
    }
    throw Error('All screenshot captures failed: '+(last?.message||'unknown error'));
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tasky-desktop-ci-'));app.setPath('userData',dir);
const me={account:{id:123,name:'CI Workspace',domain:'ci'},user:{id:10,name:'CI User',role:'admin',group_id:3},apikey:{id:'ci-key',scopes:['tasks:read','tasks:write','account:read','comments:read','projects:read','projects:write','reports:read','notifications:read']}};
const task={id:5513,title:'Desktop fixture task',state:'open',resp_id:10,created_by:10,projects:[],body_markdown:'**Desktop fixture description**',files:{},work_time:600,coworkers:[],subtasks:[],comments:0};
const wrap=data=>({status:200,text:JSON.stringify(data),ms:1,retryAfter:''});
const transport=async request=>{switch(request.operation){case 'getMe':return wrap(me);case 'listTasks':return wrap({total:request.url.includes('done')?0:1,tasks:request.url.includes('done')?[]:[task],linked:{projects:[],stages:{}}});case 'getTask':return wrap({task,linked:{projects:[],stages:{},subtasks:[]}});case 'updateTask':{const body=JSON.parse(request.body.text);Object.assign(task,body);return wrap({task,changed:Object.keys(body)});}case 'getWorktimeReport':return wrap(request.url.includes('done')?{users:[],total:{tasks:0,work_time:0}}:
    {users:[{user_id:10,group_id:3,tasks:1,work_time:600,task_ids:[task.id]}],total:{tasks:1,work_time:600}});
case 'listUsers':return wrap({users:[me.user],groups:[{id:3,name:'CI Dept'}]});case 'listProjects':return wrap({projects:request.url.includes('favorite=1')?[{id:301,name:'CI favorite project',fav:1}]:[],total:request.url.includes('favorite=1')?1:0});case 'listCustomFields':return wrap({custom_fields:[]});case 'getActiveTimer':return wrap({timer:null});case 'listNotifications':return wrap({events:[],linked:{}});case 'getTaskFeed':return wrap({events:[{id:'66f1c0a2b3e4d5f6a7b8c9d1',type:'resp_changed',owner_id:10,created_at:'2026-12-01 09:00:00'}]});case 'listComments':return wrap({comments:[{id:'66f1c0a2b3e4d5f6a7b8c9d2',owner_id:10,created_at:'2026-12-02 09:00:00',text:'Latest CI comment'}]});default:return wrap({});}};
// The injected encryption adapter is test-only and cannot be selected in a packaged app.
const key=crypto.randomBytes(32),safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',encryptString(text){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),bytes=Buffer.concat([cipher.update(text),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),bytes]);},decryptString(bytes){const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(12,28));return Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString();}};
// An inactive, already configured connection from an older installed build.
// A real startup must migrate its external JSON without opening its settings.
const C=require('../desktop/profile-config.cjs'),{Vault}=require('../desktop/vault.cjs');
const sharedDir=path.join(dir,'shared');fs.mkdirSync(sharedDir);
const savedAppearance={mode:'dark',first:'#274c77',second:'#b56576',gradient:true,intensity:65,cardSpread:60,noise:true,noiseIntensity:43,pattern:'diamonds',patternElements:true};
const oldProfile={id:'legacy-inactive',accountId:999,userId:987,keyId:'old-key',accountName:'Old Workspace',userName:'Old User',token:'tasky_abc123_legacy_fixture_secret',lastUsedAt:0,uiState:{appearance:savedAppearance},feed:{},sharedConfig:{folder:sharedDir}};
C.sync(oldProfile);const legacyFile=path.join(sharedDir,C.fileName(oldProfile));const legacyConfig=JSON.parse(fs.readFileSync(legacyFile,'utf8'));legacyConfig.schema=1;legacyConfig.profile.keyPrefix='task…';delete legacyConfig.settings.ui.appearance;delete legacyConfig.settings.ui.feedDisplay;delete legacyConfig.settings.ui.userPresets;delete oldProfile.sharedConfig.base.ui.appearance;delete oldProfile.sharedConfig.base.ui.feedDisplay;delete oldProfile.sharedConfig.base.ui.userPresets;fs.writeFileSync(legacyFile,JSON.stringify(legacyConfig));
const seedVault=new Vault(path.join(dir,'connections.enc'),safeStorage);seedVault.transaction(()=>{seedVault.state.profiles=[oldProfile];});
const runtime=require('../desktop/main.cjs').run({test:true,transport,safeStorage});
const deadline=Date.now()+60000;
(async()=>{const win=await runtime.ready;assert.deepEqual(JSON.parse(fs.readFileSync(legacyFile,'utf8')).settings.ui.appearance,savedAppearance,'Startup must export the saved theme for inactive connections');assert.equal(JSON.parse(fs.readFileSync(legacyFile,'utf8')).profile.keyPrefix,'abc123…');win.setSize(1380,900);if(process.platform==='linux')win.setPosition(20,20);win.show();console.log('Electron window loaded');const fileMenu=Menu.getApplicationMenu().items.find(item=>item.label==='Файл');assert.ok(fileMenu?.submenu,'File menu is missing');assert.deepEqual(fileMenu.submenu.items.map(item=>item.label),['Выход']);assert.equal(fileMenu.submenu.items[0].accelerator,'CmdOrCtrl+Q');console.log('File menu contains only Exit');const js=async code=>{try{return await win.webContents.executeJavaScript(code);}catch(error){throw new Error(`Renderer script failed: ${code}`,{cause:error});}};async function wait(code){while(Date.now()<deadline){if(await js(code))return;await new Promise(r=>setTimeout(r,150));}throw Error('Desktop UI condition timed out: '+code);}
 await wait('!!document.querySelector(".login-wrap")');console.log('Login screen visible');assert.equal(await js('typeof require'), 'undefined');assert.equal(await js('typeof window.process'), 'undefined');assert.equal(await js('typeof window.TaskyDesktop.request'),'function');
 // Renderer chrome is opaque and retains the native application menu for shortcuts.
 await wait('document.documentElement.classList.contains("desktop-chrome") && document.querySelector(".desktop-menubar")?.dataset.ready === "true"');
 assert.deepEqual(await js('[...document.querySelectorAll(".desktop-menu-trigger")].map(n=>n.textContent)'),['Файл','Правка','Вид']);
 win.focus();win.webContents.focus();
 const menuState=()=>js(`(()=>{const popup=document.querySelector('.desktop-menu-popup'),trigger=document.querySelector('.desktop-menu-trigger[aria-expanded=true]'),p=popup?.getBoundingClientRect(),t=trigger?.getBoundingClientRect();return {ready:document.querySelector('.desktop-menubar')?.dataset.ready,hidden:popup?.hidden,display:popup&&getComputedStyle(popup).display,entries:popup?.childElementCount,active:document.activeElement?.className,focused:document.hasFocus(),width:innerWidth,height:innerHeight,left:p?.left,top:p?.top,right:p?.right,bottom:p?.bottom,triggerBottom:t?.bottom};})()`);
 const assertOpen=async label=>{const state=await menuState();console.log(label+': '+JSON.stringify(state));assert.ok(state.ready==='true'&&state.hidden===false&&state.display!=='none'&&state.entries>0,label+': menu did not stay open: '+JSON.stringify(state));assert.ok(state.left>=0&&state.top>=0&&state.right<=state.width+1&&state.bottom<=state.height+1,label+': popup outside window');};
 await js('document.querySelector(".desktop-menu-trigger").click()');
 await assertOpen('File menu immediately after click');
 assert.equal(await js('document.querySelector(".desktop-menu-entry").textContent.includes("Выход")'),true);
 assert.equal(await js('getComputedStyle(document.querySelector(".desktop-menu-popup")).backgroundImage'),'none');
 // Reproduce the viewport change that previously closed the first menu.
 win.setContentSize(1000,760);
 await wait('Math.abs(innerWidth-1000)<=32');
 await assertOpen('File menu after window resize');
 await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
 await wait('document.querySelector(".desktop-menu-popup").hidden');
 await js('document.querySelectorAll(".desktop-menu-trigger")[1].click()');
 await assertOpen('Edit menu');
 assert.equal(await js('document.querySelector(".desktop-menu-entry").dataset.menuAction'),'undo');
 await js('document.querySelectorAll(".desktop-menu-trigger")[1].click()');
 await wait('document.querySelector(".desktop-menu-popup").hidden');
 // Keep context-menu coverage on the login field, independent of Tasky data.
 await js(`(()=>{const input=document.querySelector('input[type="password"]'),r=input.getBoundingClientRect();input.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+8,clientY:r.top+8}));})()`);
 await assertOpen('Text context menu');
 assert.equal(await js(`document.querySelector('.desktop-menu-entry[data-menu-action="copy"]').disabled`),true);
 assert.equal(await js(`document.querySelector('.desktop-menu-entry[data-menu-action="paste"]').disabled`),false);
 await js('document.body.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))');
 await wait('document.querySelector(".desktop-menu-popup").hidden');
 win.setSize(1380,900);
 assert.equal((await js('window.TaskyDesktop.request("desktopMenuAction",{action:"unknown"})')).ok,false);
 // Exercise Electron's window event handlers even on Xvfb without a window manager.
 const menuHidden='document.querySelector(".desktop-menubar").offsetHeight===0 && getComputedStyle(document.body).paddingTop==="0px"';
 const menuShown='document.querySelector(".desktop-menubar").offsetHeight>0 && parseFloat(getComputedStyle(document.body).paddingTop)>0';
 await js('document.querySelector(".desktop-menu-trigger").click()');
 win.emit('enter-full-screen');
 await wait(menuHidden+' && document.querySelector(".desktop-menu-popup").hidden');
 win.emit('leave-full-screen');
 await wait(menuShown);
 console.log('Themed desktop menu passed');
 // The UI's actual login form must go through the preload/main bridge.
 await js(`(()=>{const i=document.querySelector('input[type="password"]');if(!i)throw Error('missing token field');i.value='fixture-desktop-token';i.dispatchEvent(new Event('input',{bubbles:true}));const b=document.querySelector('[data-profile-action=login]');if(!b)throw Error('missing login button');b.click();})()`);
 await wait('!!document.querySelector(".desktop-session .task-row")');console.log('Login and task list loaded');await wait('document.querySelector(".task-row .task-last-activity")?.textContent.includes("Latest CI comment")');assert.match(await js('document.querySelector(".task-row .task-last-activity").textContent'),/CI User/);assert.equal(await js('document.documentElement.classList.contains("tasky-desktop")'),true);assert.equal(await js('document.querySelector(".bottom-nav").getBoundingClientRect().left'),0);
 win.focus();win.webContents.focus();
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'R',modifiers:['control']});
 win.webContents.sendInputEvent({type:'keyUp',keyCode:'R',modifiers:['control']});
 await wait('!!document.querySelector(".content[data-refresh-state=done]")');
 const summary=await js('window.TaskyDesktop.request("profiles",{action:"list"})');assert.ok(summary.ok);assert.equal(summary.value.profiles[0].userName,'CI User');assert.equal(Object.hasOwn(summary.value.profiles[0],'token'),false);assert.equal(fs.readFileSync(path.join(dir,'connections.enc')).includes(Buffer.from('fixture-desktop-token')),false);
 const scope=await js('window.TaskyDesktop.request("uiState",{action:"read",expectedProfileId:"different"})');assert.equal(scope.ok,false);
 const desktopSettings=await js('window.TaskyDesktop.request("desktopSettings",{action:"read"})');assert.equal(desktopSettings.ok,true);assert.equal(desktopSettings.value.autoCheckUpdates,true);assert.equal(desktopSettings.value.autoDownloadUpdates,false);assert.equal(desktopSettings.value.autoInstallUpdates,false);
 assert.equal(desktopSettings.value.showMenuBar,true);
 const setMenuBar=showMenuBar=>js('window.TaskyDesktop.request("desktopSettings",'+JSON.stringify({action:'write',showMenuBar})+')');
 assert.equal((await setMenuBar(false)).value.showMenuBar,false);
 await wait(menuHidden);
 win.emit('enter-full-screen');win.emit('leave-full-screen');
 assert.equal((await js('window.TaskyDesktop.request("desktopMenuReady",{})')).value.visible,false);
 const enabled=await js('window.TaskyDesktop.request("desktopSettings",{action:"write",autoDownloadUpdates:true,autoInstallUpdates:true})');assert.equal(enabled.ok,true);assert.equal(enabled.value.autoDownloadUpdates,true);assert.equal(enabled.value.autoInstallUpdates,true);
 assert.equal(enabled.value.showMenuBar,false);
 await wait(menuHidden);
 assert.equal((await setMenuBar(true)).value.showMenuBar,true);
 await wait(menuShown);
 // Test real IPC temporary-file lifecycle and clipboard without using Tasky data.
 const profileId=summary.value.profiles[0].id;
 const bridge=(command,p)=>js(`window.TaskyDesktop.request(${JSON.stringify(command)},${JSON.stringify({...p,expectedProfileId:profileId})})`);
 const started=await bridge('importFile',{action:'begin',name:'ci-paste.txt',mime:'text/plain',size:5});assert.equal(started.ok,true);
 const invalid=await bridge('importFile',{action:'append',id:started.value.id,offset:1,data:'aGVsbG8='});assert.equal(invalid.ok,false);
 const appended=await bridge('importFile',{action:'append',id:started.value.id,offset:0,data:'aGVsbG8='});assert.equal(appended.ok,true);
 const finished=await bridge('importFile',{action:'finish',id:started.value.id});assert.equal(finished.ok,true);assert.equal(finished.value.size,5);
 const target=path.join(dir,'attachment-cache',started.value.id);assert.equal(fs.readFileSync(target,'utf8'),'hello');
 const released=await bridge('release',{ids:[started.value.id]});assert.equal(released.ok,true);assert.equal(fs.existsSync(target),false);
 const pixels=require('../desktop/icon.cjs').iconPng(64);const pi=await bridge('importFile',{action:'begin',name:'inline.png',mime:'image/png',size:pixels.length});assert.ok(pi.ok);assert.ok((await bridge('importFile',{action:'append',id:pi.value.id,offset:0,data:pixels.toString('base64')})).ok);assert.ok((await bridge('importFile',{action:'finish',id:pi.value.id})).ok);const localPreview=await bridge('previewImage',{local_file_id:pi.value.id,thumbnail:true});assert.ok(localPreview.ok);assert.match(localPreview.value.data_url,/^data:image\/png;base64,/);assert.ok((await bridge('release',{ids:[pi.value.id]})).ok);assert.equal((await bridge('previewImage',{local_file_id:pi.value.id,thumbnail:true})).ok,false);
 const {clipboard,ClipboardItem}=require('electron');
 if(typeof ClipboardItem==='function'&&typeof clipboard.write==='function')await clipboard.write([new ClipboardItem({'text/plain':'CI clipboard text'})]);else clipboard.writeText('CI clipboard text');
 const pasted=await bridge('clipboardFiles',{max:10});assert.equal(pasted.ok,true);assert.equal(pasted.value.text,'CI clipboard text');
 if(typeof ClipboardItem==='function'&&typeof clipboard.write==='function'){
    const local=path.join(dir,'clipboard-file.txt');fs.writeFileSync(local,'clipboard bytes');await clipboard.write([new ClipboardItem({'text/uri-list':Array(2).fill(require('node:url').pathToFileURL(local).href).join('\r\n')})]);const copied=await bridge('clipboardFiles',{max:1});assert.equal(copied.ok,true);assert.equal(copied.value.files?.length,1);assert.equal(copied.value.files?.[0]?.name,'clipboard-file.txt');await bridge('release',{ids:[copied.value.files[0].id]});assert.ok(fs.existsSync(local));
 }
 const diag=await js('window.TaskyDesktop.request("networkDiagnostics",{})');assert.equal(diag.ok,true);assert.equal(diag.value.apiStatus,200);
 // Exercise the real Chromium request bridge in CI using a loopback-only fixture.
 const http=require('node:http'),N=require('../desktop/network.cjs');
 const server=http.createServer(async(req,res)=>{if(req.url==='/redirect'){res.writeHead(302,{Location:'/target'});res.end();return;}const bytes=await N.readLimited(req,1024*1024);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({method:req.method,body:bytes.toString(),contentType:req.headers['content-type'],token:req.headers['x-api-key']}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const base='http://127.0.0.1:'+server.address().port;
    const form=new FormData();form.append('text','test upload');form.append('file',new Blob(['sample bytes'],{type:'text/plain'}),'sample.txt');
    const post=await N.chromiumRequest(new URL(base+'/upload'),{'X-Api-Key':'fixture-token'},undefined,{method:'POST',body:form});const data=JSON.parse((await N.readLimited(post.body,1024*1024)).toString());assert.equal(data.method,'POST');assert.match(data.contentType,/multipart\/form-data; boundary=/);assert.match(data.body,/sample bytes/);assert.equal(data.token,'fixture-token');
    const redirect=await N.chromiumRequest(new URL(base+'/redirect'));assert.equal(redirect.status,302);assert.equal(new URL(redirect.headers.get('location'),base).pathname,'/target');
 }finally{server.closeAllConnections();server.close();}
 const assertFilterGeometry=async label=>{const geometry=await js(`(()=>{const el=document.querySelector('.topbar.has-filters .filter-toggle');return el?(el=>{const h=el.closest('.topbar'),a=h.getBoundingClientRect(),r=el.querySelector('svg').getBoundingClientRect(),s=h.querySelector('.current-filter').getBoundingClientRect(),b=el.getBoundingClientRect(),grid=getComputedStyle(el.parentElement),style=getComputedStyle(el);const hidden=el.hidden,layout={rows:grid.gridTemplateRows,columns:grid.gridTemplateColumns,position:style.position,display:style.display};let without;try{el.hidden=true;without=h.getBoundingClientRect().height;}finally{el.hidden=hidden;}const xError=Math.abs(a.left+a.width/2-r.left-r.width/2),yError=Math.abs(s.top+s.height/2-r.top-r.height/2),overlap=Math.max(0,s.right-b.left),heightDelta=Math.abs(a.height-without);return {ok:!hidden&&b.width>0&&b.height>0&&r.width>0&&r.height>0&&xError<=1&&yError<=1&&overlap<=1&&heightDelta<=.5&&a.height<=68,xError,yError,overlap,heightDelta,headerHeight:a.height,heightWithoutToggle:without,header:a.toJSON(),arrow:r.toJSON(),summary:s.toJSON(),button:b.toJSON(),layout,viewport:innerWidth};})(el):{ok:false,missing:'filter-toggle'};})()`);assert.ok(geometry.ok,label+': '+JSON.stringify(geometry));};
 // This account intentionally has write scopes: otherwise both Create and the
 // editable description must be hidden. Read-only UI is covered separately.
 const assertHeaderActions=async (label,createLabel)=>{
    if(await js('document.querySelector("#app").classList.contains("side-layout")')){
        const actions=await js(`(()=>{const header=document.querySelector('.topbar'),create=header.querySelector('.header-create'),refresh=header.querySelector('.page-refresh'),ai=header.querySelector('.ai-toggle');return {name:create?.getAttribute('aria-label'),caption:create?.dataset.caption,wide:header.clientWidth>=1000,reports:document.querySelector('.sidebar-account-actions .reports-link').offsetWidth,quick:document.querySelector('.quick-access').offsetHeight,ordered:create.offsetWidth&&refresh.offsetWidth&&create.getBoundingClientRect().right<=refresh.getBoundingClientRect().left+1&&(!ai.offsetWidth||refresh.getBoundingClientRect().right<=ai.getBoundingClientRect().left+1)};})()`);
        assert.ok(actions.name===createLabel&&['full','short','icon'].includes(actions.caption)&&(!actions.wide||actions.caption==='full')&&actions.reports>0&&!actions.quick&&actions.ordered,label+': '+JSON.stringify(actions));return;
    }
    const geometry=await js(`(()=>{const bar=document.querySelector('.content > .header-actions'),buttons=bar?[...bar.querySelectorAll(':scope > button')]:[];return {bar:bar?.getBoundingClientRect().toJSON(),buttons:buttons.map(b=>({text:b.textContent.trim(),label:b.getAttribute('aria-label'),create:b.classList.contains('header-create'),rect:b.getBoundingClientRect().toJSON(),height:b.offsetHeight,minHeight:getComputedStyle(b).minHeight})),viewport:innerWidth};})()`);
    const b=geometry.buttons;
    const expected=b.length===3&&b[0].label==='Недавние задачи'&&b[1].label==='Избранные проекты'&&b[2].create&&b[2].label===createLabel&&b[2].text===createLabel;
    const aligned=expected&&b.every(x=>x.height>=32&&x.height<=40&&x.rect.width>0&&Math.abs(x.rect.top-b[0].rect.top)<=1&&x.rect.left>=geometry.bar.left-1&&x.rect.right<=geometry.bar.right+1)&&Math.max(...b.map(x=>x.height))-Math.min(...b.map(x=>x.height))<=1;
    assert.ok(aligned,label+': '+JSON.stringify(geometry));
 };
 async function narrowWidths(label,createLabel){
    for(const width of [320,400,580,720,980,1380]){
        win.setContentSize(width,760);await delay(400);
        const layout=await js(`(()=>{const root=document.documentElement,n=document.querySelector('.bottom-nav').getBoundingClientRect(),c=document.querySelector('.content').getBoundingClientRect();return {width:innerWidth,client:root.clientWidth,scroll:Math.max(root.scrollWidth,document.body.scrollWidth),navTop:n.top,navBottom:n.bottom,height:innerHeight,left:c.left,right:c.right};})()`);
        console.log(label+' narrow '+width+': '+JSON.stringify(layout));
        assert.ok(Math.abs(layout.width-width)<=32,'Window width not applied: '+JSON.stringify(layout));
        assert.ok(layout.scroll<=layout.client+2&&layout.left>=-1&&layout.right<=layout.client+2,'Horizontal overflow: '+JSON.stringify(layout));
        if(layout.width<=600)assert.ok(layout.navTop>0&&Math.abs(layout.navBottom-layout.height)<=2,'Narrow navigation is not at bottom');
        const scrollBounds=await js(`(()=>{
            const scroll=document.querySelector('.page-scroll').getBoundingClientRect();
            const top=document.querySelector('.topbar').getBoundingClientRect().bottom;
            const bottom=innerWidth<=600?document.querySelector('.bottom-nav').getBoundingClientRect().top:innerHeight;
            return {top:scroll.top,bottom:scroll.bottom,expectedTop:top,expectedBottom:bottom};
        })()`);
        assert.ok(Math.abs(scrollBounds.top-scrollBounds.expectedTop)<=1&&Math.abs(scrollBounds.bottom-scrollBounds.expectedBottom)<=1,
            'Page scroll area overlaps navigation: '+JSON.stringify(scrollBounds));
        if(await js(`!!document.querySelector('.topbar.has-filters')`))await assertFilterGeometry(label+' filter arrow geometry at width '+width);
        if(label==='Task list'){
            const spacing=await js(`(()=>{
                const list=document.querySelector('.page-scroll .content > .tasks-list');
                const area=list.parentElement.getBoundingClientRect();
                const box=list.getBoundingClientRect();
                return {left:box.left-area.left,right:area.right-box.right,border:getComputedStyle(list).borderTopWidth};
            })()`);
            assert.ok(spacing.left>0&&Math.abs(spacing.left-spacing.right)<=1&&spacing.border==='0px',
                'Task list margins and top edge at width '+width+': '+JSON.stringify(spacing));
        }
        if(createLabel)await assertHeaderActions(label+' header actions at width '+width,createLabel);
    }
 }
 await narrowWidths('Task list','Новая задача');
 const widths=await js(`(()=>{
    const scroll=document.querySelector('.page-scroll');
    const page=scroll.querySelector('.content');
    const probe=document.createElement('div');
    const previous=page.style.display;
    try{
        page.style.display='none';
        scroll.append(probe);
        const short=scroll.clientWidth;
        const shortOverflows=scroll.scrollHeight>scroll.clientHeight;
        probe.style.height=(scroll.clientHeight+200)+'px';
        return {short,long:scroll.clientWidth,shortOverflows,
            longOverflows:scroll.scrollHeight>scroll.clientHeight,
            rootOverflows:document.scrollingElement.scrollHeight>innerHeight,
            gutter:getComputedStyle(scroll).scrollbarGutter};
    }finally{
        probe.remove();
        page.style.display=previous;
    }
 })()`);
 assert.ok(!widths.shortOverflows&&widths.longOverflows&&!widths.rootOverflows&&
    widths.short===widths.long&&widths.gutter==='stable','Page width changes with scrollbar: '+JSON.stringify(widths));

 await js(`(()=>{const area=document.createElement('div');area.id='ci-autoscroll';area.style.cssText='position:fixed;left:120px;top:100px;width:120px;height:100px;overflow:auto;z-index:100';const child=document.createElement('div');child.style.height='1200px';area.append(child);document.body.append(area);area.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:1,clientX:160,clientY:125}));area.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:1,clientX:160,clientY:125}));document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:160,clientY:225}));})()`);
 await wait('document.querySelector("#ci-autoscroll").scrollTop>5');await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));document.querySelector('#ci-autoscroll').remove()`);assert.equal(await js('!!document.querySelector(".mouse-autoscroll-marker")'),false);
 console.log('Compact header and middle-button scrolling passed');
 await assertFilterGeometry('Filter arrow must share the summary row without increasing header height');
 const navigate=async label=>{const selector='.bottom-nav .nav-btn[title='+JSON.stringify(label)+']';assert.ok(await js(`!!document.querySelector(${JSON.stringify(selector)})`),'Missing desktop navigation button: '+label);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);};
 // Clicking the title, summary and centred toggle must all open/close it.
 await js('document.querySelector(".topbar h1").click()');
 await wait('!document.querySelector(".filter-panel").hidden');
 await js('document.querySelector(".current-filter").click()');
 await wait('document.querySelector(".filter-panel").hidden');
 // Reset must be accessible without scrolling and update the real filter.
 await js('document.querySelector(".filter-toggle").click()');
 await wait('!document.querySelector(".filter-panel").hidden');
 await js(`(()=>{const sel=document.querySelector('.task-preset-select');sel.value='all';sel.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait('document.querySelector(".current-filter").textContent==="Все задачи"');
 await js('document.querySelector(".filter-handle").click()');
 await wait('document.querySelector(".filter-panel").hidden');
 await js('document.querySelector(".filter-results .filter-reset").click()');
 await wait('document.querySelector(".current-filter").textContent==="Мои активные"');
 await js('document.querySelector(".filter-toggle").click()');
 console.log('Filter reset passed');
 await navigate('Проекты');
 await wait('!!document.querySelector(".content > .header-actions .header-create") && document.querySelector(".content > .header-actions .header-create").textContent.includes("Новый проект")');
 await narrowWidths('Project list','Новый проект');
 console.log('Compact filter and project header actions passed; opening desktop settings');
 await navigate('Лента');
 await wait('!!document.querySelector(".filter-panel")');
 await narrowWidths('Notification feed','Новая задача');
 assert.ok(await js(`![...document.querySelectorAll('.content button')].some(b=>b.textContent.trim()==='На устройстве')`),'Device settings shortcut must not appear in the feed');
 await js('document.querySelector(".topbar h1").click()');
 await wait('!document.querySelector(".filter-panel").hidden');
 await js('document.querySelector(".current-filter").click()');
 await wait('document.querySelector(".filter-panel").hidden');
 const feedHeaderHeight=await js('document.querySelector(".topbar").getBoundingClientRect().height');
 await navigate('Настройки');
 await wait(`!![...document.querySelectorAll('.content button')].find(el=>el.textContent.includes('Оформление'))`);
 assert.equal(await js('document.querySelector(".topbar").getBoundingClientRect().height'),feedHeaderHeight);
 await js('document.querySelector(".desktop-account").click()');
 await wait('!!document.querySelector(".workspace-people-toggle")');
 await js('document.querySelector(".workspace-people-toggle").click()');
 await js('document.querySelector(".desktop-account").click()');
 assert.equal(await js('document.querySelector(".workspace-people-toggle")?.getAttribute("aria-expanded")'),'true');
 await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
 await wait('document.querySelector(".topbar h1")?.textContent==="Настройки"');
 const settingsEntries=await js(`[...document.querySelectorAll('.content [data-settings-entry]')].map(entry=>entry.dataset.settingsEntry)`);
 assert.ok(settingsEntries.includes('Приложение'));
 assert.ok(!settingsEntries.includes('Настройки ПК'));
 await js(`document.querySelector('[data-settings-entry="Уведомления устройства"]').click()`);
 await wait(`document.querySelector('.topbar h1').textContent==='Уведомления устройства'`);
 await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
 await wait(`document.querySelector('.topbar h1').textContent==='Настройки'`);
 const menuSurface=await js(`(()=>{const n=document.querySelector('.content .menu-item:not(:hover)');if(!n)return null;const root=document.documentElement,old=root.style.getPropertyValue('--element-surface'),transition=n.style.transition;n.style.transition='none';getComputedStyle(n).backgroundColor;root.style.setProperty('--element-surface','rgba(23,45,67,.72)');const style=getComputedStyle(n),color=style.backgroundColor,image=style.backgroundImage;root.style.setProperty('--element-surface',old);getComputedStyle(n).backgroundColor;n.style.transition=transition;return {color,image};})()`);
 assert.ok(menuSurface&&/rgba\(23, 45, 67, 0\.72\)/.test(menuSurface.color)&&menuSurface.image==='none','Settings menu must reveal the continuous background');
 await js(`([...document.querySelectorAll('.content button')].find(el=>el.textContent.includes('Оформление'))).click()`);
 await wait('!!document.querySelector(".appearance-editor .appearance-preview-grid")');
 console.log('Appearance editor opened');
 for(const width of [320,400,580,980,1380]){
    win.setContentSize(width,760);await delay(200);
    const overflow=await js(`([...document.querySelectorAll('.appearance-editor, .appearance-editor .sheet-scroll, .appearance-editor .appearance-preview, .appearance-editor .appearance-preview-nav, .appearance-editor .appearance-color-row, .appearance-editor .field')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1).map(el=>({class:el.className,client:el.clientWidth,scroll:el.scrollWidth})))`);
    console.log('Appearance narrow '+width+': '+JSON.stringify(overflow));
    assert.deepEqual(overflow,[],'Appearance horizontal overflow at '+width);
    assert.ok(await js(`(()=>{const r=document.querySelector('.appearance-editor .sheet-actions .primary').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;})()`),'Save action is outside the viewport');
 }
 console.log('Appearance layout and fixed save action passed');
 await js(`document.querySelector('.appearance-editor .sheet-actions .quiet').click()`);
 await wait('!document.querySelector(".appearance-editor")');
 await navigate('Отчёты');
 await wait('!!document.querySelector(".report-employee button.report-count")');
 for(const percent of [75,150,100]){
    const result=await js('window.TaskyDesktop.request("interfaceScale",{percent:'+percent+'})');
    assert.equal(result.value.percent,percent);
    await delay(150);
    const metrics=await js(`(()=>{
        const row=document.querySelector('.report-employee');
        const size=sel=>parseFloat(getComputedStyle(row.querySelector(sel)).fontSize);
        return {width:row.clientWidth,scroll:row.scrollWidth,height:row.offsetHeight,
            name:size('.report-name'),group:size('.report-department'),time:size('.report-duration')};
    })()`);
    assert.ok(metrics.width>0&&metrics.scroll<=metrics.width+1&&metrics.height<=48&&
        metrics.name===13&&metrics.group===12&&metrics.time===13,'Report at '+percent+'% '+JSON.stringify(metrics));
 }
 await navigate('Задачи');await wait('!!document.querySelector(".task-row-main")');
 // Modifier click opens a real independent renderer without changing the list.
 const ctrlClick='document.querySelector(".task-row-main").dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true,button:0}))';
 const created=new Promise(resolve=>app.once('browser-window-created',(_,child)=>child.webContents.once('did-finish-load',()=>resolve(child))));
 await js(ctrlClick);
 const taskWin=await Promise.race([created,new Promise((_,reject)=>setTimeout(()=>reject(Error('Missing child window')),5000))]);
 const childJs=code=>taskWin.webContents.executeJavaScript(code);
 while(Date.now()<deadline&&!await childJs('!!document.querySelector(".task-detail-grid")'))await new Promise(r=>setTimeout(r,100));
 assert.equal(await childJs('window.TaskyDesktop.taskId'),5513);
 assert.equal(await childJs('!!document.querySelector(".task-detail-grid")&&!document.querySelector(".bottom-nav,.desktop-companion,.ai-toggle,.timer-dock")'),true);
 assert.equal(await childJs('window.TaskyDesktop.request("profiles",{action:"list"}).then(r=>r.ok)'),false);
 assert.equal(await js('!!document.querySelector(".task-row-main")'),true);
 await js('(()=>{const input=document.querySelector(".header-task-link input");input.value="https://ci.tasky.online/tasks/5513";input.parentElement.querySelector("button").dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));input.value=""})()');
 await js('window.TaskyDesktop.request("boot",{}).then(r=>r.ok)');
 assert.equal(win.getChildWindows().length,1);
 const closed=new Promise(resolve=>taskWin.once('closed',resolve));
 taskWin.close();await closed;
 win.focus();
 await js('document.querySelector(".task-row-main").click()');await wait('!!document.querySelector(".task-detail-grid")');await wait('!!document.querySelector(".desktop-companion [data-desktop-task-id]")');
 win.setContentSize(1120,760);
 await wait('Math.abs(window.innerWidth-1120)<=32 && !document.querySelector(".desktop-companion").offsetWidth && document.querySelector(".task-details-pane").offsetWidth>0 && document.querySelector(".task-thread-pane").offsetWidth>0');
 assert.equal(await js('getComputedStyle(document.querySelector(".task-panel-switch")).display'), 'none');
 await narrowWidths('Task details');
 win.setContentSize(1380,840);await delay(400);
 await wait('document.querySelector(".desktop-companion").offsetWidth>0');
 assert.equal(await js('parseFloat(getComputedStyle(document.querySelector(".desktop-companion .desktop-task-name")).fontSize)<=12'),true);
 assert.equal(await js('document.querySelector(".task-description .rich-editor")?.isContentEditable'),true);
 const layout=await js(`(()=>{
    const rect=selector=>document.querySelector(selector).getBoundingClientRect();
    const details=rect('.task-details-pane'),thread=rect('.task-thread-pane');
    const header=rect('.task-header'),ai=rect('.task-topbar .ai-toggle');
    const page=rect('.page-scroll'),messages=rect('.task-thread-scroll');
    const flush=Math.abs(details.top-page.top)<2&&Math.abs(messages.top-page.top)<2&&Math.abs(details.bottom-page.bottom)<2;
    return {flush,columns:details.width>thread.width&&thread.width>0&&details.right<=thread.left,
        controls:document.querySelector('.task-topbar .task-header')!==null&&header.right<=ai.left,
        tabsHidden:getComputedStyle(document.querySelector('.task-panel-switch')).display==='none'};
 })()`);
 assert.deepEqual(layout,{flush:true,columns:true,controls:true,tabsHidden:true});
 await wait('!!document.querySelector(".sidebar-projects .sidebar-project")');
 await js('document.querySelector(".sidebar-toggle").click()');
 assert.equal(await js('document.querySelector("#app").classList.contains("side-compact")'),true);
 assert.equal(await js('document.querySelector(".sidebar-project").textContent'), 'CI favorite project');
 await js('document.querySelector(".sidebar-toggle").click()');
 assert.equal(await js('document.querySelector("#app").classList.contains("side-compact")'),false);
 async function toggleTaskHistory(){
    await js('document.querySelector(".task-topbar > .task-more-control").click()');
    await wait(`!!document.querySelector('.task-actions-menu input[aria-label="События"]')`);
    await js(`document.querySelector('.task-actions-menu input[aria-label="События"]').click()`);
    await js(`document.querySelector('.task-actions-menu button[aria-label="Закрыть"]').click()`);
    await wait('!document.querySelector(".overlay")');
 }
 await wait('!!document.querySelector(".comment-list .task-history-event[data-list-key]")');
 assert.equal(await js('document.querySelector(".comment-list").textContent.includes("Latest CI comment")'),true);
 await toggleTaskHistory();
 await wait('!document.querySelector(".comment-list .task-history-event[data-list-key]")');
 await toggleTaskHistory();
 await wait('!!document.querySelector(".comment-list .task-history-event[data-list-key]")');
 await js(`(()=>{const title=document.querySelector('.task-inline-title');title.textContent='Desktop Ctrl+S fixture';title.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 assert.equal(task.title,'Desktop fixture task');
 await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}))`);
 await wait(`document.querySelector('.task-inline-title')?.textContent==='Desktop Ctrl+S fixture'&&document.querySelector('.description-actions')?.hidden===true`);
 assert.equal(task.title,'Desktop Ctrl+S fixture');
 console.log('Desktop UI functional assertions passed; proceeding to screenshot');
 const screenshot=await captureScreenshot(win);const output=process.env.DESKTOP_SCREENSHOT_DIR||path.join(dir,'screenshots');fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'desktop-task.png'),screenshot.toPNG());console.log('Electron shell, isolated bridge, saved connection, and companion list passed');app.exit(0);
})().catch(e=>{console.error(e.stack||e.message||String(e));app.exit(1);});
