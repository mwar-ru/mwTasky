'use strict';
(() => {
    const states = ['open', 'done', 'review', 'deferred'];
    const presets = ['all', 'mine_active', 'overdue', 'review', 'done', 'deferred', 'custom'];
    const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
    const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const id = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
    const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
    const ids = (value, limit) => [...new Set((Array.isArray(value) ? value : []).map(id).filter(Boolean))].slice(0, limit);
    const copy = value => JSON.parse(JSON.stringify(value));
    let bridge, onError = () => {}, onStatus = () => {};
    let generation = 0, profileId = null, ready = false, pending = null, tail = Promise.resolve();
    let scheduled = null, lastSaved = '', version = 0, failure = '';

    const defaultAppearance = () => ({mode:'system', first:'#4c85f5', second:'#7da8ff', gradient:false, intensity:0, cardSpread:35, noise:false, noiseIntensity:0, pattern:'none', patternElements:false});
    function normalizeAppearance(value) {
        const source = object(value), result = defaultAppearance();
        if (['system','light','dark'].includes(source.mode)) result.mode = source.mode;
        // Migrate the two per-theme colors from the first v0.6.12 build.
        for (const [key, legacy] of [['first','light'],['second','dark']]) {
            const color=own(source,key)?source[key]:source[legacy];
            if (typeof color==='string' && /^#[a-f0-9]{6}$/i.test(color)) result[key]=color.toLowerCase();
        }
        if(source.boardMinimap===false)result.boardMinimap=false;
        if(source.smallCommentImages===true)result.smallCommentImages=true;
        const descriptionSmall=source.smallDescriptionImages??source.smallCommentImages;
        if(descriptionSmall===true||source.smallCommentImages===true)result.smallDescriptionImages=descriptionSmall===true;
        if(typeof source.gradient==='boolean')result.gradient=source.gradient;
        if(Number.isInteger(source.intensity)&&source.intensity>=0&&source.intensity<=100)result.intensity=source.intensity;
        if(Number.isInteger(source.patternBrightness)&&source.patternBrightness>=0&&source.patternBrightness<=100&&source.patternBrightness!==40)
            result.patternBrightness=source.patternBrightness;
        if(Number.isInteger(source.cardSpread)&&source.cardSpread>=0&&source.cardSpread<=100)result.cardSpread=source.cardSpread;
        // Old releases had an independent on/off checkbox. An explicitly off
        // legacy effect stays off; an enabled one keeps its saved strength.
        const validNoise=Number.isInteger(source.noiseIntensity)&&source.noiseIntensity>=0&&source.noiseIntensity<=100;
        result.noiseIntensity=source.noise===false?0:validNoise?source.noiseIntensity:source.noise===true?35:0;
        result.noise=result.noiseIntensity>0;
        // patternElements is the existing storage key, now meaning translucent
        // content surfaces rather than individually tiled backgrounds.
        if(typeof source.patternElements==='boolean')result.patternElements=source.patternElements;
        if(['none','dots','grid','diagonal','waves','diamonds','illustrations'].includes(source.pattern))result.pattern=source.pattern;
        return result;
    }
    const defaultAIContext=131072,minAIContext=1024,maxAIContext=1048576;
    function normalizeAI(raw){
        const source=object(raw);
        const initial=[{id:'ollama',name:'Ollama',url:'http://localhost:11434/v1',kind:'ollama'},{id:'llamacpp',name:'llama.cpp',url:'http://localhost:8080',kind:'llamacpp'}];
        const providers=(Array.isArray(source.providers)?source.providers:initial).filter(x=>x&&/^[a-zA-Z0-9_-]+$/.test(x.id)&&/^https?:\/\/[^?#@\s]+$/.test(x.url)).map(x=>({
            id:text(x.id,80),name:text(x.name,100),url:text(x.url,2048),kind:['ollama','llamacpp','openai','gemini','f5','f5conversation'].includes(x.kind)?x.kind:'compatible',
            autoContext:x.autoContext!==false,
            context:Math.max(minAIContext,Math.min(maxAIContext,Math.trunc(Number(x.context))||defaultAIContext)),model:text(x.model,256),
            models:(Array.isArray(x.models)?x.models:[]).filter(s=>typeof s==='string').map(s=>text(s,256)),
            favorites:(Array.isArray(x.favorites)?x.favorites:[]).filter(s=>typeof s==='string').map(s=>text(s,256))
        }));
        const prompts=(Array.isArray(source.prompts)?source.prompts:[]).filter(x=>x&&['task','tasks','notifications'].includes(x.page)&&typeof x.body==='string').map(x=>({id:text(x.id,100),page:x.page,name:text(x.name,160),body:x.body,auto:x.auto===true}));
        const threshold=Number(source.compactionThreshold);
        return {providers,preferred:providers.some(x=>x.id===source.preferred)?source.preferred:providers[0]?.id||'',prompts,
            preferredModel:text(source.preferredModel,256),
            autoEnrich:source.autoEnrich===true,
            ...(typeof source.systemPrompt==='string'&&source.systemPrompt.trim()?{systemPrompt:source.systemPrompt.trim()}:{}),
            ...(typeof source.systemPromptNotes==='string'&&source.systemPromptNotes.trim()?{systemPromptNotes:source.systemPromptNotes.trim()}:{}),
            autoCompact:source.autoCompact!==false,
            autoSplit:source.autoSplit!==false,
            compactionThreshold:Number.isInteger(threshold)&&threshold>=10&&threshold<=99?threshold:85};
    }
    // Classify the recipient independently of the event author.
    function noticeKind(event,userId){
        const type=String(event.type||'').replace(/^task_/,'');
        const d=event.data||{};
        if(['project_moved','project_move','stage_changed','stage_moved','project_stage_changed','moved_in_project'].includes(type)){
            const a=d.old_stage_id??d.from_stage_id??d.old_id,b=d.new_stage_id??d.to_stage_id??d.new_id;
            return a!=null&&b!=null&&String(a)===String(b)?null:'stage';
        }
        if(type==='projects_changed'){
            const before=d.old_val??d.from,after=d.new_val??d.to;
            const stages=items=>{
                const map=new Map();
                for(const p of Array.isArray(items)?items:[items]){
                    const project=id(p?.project_id??p?.project?.id??p?.id??d.project_id);
                    const stage=id(p?.stage_id??p?.stage?.id);
                    if(project&&stage)map.set(project,stage);
                }
                return map;
            };
            const old=stages(before);
            for(const [key,value] of stages(after))if(old.has(key)&&old.get(key)!==value)return 'stage';
        }
        if(!id(userId)||!/^(coworkers?|members?|participants?)_(attach|add|added|changed)$/.test(type))return null;
        const includesMe=value=>(Array.isArray(value)?value:[value]).some(v=>
            id(v?.user_id??v?.id??v?.user?.id??v)===id(userId));
        const first=keys=>keys.map(k=>d[k]).find(x=>x!=null);
        const explicit=first(['added','add','added_ids','coworkers_added','coworkers_add','added_user_ids']);
        if(explicit!=null)return includesMe(explicit)?'joined':null;
        const before=first(['old_val','old_ids','old_coworkers','old','from']);
        if(includesMe(before))return null;
        if(type.endsWith('_changed')&&before==null)return null;
        const added=first(['new_val','new_ids','new_coworkers','new','to','users','user_ids','coworkers','coworker_ids','coworkers_ids','participants','members','ids']);
        return includesMe(added??d.coworker_id??d.user_id??d.new_id??d.user)?'joined':null;
    }
    if(typeof window==='undefined'&&typeof module!=='undefined'){
        module.exports={noticeKind,feedTone};
        return;
    }
    function feedTone(event,userId){
        const special=noticeKind(event,userId);
        if(special)return special;
        const type=String(event.type||'').replace(/^task_/,'');
        if(/mention/.test(type))return 'mention';
        if(/resp|assign/.test(type))return 'responsible';
        if(/comment/.test(type))return 'comment';
        if(/coworker|member|participant/.test(type))return 'member';
        if(/^(closed|done|completed|complete)$/.test(type)||['done','closed'].includes(event.data?.new_state))return 'done';
        return 'other';
    }
    function prioritySound(events,cfg,userId,classified=false){
        if(!cfg.enabled)return;
        const found=new Set(events.filter(e=>Number(e.owner_id)!==Number(userId)&&
            (!cfg.unreadOnly||Number(e.readed)===0)).map(e=>classified?e.sound:feedTone(e,userId)));
        return ['mention','joined','responsible','comment','stage','member','done','other'].find(k=>{
            const item=cfg.events[k];
            return found.has(k)&&(item.file||item.tone);
        });
    }
    function normalizeSounds(value){
        const cfg=object(value),events={},raw=object(cfg.events);
        for(const [key,fallback] of Object.entries({mention:3,joined:9,responsible:4,comment:1,stage:10,member:5,done:7,other:6,answer:2,error:8})){
            const item=object(raw[key]);
            events[key]={tone:Number.isInteger(item.tone)&&item.tone>=0&&item.tone<=12?item.tone:fallback,file:text(item.file,2048)};
        }
        return {enabled:cfg.enabled===true,unreadOnly:cfg.unreadOnly===true,volume:Number.isInteger(cfg.volume)?Math.max(0,Math.min(100,cfg.volume)):65,events};
    }
    function defaults() {
        return {
            version:1, recentDoneHours:24, autoImagePreviews:true, appearance:defaultAppearance(),
            tasks:{mine:true, preset:'mine_active', query:'', filters:{'state[]':['open']}},
            projects:{query:'', filters:{}},
            notifications:{category:'active'},
            reports:window.TaskyReports ? window.TaskyReports.defaults() : {preset:'current',query:{}},
            taskDisplay:{projects:true,assignee:true,deadline:true,closed:true,activity:true,time:true,
                number:false,author:false,created:false,participants:false,status:false,deferred:false,custom:[]},
            boards:{}, searchAliases:'', filterShelf:{}, recentTaskIds:[], drafts:{}, descriptionDrafts:{}, feedDisplay:'compact', railFeedDisplay:'compact', sharedFeeds:false, railNotifications:{}, userPresets:[], sounds:normalizeSounds({}), ai:normalizeAI({})
        };
    }
    function sort(value, project) {
        const result = {}, allowed = ['created_at', 'created_by', 'resp_id', 'status', 'complete_at', 'closed_at'];
        for (const [key, direction] of Object.entries(object(value)).slice(0, 1)) {
            if ((project ? key === 'created_at' : allowed.includes(key) || /^[a-f0-9]{24}$/i.test(key)) && ['asc', 'desc'].includes(direction)) {
                result[key.toLowerCase()] = direction;
            }
        }
        return result;
    }
    function filters(value, project = false) {
        const source = object(value), result = {};
        if (project) {
            if (id(source.id)) result.id = id(source.id);
            if (source.favorite === 0 || source.favorite === 1) result.favorite = source.favorite;
            if (Array.isArray(source['users[]'])) result['users[]'] = ids(source['users[]'], 100);
        } else {
            for (const key of ['id[]', 'resp_id[]', 'created_by[]', 'projects[]', 'resp_group_ids', 'author_group_ids']) {
                if (Array.isArray(source[key])) result[key] = ids(source[key], 100);
            }
            if (Array.isArray(source['state[]'])) result['state[]'] = [...new Set(source['state[]'].filter(value => states.includes(value)))];
            for (const key of ['complete_from', 'complete_to', 'created_from', 'created_to', 'closed_from', 'closed_to']) {
                if (typeof source[key] === 'string' && source[key]) result[key] = text(source[key], 32);
            }
            const fields = {};
            const scalar = value => typeof value === 'string' ? text(value, 500) :
                typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) ? value : undefined;
            for (const [key, value] of Object.entries(object(source.cfields)).slice(0, 20)) {
                if (!/^[a-f0-9]{24}$/i.test(key)) continue;
                const next = Array.isArray(value) ? value.slice(0, 100).map(scalar).filter(value => value !== undefined) : scalar(value);
                if (next !== undefined) fields[key.toLowerCase()] = next;
            }
            if (Object.keys(fields).length) result.cfields = fields;
        }
        const ordering = sort(source.sort, project);
        if (Object.keys(ordering).length) result.sort = ordering;
        return result;
    }
    function normalizeUserPresets(value){
        const result=[],seen=new Set();
        for(const entry of Array.isArray(value)?value:[]){
            const name=text(entry?.name,80).trim(),key=name.toLowerCase(),userIds=ids(entry?.userIds,100);
            if(!name||key==='мой отдел'||seen.has(key)||!userIds.length)continue;
            seen.add(key);result.push({name,userIds});if(result.length>=30)break;
        }
        return result;
    }
    function periodsInto(raw,out,keys){
        for(const key of keys){
            const name=key+'_period',preset=raw[name];
            if(!['today','week','lastWeek','month','lastMonth','threeMonths','sixMonths','year','lastYear'].includes(preset))continue;
            out[name]=preset;
            delete out[key+'_from'];delete out[key+'_to'];
        }
    }
    function normalizeSnapshot(key,value){
        if(key==='railNotifications')key='notifications';
        const raw=object(value),[name,projectId]=key.split(':');
        if(name==='people')return {query:text(raw.query,200),group:id(raw.group)||0};
        const result={tasks:{filters:{}},notifications:{},boards:{}};
        const section=name==='reportProject'?'reports':name==='board'?'boards':name;
        const source=name==='board'?{[projectId]:raw}:name==='reportProject'?{preset:'custom',query:raw}:raw;
        normalizeFilters({[section]:source},result);
        if(name==='board')return result.boards[projectId];
        if(name==='reportProject'){
            const q=result.reports.query;
            return Object.fromEntries(Object.entries(q).filter(([k])=>k.startsWith('closed_')));
        }
        return result[section];
    }
    function normalizeShelf(raw){
        const result={};
        for(const [key,value] of Object.entries(object(raw))){
            if(!/^(tasks|projects|notifications|railNotifications|reports|people|(?:board|reportProject):[1-9][0-9]{0,14})$/.test(key))continue;
            const entry=object(value),saved=[];
            for(const item of Array.isArray(entry.saved)?entry.saved:[]){
                const name=text(item?.name,60).trim();
                if(!name||!item.filter||saved.some(x=>x.name===name))continue;
                saved.push({name,filter:normalizeSnapshot(key,item.filter)});
                if(saved.length===10)break;
            }
            result[key]={saved};
            if(entry.last)result[key].last=normalizeSnapshot(key,entry.last);
        }
        return result;
    }
    function normalizeFilters(source,result){
        if (source.tasks) {
            const task = object(source.tasks);
            result.tasks = {
                mine:task.mine !== false,
                preset:presets.includes(task.preset) ? task.preset : 'mine_active',
                query:text(task.query, 200), filters:filters(task.filters)
            };
        }
        if (source.projects) result.projects = {query:text(source.projects.query, 200), filters:filters(source.projects.filters, true)};
        const reports=object(source.reports), rq=object(reports.query);
        result.reports={preset:['department','previous','current','custom'].includes(reports.preset)?reports.preset:'current',query:{}};
        if(Array.isArray(rq['group_id[]']))result.reports.query['group_id[]']=ids(rq['group_id[]'],100);
        if(Array.isArray(rq['state[]']))result.reports.query['state[]']=[...new Set(rq['state[]'].filter(v=>states.includes(v)))];
        for(const key of ['created_from','created_to','closed_from','closed_to'])if(typeof rq[key]==='string'&&rq[key])result.reports.query[key]=text(rq[key],25);
        const notifications = object(source.notifications);
        result.notifications.category = notifications.category === 'archive' ? 'archive' : 'active';
        if (notifications.readed === 0 || notifications.readed === 1) result.notifications.readed = notifications.readed;
        if (Array.isArray(notifications['owner_id[]'])) result.notifications['owner_id[]'] = ids(notifications['owner_id[]'], 100);
        if (Array.isArray(notifications['types[]'])) result.notifications['types[]'] = [...new Set(notifications['types[]'].map(value => text(value, 80)).filter(Boolean))].slice(0, 30);
        for (const key of ['created_from', 'created_to', 'task_created_from', 'task_created_to']) if (notifications[key]) result.notifications[key] = text(notifications[key], 32);
        for (const [key, entry] of Object.entries(object(source.boards)).slice(-30)) {
            if (!id(key)) continue;
            const board = object(entry);
            result.boards[String(id(key))] = {
                mode:board.mode === 'list' ? 'list' : 'board',
                ...(Array.isArray(board.stageIds)?{stageIds:ids(board.stageIds,1000)}:{}),
                states:[...new Set((Array.isArray(board.states) ? board.states : []).filter(value => states.includes(value)))]
            };
        }
        periodsInto(object(source.tasks?.filters),result.tasks.filters,['created','closed','complete']);
        periodsInto(rq,result.reports.query,['created','closed']);
        periodsInto(notifications,result.notifications,['created','task_created']);
    }
    function normalizeCard(value,includeEvents) {
        const display=object(value),out=defaults().taskDisplay;
        for(const key of [...Object.keys(out),'events']){
            if((key!=='events'||includeEvents)&&key!=='custom'&&typeof display[key]==='boolean')out[key]=display[key];
        }
        if(Array.isArray(display.custom))out.custom=[...new Set(display.custom
            .filter(key=>typeof key==='string'&&/^[a-f0-9]{24}$/i.test(key)).map(key=>key.toLowerCase()))].slice(0,512);
        if(Array.isArray(display.layout)){
            const allowed=new Set(['completion','title',...Object.keys(out).filter(k=>k!=='events'&&k!=='custom'&&out[k]===true),...out.custom]);
            const layout=[];
            for(const token of display.layout.slice(0,526)){
                if(typeof token==='string'&&allowed.delete(token.replace(/^[!?]/,'')))layout.push(token);
            }
            if(layout.length)out.layout=layout;
        }
        const titles=Object.entries(object(display.fieldLabels)).filter(([key,value])=>
            typeof value==='boolean'&&(key==='title'||(key!=='events'&&typeof out[key]==='boolean'&&own(out,key))||/^[a-f0-9]{24}$/.test(key)));
        if(titles.length)out.fieldLabels=Object.fromEntries(titles.slice(0,525));
        const wraps=Object.entries(object(display.fieldWrap)).filter(([key,value])=>
            key!=='projects'&&['letters','words'].includes(value)&&
            (key==='title'||(key!=='events'&&typeof out[key]==='boolean'&&own(out,key))||/^[a-f0-9]{24}$/.test(key)));
        if(wraps.length)out.fieldWrap=Object.fromEntries(wraps.slice(0,524));
        const alignment=Object.entries(object(display.fieldAlign)).filter(([key,value])=>
            ['center','right'].includes(value)&&(key==='completion'||key==='title'||
            (key!=='events'&&own(out,key)&&typeof out[key]==='boolean')||/^[a-f0-9]{24}$/.test(key)));
        if(alignment.length)out.fieldAlign=Object.fromEntries(alignment.slice(0,526));
        if(Array.isArray(display.keepText)){
            const keep=[...new Set(display.keepText.filter(key=>typeof key==='string'&&
                (key==='title'||(key!=='events'&&own(out,key)&&typeof out[key]==='boolean')||/^[a-f0-9]{24}$/.test(key))))];
            if(keep.length)out.keepText=keep.slice(0,525);
        }
        return out;
    }
    function normalize(value) {
        const source = object(value), result = defaults();
        if (own(source, 'version') && source.version !== 1) throw Error('Эта версия настроек пока не поддерживается');
        result.ai=normalizeAI(source.ai);
        result.sounds=normalizeSounds(source.sounds);
        result.appearance=normalizeAppearance(source.appearance);
        if(typeof source.autoImagePreviews==='boolean')result.autoImagePreviews=source.autoImagePreviews;
        if(Number.isInteger(source.recentDoneHours)&&source.recentDoneHours>=0&&source.recentDoneHours<=168)result.recentDoneHours=source.recentDoneHours;
        if(['expanded','collapsed','hidden'].includes(source.timerDockMode))result.timerDockMode=source.timerDockMode;
        result.feedDisplay=source.feedDisplay==='full'?'full':'compact';
        result.railFeedDisplay=source.railFeedDisplay==='full'?'full':'compact';
        result.sharedFeeds=source.sharedFeeds===true;
        result.taskDisplay=normalizeCard(source.taskDisplay,true);
        if(source.taskDisplay?.vertical&&typeof source.taskDisplay.vertical==='object'&&!Array.isArray(source.taskDisplay.vertical)){
            result.taskDisplay.vertical=normalizeCard(source.taskDisplay.vertical,false);
        }
        if(source.railNotifications?.category)result.railNotifications=normalizeSnapshot('notifications',source.railNotifications);
        result.userPresets=normalizeUserPresets(source.userPresets);
        normalizeFilters(source,result);
        result.searchAliases=typeof source.searchAliases==='string'&&source.searchAliases.length<=8000?source.searchAliases.trim():'';
        result.filterShelf=normalizeShelf(source.filterShelf);
        result.recentTaskIds = ids(source.recentTaskIds, 12);
        const drafts = Object.entries(object(source.drafts));
        if (drafts.length > 20) throw Error('Можно хранить до 20 черновиков. Очистите ненужный черновик.');
        for (const [key, entry] of drafts) {
            if (!id(key) || typeof entry?.text !== 'string') continue;
            if (entry.text.length > 8000) throw Error('Черновик не должен превышать 8000 символов');
            result.drafts[String(id(key))] = {
                text:entry.text,
                replyId:typeof entry.replyId === 'string' && /^[a-f0-9]{24}$/i.test(entry.replyId) ? entry.replyId.toLowerCase() : null,
                updatedAt:Number.isSafeInteger(entry.updatedAt) && entry.updatedAt >= 0 ? entry.updatedAt : 0
            };
        }
        const descriptions=Object.entries(object(source.descriptionDrafts));
        if(descriptions.length>5)throw Error('Можно хранить до 5 черновиков описаний.');
        for(const [key,entry] of descriptions){
            if(!id(key)||typeof entry?.text!=='string'||typeof entry.base!=='string'||!/^\d{1,7}:[a-f0-9]{1,8}:[a-f0-9]{1,8}$/.test(entry.base))continue;
            if(entry.text.length>100000)throw Error('Описание не должно превышать 100000 символов');
            result.descriptionDrafts[String(id(key))]={text:entry.text,base:entry.base,updatedAt:Number.isSafeInteger(entry.updatedAt)&&entry.updatedAt>=0?entry.updatedAt:0};
        }
        if (new TextEncoder().encode(JSON.stringify(result)).length > 256 * 1024) {
            throw Error('Хранилище настроек и черновиков заполнено. Сократите текст или очистите ненужный черновик.');
        }
        return result;
    }
    function reset() {
        generation++;
        if (scheduled !== null) clearTimeout(scheduled);
        scheduled = null;
        profileId = null;
        ready = false;
        pending = null;
        tail = Promise.resolve();
        lastSaved = '';
        failure = '';
        version++;
    }
    async function activate(nextProfileId) {
        reset();
        profileId = nextProfileId;
        const epoch = generation;
        const result = await bridge('uiState', {action:'read'});
        if (epoch !== generation) throw Error('Подключение изменено');
        const state = normalize(result?.state || {});
        ready = true;
        lastSaved = JSON.stringify(state);
        onStatus('saved');
        return copy(state);
    }
    function save(value, immediate = false) {
        if (!ready || !profileId) return false;
        try {
            const state = normalize(value), encoded = JSON.stringify(state);
            if (encoded === lastSaved && !pending && !failure) return true;
            pending = {state, encoded, version:++version};
            failure = '';
            onStatus('pending');
            if (scheduled !== null) clearTimeout(scheduled);
            scheduled = setTimeout(() => { scheduled = null; flush(); }, immediate ? 0 : 250);
            return true;
        } catch (error) {
            version++;
            failure = error.message || String(error);
            onStatus('error', failure);
            onError(failure);
            return false;
        }
    }
    async function flush() {
        if (scheduled !== null) clearTimeout(scheduled);
        scheduled = null;
        if (!ready || !profileId) return !pending && !failure;
        const next = pending;
        if (!next) {
            const joined = tail;
            await joined.catch(() => {});
            return pending || tail !== joined ? flush() : !failure;
        }
        pending = null;
        const epoch = generation, profile = profileId;
        const work = tail.catch(() => {}).then(async () => {
            if (epoch !== generation || profile !== profileId) return;
            await bridge('uiState', {action:'write', state:next.state});
            if (epoch !== generation || profile !== profileId) return;
            lastSaved = next.encoded;
            if (next.version === version) { failure = ''; onStatus('saved'); }
        });
        tail = work;
        try { await work; }
        catch (error) {
            if (epoch !== generation) return false;
            if (!pending) pending = next;
            failure = error.message || String(error);
            onStatus('error', failure);
            onError('Не удалось сохранить настройки и черновики: ' + failure);
            return false;
        }
        if (epoch !== generation) return false;
        return pending || tail !== work ? flush() : !failure;
    }
    window.TaskyPreferences = {
        defaultAIContext,minAIContext,maxAIContext,
        configure(options) { bridge = options.native; onError = options.onError || onError; onStatus = options.onStatus || onStatus; },
        defaults, normalize, normalizeAppearance, prioritySound, activate, save, flush, reset,
        status:() => ({ready, profileId, error:failure, pending:!!pending})
    };
})();
