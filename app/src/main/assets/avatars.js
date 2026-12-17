'use strict';
(() => {
    // The native bridge owns remote URLs, authorization and decoding.
    // This module only accepts PNG data URLs; it never loads a remote image.
    const AVATAR_SELECTOR = '[data-tasky-avatar][data-user-id]';
    const NAME_SELECTOR = '[data-tasky-name][data-user-id]';
    const COMPONENT_SELECTOR = AVATAR_SELECTOR + ',' + NAME_SELECTOR;
    const MAX_CONCURRENT = 2;
    const MAX_PENDING = 128;
    const MAX_CACHE_ENTRIES = 64;
    const MAX_CACHE_CHARACTERS = 4 * 1024 * 1024;
    const MAX_IMAGE_CHARACTERS = 2 * 1024 * 1024;
    const FALLBACK_TTL = 45 * 1000;
    const sizes = new Set(['small', 'normal', 'big', 'huge']);

    let nativeCall = null, getUser = null, generation = 0, enabled = false;
    let activeCount = 0, cacheCharacters = 0, scheduled = false;
    let intersectionObserver = null, mutationObserver = null;
    let states = new WeakMap();
    const hints = new WeakMap();
    const cache = new Map(), pending = new Map();
    const queue = [];

    // Keep only native PNG thumbnails and a fingerprint, never signed URLs or tokens.
    const FRESH = 24 * 60 * 60 * 1000;
    const MAX_STORED = 256, MAX_STORED_CHARS = 128 * 1024;
    let scope = () => null, opening;
    function database() {
        if (!opening) opening = new Promise((resolve, reject) => {
            const req = indexedDB.open('mwTasky-avatars', 1);
            req.onupgradeneeded = () => {
                const store = req.result.createObjectStore('photos');
                store.createIndex('saved', 'saved');
            };
            req.onsuccess = () => {
                const db = req.result;
                db.onversionchange = () => { db.close(); opening = null; };
                db.onclose = () => { opening = null; };
                resolve(db);
            };
            req.onerror = req.onblocked = () => reject();
        }).catch(() => null);
        return opening;
    }
    async function disk(mode, action) {
        try {
            const db = await database();
            if (!db) return;
            return await new Promise(resolve => {
                const tx = db.transaction('photos', mode);
                tx.onabort = () => resolve();
                const req = action(tx.objectStore('photos'));
                tx.oncomplete = () => resolve(req?.result);
            });
        } catch { /* Storage disabled or quota reached. Keep using RAM. */ }
    }
    function persist(key, version, data_url) {
        if (data_url.length > MAX_STORED_CHARS) return;
        return disk('readwrite', store => {
            store.put({version, data_url, saved:Date.now()}, key);
            const count = store.count();
            count.onsuccess = () => {
                let extra = count.result - MAX_STORED;
                if (extra <= 0) return;
                const cursor = store.index('saved').openKeyCursor();
                cursor.onsuccess = () => {
                    const row = cursor.result;
                    if (!row) return;
                    store.delete(row.primaryKey);
                    if (--extra > 0) row.continue();
                };
            };
        });
    }
    function forgetProfile(profile) {
        return disk('readwrite', store => store.delete(IDBKeyRange.bound([profile], [profile, []])));
    }
    function forgetPhoto(id) {
        const owner = scope();
        if (owner && userId(id)) return disk('readwrite', store => store.delete([...owner, userId(id)]));
    }
    function currentJob(job) {
        return enabled && job.generation === generation && pending.get(job.key) === job &&
            identity(job.id).key === job.key;
    }
    async function loadPhoto(job, bridge) {
        if (!currentJob(job)) return;
        const key = job.owner && [...job.owner, job.id];
        let saved, fallback, version;
        if (job.removed) {
            if (key) void disk('readwrite', store => store.delete(key));
            putCache(job.key, job.id, null);
            paintMounted(job.key);
            return;
        }
        if (key) {
            saved = await disk('readonly', store => store.get(key));
            if (!currentJob(job)) return;
            fallback = pngDataUrl(saved);
            if (job.photo) {
                try {
                    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(job.photo));
                    version = Array.from(new Uint8Array(digest)).join('.');
                } catch { /* Without a fingerprint always check with the bridge. */ }
            }
            if (!currentJob(job)) return;
            if (fallback) {
                const age = Date.now() - saved.saved;
                const fresh = version && version === saved.version && age >= 0 && age < FRESH;
                putCache(job.key, job.id, fallback, fresh ? FRESH - age : FALLBACK_TTL);
                paintMounted(job.key);
                if (fresh || !job.photo) return;
            }
        }
        let url;
        try {
            url = pngDataUrl(await bridge('avatar', {user_id:Number(job.id)}));
            if (url && key && job.photo) {
                const check = new Image();
                check.src = url;
                await check.decode();
            }
        } catch { url = null; }
        if (!currentJob(job)) return;
        if (url && key && job.photo) void persist(key, version, url);
        putCache(job.key, job.id, url || fallback || null, url ? FRESH : FALLBACK_TTL);
        paintMounted(job.key);
    }

    function userId(value) {
        if (typeof value !== 'number' && typeof value !== 'string') return '';
        if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return '';
        const number = Number(value);
        return Number.isSafeInteger(number) && number > 0 ? String(number) : '';
    }

    function identity(id, hint = '') {
        let user;
        try { user = id && getUser ? getUser(id) : null; }
        catch { user = null; }
        const name = typeof user?.name === 'string' && user.name.trim() ? user.name.trim() :
            String(hint || '').trim() || (id ? 'Сотрудник #' + id : 'Не назначен');
        const photo = typeof user?.photo === 'string' ? user.photo : '';
        const removed = user?.photo === null || user?.photo === '';
        return {id, name, photo, removed, key:id + '\n' + (removed ? '-' : photo)};
    }

    function initials(name) {
        if (!name || /^(?:Сотрудник|Пользователь)\s+#\d+$/.test(name)) return '?';
        const parts = name.trim().split(/\s+/).filter(Boolean);
        const first = Array.from(parts[0] || '?')[0];
        const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] : '';
        return (first + last).toLocaleUpperCase('ru');
    }

    function mountedAvatars() {
        return document.querySelectorAll(AVATAR_SELECTOR);
    }

    function removeCache(key) {
        const item = cache.get(key);
        if (item) cacheCharacters -= item.url ? item.url.length : 0;
        cache.delete(key);
    }

    function putCache(key, id, url, ttl = FALLBACK_TTL) {
        removeCache(key);
        const item = {id, url, expires:Date.now() + ttl};
        cache.set(key, item);
        cacheCharacters += url ? url.length : 0;
        while (cache.size > MAX_CACHE_ENTRIES || cacheCharacters > MAX_CACHE_CHARACTERS) {
            removeCache(cache.keys().next().value);
        }
    }

    function cached(key) {
        const item = cache.get(key);
        if (!item) return null;
        if (item.expires <= Date.now()) {
            removeCache(key);
            return null;
        }
        cache.delete(key);
        cache.set(key, item);
        return item;
    }

    function pngDataUrl(result) {
        const url = result?.data_url;
        if (typeof url !== 'string' || url.length > MAX_IMAGE_CHARACTERS ||
            !url.startsWith('data:image/png;base64,iVBORw0KGgo') ||
            !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) return null;
        return url;
    }

    function initialNode(node, name) {
        let text = node.querySelector('.avatar-initials');
        if (!text) {
            text = document.createElement('span');
            text.className = 'avatar-initials';
            text.setAttribute('aria-hidden', 'true');
            node.prepend(text);
        }
        const value = initials(name);
        if (text.textContent !== value) text.textContent = value;
        return text;
    }

    function paint(node, info, state, url) {
        initialNode(node, info.name);
        if (state.source === url) {
            if (!url) {
                node.dataset.avatarState = 'fallback';
                delete node.dataset.avatarReady;
                return;
            }
            const existing = node.querySelector('img');
            if (existing?.complete && existing.naturalWidth > 0) {
                existing.dataset.avatarReady = 'true';
                node.dataset.avatarState = 'ready';
                node.dataset.avatarReady = 'true';
                return;
            }
            if (existing && !existing.complete) return;
            // A node may be reattached after its load/error event happened while
            // detached. Recreate an unsuccessful image with current handlers.
        }
        for (const image of node.querySelectorAll('img')) image.remove();
        state.source = url;
        node.dataset.avatarState = url ? 'loading' : 'fallback';
        delete node.dataset.avatarReady;
        if (!url) return;

        const image = document.createElement('img');
        image.alt = '';
        image.draggable = false;
        image.decoding = 'async';
        image.loading = 'lazy';
        const epoch = generation, key = info.key;
        const current = () => enabled && epoch === generation && node.isConnected &&
            states.get(node) === state && state.key === key && image.parentNode === node &&
            identity(info.id, hints.get(node)).key === key;
        image.addEventListener('load', () => {
            if (!current()) return;
            image.dataset.avatarReady = 'true';
            node.dataset.avatarState = 'ready';
            node.dataset.avatarReady = 'true';
        });
        image.addEventListener('error', () => {
            if (!current()) return;
            putCache(key, info.id, null);
            paintMounted(key);
        });
        node.append(image);
        image.src = url;
    }

    function unobserve(node) {
        if (intersectionObserver) intersectionObserver.unobserve(node);
        const state = states.get(node);
        if (state) state.observed = false;
    }

    function stateFor(node, info) {
        let state = states.get(node);
        if (!state || state.generation !== generation || state.key !== info.key) {
            unobserve(node);
            state = {generation, key:info.key, observed:false, eligible:false, source:undefined};
            states.set(node, state);
            paint(node, info, state, null);
        } else {
            initialNode(node, info.name);
        }
        return state;
    }

    function ensureAvatar(node) {
        if (!enabled || !node.isConnected) return;
        const id = userId(node.dataset.userId);
        if (!id) return;
        const info = identity(id, hints.get(node));
        const state = stateFor(node, info);
        const item = cached(info.key);
        if (item) {
            unobserve(node);
            state.expires = item.expires;
            paint(node, info, state, item.url);
            return;
        }
        // A visible image can survive LRU eviction without another download.
        if (state.source && state.expires > Date.now()) {
            paint(node, info, state, state.source);
            return;
        }
        if (!nativeCall) return;
        if (!intersectionObserver || state.eligible) {
            state.eligible = true;
            if (enqueue(info) && !state.source) node.dataset.avatarState = 'loading';
        } else if (!state.observed) {
            state.observed = true;
            intersectionObserver.observe(node);
        }
    }

    function hasMountedRequest(job) {
        for (const node of mountedAvatars()) {
            const state = states.get(node);
            if (state?.generation === job.generation && state.key === job.key && state.eligible &&
                identity(userId(node.dataset.userId), hints.get(node)).key === job.key) return true;
        }
        return false;
    }

    function paintMounted(key) {
        for (const node of mountedAvatars()) {
            const state = states.get(node);
            if (state?.generation === generation && state.key === key) ensureAvatar(node);
        }
    }

    function enqueue(info) {
        if (pending.has(info.key)) return true;
        if (pending.size >= MAX_PENDING) return false;
        const job = {...info, owner:scope(), generation};
        pending.set(info.key, job);
        queue.push(job);
        drain();
        return true;
    }

    function drain() {
        while (enabled && nativeCall && activeCount < MAX_CONCURRENT && queue.length) {
            const job = queue.shift();
            if (job.generation !== generation || pending.get(job.key) !== job) continue;
            if (!hasMountedRequest(job)) {
                pending.delete(job.key);
                continue;
            }
            activeCount++;
            const bridge = nativeCall;
            loadPhoto(job, bridge).catch(() => {
                if (!currentJob(job)) return;
                putCache(job.key, job.id, null);
                paintMounted(job.key);
            }).finally(() => {
                activeCount--;
                if (pending.get(job.key) === job) pending.delete(job.key);
                drain();
                schedule();
            });
        }
    }

    function scan() {
        if (!enabled) return;
        for (const node of document.querySelectorAll(NAME_SELECTOR)) {
            if (!hints.has(node)) hints.set(node, node.textContent || '');
            const name = identity(userId(node.dataset.userId), hints.get(node)).name;
            if (node.textContent !== name) node.textContent = name;
        }
        for (const node of mountedAvatars()) ensureAvatar(node);
    }

    function schedule() {
        if (!enabled || scheduled) return;
        scheduled = true;
        const epoch = generation;
        Promise.resolve().then(() => {
            if (epoch !== generation) return;
            scheduled = false;
            scan();
        });
    }

    function visitAvatars(root, visitor) {
        if (!(root instanceof Element)) return;
        if (root.matches(AVATAR_SELECTOR)) visitor(root);
        for (const node of root.querySelectorAll(AVATAR_SELECTOR)) visitor(node);
    }

    function containsComponent(node) {
        return node instanceof Element && (node.matches(COMPONENT_SELECTOR) || node.querySelector(COMPONENT_SELECTOR));
    }

    function activate() {
        if (enabled) return;
        if (!nativeCall || !getUser) return;
        enabled = true;
        const epoch = generation;
        if (typeof IntersectionObserver === 'function') {
            intersectionObserver = new IntersectionObserver(entries => {
                if (!enabled || epoch !== generation) return;
                for (const entry of entries) {
                    if (!entry.isIntersecting || !entry.target.isConnected) continue;
                    const state = states.get(entry.target);
                    unobserve(entry.target);
                    if (state) state.eligible = true;
                    ensureAvatar(entry.target);
                }
            }, {rootMargin:'160px 0px', threshold:0});
        }
        if (typeof MutationObserver === 'function') {
            mutationObserver = new MutationObserver(records => {
                if (!enabled || epoch !== generation) return;
                let added = false;
                for (const record of records) {
                    for (const node of record.removedNodes) visitAvatars(node, unobserve);
                    for (const node of record.addedNodes) if (containsComponent(node)) added = true;
                }
                if (added) schedule();
            });
            mutationObserver.observe(document.documentElement, {childList:true, subtree:true});
        }
    }

    function avatar(id, options = {}) {
        const normalized = userId(id), size = sizes.has(options.size) ? options.size : 'normal';
        const node = document.createElement('span');
        node.className = 'avatar avatar-media avatar-' + size;
        node.dataset.taskyAvatar = 'true';
        node.dataset.userId = normalized || '0';
        node.setAttribute('aria-hidden', 'true');
        hints.set(node, options.name || '');
        if (!normalized) {
            node.classList.add('avatar-none');
            node.hidden = true;
            return node;
        }
        initialNode(node, identity(normalized, options.name).name);
        node.dataset.avatarState = 'fallback';
        activate();
        schedule();
        return node;
    }

    function person(id, options = {}) {
        const normalized = userId(id), node = document.createElement('span');
        node.className = 'person-inline';
        if (normalized) node.append(avatar(normalized, {...options, size:options.size || 'small'}));
        const name = document.createElement('span');
        name.className = 'user-name';
        name.dataset.taskyName = 'true';
        name.dataset.userId = normalized || '0';
        hints.set(name, options.name || '');
        name.textContent = identity(normalized, options.name).name;
        node.append(name);
        activate();
        schedule();
        return node;
    }

    function refresh(ids) {
        activate();
        if (ids !== undefined && ids !== null) {
            const values = Array.isArray(ids) || ids instanceof Set ? Array.from(ids) : [ids];
            const wanted = new Set(values.map(userId).filter(Boolean));
            for (const [key, entry] of cache) if (wanted.has(entry.id)) removeCache(key);
            for (const [key, job] of pending) if (wanted.has(job.id)) pending.delete(key);
            for (let index = queue.length - 1; index >= 0; index--) {
                if (wanted.has(queue[index].id)) queue.splice(index, 1);
            }
            for (const node of mountedAvatars()) {
                if (!wanted.has(userId(node.dataset.userId))) continue;
                unobserve(node);
                states.delete(node);
                for (const image of node.querySelectorAll('img')) image.remove();
                node.dataset.avatarState = 'fallback';
                delete node.dataset.avatarReady;
            }
        }
        schedule();
    }

    function reset() {
        generation++;
        enabled = false;
        scheduled = false;
        if (intersectionObserver) intersectionObserver.disconnect();
        if (mutationObserver) mutationObserver.disconnect();
        intersectionObserver = null;
        mutationObserver = null;
        cache.clear();
        cacheCharacters = 0;
        pending.clear();
        queue.length = 0;
        states = new WeakMap();
        for (const node of mountedAvatars()) {
            for (const image of node.querySelectorAll('img')) image.remove();
            node.dataset.avatarState = 'fallback';
            delete node.dataset.avatarReady;
        }
        // Already running native calls retain their concurrency slots until they
        // settle. Their generation guards prevent them from painting a new session.
    }

    function configure(options) {
        if (typeof options?.native !== 'function' || typeof options?.getUser !== 'function') {
            throw new TypeError('TaskyAvatars requires native and getUser functions');
        }
        reset();
        scope = options.scope || (() => null);
        nativeCall = options.native;
        getUser = options.getUser;
        activate();
        schedule();
    }

    window.TaskyAvatars = Object.freeze({configure, avatar, person, refresh, reset, forgetProfile, forgetPhoto});
})();
