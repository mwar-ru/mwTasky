'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {validMe,sameIdentity,clip}=require('./policy.cjs');
function protectedStorage(safeStorage,platform){try{return safeStorage.isEncryptionAvailable()&&(platform!=='linux'||['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(safeStorage.getSelectedStorageBackend()));}catch{return false;}}
class Vault {
  constructor(file,safeStorage,platform=process.platform){this.file=file;this.crypto=safeStorage;this.persistent=protectedStorage(safeStorage,platform);this.state={profiles:[],activeProfileId:null};this.warning='';this.blocked=false;
    if(!this.persistent){this.warning='Защищённое хранилище ОС недоступно; подключения сохраняются только до выхода. Существующие зашифрованные данные не изменяются.';return;}
    if(fs.existsSync(file)){try{const bytes=fs.readFileSync(file);if(bytes.length>48*1024*1024)throw Error('Vault limit');const data=JSON.parse(safeStorage.decryptString(bytes));if(!Array.isArray(data.profiles)||data.profiles.length>12||!data.profiles.every(p=>typeof p.id==='string'&&typeof p.token==='string'))throw Error('Invalid vault');this.state=data;if(!this.active())this.state.activeProfileId=null;}catch{this.blocked=true;this.persistent=false;this.warning='Не удалось открыть зашифрованные подключения. Данные не будут перезаписаны. Разблокируйте связку ключей ОС и перезапустите приложение.';}}
  }
  save(){if(!this.persistent)return;const text=JSON.stringify(this.state);if(Buffer.byteLength(text)>40*1024*1024)throw Error('Local encrypted storage limit');const bytes=this.crypto.encryptString(text);const temp=this.file+'.'+crypto.randomUUID()+'.tmp';fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});try{fs.writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});fs.renameSync(temp,this.file);}finally{try{fs.unlinkSync(temp);}catch{}}}
  transaction(fn){const previous=structuredClone(this.state);try{const result=fn();this.save();return result;}catch(e){this.state=previous;throw e;}}
  active(){return this.get(this.state.activeProfileId);}
  get(id){return this.state.profiles.find(p=>p.id===id)||null;}
  snapshot(){return {hasToken:!!this.active(),activeProfileId:this.active()?.id||null,legacyPending:false,storageWarning:this.warning,profiles:[...this.state.profiles].sort((a,b)=>b.lastUsedAt-a.lastUsedAt).map(p=>{const out={};for(const k of ['id','accountId','accountName','accountDomain','userId','userName','keyId','lastUsedAt','avatarDataUrl'])out[k]=p[k]??null;return out;})};}
  metadata(p,me){if(!validMe(me))throw Error('Invalid /me response');p.accountId=me.account.id;p.userId=me.user.id;p.accountName=clip(me.account.name,512)||'Tasky';p.accountDomain=clip(me.account.domain,253);p.userName=clip(me.user.name,512)||'Tasky';p.keyId=String(me.apikey.id||'').slice(0,128);p.scopes=me.apikey.scopes.filter(s=>typeof s==='string');if(Object.hasOwn(me.user,'photo')){const photo=clip(me.user.photo,4096);if(photo!==p.photo){p.photo=photo;p.avatarDataUrl=null;}}p.lastUsedAt=Date.now();}
  accept(token,me,requested){return this.transaction(()=>{let p=requested?this.get(requested):this.state.profiles.find(x=>x.token===token);if(requested&&!p)throw Error('Connection no longer exists');if(p&&!sameIdentity(p,me))throw Error('The key identity has changed. Remove and add this connection again.');if(!p){if(this.state.profiles.length>=12)throw Error('Maximum 12 connections');p={id:crypto.randomUUID(),token,uiState:{},extras:{},feed:{}};this.state.profiles.push(p);}this.metadata(p,me);this.state.activeProfileId=p.id;return p.id;});}
  observe(id,me){const p=this.get(id);if(!p||!sameIdentity(p,me))return false;this.transaction(()=>this.metadata(p,me));return true;}
  remove(id){return this.transaction(()=>{this.state.profiles=this.state.profiles.filter(p=>p.id!==id);if(this.state.activeProfileId===id)this.state.activeProfileId=null;return this.snapshot();});}
  logout(){return this.transaction(()=>{this.state.activeProfileId=null;return this.snapshot();});}
}
module.exports={Vault,protectedStorage};
