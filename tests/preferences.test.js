'use strict';
// Executed only in GitHub Actions. No Android or browser storage is mocked as
// encryption: these tests exercise ordering/error semantics of UI state writes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/ui-state.js'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return {promise, resolve, reject};
}
function harness() {
    const context = {window:{}, TextEncoder, setTimeout, clearTimeout};
    vm.runInNewContext(source, context, {filename:'ui-state.js'});
    const prefs = context.window.TaskyPreferences;
    const stored = new Map(), writes = [], errors = [];
    let active = 'profile-a', nextGate = null;
    prefs.configure({
        native:async (command, payload) => {
            assert.equal(command, 'uiState');
            const captured = active;
            if (payload.action === 'read') return {state:clone(stored.get(captured) || {})};
            assert.equal(payload.action, 'write');
            const gate = nextGate;
            nextGate = null;
            writes.push({profileId:captured, state:clone(payload.state)});
            if (gate) await gate.promise;
            stored.set(captured, clone(payload.state));
            return {saved:true};
        },
        onError:message => errors.push(message)
    });
    return {prefs, stored, writes, errors,
        setActive:value => {active = value;},
        hold:() => {nextGate = deferred(); return nextGate;}};
}

test('flush drains a newer edit queued during an earlier write', async () => {
    const h = harness();
    try {
        const state = await h.prefs.activate('profile-a');
        state.tasks.query = 'первая правка';
        const gate = h.hold();
        h.prefs.save(state);
        const saving = h.prefs.flush();
        await tick();
        const concurrentFlush = h.prefs.flush(); // Joins an in-flight write with no pending value yet.
        state.tasks.query = 'последняя правка';
        h.prefs.save(state);
        gate.resolve();
        assert.equal(await saving, true);
        assert.equal(await concurrentFlush, true);
        assert.equal(h.stored.get('profile-a').tasks.query, 'последняя правка');
        assert.equal(h.prefs.status().pending, false);
        assert.equal(h.errors.length, 0);
    } finally { h.prefs.reset(); }
});

test('an earlier valid write cannot mark a rejected draft as saved', async () => {
    const h = harness();
    try {
        const state = await h.prefs.activate('profile-a');
        state.tasks.query = 'сохранить фильтр';
        const gate = h.hold();
        h.prefs.save(state);
        const saving = h.prefs.flush();
        await tick();
        state.drafts['5513'] = {text:'я'.repeat(8001), replyId:null, updatedAt:1};
        assert.equal(h.prefs.save(state), false);
        gate.resolve();
        assert.equal(await saving, false);
        assert.ok(h.prefs.status().error);
        assert.equal(h.stored.get('profile-a').drafts['5513'], undefined);
        assert.equal(await h.prefs.flush(), false);
    } finally { h.prefs.reset(); }
});

test('failed writes retain pending content and can be retried', async () => {
    const h = harness();
    try {
        const state = await h.prefs.activate('profile-a');
        state.drafts['5513'] = {text:'Не потерять текст', replyId:null, updatedAt:2};
        const gate = h.hold();
        h.prefs.save(state);
        const saving = h.prefs.flush();
        await tick();
        gate.reject(Error('device storage unavailable'));
        assert.equal(await saving, false);
        assert.equal(h.prefs.status().pending, true);
        assert.equal(h.stored.has('profile-a'), false);
        assert.equal(await h.prefs.flush(), true);
        assert.equal(h.stored.get('profile-a').drafts['5513'].text, 'Не потерять текст');
    } finally { h.prefs.reset(); }
});

test('a late write from the previous connection cannot change the active state', async () => {
    const h = harness();
    try {
        const state = await h.prefs.activate('profile-a');
        state.tasks.query = 'только первый профиль';
        const gate = h.hold();
        h.prefs.save(state);
        const oldWrite = h.prefs.flush();
        await tick();
        h.setActive('profile-b');
        const next = await h.prefs.activate('profile-b');
        assert.equal(next.tasks.query, '');
        next.tasks.query = 'второй профиль';
        h.prefs.save(next);
        assert.equal(await h.prefs.flush(), true);
        gate.resolve();
        assert.equal(await oldWrite, false);
        assert.equal(h.prefs.status().profileId, 'profile-b');
        assert.equal(h.stored.get('profile-b').tasks.query, 'второй профиль');
        assert.equal(h.stored.get('profile-a').tasks.query, 'только первый профиль');
    } finally { h.prefs.reset(); }
});

test('draft capacity never silently evicts an existing draft', async () => {
    const h = harness();
    try {
        const state = await h.prefs.activate('profile-a');
        for (let i=1;i<=20;i++) state.drafts[String(i)] = {text:'Черновик '+i, replyId:null, updatedAt:i};
        assert.equal(h.prefs.save(state), true);
        assert.equal(await h.prefs.flush(), true);
        state.drafts['21'] = {text:'Новый текст', replyId:null, updatedAt:21};
        assert.equal(h.prefs.save(state), false);
        assert.equal(await h.prefs.flush(), false);
        assert.equal(Object.keys(h.stored.get('profile-a').drafts).length, 20);
        assert.equal(h.stored.get('profile-a').drafts['1'].text, 'Черновик 1');
        assert.ok(h.prefs.status().error);
    } finally { h.prefs.reset(); }
});


test('recent completed period defaults to 24h and belongs to each connection', async () => {
    const h=harness();
    try {
        const a=await h.prefs.activate('profile-a');
        assert.equal(a.recentDoneHours,24);
        a.recentDoneHours=0;h.prefs.save(a);assert.equal(await h.prefs.flush(),true);
        h.setActive('profile-b');const b=await h.prefs.activate('profile-b');assert.equal(b.recentDoneHours,24);
        b.recentDoneHours=168;h.prefs.save(b);assert.equal(await h.prefs.flush(),true);
        h.setActive('profile-a');assert.equal((await h.prefs.activate('profile-a')).recentDoneHours,0);
        for(const v of [-1,169,1.5,'24',null])assert.equal(h.prefs.normalize({recentDoneHours:v}).recentDoneHours,24);
        assert.equal(h.stored.get('profile-b').recentDoneHours,168);
    } finally { h.prefs.reset(); }
});

test('automatic image previews default to on, are strictly boolean, and stay isolated per connection', async()=>{
    const h=harness();try{const a=await h.prefs.activate('profile-a');assert.equal(a.autoImagePreviews,true);a.autoImagePreviews=false;h.prefs.save(a);assert.equal(await h.prefs.flush(),true);h.setActive('profile-b');assert.equal((await h.prefs.activate('profile-b')).autoImagePreviews,true);h.setActive('profile-a');assert.equal((await h.prefs.activate('profile-a')).autoImagePreviews,false);assert.equal(h.prefs.normalize({autoImagePreviews:'false'}).autoImagePreviews,true);}finally{h.prefs.reset();}
});


test('appearance is normalized and saved independently for each profile', async () => {
    const h=harness();try {
        const a=await h.prefs.activate('profile-a');
        assert.deepEqual(clone(a.appearance),{mode:'system',first:'#4c85f5',second:'#7da8ff',gradient:false,intensity:0,cardSpread:35,noise:false,noiseIntensity:0,pattern:'none',patternElements:false});
        a.appearance={mode:'dark',first:'#AABBCC',second:'#12AB34',gradient:true,intensity:74,cardSpread:60,noise:true,noiseIntensity:82,pattern:'illustrations',patternElements:true};
        assert.equal(h.prefs.save(a),true);assert.equal(await h.prefs.flush(),true);
        h.setActive('profile-b');const b=await h.prefs.activate('profile-b');
        assert.deepEqual(clone(b.appearance),{mode:'system',first:'#4c85f5',second:'#7da8ff',gradient:false,intensity:0,cardSpread:35,noise:false,noiseIntensity:0,pattern:'none',patternElements:false});
        h.setActive('profile-a');assert.deepEqual(clone((await h.prefs.activate('profile-a')).appearance),{mode:'dark',first:'#aabbcc',second:'#12ab34',gradient:true,intensity:74,cardSpread:60,noise:true,noiseIntensity:82,pattern:'illustrations',patternElements:true});
        assert.deepEqual(clone(h.prefs.normalize({appearance:{mode:'dark',light:'#AABBCC',dark:'#12AB34'}}).appearance),{mode:'dark',first:'#aabbcc',second:'#12ab34',gradient:false,intensity:0,cardSpread:35,noise:false,noiseIntensity:0,pattern:'none',patternElements:false});
        for(const v of [-1,101,1.5,'50',null])assert.equal(h.prefs.normalize({appearance:{intensity:v}}).appearance.intensity,0);
        for(const v of [0,1,50,100])assert.equal(h.prefs.normalize({appearance:{intensity:v}}).appearance.intensity,v);
        for(const pattern of ['none','dots','grid','diagonal','waves','diamonds','illustrations'])assert.equal(h.prefs.normalize({appearance:{pattern}}).appearance.pattern,pattern);
        for(const pattern of ['invalid','url(x)',null,1])assert.equal(h.prefs.normalize({appearance:{pattern}}).appearance.pattern,'none');
        for(const v of [-1,101,1.5,'50',null])assert.equal(h.prefs.normalize({appearance:{noiseIntensity:v}}).appearance.noiseIntensity,0);
        for(const v of [0,1,50,100]){const value=h.prefs.normalize({appearance:{noiseIntensity:v}}).appearance;assert.equal(value.noiseIntensity,v);assert.equal(value.noise,v>0);}
        assert.equal(h.prefs.normalize({appearance:{noise:true}}).appearance.noiseIntensity,35);
        assert.equal(h.prefs.normalize({appearance:{noise:false,noiseIntensity:80}}).appearance.noiseIntensity,0);
        assert.equal(h.prefs.normalize({appearance:{noise:true,noiseIntensity:0}}).appearance.noise,false);
        for(const v of ['true',1,null])assert.equal(h.prefs.normalize({appearance:{patternElements:v}}).appearance.patternElements,false);
        for(const noise of ['true',1,null])assert.equal(h.prefs.normalize({appearance:{noise}}).appearance.noise,false);
        assert.deepEqual(clone(h.prefs.normalize({appearance:{mode:'invalid',first:'red',second:'#123',gradient:'true'}}).appearance),{mode:'system',first:'#4c85f5',second:'#7da8ff',gradient:false,intensity:0,cardSpread:35,noise:false,noiseIntensity:0,pattern:'none',patternElements:false});
    } finally {h.prefs.reset();}
});


test('user presets are profile-local, deduplicated and never persist the builtin or directory contacts',async()=>{
 const h=harness();try{
 const state=await h.prefs.activate('profile-a');assert.deepEqual(clone(state.userPresets),[]);
 state.userPresets=[{name:' Релиз ',userIds:[17,22,17],email:'private@example.test'},{name:'Мой отдел',userIds:[10]},{name:'релиз',userIds:[10]},{name:'Пустой',userIds:[]}];
 assert.equal(h.prefs.save(state,true),true);assert.equal(await h.prefs.flush(),true);
 assert.deepEqual(h.stored.get('profile-a').userPresets,[{name:'Релиз',userIds:[17,22]}]);
 h.setActive('profile-b');const other=await h.prefs.activate('profile-b');assert.deepEqual(clone(other.userPresets),[]);
 h.setActive('profile-a');assert.deepEqual(clone((await h.prefs.activate('profile-a')).userPresets),[{name:'Релиз',userIds:[17,22]}]);
 }finally{h.prefs.reset();}
});

test('named and last filters keep profile boundaries, manual dates and period identifiers',async()=>{
    const h=harness(),state=await h.prefs.activate('profile-a');
    const last={category:'archive',created_period:'week',created_from:'stale',task_created_from:'2026-01-02 15:10','owner_id[]':[17,17],ignored:'discard'};
    state.filterShelf={notifications:{last,saved:Array.from({length:11},(_,i)=>({name:'Лента '+i,filter:last}))},
        'board:12':{saved:[{name:'Доска',filter:{mode:'board',stageIds:[2,4]}}]},
        'reportProject:13':{last:{closed_period:'year'},saved:[]}};
    state.tasks.filters.complete_period='month';
    h.prefs.save(state,true);await h.prefs.flush();
    const stored=h.stored.get('profile-a');
    assert.equal(stored.tasks.filters.complete_period,'month');
    const feed=stored.filterShelf.notifications;
    assert.equal(feed.saved.length,10);
    assert.deepEqual(feed.last,{category:'archive',created_period:'week',task_created_from:'2026-01-02 15:10','owner_id[]':[17]});
    assert.deepEqual(feed.saved[0].filter,feed.last);
    assert.deepEqual(stored.filterShelf['board:12'].saved[0].filter.stageIds,[2,4]);
    assert.deepEqual(stored.filterShelf['reportProject:13'].last,{closed_period:'year'});
    h.setActive('profile-b');assert.deepEqual(clone((await h.prefs.activate('profile-b')).filterShelf),{});
});

test('task card keeps break modes, rejects unknown, hidden and duplicate fields',()=>{
    const ctx={window:{},TextEncoder,setTimeout,clearTimeout};
    vm.runInNewContext(source,ctx);
    const prefs=ctx.window.TaskyPreferences,id='a'.repeat(24);
    const taskDisplay={custom:[id],author:false,layout:['?'+id,'title','!projects','?projects','!author','bogus',null,'!'+('b'.repeat(24))]};
    const saved=prefs.normalize({taskDisplay});
    assert.deepEqual(clone(prefs.normalize(saved).taskDisplay.layout),['?'+id,'title','!projects']);
    assert.equal(prefs.normalize({}).taskDisplay.layout,undefined);
});

test('vertical and horizontal task fields persist separately, comment events stay shared',()=>{
    const ctx={window:{},TextEncoder,setTimeout,clearTimeout};
    vm.runInNewContext(source,ctx);
    const p=ctx.window.TaskyPreferences,id='f'.repeat(24);
    const taskDisplay={number:true,events:false,layout:['number','!title'],custom:[],
        vertical:{number:false,events:true,custom:[id],layout:['title','?'+id,'!number']}};
    const saved=p.normalize(clone(p.normalize({taskDisplay}))).taskDisplay;
    assert.deepEqual(clone(saved.layout),['number','!title']);
    assert.deepEqual(clone(saved.vertical.layout),['title','?'+id]);
    assert.equal(saved.vertical.events,undefined);
    assert.equal(saved.events,false);
    assert.deepEqual(clone(saved.vertical.custom),[id]);
    assert.equal(p.normalize({taskDisplay:{number:true}}).taskDisplay.vertical,undefined);
});

test('task labels are independent per layout, including explicit false and custom fields',()=>{
    const ctx={window:{},TextEncoder,setTimeout,clearTimeout};
    vm.runInNewContext(source,ctx);
    const p=ctx.window.TaskyPreferences,id='a'.repeat(24);
    const taskDisplay={custom:[id],layout:['title','!completion','?completion'],fieldLabels:{[id]:false,assignee:true,bogus:true,time:1},
        fieldWrap:{[id]:'words',title:'letters',projects:'words',unknown:'words',created:'wrong'},
        vertical:{custom:[id],fieldLabels:{[id]:true,assignee:false,events:true}}};
    const saved=p.normalize(clone(p.normalize({taskDisplay}))).taskDisplay;
    assert.deepEqual(clone(saved.layout),['title','!completion']);
    assert.deepEqual(clone(saved.fieldWrap),{[id]:'words',title:'letters'});
    assert.equal(saved.vertical.fieldWrap,undefined);
    assert.deepEqual(clone(saved.fieldLabels),{[id]:false,assignee:true});
    assert.deepEqual(clone(saved.vertical.fieldLabels),{[id]:true,assignee:false});
    assert.equal(p.normalize({taskDisplay:{custom:[id]}}).taskDisplay.fieldLabels,undefined);
});

test('keep-text priority is opt-in and separate for each task list layout',()=>{
    const ctx={window:{},TextEncoder,setTimeout,clearTimeout};
    vm.runInNewContext(source,ctx);
    const p=ctx.window.TaskyPreferences,id='a'.repeat(24);
    const taskDisplay={custom:[id],keepText:[id,'title','title','projects','events','completion','unknown',42],
        vertical:{keepText:['time','assignee']}};
    const saved=clone(p.normalize(clone(p.normalize({taskDisplay}))).taskDisplay);
    assert.deepEqual(saved.keepText,[id,'title','projects']);
    assert.deepEqual(saved.vertical.keepText,['time','assignee']);
    assert.equal(p.normalize({}).taskDisplay.keepText,undefined);
});

test('card alignment persists independently and rejects unknown modes and fields',()=>{
    const ctx={window:{},TextEncoder,setTimeout,clearTimeout};
    vm.runInNewContext(source,ctx);
    const p=ctx.window.TaskyPreferences,id='a'.repeat(24);
    const taskDisplay={custom:[id],fieldAlign:{[id]:'center',completion:'right',title:'left',fake:'right',time:'up'},
        vertical:{fieldAlign:{time:'right',projects:'center'}}};
    const saved=clone(p.normalize(clone(p.normalize({taskDisplay}))).taskDisplay);
    assert.deepEqual(saved.fieldAlign,{[id]:'center',completion:'right'});
    assert.deepEqual(saved.vertical.fieldAlign,{time:'right',projects:'center'});
    assert.equal(p.normalize({}).taskDisplay.fieldAlign,undefined);
});
