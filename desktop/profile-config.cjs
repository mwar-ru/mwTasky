'use strict';
// The folder is selected in the native dialog. Never read or execute arbitrary
// files named by the renderer; only a known per-profile JSON file is accessed.
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const vm=require('node:vm');const P=require('./policy.cjs');
const KEYS=['autoImagePreviews','recentDoneHours','tasks','projects','notifications','reports','boards'];
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ctx={window:{},TextEncoder};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/ui-state.js'),'utf8'),ctx,{timeout:1000});
function cleanUI(raw){return JSON.parse(JSON.stringify(ctx.window.TaskyPreferences.normalize(raw||{})));}
function identity(p){return {accountId:p.accountId,userId:p.userId,keyFingerprint:hash(String(p.keyId||p.token)).slice(0,32)};}
function fileName(p){return 'mwTaskyAndroid-'+p.accountId+'-'+p.userId+'-'+identity(p).keyFingerprint+'.json';}
function collect(p){const state=cleanUI(p.uiState);return {ui:Object.fromEntries(KEYS.map(k=>[k,state[k]])),notifications:P.settings(p.feed?.settings)};}
function normalize(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw)||!raw.ui||typeof raw.ui!=='object'||Array.isArray(raw.ui)||!KEYS.every(k=>Object.hasOwn(raw.ui,k))||!raw.notifications||typeof raw.notifications!=='object'||Array.isArray(raw.notifications)||typeof raw.notifications.enabled!=='boolean'||!Array.isArray(raw.notifications.types)||!raw.notifications.schedule)throw Error('Invalid profile config');const ui=cleanUI({...raw.ui,drafts:{},recentTaskIds:[]});return {ui:Object.fromEntries(KEYS.map(k=>[k,ui[k]])),notifications:P.settings(raw.notifications)};}
function read(file,p){const st=fs.lstatSync(file);if(!st.isFile()||st.size>1024*1024)throw Error('Invalid profile config file');const bytes=fs.readFileSync(file);const obj=JSON.parse(bytes.toString('utf8'));const id=identity(p);if(obj.schema!==1||!Object.keys(id).every(k=>obj.identity?.[k]===id[k]))throw Error('Invalid profile config identity');return {value:normalize(obj.settings),hash:hash(bytes)};}
function write(file,p,value,expected){const data={schema:1,identity:identity(p),profile:{workspace:P.clip(p.accountName,200),user:P.clip(p.userName,200),keyPrefix:p.token?.length>=16?p.token.slice(0,4)+'…':'(hidden)'},settings:normalize(value)};const text=JSON.stringify(data,null,2)+'\n';if(p.token&&p.token.length>=8&&text.includes(p.token))throw Error('Profile config contains API key');const temp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(temp,text,{flag:'wx',mode:0o600});let actual=null;try{actual=read(file,p).hash;}catch(e){if(e.code!=='ENOENT')throw e;}if(actual!==expected)throw Error('Profile config changed; retry sync');fs.renameSync(temp,file);}finally{try{fs.unlinkSync(temp);}catch{}}}
function apply(p,value){const ui=cleanUI(p.uiState);for(const k of KEYS)ui[k]=value.ui[k];p.uiState=ui;const f=p.feed||={},before=P.settings(f.settings);if(!same(before,value.notifications)){f.settings=value.notifications;f.configVersion=(f.configVersion||0)+1;if(!before.enabled&&value.notifications.enabled){f.baseline=false;f.watermark='';f.atWatermark=[];}}}
// Section-level merge: local changed sections win, untouched sections are imported.
// A missing previously synced file is not recreated silently.
function sync(p){const cfg=p.sharedConfig;if(!cfg?.folder)return {changed:false,enabled:false};const file=path.join(cfg.folder,fileName(p)),local=collect(p);let remote=null;
 try{remote=read(file,p);}catch(e){if(e.code!=='ENOENT')throw e;if(cfg.base)throw Error('Profile config file is missing');}
 let next=remote?structuredClone(remote.value):local;
 if(remote&&cfg.base){for(const k of KEYS)if(!same(local.ui[k],cfg.base.ui[k]))next.ui[k]=local.ui[k];if(!same(local.notifications,cfg.base.notifications))next.notifications=local.notifications;}
 if(!remote||!same(remote.value,next))write(file,p,next,remote?.hash||null);
 const changed=!same(local,next);if(changed)apply(p,next);cfg.base=structuredClone(next);cfg.error='';return {changed,enabled:true};
}
function status(p){const c=p.sharedConfig;return {enabled:!!c?.folder,folder:c?.folder||'',file:c?.folder?fileName(p):'',error:c?.error||''};}
function mergeUI(current,base,input){const old=cleanUI(current),previous=cleanUI(base),next=cleanUI(input);for(const k of KEYS)if(!same(previous[k],next[k]))old[k]=next[k];if(!same(previous.appearance,next.appearance))old.appearance=next.appearance;old.drafts=next.drafts;old.recentTaskIds=next.recentTaskIds;return old;}
module.exports={KEYS,cleanUI,collect,identity,fileName,sync,status,mergeUI};
