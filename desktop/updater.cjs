'use strict';
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const P=require('./policy.cjs');
const N=require('./network.cjs');
const ROOT='https://github.com/mwar-ru/mwTaskyAndroid/releases';
const API='https://api.github.com/repos/mwar-ru/mwTaskyAndroid/releases/latest';
const HOSTS=new Set(['github.com','api.github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
const MAX=512*1024*1024;
function releaseUrl(raw){const url=P.httpsUrl(raw);if(!HOSTS.has(url.hostname))throw Error('Invalid release host');return url;}
function releaseInfo(data,current,platform,appImage){
    if(data?.draft||data?.prerelease||!/^v\d+\.\d+\.\d+$/.test(data?.tag_name||''))throw Error('Invalid release information');
    const tag=data.tag_name,name=platform==='win32'?'mwTaskyAndroid-Windows-x64.exe':appImage?'mwTaskyAndroid-Linux-x64.AppImage':'mwTaskyAndroid-Linux-amd64.deb';
    const url=ROOT+'/download/'+tag+'/'+name;
    const asset=data.assets?.find(x=>x.name===name&&x.state==='uploaded');
    const digest=/^sha256:([a-f0-9]{64})$/i.exec(asset?.digest||'')?.[1].toLowerCase();
    const valid=asset?.browser_download_url===url&&Number.isSafeInteger(asset.size)&&asset.size>0&&asset.size<=MAX&&digest;
    return {tag,current,newer:P.newer(tag,current),notes:P.clip(data.body,32000),page:ROOT+'/tag/'+tag,asset:valid?{name,url,size:asset.size,digest,tag}:null,canInstall:platform==='win32'||platform==='linux'&&!!appImage};
}
async function getRelease(current,platform,appImage,{request=N.chromiumRequest}={}){
    const r=await request(releaseUrl(API),{Accept:'application/vnd.github+json','User-Agent':'mwTaskyAndroid-desktop'},undefined,{timeout:25000});
    if(r.status!==200){await N.discard(r.body);throw Error('GitHub HTTP '+r.status);}
    return releaseInfo(JSON.parse((await N.readLimited(r.body,2*1024*1024)).toString('utf8')),current,platform,appImage);
}
async function verify(file,asset){
    const st=await fsp.lstat(file);if(!st.isFile()||st.size!==asset.size)throw Error('Invalid update file size');
    const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);
    if(h.digest('hex')!==asset.digest)throw Error('Invalid update SHA-256');return true;
}
function cacheFile(asset,cache){
    if(!/^v\d+\.\d+\.\d+$/.test(asset?.tag)||!/^(mwTaskyAndroid-Windows-x64\.exe|mwTaskyAndroid-Linux-x64\.AppImage)$/.test(asset.name)||asset.url!==ROOT+'/download/'+asset.tag+'/'+asset.name||!/^[a-f0-9]{64}$/.test(asset.digest)||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>MAX)throw Error('Invalid update asset');
    return path.join(cache,asset.tag+'-'+asset.digest.slice(0,16)+'-'+asset.name);
}
async function cachedFile(asset,cache){const file=cacheFile(asset,cache);try{await verify(file,asset);return file;}catch{return null;}}
async function download(asset,cache,{request=N.chromiumRequest,signal,onProgress=()=>{},onVerify=()=>{}}={}){
    const final=cacheFile(asset,cache);
    await fsp.mkdir(cache,{recursive:true,mode:0o700});
    if(await cachedFile(asset,cache)){onProgress(100);onVerify();return final;}
    const tmp=final+'.'+crypto.randomUUID()+'.part';let response=null;
    try{
        let u=releaseUrl(asset.url);for(let i=0;i<8;i++){
            response=await request(u,{Accept:'application/octet-stream'},signal,{timeout:15*60*1000});
            if(![301,302,303,307,308].includes(response.status))break;
            const next=response.headers.get('location');await N.discard(response.body);response=null;if(!next)throw Error('Invalid release redirect');u=releaseUrl(new URL(next,u).href);
        }
        if(response?.status!==200)throw Error('Update download HTTP '+(response?.status||0));
        const length=Number(response.headers.get('content-length'));if(length&&length!==asset.size)throw Error('Invalid update size');
        let count=0,last=-1;const hash=crypto.createHash('sha256');
        const check=new Transform({transform(chunk,_,cb){count+=chunk.length;if(count>asset.size){cb(Error('Update exceeds declared size'));return;}hash.update(chunk);const percent=Math.floor(count*100/asset.size);if(percent!==last){last=percent;onProgress(percent);}cb(null,chunk);}});
        await pipeline(response.body,check,fs.createWriteStream(tmp,{flags:'wx',mode:0o600}),{signal});
        onVerify();if(count!==asset.size||hash.digest('hex')!==asset.digest)throw Error('Invalid update SHA-256 or size');
        await verify(tmp,asset);await fsp.rename(tmp,final);return final;
    }finally{await N.discard(response?.body);await fsp.unlink(tmp).catch(()=>{});}
}
async function replaceAppImage(current,file,asset){
    if(!path.isAbsolute(current)||!current.toLowerCase().endsWith('.appimage'))throw Error('Invalid AppImage location');
    const target=await fsp.realpath(current),st=await fsp.stat(target);if(!st.isFile())throw Error('Invalid AppImage location');
    const tmp=target+'.'+crypto.randomUUID()+'.part';
    try{
        await verify(file,asset);
        await fsp.copyFile(file,tmp,fs.constants.COPYFILE_EXCL);
        await verify(tmp,asset);
        // FlushFileBuffers on Windows requires a write-capable handle. Open
        // without truncating, before restoring the installed file's mode.
        await fsp.chmod(tmp,0o600);
        const fd=await fsp.open(tmp,'r+');
        try{await fsp.chmod(tmp,(st.mode&0o777)|0o100);await fd.sync();}
        finally{await fd.close();}
        await fsp.rename(tmp,target);return target;
    }
    finally{await fsp.unlink(tmp).catch(()=>{});}
}
function installOnDownload(manual,autoInstall){return manual===true||autoInstall===true;}
function installOnStartup(firstLaunch,installerStarted){return firstLaunch===true&&installerStarted!==true;}
function windowsUpdateArgs(){return ['--updated','/S','--force-run'];}
async function launchWindowsUpdate(file,asset,{spawn=require('node:child_process').spawn}={}){await verify(file,asset);if(!file.toLowerCase().endsWith('.exe'))throw Error('Invalid update installer');const child=spawn(file,windowsUpdateArgs(),{detached:true,stdio:'ignore',windowsHide:true,shell:false});await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();}
module.exports={releaseInfo,releaseUrl,getRelease,verify,cachedFile,download,replaceAppImage,windowsUpdateArgs,launchWindowsUpdate,installOnDownload,installOnStartup};
