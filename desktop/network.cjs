'use strict';
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const https=require('node:https');
const dns=require('node:dns/promises');
const {pipeline}=require('node:stream/promises');
const {Readable,Transform}=require('node:stream');
const P=require('./policy.cjs');
const API=require('../app/src/main/assets/api.js');
const MIME={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.pdf':'application/pdf','.txt':'text/plain','.zip':'application/zip','.mp4':'video/mp4','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
const path=require('node:path');
const mimeFor=file=>MIME[path.extname(file).toLowerCase()]||'application/octet-stream';
const fileLimit=mime=>mime.startsWith('image/')?P.LIMIT:100*1024*1024;
function signalFor(signal,ms=35000){return signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);}
async function readLimited(body,limit){const chunks=[];let size=0;for await(const chunk of body||[]){size+=chunk.length;if(size>limit){try{body.destroy?.();}catch{}throw Error('Response exceeds size limit');}chunks.push(Buffer.from(chunk));}return Buffer.concat(chunks,size);}
async function fetchApi(request,token,signal,files=new Map(),{allowFakeIp=false}={}){
    const url=P.operationFor(API.operations,request);if(!P.token(token))throw Error('No valid connection');const headers={'X-Api-Key':token,Accept:'application/json, application/octet-stream, */*'};let body;
    const b=request.body;
    async function selected(id,mime){const entry=files.get(id);if(!entry||mime&&entry.mime!==mime)throw Error('File selection expired');const st=await fsp.stat(entry.path);if(!st.isFile()||st.size!==entry.size||st.mtimeMs!==entry.mtimeMs||st.size>fileLimit(entry.mime))throw Error('Selected file changed');return {...entry,blob:await fs.openAsBlob(entry.path,{type:entry.mime})};}
    if(b){if(b.type==='application/json'&&typeof b.text==='string'&&b.text.length<=2*1024*1024){JSON.parse(b.text);body=b.text;headers['Content-Type']=b.type;}
    else if(b.type==='multipart/form-data'&&Array.isArray(b.fields)&&b.fields.length<=12){body=new FormData();for(const f of b.fields){if(f.fileId&&['file','files[]'].includes(f.name)){const e=await selected(f.fileId);body.append(f.name,e.blob,e.name);}else if(['text','reply_id'].includes(f.name)&&typeof f.value==='string')body.append(f.name,f.value);else throw Error('Invalid upload field');}}
    else if(['image/jpeg','image/png'].includes(b.type)){body=(await selected(b.fileId,b.type)).blob;headers['Content-Type']=b.type;}else throw Error('Invalid request body');}
    const begin=Date.now();const response=await fetch(url,{method:request.method,headers,body,redirect:'manual',credentials:'omit',signal:signalFor(signal)});
    if(request.download&&response.ok)return {response,ms:Date.now()-begin};
    if(request.download&&[301,302,303,307,308].includes(response.status)){const location=response.headers.get('location');await response.body?.cancel();if(!location)throw Error('Invalid download redirect');return {response:await publicResponse(new URL(location,url).href,{signal,allowFakeIp}),ms:Date.now()-begin};}
    const bytes=await readLimited(response.body,16*1024*1024);return {status:response.status,text:bytes.toString('utf8').replaceAll(token,'[REDACTED]'),ms:Date.now()-begin,retryAfter:response.headers.get('retry-after')||''};
}
// Tasky owns these HTTPS hosts. Use Chromium's system proxy/DNS (including VPN
// synthetic addresses), with normal certificate verification. Never follow a
// redirect inside the transport: each hop is validated and the API key removed.
function taskyMediaRequest(url,headers,signal){
    if(!P.taskyHost(url))throw Error('Untrusted media host');
    return new Promise((resolve,reject)=>{
        const {net}=require('electron');
        const req=net.request({url:url.href,method:'GET',redirect:'manual',credentials:'omit',useSessionCookies:false});
        const timeout=signalFor(signal,60000);
        const onAbort=()=>{req.abort();reject(timeout.reason||Error('Media request cancelled'));};
        const clean=()=>timeout.removeEventListener('abort',onAbort);
        const headerView=values=>({get:key=>{const value=values[key.toLowerCase()];return Array.isArray(value)?value[0]:value||null;}});
        for(const [key,value] of Object.entries(headers))req.setHeader(key,value);
        req.on('error',error=>{clean();reject(error);});
        req.on('close',clean);
        req.on('redirect',(status,_method,next,responseHeaders)=>{
            clean();const hv=headerView(responseHeaders||{});
            resolve({status,headers:{get:key=>key.toLowerCase()==='location'?next:hv.get(key)},body:null});req.abort();
        });
        req.on('response',res=>{res.on('end',clean);res.on('close',clean);res.on('error',clean);resolve({status:res.statusCode,headers:headerView(res.headers),body:res});});
        timeout.addEventListener('abort',onAbort,{once:true});
        if(timeout.aborted){onAbort();return;}req.end();
    });
}
function mediaHeaders(url,hop,firstAuthenticated,headers){
    const accept={Accept:'image/*, application/octet-stream, */*'};
    if(hop===0&&firstAuthenticated){
        if(url.origin!=='https://api.tasky.online'||!/^\/v2\/tasks\/[1-9]\d*\/files\/[1-9]\d*$/.test(url.pathname)||!P.token(headers['X-Api-Key']))throw Error('Invalid authenticated media request');
        return {...accept,'X-Api-Key':headers['X-Api-Key']};
    }
    return accept;
}
// Resolve each external hop and pin the validated address. No cookies or API key.
// In the explicitly enabled TUN mode, DNS may return a Mihomo Fake-IP address.
async function directMediaRequest(url,headers,signal,address){
    const res=await new Promise((resolve,reject)=>{const req=https.request(url,{method:'GET',headers,agent:false,family:4,lookup:(_host,opts,cb)=>opts?.all?cb(null,[{address,family:4}]):cb(null,address,4),signal:signalFor(signal,60000)},resolve);req.on('error',reject);req.end();});
    return {body:res,headers:{get:k=>res.headers[k.toLowerCase()]||null},status:res.statusCode};
}
async function publicResponse(raw,{signal,onlyTasky=false,headers={},firstAuthenticated=false,allowFakeIp=false,taskyRequest=taskyMediaRequest,externalRequest=directMediaRequest,resolveExternal=(host,opts)=>dns.lookup(host,opts)}={}){
    let url=P.publicUrl(raw);
    for(let i=0;i<=3;i++){
        if(onlyTasky&&!P.taskyHost(url))throw Error('External preview requires user action');
        const requestHeaders=mediaHeaders(url,i,firstAuthenticated,headers);
        let result;
        if(P.taskyHost(url))result=await taskyRequest(url,requestHeaders,signal);
        else{
            const addr=(await resolveExternal(url.hostname,{family:4,all:true})).map(x=>x.address);
            if(!addr.length||addr.some(ip=>!P.mediaIPv4(ip,allowFakeIp)))throw Error('Private network address rejected ('+url.hostname+')'+(addr.some(P.fakeIPv4)?' — проверьте режим Mihomo (Fake-IP) в настройках ПК':''));
            result=await externalRequest(url,requestHeaders,signal,addr[0]);
        }
        if([301,302,303,307,308].includes(result.status)){const next=result.headers.get('location');result.body?.destroy?.();if(!next||i===3)throw Error('Redirect limit');url=P.publicUrl(new URL(next,url).href);continue;}
        if(result.status<200||result.status>=300){result.body?.destroy?.();throw Error('Media unavailable (HTTP '+result.status+')');}
        return {...result,ok:true};
    }
}
function boundedImage(bytes){
    // Reject active formats, unknown containers and unreasonable dimensions before decoding.
    let w=0,h=0;if(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&bytes.toString('ascii',12,16)==='IHDR'){w=bytes.readUInt32BE(16);h=bytes.readUInt32BE(20);}
    else if(bytes.length>4&&bytes[0]===255&&bytes[1]===216){let i=2;while(i+4<bytes.length){if(bytes[i++]!==255)break;while(bytes[i]===255)i++;const marker=bytes[i++];if(marker===0xd9||marker===0xda)break;if(marker===1||marker>=0xd0&&marker<=0xd7)continue;const len=bytes.readUInt16BE(i);if(len<2||i+len>bytes.length)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=7){h=bytes.readUInt16BE(i+3);w=bytes.readUInt16BE(i+5);break;}i+=len;}}
    else if(bytes.length>=10&&/^GIF8[79]a$/.test(bytes.toString('ascii',0,6))){w=bytes.readUInt16LE(6);h=bytes.readUInt16LE(8);}
    else if(bytes.length>=30&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'){const kind=bytes.toString('ascii',12,16);if(kind==='VP8X'){w=1+bytes.readUIntLE(24,3);h=1+bytes.readUIntLE(27,3);}else if(kind==='VP8L'&&bytes[20]===0x2f){const bits=bytes.readUInt32LE(21);w=(bits&0x3fff)+1;h=((bits>>>14)&0x3fff)+1;}else if(kind==='VP8 '&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a){w=bytes.readUInt16LE(26)&0x3fff;h=bytes.readUInt16LE(28)&0x3fff;}}
    if(!w||!h||w>16384||h>16384||w*h>40*1024*1024)throw Error('Unsupported or oversized image');return {w,h};
}
async function preview(nativeImage,raw,{token,attachment=false,onlyTasky=false,thumbnail=false,avatar=false,allowFakeIp=false,signal}={}){
    const url=attachment?P.apiUrl(raw):P.publicUrl(raw);
    const response=await publicResponse(url.href,{signal,onlyTasky,allowFakeIp,firstAuthenticated:attachment,headers:attachment?{'X-Api-Key':token,Accept:'image/*, application/octet-stream'}:{}});
    const max=avatar?2*1024*1024:P.LIMIT;
    if(Number(response.headers.get('content-length'))>max){response.body.destroy?.();throw Error('Image exceeds size limit');}
    const bytes=await readLimited(response.body,max);boundedImage(bytes);let image=nativeImage.createFromBuffer(bytes);if(image.isEmpty())throw Error('Image format unavailable');
    const {width,height}=image.getSize(),edge=avatar?128:thumbnail?1600:3072,ratio=Math.min(1,edge/Math.max(width,height));if(ratio<1)image=image.resize({width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio)),quality:'best'});
    let data=image.toPNG(),mime='png';if(!avatar&&data.length>6*1024*1024){data=image.toJPEG(93);mime='jpeg';}if(data.length>6*1024*1024)throw Error('Image too large after decoding');return `data:image/${mime};base64,${data.toString('base64')}`;
}
async function saveDownload(response,filename,signal){const tmp=filename+'.tasky-'+require('node:crypto').randomUUID()+'.part';let size=0;try{const max=250*1024*1024;if(Number(response.headers.get('content-length'))>max)throw Error('File too large');const limiter=new Transform({transform(chunk,_,cb){size+=chunk.length;cb(size>max?Error('File too large'):null,chunk);}});const src=response.body instanceof Readable?response.body:Readable.fromWeb(response.body);await pipeline(src,limiter,fs.createWriteStream(tmp,{flags:'wx',mode:0o600}),{signal});if(signal?.aborted)throw Error('Connection changed');await fsp.rename(tmp,filename);return {saved:true};}finally{try{await fsp.unlink(tmp);}catch{}}}
module.exports={API,fetchApi,readLimited,preview,mimeFor,fileLimit,boundedImage,saveDownload,mediaHeaders,publicResponse};
