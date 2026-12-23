'use strict';
// The folder is selected in the native dialog. Never read or execute arbitrary
// files named by the renderer; only a known per-profile JSON file is accessed.
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const vm=require('node:vm');const P=require('./policy.cjs');
const OLD_KEYS=['autoImagePreviews','recentDoneHours','tasks','projects','notifications','reports','boards','appearance','feedDisplay','userPresets'];
const KEYS=[...OLD_KEYS,'ai','sounds','filterShelf','timerDockMode','railFeedDisplay','sharedFeeds','railNotifications','taskDisplay','searchAliases'];
const SCHEMA3_KEYS=OLD_KEYS.filter(k=>k!=='userPresets');
const SCHEMA2_KEYS=SCHEMA3_KEYS.filter(k=>k!=='feedDisplay');
const LEGACY_KEYS=SCHEMA2_KEYS.filter(k=>k!=='appearance');
// Older clients must preserve the shared card spread setting.
const SCHEMA=6;
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ctx={window:{},TextEncoder};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/ui-state.js'),'utf8'),ctx,{timeout:1000});
function cleanUI(raw){return JSON.parse(JSON.stringify(ctx.window.TaskyPreferences.normalize(raw||{})));}
function identity(p){return {accountId:p.accountId,userId:p.userId,keyFingerprint:hash(String(p.keyId||p.token)).slice(0,32)};}
function fileName(p){return 'mwTaskyAndroid-'+p.accountId+'-'+p.userId+'-'+identity(p).keyFingerprint+'.json';}
function collect(p){const state=cleanUI(p.uiState);return {ui:Object.fromEntries(KEYS.map(k=>[k,state[k]])),notifications:P.settings(p.feed?.settings)};}
function normalize(raw,schema=SCHEMA){
 const required=schema===1?LEGACY_KEYS:schema===2?SCHEMA2_KEYS:schema===3?SCHEMA3_KEYS:schema<6?OLD_KEYS:KEYS.filter(k=>k!=='sounds'&&k!=='filterShelf'&&k!=='timerDockMode'&&k!=='railFeedDisplay'&&k!=='sharedFeeds'&&k!=='railNotifications'&&k!=='taskDisplay'&&k!=='searchAliases');
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!raw.ui||typeof raw.ui!=='object'||Array.isArray(raw.ui)||!required.every(k=>Object.hasOwn(raw.ui,k))||!raw.notifications||typeof raw.notifications!=='object'||Array.isArray(raw.notifications)||typeof raw.notifications.enabled!=='boolean'||!Array.isArray(raw.notifications.types)||!raw.notifications.schedule)throw Error('Invalid profile config');
 const hasAppearance=Object.hasOwn(raw.ui,'appearance');
 if(hasAppearance&&(!raw.ui.appearance||typeof raw.ui.appearance!=='object'||Array.isArray(raw.ui.appearance)))throw Error('Invalid appearance settings');
 const ui=cleanUI({...raw.ui,drafts:{},descriptionDrafts:{},recentTaskIds:[]});
 return {ui:Object.fromEntries(KEYS.filter(k=>Object.hasOwn(raw.ui,k)).map(k=>[k,ui[k]])),notifications:P.settings(raw.notifications)};
}
// A short, non-authenticating hint only; never use it for identity or expose a short token.
function keyPrefix(p){const token=p.token;return typeof token==='string'&&token.startsWith('tasky_')&&token.length>=16?token.slice(6,12)+'…':'(hidden)';}
function read(file,p){const st=fs.lstatSync(file);if(!st.isFile()||st.size>1024*1024)throw Error('Invalid profile config file');const bytes=fs.readFileSync(file);const obj=JSON.parse(bytes.toString('utf8'));const id=identity(p);if(![1,2,3,4,5,SCHEMA].includes(obj.schema)||!Object.keys(id).every(k=>obj.identity?.[k]===id[k]))throw Error('Invalid profile config identity');return {schema:obj.schema,value:normalize(obj.settings,obj.schema),hash:hash(bytes),keyPrefix:obj.profile?.keyPrefix};}
function write(file,p,value,expected){const data={schema:SCHEMA,identity:identity(p),profile:{workspace:P.clip(p.accountName,200),user:P.clip(p.userName,200),keyPrefix:keyPrefix(p)},settings:normalize(value)};const text=JSON.stringify(data,null,2)+'\n';if(p.token&&p.token.length>=8&&text.includes(p.token))throw Error('Profile config contains API key');const temp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(temp,text,{flag:'wx',mode:0o600});let actual=null;try{actual=read(file,p).hash;}catch(e){if(e.code!=='ENOENT')throw e;}if(actual!==expected)throw Error('Profile config changed; retry sync');fs.renameSync(temp,file);}finally{try{fs.unlinkSync(temp);}catch{}}}
function apply(p,value){const ui=cleanUI(p.uiState);for(const k of KEYS)ui[k]=value.ui[k];p.uiState=ui;const f=p.feed||={},before=P.settings(f.settings);if(!same(before,value.notifications)){f.settings=value.notifications;f.configVersion=(f.configVersion||0)+1;if(!before.enabled&&value.notifications.enabled){f.baseline=false;f.watermark='';f.atWatermark=[];}}}
// Section-level merge: local changed sections win, untouched sections are imported.
// A missing previously synced file is not recreated silently.
function sync(p){const cfg=p.sharedConfig;if(!cfg?.folder)return {changed:false,enabled:false};const file=path.join(cfg.folder,fileName(p)),local=collect(p);let remote=null;
 try{remote=read(file,p);}catch(e){if(e.code!=='ENOENT')throw e;if(cfg.base)throw Error('Profile config file is missing');}
 let next=remote?structuredClone(remote.value):local;
 if(remote){
   // First connection or upgrade: the common file wins for every existing
   // section. Only a section missing from the file is initialized from local
   // data. A second previously linked device must never publish its stale
   // local theme just because its legacy merge base had no appearance.
   const firstSync=remote.schema!==SCHEMA||!cfg.base||!KEYS.filter(k=>k!=='sounds'&&k!=='filterShelf'&&k!=='timerDockMode'&&k!=='railFeedDisplay'&&k!=='sharedFeeds'&&k!=='railNotifications'&&k!=='taskDisplay'&&k!=='searchAliases').every(k=>Object.hasOwn(cfg.base.ui||{},k));
   for(const k of KEYS){
     if(!Object.hasOwn(remote.value.ui,k)){next.ui[k]=local.ui[k];continue;}
     if(!firstSync&&Object.hasOwn(cfg.base.ui,k)&&!same(local.ui[k],k==='appearance'?cleanUI({appearance:cfg.base.ui[k]}).appearance:cfg.base.ui[k]))next.ui[k]=local.ui[k];
   }
   if(!firstSync&&!same(local.notifications,cfg.base.notifications))next.notifications=local.notifications;
 }
 if(!remote||remote.schema!==SCHEMA||remote.keyPrefix!==keyPrefix(p)||!same(remote.value,next))write(file,p,next,remote?.hash||null);
 const changed=!same(local,next);if(changed)apply(p,next);cfg.base=structuredClone(next);cfg.error='';return {changed,enabled:true};
}
function status(p){const c=p.sharedConfig;return {enabled:!!c?.folder,folder:c?.folder||'',file:c?.folder?fileName(p):'',error:c?.error||''};}
function mergeUI(current,base,input){const old=cleanUI(current),previous=cleanUI(base),next=cleanUI(input);for(const k of KEYS)if(!same(previous[k],next[k]))old[k]=next[k];old.drafts=next.drafts;old.descriptionDrafts=next.descriptionDrafts;old.recentTaskIds=next.recentTaskIds;return old;}
module.exports={KEYS,cleanUI,collect,identity,fileName,sync,status,mergeUI};
