'use strict';
const {Readable}=require('node:stream');
const readline=require('node:readline');

function endpoint(raw){
    const u=new URL(raw);
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw Error('Некорректный адрес провайдера');
    return u.href.replace(/\/+$/,'');
}

async function request(p,profile,signal,save,emit){
    const base=endpoint(p.url), v1=base.endsWith('/v1')?base:base+'/v1';
    const root=v1.slice(0,-3), key=JSON.stringify([p.provider,base]);
    if(p.action==='secret'){save(key,String(p.token||''));return {};}
    const targets={models:v1+'/models',chat:v1+'/chat/completions',show:root+'/api/show',ollama:root+'/api/chat',props:root+'/props'};
    if(!Object.hasOwn(targets,p.action))throw Error('Неизвестный запрос к модели');
    const headers={'Content-Type':'application/json'},token=profile.aiSecrets?.[key];
    if(token)headers.Authorization='Bearer '+token;
    const response=await fetch(targets[p.action],{method:p.body?'POST':'GET',headers,body:p.body?JSON.stringify(p.body):undefined,redirect:'error',signal});
    if(!response.ok)throw Error('Провайдер вернул HTTP '+response.status);
    if(!['chat','ollama'].includes(p.action))return response.json();
    const lines=readline.createInterface({input:Readable.fromWeb(response.body),crlfDelay:Infinity});
    for await(const line of lines)if(line)emit(line);
    return {};
}
module.exports={request};
