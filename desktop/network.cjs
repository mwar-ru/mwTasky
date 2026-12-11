'use strict';
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const {pipeline}=require('node:stream/promises');
const {Readable,Transform}=require('node:stream');
const P=require('./policy.cjs');
const API=require('../app/src/main/assets/api.js');
const MIME={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.jfif':'image/jpeg','.bmp':'image/bmp','.heic':'image/heic','.heif':'image/heif','.avif':'image/avif','.gif':'image/gif','.webp':'image/webp','.pdf':'application/pdf','.txt':'text/plain','.zip':'application/zip','.mp4':'video/mp4','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
const path=require('node:path');
const mimeFor=file=>MIME[path.extname(file).toLowerCase()]||'application/octet-stream';
const fileLimit=mime=>mime.startsWith('image/')?P.LIMIT:100*1024*1024;
function signalFor(signal,ms=35000){return signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);}
async function readLimited(body,limit){const chunks=[];let size=0;for await(const chunk of body||[]){size+=chunk.length;if(size>limit){try{body.destroy?.();}catch{}throw Error('Response exceeds size limit');}chunks.push(Buffer.from(chunk));}return Buffer.concat(chunks,size);}
async function fetchApi(request,token,signal,files=new Map()){
    const url=P.operationFor(API.operations,request);if(!P.token(token))throw Error('No valid connection');const headers={'X-Api-Key':token,Accept:'application/json, application/octet-stream, */*'};let body;
    const b=request.body;
    async function selected(id,mime){const entry=files.get(id);if(!entry||mime&&entry.mime!==mime)throw Error('File selection expired');const st=await fsp.stat(entry.path);if(!st.isFile()||st.size!==entry.size||st.mtimeMs!==entry.mtimeMs||st.size>fileLimit(entry.mime))throw Error('Selected file changed');return {...entry,blob:await fs.openAsBlob(entry.path,{type:entry.mime})};}
    if(b){if(b.type==='application/json'&&typeof b.text==='string'&&b.text.length<=2*1024*1024){JSON.parse(b.text);body=b.text;headers['Content-Type']=b.type;}
    else if(b.type==='multipart/form-data'&&Array.isArray(b.fields)&&b.fields.length<=12){body=new FormData();for(const f of b.fields){if(f.fileId&&['file','files[]'].includes(f.name)){const e=await selected(f.fileId);body.append(f.name,e.blob,e.name);}else if(['text','reply_id'].includes(f.name)&&typeof f.value==='string')body.append(f.name,f.value);else throw Error('Invalid upload field');}}
    else if(['image/jpeg','image/png'].includes(b.type)){body=(await selected(b.fileId,b.type)).blob;headers['Content-Type']=b.type;}else throw Error('Invalid request body');}
    const begin=Date.now();const response=await chromiumRequest(url,headers,signal,{method:request.method,body,timeout:body?180000:60000});
    if(request.download&&response.ok)return {response,ms:Date.now()-begin};
    if(request.download&&[301,302,303,307,308].includes(response.status)){const location=response.headers.get('location');await discard(response.body);if(!location)throw Error('Invalid download redirect');return {response:await publicResponse(new URL(location,url).href,{signal,trustedSource:true}),ms:Date.now()-begin};}
    const bytes=await readLimited(response.body,16*1024*1024);return {status:response.status,text:bytes.toString('utf8').replaceAll(token,'[REDACTED]'),ms:Date.now()-begin,retryAfter:response.headers.get('retry-after')||''};
}
// One Chromium transport for API, files, media and release requests. Use the OS
// proxy and DNS; never pin an address or bypass certificate verification.
const REDIRECTS=new Set([301,302,303,307,308]);
function discard(body){if(!body)return;try{if(body.destroy)body.destroy();else return body.cancel?.();}catch{}}
function networkError(error){const code=String(error?.message||'').match(/(?:net::)?ERR_[A-Z0-9_]+/)?.[0];return Error('Ошибка сети'+(code?' ('+code+')':'')+'. Проверьте настройки сети.');}
function mediaSession(){return require('electron').session.fromPartition('tasky-network',{cache:false});}
async function chromiumRequest(url,headers={},signal,{method='GET',body,timeout=60000,attempt=0}={}){
    const {net}=require('electron');const ses=mediaSession();
    const abort=signalFor(signal,timeout);
    // Request serializes multipart with its exact boundary. Stream the serialized
    // bytes instead of allocating the entire file upload in the main process.
    const prepared=body===undefined?null:new Request(url.href,{method,headers,body});
    try{return await new Promise((resolve,reject)=>{
        const req=net.request({url:url.href,method,session:ses,redirect:'manual',credentials:'omit',useSessionCookies:false,bypassCustomProtocolHandlers:true,referrerPolicy:'no-referrer'});
        let incoming=null,settled=false;
        const clean=()=>abort.removeEventListener('abort',onAbort);
        const fail=err=>{clean();if(incoming&&!incoming.destroyed)incoming.destroy(err);if(!settled){settled=true;reject(err);}};
        const onAbort=()=>{const err=networkError(abort.reason);fail(err);req.abort();};
        const headerView=values=>({get:key=>{const value=values[key.toLowerCase()];return Array.isArray(value)?value[0]:value||null;}});
        for(const [key,value] of prepared?prepared.headers:Object.entries(headers))req.setHeader(key,value);
        req.on('error',err=>fail(networkError(err)));req.on('close',clean);
        req.on('redirect',(status,_method,next,responseHeaders)=>{const hv=headerView(responseHeaders||{});settled=true;clean();resolve({status,ok:false,headers:{get:key=>key.toLowerCase()==='location'?next:hv.get(key)},body:null});req.abort();});
        req.on('response',res=>{incoming=res;res.on('error',clean);res.on('end',clean);res.on('close',clean);res.on('aborted',()=>res.destroy(networkError()));settled=true;resolve({status:res.statusCode,ok:res.statusCode>=200&&res.statusCode<300,headers:headerView(res.headers),body:res});});
        abort.addEventListener('abort',onAbort,{once:true});if(abort.aborted){onAbort();return;}
        if(!prepared?.body){req.end();return;}
        req.chunkedEncoding=true;
        (async()=>{try{for await(const chunk of prepared.body){if(abort.aborted)throw abort.reason;await new Promise((done,failWrite)=>req.write(Buffer.from(chunk),err=>err?failWrite(err):done()));}req.end();}catch(err){fail(networkError(err));req.abort();}})();
    });}catch(err){
        // Retry only idempotent reads before any response; never replay mutations.
        if(method==='GET'&&!signal?.aborted&&attempt===0&&/ERR_(NETWORK_CHANGED|CONNECTION_RESET|CONNECTION_CLOSED|INTERNET_DISCONNECTED|TIMED_OUT)/.test(err.message)){
            await new Promise(resolve=>setTimeout(resolve,500));return chromiumRequest(url,headers,signal,{method,timeout,attempt:1});
        }throw err;
    }
}
function mediaHeaders(url,hop,firstAuthenticated,headers){
    const accept={Accept:'image/*, application/octet-stream, */*'};
    if(hop===0&&firstAuthenticated){
        if(url.origin!=='https://api.tasky.online'||!/^\/v2\/tasks\/[1-9]\d*\/files\/[1-9]\d*$/.test(url.pathname)||!P.token(headers['X-Api-Key']))throw Error('Invalid authenticated media request');
        return {...accept,'X-Api-Key':headers['X-Api-Key']};
    }return accept;
}
// Check arbitrary auto-loaded links in the same resolver as Chromium. A proxy
// may resolve the name itself; never insist on a separate local DNS lookup then.
// This is a best-effort guard, not DNS pinning. Registered avatar URLs and
// attachment redirects have server provenance and use the OS route directly.
async function guardExternal(url,{resolveProxy=u=>mediaSession().resolveProxy(u),resolveHost=h=>mediaSession().resolveHost(h)}={}){
    let route;try{route=await resolveProxy(url.href);}catch{return;}if(!route||route.split(';').some(x=>x.trim().toUpperCase()==='DIRECT')){
        // For PAC routes with a proxy fallback, let the proxy resolve the host.
        if(route&&route.split(';').some(x=>x.trim()&&!/^DIRECT$/i.test(x.trim())))return;
        const host=url.hostname.replace(/^\[|\]$/g,'');let result;try{result=await resolveHost(host);}catch{return;}
        const ips=(result?.endpoints||[]).map(x=>x.address);
        if(ips.length&&!ips.some(P.routedIP))throw Error('Ошибка сети: адрес изображения недоступен. Проверьте настройки сети.');
        if(ips.some(ip=>!P.routedIP(ip)))throw Error('Ошибка сети: адрес изображения недоступен. Проверьте настройки сети.');
    }
}
async function publicResponse(raw,{signal,onlyTasky=false,headers={},firstAuthenticated=false,trustedSource=false,request=chromiumRequest,guard=guardExternal}={}){
    let url=P.publicUrl(raw);
    for(let i=0;i<=8;i++){
        if(onlyTasky&&!P.taskyHost(url))throw Error('External preview requires user action');
        const requestHeaders=mediaHeaders(url,i,firstAuthenticated,headers);
        if(!P.taskyHost(url)&&!trustedSource&&!firstAuthenticated)await guard(url);
        const result=await request(url,requestHeaders,signal);
        if(REDIRECTS.has(result.status)){const next=result.headers.get('location');await discard(result.body);if(!next||i===8)throw Error('Redirect limit');url=P.publicUrl(new URL(next,url).href);continue;}
        if(result.status<200||result.status>=300){await discard(result.body);throw Error('Media unavailable (HTTP '+result.status+'). Проверьте настройки сети.');}
        return {...result,ok:true,finalUrl:url.href};
    }
}
async function diagnostics(){const {net}=require('electron');const route=await mediaSession().resolveProxy(P.BASE+'/me');return {online:net.isOnline(),proxy:route.split(';').some(x=>x.trim()&&!/^DIRECT$/i.test(x.trim()))?'system':'direct'};}
function boundedImage(bytes){
    // Reject active formats, unknown containers and unreasonable dimensions before decoding.
    let w=0,h=0;if(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&bytes.toString('ascii',12,16)==='IHDR'){w=bytes.readUInt32BE(16);h=bytes.readUInt32BE(20);}
    else if(bytes.length>4&&bytes[0]===255&&bytes[1]===216){let i=2;while(i+4<bytes.length){if(bytes[i++]!==255)break;while(bytes[i]===255)i++;const marker=bytes[i++];if(marker===0xd9||marker===0xda)break;if(marker===1||marker>=0xd0&&marker<=0xd7)continue;const len=bytes.readUInt16BE(i);if(len<2||i+len>bytes.length)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=7){h=bytes.readUInt16BE(i+3);w=bytes.readUInt16BE(i+5);break;}i+=len;}}
    else if(bytes.length>=10&&/^GIF8[79]a$/.test(bytes.toString('ascii',0,6))){w=bytes.readUInt16LE(6);h=bytes.readUInt16LE(8);}
    else if(bytes.length>=30&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'){const kind=bytes.toString('ascii',12,16);if(kind==='VP8X'){w=1+bytes.readUIntLE(24,3);h=1+bytes.readUIntLE(27,3);}else if(kind==='VP8L'&&bytes[20]===0x2f){const bits=bytes.readUInt32LE(21);w=(bits&0x3fff)+1;h=((bits>>>14)&0x3fff)+1;}else if(kind==='VP8 '&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a){w=bytes.readUInt16LE(26)&0x3fff;h=bytes.readUInt16LE(28)&0x3fff;}}
    if(!w||!h||w>16384||h>16384||w*h>40*1024*1024)throw Error('Unsupported or oversized image');return {w,h};
}
async function preview(nativeImage,raw,{token,attachment=false,onlyTasky=false,thumbnail=false,avatar=false,resolveImage=false,signal}={}){
    const url=attachment?P.apiUrl(raw):P.publicUrl(String(raw).split('#')[0]);
    const response=await publicResponse(url.href,{signal,onlyTasky,trustedSource:avatar||attachment,firstAuthenticated:attachment,headers:attachment?{'X-Api-Key':token,Accept:'image/*, application/octet-stream'}:{}});
    const max=avatar?2*1024*1024:P.LIMIT;
    if(Number(response.headers.get('content-length'))>max){response.body.destroy?.();throw Error('Image exceeds size limit');}
    const bytes=await readLimited(response.body,max);const data=encodePreview(nativeImage,bytes,{thumbnail,avatar});return resolveImage?{image_url:response.finalUrl}:data;
}
function encodePreview(nativeImage,bytes,{thumbnail=false,avatar=false}={}){
    boundedImage(bytes);let image=nativeImage.createFromBuffer(bytes);if(image.isEmpty())throw Error('Image format unavailable');
    const {width,height}=image.getSize(),edge=avatar?128:thumbnail?1600:3072,ratio=Math.min(1,edge/Math.max(width,height));if(ratio<1)image=image.resize({width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio)),quality:'best'});
    let data=image.toPNG(),mime='png';if(!avatar&&data.length>6*1024*1024){data=image.toJPEG(93);mime='jpeg';}if(data.length>6*1024*1024)throw Error('Image too large after decoding');return `data:image/${mime};base64,${data.toString('base64')}`;
}
async function saveDownload(response,filename,signal){const tmp=filename+'.tasky-'+require('node:crypto').randomUUID()+'.part';let size=0;try{const max=250*1024*1024;if(Number(response.headers.get('content-length'))>max)throw Error('File too large');const limiter=new Transform({transform(chunk,_,cb){size+=chunk.length;cb(size>max?Error('File too large'):null,chunk);}});const src=response.body instanceof Readable?response.body:Readable.fromWeb(response.body);await pipeline(src,limiter,fs.createWriteStream(tmp,{flags:'wx',mode:0o600}),{signal});if(signal?.aborted)throw Error('Connection changed');await fsp.rename(tmp,filename);return {saved:true};}finally{try{await fsp.unlink(tmp);}catch{}}}
module.exports={API,fetchApi,readLimited,preview,encodePreview,mimeFor,fileLimit,boundedImage,saveDownload,mediaHeaders,publicResponse,chromiumRequest,guardExternal,diagnostics,discard,networkError};
