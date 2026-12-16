'use strict';
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const P=require('./policy.cjs');
const N=require('./network.cjs');
// Only the canonical public repository and current package names.
const REPOS=['mwTasky'];
const ROOTS=REPOS.map(name=>'https://github.com/mwar-ru/'+name+'/releases');
const APIS=['https://api.github.com/repos/mwar-ru/mwTasky/releases/latest'];
function assetNames(platform,appImage){const suffix=platform==='win32'?'-Windows-x64.exe':platform==='linux'?(appImage?'-Linux-x64.AppImage':'-Linux-amd64.deb'):'';return suffix?REPOS.map(name=>name+suffix):[];}
function assetRoot(tag,name,url){return ROOTS.find(root=>url===root+'/download/'+tag+'/'+name);}
function releasePage(tag,root=ROOTS[0]){return root+'/tag/'+tag;}
const HOSTS=new Set(['github.com','api.github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
const MAX=512*1024*1024;
function releaseUrl(raw){const url=P.httpsUrl(raw);if(!HOSTS.has(url.hostname))throw Error('Invalid release host');return url;}
function releaseInfo(data,current,platform,appImage){
    if(data?.draft||data?.prerelease||!/^v\d+\.\d+\.\d+$/.test(data?.tag_name||''))throw Error('Invalid release information');
    const tag=data.tag_name;
    let selected=null,root=null;
    for(const name of assetNames(platform,appImage)){
        const asset=data.assets?.find(x=>x.name===name&&x.state==='uploaded');
        const digest=/^sha256:([a-f0-9]{64})$/i.exec(asset?.digest||'')?.[1].toLowerCase();
        const candidateRoot=assetRoot(tag,name,asset?.browser_download_url);
        if(candidateRoot&&Number.isSafeInteger(asset.size)&&asset.size>0&&asset.size<=MAX&&digest){root=candidateRoot;selected={name,url:asset.browser_download_url,size:asset.size,digest,tag};break;}
    }
    const page=ROOTS.some(r=>data.html_url===releasePage(tag,r))?data.html_url:releasePage(tag,root||ROOTS[0]);
    return {tag,current,newer:P.newer(tag,current),notes:P.clip(data.body,32000),page,asset:selected,canInstall:platform==='win32'||platform==='linux'&&!!appImage};
}
async function getRelease(current,platform,appImage,{request=N.chromiumRequest}={}){
    try{
        let url=releaseUrl(ROOTS[0]+'/latest/download/release.json');
        for(let hop=0;hop<6;hop++){
            const r=await request(url,{'Cache-Control':'no-cache',Accept:'application/octet-stream'},undefined,{timeout:12000});
            if(r.status===200){
                const data=JSON.parse((await N.readLimited(r.body,1024*1024)).toString('utf8'));
                const info=releaseInfo(data,current,platform,appImage);
                if(assetNames(platform,appImage).length&&!info.asset)throw Error('Missing release asset');
                return info;
            }
            await N.discard(r.body);
            if(![301,302,303,307,308].includes(r.status))break;
            const next=r.headers.get('location');
            if(!next)break;
            url=releaseUrl(new URL(next,url).href);
            if(url.hostname==='api.github.com'||(url.hostname==='github.com'&&
                !/^[/]mwar-ru[/]mwTasky[/]releases[/]download[/]v[0-9]+[.][0-9]+[.][0-9]+[/]release[.]json$/.test(url.pathname)))break;
        }
    }catch{ /* Older releases and temporarily unavailable assets use the API below. */ }
    for(const raw of APIS){
        let url=releaseUrl(raw);
        for(let hop=0;hop<6;hop++){
            const r=await request(url,{Accept:'application/vnd.github+json','User-Agent':'mwTasky-updater'},undefined,{timeout:25000});
            if([301,302,303,307,308].includes(r.status)){
                const next=r.headers.get('location');await N.discard(r.body);if(!next)throw Error('Invalid release redirect');
                url=releaseUrl(new URL(next,url).href);
                if(url.hostname!=='api.github.com'||(!APIS.includes(url.href)&&!/^\/repositories\/[1-9]\d*\/releases\/latest$/.test(url.pathname))||url.search||url.hash)throw Error('Invalid release API redirect');
                if(hop===5)throw Error('Release API redirect limit');continue;
            }
            if(r.status===404){await N.discard(r.body);break;}
            if(r.status!==200){await N.discard(r.body);throw Error('GitHub HTTP '+r.status);}
            return releaseInfo(JSON.parse((await N.readLimited(r.body,2*1024*1024)).toString('utf8')),current,platform,appImage);
        }
    }
    throw Error('GitHub HTTP 404');
}
async function releaseDates(page,request=N.chromiumRequest){
    if(!Number.isInteger(page)||page<1||page>6)throw Error('Invalid release page');
    const url=releaseUrl('https://api.github.com/repos/mwar-ru/mwTasky/releases?per_page=50&page='+page);
    const r=await request(url,{Accept:'application/vnd.github+json','User-Agent':'mwTasky-updater'},undefined,{timeout:15000});
    if(r.status!==200){await N.discard(r.body);throw Error('GitHub HTTP '+r.status);}
    const releases=JSON.parse((await N.readLimited(r.body,8*1024*1024)).toString('utf8'));
    const dates={};
    for(const release of releases){
        const tag=/^v?([0-9]+[.][0-9]+[.][0-9]+)$/.exec(release.tag_name);
        if(tag&&!release.draft&&!release.prerelease&&release.published_at)dates[tag[1]]=release.published_at;
    }
    return {dates,more:releases.length===50};
}
async function verify(file,asset){
    const st=await fsp.lstat(file);if(!st.isFile()||st.size!==asset.size)throw Error('Invalid update file size');
    const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);
    if(h.digest('hex')!==asset.digest)throw Error('Invalid update SHA-256');return true;
}
function cacheFile(asset,cache){
    if(!/^v\d+\.\d+\.\d+$/.test(asset?.tag)||![...assetNames('win32',false),...assetNames('linux',true)].includes(asset.name)||!assetRoot(asset.tag,asset.name,asset.url)||!/^[a-f0-9]{64}$/.test(asset.digest)||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>MAX)throw Error('Invalid update asset');
    return path.join(cache,asset.tag+'-'+asset.digest.slice(0,16)+'-'+asset.name);
}
async function cachedFile(asset,cache){const file=cacheFile(asset,cache);try{await verify(file,asset);return file;}catch{return null;}}
class TransferMeter {
    constructor(total,now=performance.now(),offset=0){this.total=total;this.samples=[[now,offset]];this.last=now;}
    sample(bytes,now=performance.now(),wall=Date.now()){
        if(bytes<this.total&&now-this.last<500)return null;
        this.last=now;
        while(this.samples.length>1&&this.samples[1][0]<=now-5000)this.samples.shift();
        const [start,previous]=this.samples[0],elapsed=now-start;
        const bytesPerSecond=elapsed>=500?Math.max(0,Math.round((bytes-previous)*1000/elapsed)):0;
        this.samples.push([now,bytes]);
        return {receivedBytes:bytes,totalBytes:this.total,bytesPerSecond,lastDataAt:wall};
    }
}
function partialFile(asset,cache){
    cacheFile(asset,cache);
    return path.join(cache,'download-'+asset.digest+'.part');
}
async function partialSize(asset,cache){
    const tmp=partialFile(asset,cache);
    try{
        const st=await fsp.lstat(tmp);
        if(st.isFile()&&st.nlink===1&&st.size<=asset.size)return st.size;
        await fsp.unlink(tmp);
    }catch(error){if(error.code!=='ENOENT')throw error;}
    return 0;
}
async function download(asset,cache,{request=N.chromiumRequest,signal,onProgress=()=>{},onVerify=()=>{},retries=2}={}){
    const final=cacheFile(asset,cache),tmp=partialFile(asset,cache);
    await fsp.mkdir(cache,{recursive:true,mode:0o700});
    if(await cachedFile(asset,cache)){onProgress(100,{receivedBytes:asset.size,totalBytes:asset.size,bytesPerSecond:0,lastDataAt:Date.now()});onVerify();return final;}
    for(const entry of await fsp.readdir(cache)){
        if(/^download-[a-f0-9]{64}\.part$/.test(entry)&&entry!==path.basename(tmp))
            await fsp.unlink(path.join(cache,entry)).catch(()=>{});
    }
    let failures=0;
    for(;;){
        signal?.throwIfAborted();
        let count=await partialSize(asset,cache);
        if(count&&count<asset.size)onProgress(Math.floor(count*100/asset.size),{receivedBytes:count,totalBytes:asset.size,bytesPerSecond:0,lastDataAt:Date.now()});
        if(count===asset.size){
            onVerify();
            try{await verify(tmp,asset);}catch(err){await fsp.unlink(tmp).catch(()=>{});throw err;}
            await fsp.rename(tmp,final);
            return final;
        }
        let response=null,retryable=false;
        try{
            let u=releaseUrl(asset.url);
            const headers={Accept:'application/octet-stream','Cache-Control':'no-cache'};
            if(count)headers.Range='bytes='+count+'-';
            for(let i=0;i<8;i++){
                retryable=true;
                response=await request(u,headers,signal,{timeout:15*60*1000});
                retryable=false;
                if(![301,302,303,307,308].includes(response.status))break;
                const next=response.headers.get('location');await N.discard(response.body);response=null;
                if(!next)throw Error('Invalid release redirect');u=releaseUrl(new URL(next,u).href);
            }
            const status=response?.status;
            if(count&&(status===416||status===206&&response.headers.get('content-range')!=='bytes '+count+'-'+(asset.size-1)+'/'+asset.size)){
                await fsp.unlink(tmp);continue;
            }
            if(status!==200&&!(status===206&&count)){
                // A cached redirect may point at an expired signed asset URL.
                // Restart at the canonical release URL, retaining the validated prefix.
                retryable=status===408||status>=500||(status===403&&u.hostname.endsWith('.githubusercontent.com'));
                throw Error('Update download HTTP '+(status||0));
            }
            const offset=status===206?count:0;
            const length=response.headers.get('content-length'),coding=response.headers.get('content-encoding');
            if((length!=null&&Number(length)!==asset.size-offset)||(coding&&coding!=='identity'))throw Error('Invalid update size or encoding');
            // A 200 response to Range is a full file. Never append it to the prefix.
            if(!offset){
                await fsp.rm(tmp,{force:true});
                if(count)onProgress(0,{receivedBytes:0,totalBytes:asset.size,bytesPerSecond:0,lastDataAt:Date.now()});
            }
            const handle=await fsp.open(tmp,offset?'r+':'wx',0o600);
            try{
                const st=await handle.stat();
                if(!st.isFile()||st.nlink!==1||st.size!==offset)throw Error('Partial update changed');
                count=offset;
                const meter=new TransferMeter(asset.size,performance.now(),offset);
                retryable=true;
                for await(const chunk of response.body){
                    retryable=false;
                    signal?.throwIfAborted();
                    if(count+chunk.length>asset.size)throw Error('Update exceeds declared size');
                    let pos=0;
                    while(pos<chunk.length){
                        const {bytesWritten}=await handle.write(chunk,pos,chunk.length-pos,count);
                        if(!bytesWritten)throw Error('Cannot write update');
                        count+=bytesWritten;pos+=bytesWritten;
                    }
                    const detail=meter.sample(count);
                    if(detail)onProgress(Math.floor(count*100/asset.size),detail);
                    retryable=true;
                }
                if(count!==asset.size)throw Error('Update download interrupted');
                retryable=false;
                await handle.sync();
            }finally{await handle.close();}
        }catch(error){
            if(!retryable||signal?.aborted||failures>=retries)throw error;
            await N.discard(response?.body);response=null;
            await delay(1500*2**failures++,undefined,{signal});
        }finally{await N.discard(response?.body);}
    }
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
module.exports={releaseDates,partialSize,TransferMeter,assetNames,releasePage,releaseInfo,releaseUrl,getRelease,verify,cachedFile,download,replaceAppImage,windowsUpdateArgs,launchWindowsUpdate,installOnDownload,installOnStartup};
