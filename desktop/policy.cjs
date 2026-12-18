'use strict';
const net = require('node:net');
const BASE = 'https://api.tasky.online/v2';
const {noticeKind,feedTone}=require('../app/src/main/assets/ui-state.js');
const TYPES = ['comments','mentions','joined','stage','tasks','other'];
const LIMIT = 15 * 1024 * 1024;
const pos = value => Number.isSafeInteger(value) && value > 0;
const clip = (value, n) => typeof value === 'string' ? value.slice(0,n) : '';
const sameIdentity = (p, me) => p?.accountId === me?.account?.id && p?.userId === me?.user?.id;
const validMe = me => pos(me?.account?.id) && pos(me?.user?.id) && Array.isArray(me?.apikey?.scopes);
function token(value){return typeof value==='string' && value.length>=1 && value.length<=4096 && !/[\x00-\x20\x7f]/.test(value);}
function httpsUrl(raw){if(typeof raw!=='string'||raw.length>8192||/[\x00-\x20\x7f\\]/.test(raw))throw Error('Invalid HTTPS URL');const url=new URL(raw);if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash)throw Error('Invalid HTTPS URL');return url;}
function apiUrl(raw){const url=httpsUrl(raw);if(url.origin!=='https://api.tasky.online'||!url.pathname.startsWith('/v2/')||/%2f|%5c|%25|%2e/i.test(url.pathname))throw Error('API host or path rejected');return url;}
function operationFor(operations,p){const op=operations[p?.operation];if(!op||op.method!==p.method)throw Error('Unknown API operation');const u=apiUrl(p.url);const re='^/v2'+op.path.replace(/[.*+?^$()|[\]\\]/g,'\\$&').replace(/\{[a-z_]+\}/g,'[^/]+')+'$';if(!new RegExp(re).test(u.pathname))throw Error('API operation path mismatch');if(!!p.download!==(p.operation==='downloadTaskFile'))throw Error('Invalid download operation');return u;}
const blocked=new net.BlockList();for(const [address,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(address,bits,'ipv4');
const publicIPv4=ip=>net.isIP(ip)===4&&!blocked.check(ip,'ipv4');
// Allow routed synthetic DNS answers for hostname requests, not IP literals.
const routedRange=new net.BlockList();routedRange.addSubnet('198.18.0.0',15,'ipv4');
const ipv6Global=new net.BlockList();ipv6Global.addSubnet('2000::',3,'ipv6');
const ipv6Documentation=new net.BlockList();ipv6Documentation.addSubnet('2001:db8::',32,'ipv6');
function publicIP(ip){return net.isIP(ip)===4?publicIPv4(ip):net.isIP(ip)===6&&ipv6Global.check(ip,'ipv6')&&!ipv6Documentation.check(ip,'ipv6');}
const routedIP=ip=>publicIP(ip)||net.isIP(ip)===4&&routedRange.check(ip,'ipv4');
function publicUrl(raw){const url=httpsUrl(raw);const host=url.hostname.toLowerCase().replace(/\.$/,'').replace(/^\[|\]$/g,'');const ip=net.isIP(host);if(ip?!publicIP(host):host==='localhost'||['.localhost','.local','.lan','.internal','.home','.home.arpa'].some(s=>host.endsWith(s))||!host.includes('.'))throw Error('Private host rejected');return url;}
function taskyHost(url){return url.hostname==='tasky.online'||url.hostname.endsWith('.tasky.online');}
function taskLink(raw){try{const u=httpsUrl(raw);return /^([a-z0-9-]+\.)+tasky\.online$/i.test(u.hostname)&&/^\/tasks\/[1-9]\d*\/?$/.test(u.pathname)&&!u.search?u.href:null;}catch{return null;}}
function safeName(raw){let n=String(raw||'tasky-file').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').trim().replace(/[. ]+$/g,'').slice(0,180);if(!n||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(n))n='tasky-'+n;return n;}
function settings(input={}){return {typeVersion:2,enabled:input.enabled===true,unreadOnly:input.unreadOnly===true,fast:true,seconds:Math.max(30,Math.min(3600,Math.floor(Number(input.seconds)||900))),types:TYPES.filter(t=>!Array.isArray(input.types)||input.types.includes(t)||(input.typeVersion!==2&&['joined','stage'].includes(t)&&input.types.includes('tasks'))),schedule:require('./schedule.cjs').normalize(input.schedule)};}
function category(event,userId){const special=noticeKind(event,userId);if(special)return special;const type=String(event.type||'');return type.includes('mention')?'mentions':type.includes('comment')?'comments':type.startsWith('task_')||type.includes('status')||type.includes('resp')?'tasks':'other';}
function comment(event){if(!['comments','mentions'].includes(category(event)))return '';const d=event.data||{};for(const k of ['text','comment_text','body_markdown','body','comment']){const text=typeof d[k]==='string'?d[k]:d[k]?.text;if(text)return clip(text,8000);}return '';}
function commentId(e){const id=e.data?.comment_id||e.data?.comment?.id;return typeof id==='string'&&/^[a-f0-9]{24}$/.test(id)?id:null;}
function groupSummary(pending,overflow=0){const groups=new Map();for(const event of [...pending].reverse()){const key=String(event.task_id);if(!groups.has(key))groups.set(key,{name:pos(event.task_id)?'#'+event.task_id+(String(event.task||'').replace(/^(?:Задача )?#\d+\s*/, '').trim()?' '+String(event.task||'').replace(/^(?:Задача )?#\d+\s*/, '').trim():''):event.task||'Tasky',actors:new Map()});const a=groups.get(key).actors;if(!a.has(event.actor))a.set(event.actor,[]);a.get(event.actor).push(event);}let lines=[];for(const {name,actors} of groups.values()){lines.push(name);for(const [actor,events] of actors){const last=events[0];lines.push(`${actor} · ${events.length} · ${last.date} — ${last.title}`);for(const e of events)if(e.comment||category(e)==='comments')lines.push(`  ${e.date}: ${e.comment||'Текст комментария недоступен'}`);}lines.push('');}if(overflow)lines.push(`+ ${overflow} более ранних событий — в ленте Tasky`);return lines.join('\n');}
function trimPending(feed){feed.pending=feed.pending||[];while(feed.pending.length>200||Buffer.byteLength(JSON.stringify(feed.pending))>145*1024){const old=feed.pending.shift();feed.overflow=(feed.overflow||0)+1;feed.overflowThrough=old.seq;}}
function acknowledge(feed,through){feed.pending=(feed.pending||[]).filter(e=>e.seq>through);if((feed.overflowThrough||0)<=through){feed.overflow=0;feed.overflowThrough=0;}return feed;}
function semver(tag){const m=/^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag||'');return m?m.slice(1).map(Number):null;}
function newer(a,b){const x=semver(a),y=semver(b);if(!x||!y)return false;for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i];}return false;}
module.exports={noticeKind,feedTone,BASE,TYPES,LIMIT,pos,clip,sameIdentity,validMe,token,httpsUrl,apiUrl,operationFor,publicIPv4,publicIP,routedIP,publicUrl,taskyHost,taskLink,safeName,settings,category,comment,commentId,groupSummary,trimPending,acknowledge,newer};
