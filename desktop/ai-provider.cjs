'use strict';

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
    let target=targets[p.action];
    if(p.action==='props'&&p.model)target+='?'+new URLSearchParams({model:p.model,autoload:p.autoload?'true':'false'});
    if(p.action==='cloud'){
        if(!['https://api.f5ai.ru/v2','https://api.openai.com/v1','https://generativelanguage.googleapis.com/v1beta'].includes(base)||
            !/^(?:models(?:\?[^#\s]*)?|models\/[\w.-]+:streamGenerateContent\?alt=sse|responses|conversations(?:\/[\w-]+)?)$/.test(p.path))throw Error('Некорректный запрос к провайдеру');
        target=base+'/'+p.path;
    }else if(!Object.hasOwn(targets,p.action))throw Error('Неизвестный запрос к модели');
    const headers={'Content-Type':'application/json'},token=profile.aiSecrets?.[key];
    if(token){
        if(p.action==='cloud'&&base==='https://api.f5ai.ru/v2')headers['X-Auth-Token']=token;
        else if(p.action==='cloud'&&base==='https://generativelanguage.googleapis.com/v1beta')headers['x-goog-api-key']=token;
        else headers.Authorization='Bearer '+token;
    }
    const body=p.bodyText??(p.body?JSON.stringify(p.body):undefined);
    const method=p.action==='cloud'&&p.remove?'DELETE':body!==undefined?'POST':'GET';
    const response=await fetch(target,{method,headers,body,redirect:'error',signal});
    if(!p.capture){
        if(!response.ok)throw Error('Провайдер вернул HTTP '+response.status);
        return response.json();
    }
    if(!response.ok||!p.stream)return {status:response.status,raw:await response.text()};
    const decoder=new TextDecoder();
    for await(const bytes of response.body){const part=decoder.decode(bytes,{stream:true});if(part)emit(part);}
    const end=decoder.decode();if(end)emit(end);
    return {status:response.status};
}
module.exports={request};
