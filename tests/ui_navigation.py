"""GitHub Actions only: production auto paging, filter gestures, refresh and adaptive dock."""
import pathlib
import re
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT=pathlib.Path(__file__).resolve().parents[1]
ASSETS=ROOT/'app/src/main/assets'
source=(ASSETS/'index.html').read_text()
scripts=re.findall(r'<script defer src="([^"]+)"></script>',source)
html=re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>','',source)
html=re.sub(r'<script defer[^>]*></script>','',html).replace('<link rel="stylesheet" href="style.css">','<style>'+(ASSETS/'style.css').read_text()+'</style>').replace('<link rel="stylesheet" href="desktop.css">','')

with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':393,'height':852},is_mobile=True,has_touch=True,timezone_id='Europe/Moscow',locale='ru-RU',reduced_motion='no-preference')
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.set_content(html)
    page.evaluate("""() => {
        window.__fixtureDisableAutoRefresh=true;window.__motionEvents=[];
        const original=Element.prototype.animate;
        Element.prototype.animate=function(frames,options){
            if(this.dataset.listKey||this.classList.contains('list-exit-ghost'))window.__motionEvents.push(this.dataset.listKey||'exit');
            return original.call(this,frames,options);
        };
    }""")
    for name in scripts:
        page.add_script_tag(content=(ASSETS/name).read_text())
        if name=='api.js':
            page.add_script_tag(content=(ROOT/'tests/mock-bridge.js').read_text())
            page.evaluate('window.__taskyFixture.seedProfiles({includeReadonly:true})')
    def row(id): return page.locator(f'.tasks-list [data-task-row-id="{id}"]')
    def button(name): return page.get_by_role('button',name=name,exact=True)
    def requests(operation):
        return [parse_qs(urlsplit(q['url']).query) for q in page.evaluate('op=>window.__requests.filter(r=>r.operation===op)',operation)]
    # Genuine Chromium touch input; no calling application gesture handlers directly.
    cdp=page.context.new_cdp_session(page)
    def swipe(locator,dy,track=False,cancel=False):
        rect=locator.bounding_box()
        assert rect, 'Gesture target not visible'
        x=rect['x']+min(55,rect['width']/2)
        y=rect['y']+min(18,rect['height']/2)
        assert 0<y<page.viewport_size['height'],rect
        cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
        heights=[]
        for step in range(1,9):
            cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x,'y':y+dy*step/8}]})
            page.wait_for_timeout(15)
            if track and step in (4,7):
                heights.append(panel.evaluate('el=>el.getBoundingClientRect().height'))
        if track:
            assert min(heights)>0 and (heights[1]-heights[0])*dy>0,heights
        cdp.send('Input.dispatchTouchEvent',{'type':'touchCancel' if cancel else 'touchEnd','touchPoints':[]})
    row(5513).wait_for()
    actions=page.locator('.entity-actions')
    row(5513).locator('.task-row-main').click(button='right')
    expect(actions).to_have_attribute('aria-label','Задача #5513')
    expect(actions.get_by_text('Копировать ссылку на задачу',exact=True)).to_be_visible()
    expect(actions.get_by_text('Прочитать все события по задаче',exact=True)).to_be_visible()
    page.keyboard.press('Escape')
    expect(actions).to_have_count(0)
    task_link=page.get_by_placeholder('Поиск или ссылка')
    task_link.fill('https://example.org/tasks/5513')
    task_link.press('Enter')
    expect(page.locator('.search-heading')).to_contain_text('example.org')
    expect(page.locator('.overlay')).to_have_count(0)
    page.locator('.search-other summary').click()
    expect(page.locator('.workspace-lookup')).to_be_visible()
    page.locator('.topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(row(5513)).to_be_visible()
    task_link.fill('https://d2118.tasky.online/tasks/5513')
    page.get_by_role('button',name='Искать везде или открыть задачу',exact=True).click()
    expect(page.locator('.task-topbar')).to_be_visible()
    page.locator('.task-topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(row(5513)).to_be_visible()
    toggle=page.locator('.filter-toggle')
    panel=page.locator('.filter-panel')
    expect(toggle).to_have_attribute('aria-expanded','false')
    expect(panel).to_be_hidden()
    expect(page.locator('.current-filter')).to_contain_text('Мои активные')
    geometry = toggle.evaluate("el=>{const h=el.closest('.topbar'),a=h.getBoundingClientRect(),r=el.querySelector('svg').getBoundingClientRect(),s=h.querySelector('.current-filter').getBoundingClientRect(),b=el.getBoundingClientRect(),grid=getComputedStyle(el.parentElement),style=getComputedStyle(el);const hidden=el.hidden,layout={rows:grid.gridTemplateRows,columns:grid.gridTemplateColumns,position:style.position,display:style.display};let without;try{el.hidden=true;without=h.getBoundingClientRect().height;}finally{el.hidden=hidden;}const xError=Math.abs(a.left+a.width/2-r.left-r.width/2),yError=Math.abs(s.top+s.height/2-r.top-r.height/2),overlap=Math.max(0,s.right-b.left),heightDelta=Math.abs(a.height-without);return {ok:!hidden&&b.width>0&&b.height>0&&r.width>0&&r.height>0&&xError<=1&&yError<=1&&overlap<=1&&heightDelta<=.5&&a.height<=68,xError,yError,overlap,heightDelta,headerHeight:a.height,heightWithoutToggle:without,header:a.toJSON(),arrow:r.toJSON(),summary:s.toJSON(),button:b.toJSON(),layout,viewport:innerWidth};}")
    assert geometry['ok'], geometry
    expect(page.locator('.topbar').get_by_role('button',name='Обновить',exact=True)).to_have_count(0)
    row(5516).wait_for()
    tones=page.locator('.tasks-list > .task-row').evaluate_all('rows=>rows.map(row=>row.dataset.cardTone)')
    assert len(tones)>=2 and tones==[str(i%2) for i in range(len(tones))],tones
    assert any(q.get('cursor')==['page2'] for q in requests('listTasks'))
    assert len([q for q in requests('listTasks') if q.get('cursor')==['page2'] and q.get('state[]')==['open']])==1
    expect(row(5513)).to_have_count(1)
    page.keyboard.press('Control+f')
    find=page.locator('.page-find input')
    find.fill('договор')
    expect(page.locator('.page-find span')).to_contain_text('1 /')
    find.press('Shift+Enter')
    find.press('Escape')
    page.keyboard.press('Control+k')
    expect(task_link).to_be_focused()
    task_link.fill('plan reliza')
    expect(page.locator('.filter-lookup [data-result="tasks:5516"]')).to_be_visible()
    expect(page.locator('.filter-lookup .result-task').first).to_be_visible()
    expect(page.locator('.filter-lookup .search-task-state .status-dot').first).to_be_visible()
    expect(page.locator('.filter-lookup button.search-task-state')).to_have_count(0)
    expect(page.locator('.filter-lookup .task-row-actions,.filter-lookup .task-state-button')).to_have_count(0)
    page.locator('.filter-lookup [data-result="tasks:5516"]').click(button='right')
    expect(actions).to_have_attribute('aria-label','Задача #5516')
    page.keyboard.press('Escape')
    task_link.press('Escape')
    expect(page.locator('.filter-lookup')).to_have_count(0)
    task_link.fill('')
    task_link.blur()
    # Force overflow independently of the size of the task fixture.
    viewport = page.locator('.page-scroll')
    jump = page.locator('#app > .scroll-jump[aria-label="В начало списка"]')
    viewport.evaluate("""el=>{
        const pad=document.createElement('div')
        pad.id='jump-pad'
        pad.style.cssText='height:1200px;flex:none'
        el.querySelector('.content').append(pad)
        el.scrollTop=370
    }""")
    expect(jump).to_be_visible()
    jump.click()
    expect(jump).to_be_hidden()
    assert viewport.evaluate("el=>el.scrollTop<=2")
    page.locator('#jump-pad').evaluate('el=>el.remove()')
    expect(page.get_by_role('button',name='Показать ещё',exact=True)).to_have_count(0)
    page.evaluate('document.querySelector(".page-scroll").scrollTo(0,0)')
    swipe(page.locator('.topbar h1'),64,track=True,cancel=True)
    expect(panel).to_be_hidden()
    expect(toggle).to_have_attribute('aria-expanded','false')
    swipe(page.locator('.topbar h1'),95,track=True)
    expect(toggle).to_have_attribute('aria-expanded','true')
    expect(panel).to_be_visible()
    page.wait_for_timeout(400)
    assert panel.locator('.filter-controls').evaluate("el=>[...el.querySelectorAll('button,select,input[type=search]')].every(c=>parseFloat(getComputedStyle(c).minHeight)<=38)")
    assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    expect(toggle).to_be_hidden()
    assert panel.locator('.filter-handle').bounding_box()['height']<=10
    assert abs(panel.bounding_box()['y']-page.locator('.page-scroll').bounding_box()['y'])<=1
    swipe(panel.locator('.filter-handle'),-85,track=True)
    expect(panel).to_be_hidden()
    page.wait_for_timeout(400)
    # Real taps on the title and summary toggle exactly once, in addition
    # to the centred keyboard-accessible button and existing swipe gestures.
    page.locator('.topbar h1').tap();expect(panel).to_be_visible()
    expect(toggle).to_have_attribute('aria-expanded','true')
    page.locator('.current-filter').tap();expect(panel).to_be_hidden()
    expect(toggle).to_have_attribute('aria-expanded','false')
    toggle.locator('svg').click();expect(panel).to_be_visible()
    expect(toggle).to_be_hidden()
    panel.locator('.filter-handle').click();expect(panel).to_be_hidden()
    toggle.focus();page.keyboard.press('Space');expect(panel).to_be_visible()
    page.keyboard.press('Enter');expect(panel).to_be_hidden()
    # Changes are animated without losing an unchanged row; both touch refresh
    # and F5 use the same path. Do not count animations from the initial load.
    page.evaluate('document.querySelector(".page-scroll").scrollTo(0,0)')
    page.wait_for_timeout(400)
    page.evaluate("window.__oldRow=document.querySelector('[data-task-row-id=\"5513\"]');window.__motionEvents=[];window.__taskyFixture.remoteState(5514,'deferred')")
    swipe(row(5513).locator('.task-row-main'),115)
    expect(row(5514)).to_have_count(0)
    expect(page.locator('.pull-indicator')).to_have_count(0)
    assert page.evaluate("window.__oldRow===document.querySelector('[data-task-row-id=\"5513\"]')")
    assert page.evaluate('window.__motionEvents.includes("exit")'),page.evaluate('window.__motionEvents')
    page.wait_for_timeout(400)
    page.evaluate('window.__motionEvents=[];document.activeElement?.blur()')
    page.evaluate('window.__refreshTop=window.__oldRow.getBoundingClientRect().top')
    before=len(requests('listTasks'))
    page.keyboard.press('F5')
    expect(page.locator('.content[data-refresh-state="done"]')).to_have_count(1)
    expect(page.locator('.refresh-complete')).to_have_count(0)
    assert row(5513).evaluate('''node=>{
        const r=node.getBoundingClientRect();
        return node===window.__oldRow && node.classList.contains('refresh-outline') &&
            Math.abs(r.top-window.__refreshTop)<1 && getComputedStyle(node).transform==='none';
    }''')
    page.wait_for_function('n=>window.__requests.filter(r=>r.operation==="listTasks").length>n',arg=before)
    expect(page.locator('.pull-indicator')).to_have_count(0)
    assert page.evaluate('window.__motionEvents.length')==0
    button('Запустить таймер задачи #5513').click()
    dock=page.locator('.timer-dock')
    expect(dock).to_have_attribute('data-timer-status','running')
    expect(dock.locator('.dock-toggle svg')).to_have_count(1)
    assert dock.locator('.dock-toggle').evaluate("""button=>{const a=button.getBoundingClientRect(),b=button.querySelector('svg').getBoundingClientRect();return Math.abs(a.x+a.width/2-b.x-b.width/2)<=1&&Math.abs(a.y+a.height/2-b.y-b.height/2)<=1;}""")
    state_action=dock.locator('.dock-state-action')
    def assert_dock_action_geometry():
        expect(state_action).to_be_visible()
        expect(state_action).to_have_attribute('data-task-id','5513')
        marker=state_action.locator('.status-dot')
        expect(marker).to_be_visible()
        geometry=marker.evaluate('''marker=>{
            const el=marker.closest('.dock-state-action');
            const a=el.getBoundingClientRect(),b=marker.getBoundingClientRect();
            const g=el.parentElement.getBoundingClientRect();
            const d=el.closest('.sidebar-dock-popover,.timer-dock').getBoundingClientRect();
            const inside=[...el.parentElement.children].every(c=>{
                const r=c.getBoundingClientRect();
                return r.left>=d.left-1&&r.right<=d.right+1&&r.top>=d.top-1&&r.bottom<=d.bottom+1;
            });
            return {centerX:Math.abs(a.x+a.width/2-b.x-b.width/2),centerY:Math.abs(a.y+a.height/2-b.y-b.height/2),
                inside,action:a.toJSON(),marker:b.toJSON(),group:g.toJSON(),dock:d.toJSON()};
        }''')
        assert geometry['centerX']<=1 and geometry['centerY']<=1 and geometry['inside'],geometry
        assert page.evaluate('Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=document.documentElement.clientWidth+1')
    def finish_and_restart():
        assert_dock_action_geometry()
        expect(state_action).to_have_attribute('data-task-state','open')
        expect(state_action).to_be_enabled()
        count=page.evaluate("window.__requests.filter(r=>r.operation==='updateTask').length")
        state_action.evaluate('el=>{el.click();el.click();}')
        expect(dock).to_have_attribute('data-timer-status','paused')
        expect(state_action).to_have_attribute('data-task-state','done')
        done=state_action.locator('.status-dot.state-done')
        expect(done).to_have_text('✓')
        expect(done).to_have_css('background-color','rgb(18, 132, 65)')
        assert page.evaluate("window.__taskyFixture.task(5513).state==='done'&&!window.__taskyFixture.task(5513).start_stamp")
        assert page.evaluate("n=>{const r=window.__requests.filter(r=>r.operation==='updateTask');return r.length===n+1&&r.at(-1).url.endsWith('/5513')&&JSON.parse(r.at(-1).body.text).state==='done';}",count)
        expect(dock.locator('[data-timer-control]')).to_have_count(0)
        expect(state_action).to_be_enabled()
        state_action.click()
        expect(state_action).to_have_attribute('data-task-state','open')
        assert page.evaluate("window.__taskyFixture.task(5513).state==='open'")
        expect(dock.locator('[data-timer-control="start"]')).to_be_enabled()
        dock.locator('[data-timer-control="start"]').click()
        expect(dock).to_have_attribute('data-timer-status','running')
    page.set_viewport_size({'width':320,'height':720})
    expect(page.locator('.bottom-nav .reports-link')).to_be_hidden()
    assert_dock_action_geometry()
    # A focus refresh can finish while the very first mouse click is still held.
    page.wait_for_timeout(1300)
    dock_toggle=dock.locator('.dock-toggle')
    target=dock_toggle.element_handle()
    rect=dock_toggle.bounding_box()
    count=len(requests('getActiveTimer'))
    page.mouse.move(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
    page.mouse.down()
    try:
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_function("n=>window.__requests.filter(r=>r.operation==='getActiveTimer').length>n",arg=count)
        page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
        assert target.evaluate('el=>el.isConnected')
    finally:
        page.mouse.up()
    expect(state_action).to_have_count(0)
    dock.locator('.dock-toggle').click()
    finish_and_restart()
    page.set_viewport_size({'width':393,'height':852})
    page.set_viewport_size({'width':852,'height':393})
    expect(page.locator('#app')).to_have_class(re.compile('side-compact'))
    expect(page.locator('.sidebar-account-actions .reports-link')).to_be_visible()
    account=page.locator('.sidebar-account-row')
    def check_account_layout():
        copy=account.locator('.desktop-account-copy')
        expect(copy).to_be_visible()
        assert copy.evaluate("""el=>{
            const rows=Array.from(el.children,n=>n.getBoundingClientRect());
            const box=el.getBoundingClientRect();
            return rows.length===4 && rows.every((r,i)=>r.width>0 && r.height>0 &&
                r.right<=box.right+1 && (!i||r.top>=rows[i-1].bottom-0.5)) &&
                [...el.querySelectorAll('.identity-id')].every(n=>n.scrollWidth<=n.clientWidth+1);
        }""")
        account.locator('.desktop-account').hover()
        assert account.locator('.desktop-account').evaluate("""button=>{
            const hit=getComputedStyle(button,'::after');
            return hit.backgroundColor==='rgba(0, 0, 0, 0)' && hit.backgroundImage==='none';
        }""")
        page.mouse.move(350,150)

    expect(account.locator('.desktop-account-copy')).to_be_hidden()
    expect(account.locator('.reports-link')).to_be_visible()
    expect(account.locator('.settings-link')).to_be_visible()
    assert account.evaluate("""el=>{
        const rect=s=>el.querySelector(s).getBoundingClientRect();
        const avatar=rect('.avatar'),reports=rect('.reports-link'),gear=rect('.settings-link');
        return avatar.width>reports.width && Math.abs(avatar.width-avatar.height)<1 &&
            Math.abs(avatar.right-reports.left)<1 && Math.abs(avatar.left-el.getBoundingClientRect().left)<=1.5 &&
            reports.bottom<=gear.top+1 &&
            Math.abs(reports.left-gear.left)<1 && gear.right<=el.getBoundingClientRect().right+1;
    }""")
    expect(page.locator('.sidebar-timer-slot .timer-dock')).to_have_attribute('data-task-id','5513')
    expect(dock.locator('.dock-close')).to_have_count(0)
    expect(state_action).to_have_count(0)
    dock.locator('.dock-toggle').click()
    expect(dock.locator('.sidebar-dock-popover')).to_be_visible()
    assert dock.locator('.dock-toggle').bounding_box()['width']<=7
    expect(dock.locator('.dock-toggle')).to_have_attribute('aria-expanded','true')
    expect(dock.locator('.sidebar-dock-popover .dock-state-action')).to_be_visible()
    finish_and_restart()
    dock.locator('.dock-toggle').click()
    expect(dock.locator('.sidebar-dock-popover')).to_have_count(0)
    expect(dock.locator('.dock-mini-title')).to_be_visible()
    expect(dock.locator('[data-timer-control]')).to_be_visible()
    assert dock.evaluate('''d=>{
        const rect=s=>d.querySelector(s).getBoundingClientRect();
        return rect('[data-timer-control]').bottom<=rect('.dock-mini-title').top &&
            rect('.dock-mini-title').bottom<=rect('.compact-dock-time').top;
    }''')
    sidebar_toggle=page.locator('.sidebar-toggle')
    content_left=page.locator('.page-scroll').bounding_box()['x']
    sidebar_toggle.click()
    expect(sidebar_toggle).to_have_attribute('aria-expanded','true')
    check_account_layout()
    expect(dock.locator('.dock-close')).to_have_count(0)
    expect(dock.locator('.dock-toggle')).to_have_attribute('aria-expanded','true')
    assert abs(page.locator('.page-scroll').bounding_box()['x']-content_left)<1
    page.mouse.click(840,48)
    expect(sidebar_toggle).to_have_attribute('aria-expanded','false')
    expect(state_action).to_have_count(0)
    page.set_viewport_size({'width':1200,'height':720})
    expect(page.locator('#app')).not_to_have_class(re.compile('side-compact'))
    assert dock.locator('.dock-toggle').bounding_box()['height']<=5
    # Give the fixture enough favourites for overflow with either scroll target.
    favourites=page.locator('.sidebar-projects')
    expect(favourites.locator('.sidebar-project').first).to_be_visible()
    favourites.evaluate("""box=>{
        while(box.children.length<9){
            const item=box.firstElementChild.cloneNode(true);
            item.dataset.testCopy='1';box.append(item);
        }
    }""")
    page.set_viewport_size({'width':1200,'height':350})
    shared=page.locator('.sidebar-range > .nav-sections.scroll-all')
    down=page.locator('.sidebar-range > .sidebar-scroll-next.down')
    up=page.locator('.sidebar-range > .sidebar-scroll-next.up')
    expect(shared).to_be_visible()
    expect(down).to_be_enabled()
    assert down.bounding_box()['height']==7
    down.click()
    expect(up).to_be_enabled()
    up.click()
    expect(up).to_be_disabled()
    page.set_viewport_size({'width':1200,'height':720})
    expect(shared).to_have_count(0)
    sidebar=page.locator('.sidebar-range')
    sidebar.evaluate("""range=>{
        const buttons=range.querySelectorAll('.nav-btn');
        const main=range.querySelectorAll('.nav-sections > .nav-btn').length;
        const seventh=[...buttons].slice(0,7).reduce((sum,item)=>sum+item.offsetHeight,0)+main+5;
        range.style.flex='0 0 '+seventh+'px';
    }""")
    expect(page.locator('.nav-sections > .sidebar-scroll-next.down')).to_be_visible()
    sidebar.evaluate("range=>range.style.flexBasis=(range.clientHeight-2)+'px'")
    expect(shared).to_be_visible()
    sidebar.evaluate("""range=>{
        range.querySelectorAll('[data-test-copy]').forEach(item=>item.remove());
        range.style.removeProperty('flex');
    }""")
    expect(shared).to_have_count(0)
    check_account_layout()
    expect(account.locator('.identity-id')).to_have_text(['ID 10','ID 2118'])
    expect(page.locator('.nav-sections .reports-link,.nav-sections .settings-link')).to_have_count(0)
    expect(page.locator('.sidebar-timer-slot .timer-dock')).to_have_attribute('data-task-id','5513')
    expect(dock.locator('.dock-close')).to_have_count(0)
    expect(dock.locator('.dock-toggle')).to_have_attribute('aria-expanded','true')
    dock.locator('.dock-toggle').click()
    expect(dock.locator('.dock-mini .timer-digits')).to_be_visible()
    expect(dock.locator('.timer-dock-actions')).to_have_count(0)
    dock.locator('.dock-toggle').click()

    finish_and_restart()
    assert page.locator('.sidebar-bottom').evaluate("el=>el.querySelector('.timer-dock').getBoundingClientRect().bottom<=el.querySelector('.desktop-account').getBoundingClientRect().top")
    page.get_by_role('navigation',name='Разделы').get_by_role('button',name='Проекты',exact=True).click()
    expect(page.locator('.sidebar-timer-slot .timer-dock')).to_have_attribute('data-timer-status','running')
    page.locator('.content .project-card').first.click(button='right')
    expect(actions.get_by_text('Копировать ссылку на проект',exact=True)).to_be_visible()
    expect(actions.get_by_text('Прочитать все события по задаче',exact=True)).to_have_count(0)
    page.keyboard.press('Escape')
    page.wait_for_function("window.__requests.some(r=>r.operation==='listProjects'&&r.url.includes('projects-page2'))")
    expect(page.locator('.current-filter')).to_contain_text('Все проекты')
    page.set_viewport_size({'width':393,'height':852})
    expect(page.locator('#app')).not_to_have_class(re.compile('side-layout'))
    expect(dock).to_have_attribute('data-task-id','5513')
    assert page.evaluate('Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=document.documentElement.clientWidth+1')
    # Reset is accessible from the first row even with the filters collapsed.
    def nav(name):
        page.get_by_role('navigation',name='Разделы').get_by_role('button',name=name,exact=True).click()
    def open_filters():
        if toggle.get_attribute('aria-expanded')=='false':toggle.click()
        expect(panel).to_be_visible()
    def reset_panel():
        if toggle.get_attribute('aria-expanded')=='true':panel.locator('.filter-handle').click()
        expect(panel).to_be_hidden()
        expect(panel.locator('.filter-reset:visible')).to_have_count(0)
        results=page.locator('.content > .filter-results')
        reset=results.get_by_role('button',name='Сбросить фильтр',exact=True)
        expect(reset).to_be_visible()
        expect(reset.locator('svg')).to_be_visible()
        assert results.evaluate('''row=>{
            const count=row.firstElementChild.getBoundingClientRect(), button=row.lastElementChild.getBoundingClientRect();
            return Math.abs(button.right-row.getBoundingClientRect().right)<1 && (!count.width ||
                (count.right<=button.left && Math.abs(count.top+count.height/2-button.top-button.height/2)<1));
        }''')
        reset.click()
    def check_header():
        # Exercise the shared header for each route, including those with Back.
        if toggle.get_attribute('aria-expanded')=='true':panel.locator('.filter-handle').click()
        expect(panel).to_be_hidden()
        page.locator('.topbar h1').tap();expect(panel).to_be_visible()
        page.locator('.current-filter').tap();expect(panel).to_be_hidden()
        geometry = toggle.evaluate("el=>{const h=el.closest('.topbar'),a=h.getBoundingClientRect(),r=el.querySelector('svg').getBoundingClientRect(),s=h.querySelector('.current-filter').getBoundingClientRect(),b=el.getBoundingClientRect(),grid=getComputedStyle(el.parentElement),style=getComputedStyle(el);const hidden=el.hidden,layout={rows:grid.gridTemplateRows,columns:grid.gridTemplateColumns,position:style.position,display:style.display};let without;try{el.hidden=true;without=h.getBoundingClientRect().height;}finally{el.hidden=hidden;}const xError=Math.abs(a.left+a.width/2-r.left-r.width/2),yError=Math.abs(s.top+s.height/2-r.top-r.height/2),overlap=Math.max(0,s.right-b.left),heightDelta=Math.abs(a.height-without);return {ok:!hidden&&b.width>0&&b.height>0&&r.width>0&&r.height>0&&xError<=1&&yError<=1&&overlap<=1&&heightDelta<=.5&&a.height<=68,xError,yError,overlap,heightDelta,headerHeight:a.height,heightWithoutToggle:without,header:a.toJSON(),arrow:r.toJSON(),summary:s.toJSON(),button:b.toJSON(),layout,viewport:innerWidth};}")
        assert geometry['ok'], geometry
    check_header();open_filters();panel.get_by_role('button',name='Избранные',exact=True).click()
    expect(page.locator('.current-filter')).to_have_text('Избранные')
    reset_panel();expect(page.locator('.current-filter')).to_have_text('Все проекты')
    page.wait_for_function("()=>{const p=window.__taskyFixture.preferences().projects;return p?.query===''&&Object.keys(p.filters||{}).length===0}")
    nav('Задачи');open_filters()
    page.get_by_label('Вид задач',exact=True).select_option('all')
    expect(page.locator('.current-filter')).to_have_text('Все задачи')
    panel.get_by_role('button',name='Фильтры',exact=True).click()
    expect(page.locator('.overlay .filter-reset')).to_have_count(0)
    button('Отмена').click()
    expect(page.locator('.overlay')).to_have_count(0)
    reset_panel()
    expect(page.locator('.current-filter')).to_have_text('Мои активные')
    page.wait_for_function("()=>{const t=window.__taskyFixture.preferences().tasks;return t?.mine===true&&t.preset==='mine_active'&&t.query===''&&Object.keys(t.filters||{}).length===1&&t.filters['state[]']?.join()==='open'}")
    nav('Лента');expect(button('На устройстве')).to_have_count(0)
    # A cached feed must revalidate even before the regular polling interval.
    expect(page.locator('.content .notification-card').first).to_be_visible()
    nav('Задачи')
    page.evaluate('''window.__fixtureExtraNotifications=[{
        id:'66f1c0a2b3e4d5f6a7b8c999',readed:0,type:'task_event',title:'Новое при возврате',
        owner_id:17,task_id:5513,date:'2026-12-19 10:11:12',data:{}
    }]''')
    nav('Лента')
    fresh=page.locator('.content .notification-card').filter(has_text='Новое при возврате')
    expect(fresh).to_be_visible()
    page.evaluate('window.__fixtureExtraNotifications=[]')
    nav('Лента')
    expect(fresh).to_have_count(0)
    feed_actions=page.locator('.content > .header-actions')
    expect(feed_actions.locator('.header-create')).to_have_text('Новая задача')
    feed_actions.get_by_role('button',name='Новая задача',exact=True).click()
    expect(page.locator('.overlay').get_by_role('heading',name='Новая задача',exact=True)).to_be_visible()
    draft=page.locator('.task-compose')
    expect(draft.locator('.compose-dates input[type=datetime-local]')).to_have_count(2)
    expect(draft.locator('.compose-owner summary[aria-label="Выбрать участников"]')).to_be_visible()
    assert draft.evaluate("node=>node.scrollWidth<=node.clientWidth+1")
    expect(page.locator('.sheet-actions').get_by_role('button',name='Сохранить',exact=True)).to_be_in_viewport()
    expect(draft.get_by_label('Оценка',exact=True)).to_be_hidden()
    priority=draft.locator('.enum-select summary[aria-label="Приоритет"]')
    priority.click()
    regular=draft.locator('.enum-select [data-choice="1483"] .enum-pill')
    expect(regular).to_have_attribute('data-badge-color','#16a34a')
    regular.click()
    expect(priority.locator('.enum-pill')).to_have_text('Обычный')
    expect(priority.locator('.enum-pill')).to_have_attribute('data-badge-color','#16a34a')
    chooser=draft.locator('summary[aria-label="Выбрать проекты"]')
    chooser.click()
    project=draft.get_by_role('checkbox',name='Редизайн сайта',exact=True)
    project.check()
    chooser.click()
    stage301=draft.locator('summary[aria-label="Этап проекта Редизайн сайта"]')
    expect(stage301).to_have_text('План')
    stage301.click()
    draft.locator('.compose-stage [data-choice="1206"]').click()
    expect(stage301).to_have_text('Готово')
    expect(draft.get_by_label('Оценка',exact=True)).to_be_visible()
    draft.get_by_label('Оценка',exact=True).fill('42')
    chooser.click()
    project.uncheck()
    chooser.click()
    expect(stage301).to_have_count(0)
    expect(draft.get_by_label('Оценка',exact=True)).to_be_hidden()
    # A local image must work before the draft has a task ID.
    body=draft.locator('.compose-description .rich-editor')
    body.click()
    body.evaluate('''el=>{
        const dt=new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII='),c=>c.charCodeAt(0))],'draft.png',{type:'image/png'}));
        el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
    }''')
    local=body.locator('.pending-inline-preview')
    expect(local.locator('.inline-preview-zoom img')).to_be_visible()
    local.locator('.inline-preview-zoom').evaluate('''el=>{
        const r=el.getBoundingClientRect();
        const touch=(type,id,x)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,
            pointerType:'touch',pointerId:id,clientX:r.left+r.width/2+x,clientY:r.top+r.height/2}));
        touch('pointerdown',1,-15);touch('pointerdown',2,15);
        touch('pointermove',2,50);touch('pointerup',2,50);touch('pointerup',1,-15);
    }''')
    expect(local.locator('.inline-zoom-reset')).to_be_visible()
    page.evaluate("document.documentElement.dataset.smallDescriptionImages='true'")
    expect(local.locator('.inline-preview-zoom')).to_have_count(0)
    expect(local.locator('img')).to_be_visible()
    expect(local.locator('.inline-zoom-reset')).to_be_hidden()
    local.locator('.local-image-open').click()
    expect(page.locator('.image-viewer img')).to_be_visible()
    page.locator('.image-screen-header button').click()
    page.evaluate("document.documentElement.dataset.smallDescriptionImages='false'")
    expect(local.locator('.inline-preview-zoom')).to_be_visible()
    body.locator('.remove-inline-image').click()
    expect(local).to_have_count(0)
    button('Отмена').click()
    check_header();open_filters()
    page.evaluate("""window.__fixtureExtraNotifications=[
        {id:'other',type:'resp_changed',task_id:5514,owner_id:17,date:'2026-12-04 10:00:00'},
        {id:'no-task',type:'resp_changed',owner_id:17,date:'2026-12-04 10:01:00'}]""")
    panel.get_by_role('button',name='Фильтры',exact=True).click()
    def period(name):
        return page.locator('.filter-form').get_by_label(name,exact=True)
    period('Дата события — период').select_option('week')
    period('Создание задачи — период').select_option('threeMonths')
    button('Применить').click()
    expect(page.locator('.overlay')).to_have_count(0)
    page.wait_for_function("()=>window.__taskyFixture.preferences().notifications?.task_created_period==='threeMonths'")
    def check_periods(selection):
        assert selection.get('created_period')=='week',selection
        assert selection.get('task_created_period')=='threeMonths',selection
        assert not {'created_from','created_to','task_created_from','task_created_to'}.intersection(selection),selection
    check_periods(page.evaluate('window.__taskyFixture.preferences().notifications'))
    open_filters()
    page.locator('.topbar .save-filter').click()
    page.get_by_label('Название фильтра',exact=True).fill('Проверка периода')
    page.locator('.overlay').get_by_role('button',name='Сохранить',exact=True).click()
    expect(page.locator('.overlay')).to_have_count(0)
    page.wait_for_function("()=>window.__taskyFixture.preferences().filterShelf?.notifications?.saved?.some(x=>x.name==='Проверка периода')")
    shelf=page.evaluate('window.__taskyFixture.preferences().filterShelf.notifications')
    check_periods(shelf['last'])
    check_periods(next(item['filter'] for item in shelf['saved'] if item['name']=='Проверка периода'))
    reset_panel();open_filters()
    expect(panel.locator('.last-filter')).to_contain_text('За эту неделю')
    panel.locator('.last-filter').click()
    expect(page.locator('.current-filter')).to_contain_text('За эту неделю')
    reset_panel();open_filters()
    panel.get_by_role('button',name='Применить фильтр «Проверка периода»',exact=True).click()
    open_filters()
    panel.get_by_role('button',name='Удалить фильтр «Проверка периода»',exact=True).click()
    page.locator('.overlay').get_by_role('button',name='Подтвердить',exact=True).click()
    expect(panel.locator('.named-filter')).to_have_count(0)
    panel.get_by_role('button',name='Фильтры',exact=True).click()
    expect(period('Дата события — период')).to_have_value('week')
    expect(period('Создание задачи — период')).to_have_value('threeMonths')
    period('Дата события — от').fill('2026-12-04T08:00')
    period('Дата события — до').fill('2026-12-04T11:00')
    period('Создание задачи — от').fill('2026-12-02T10:00')
    period('Создание задачи — до').fill('2026-12-01T10:00')
    button('Применить').click()
    expect(page.locator('.filter-form .error')).to_contain_text('начало периода позже окончания')
    period('Создание задачи — от').fill('2026-12-01T10:00')
    button('Применить').click()
    expect(page.locator('.overlay')).to_have_count(0)
    expect(page.locator('.current-filter')).to_contain_text('Создание задач')
    expect(page.locator('.content .notification-card')).to_have_count(1)
    expect(page.locator('.content .notification-card')).to_contain_text('Вас упомянули')
    query=requests('listNotifications')[-1]
    assert query['created_from']==['2026-12-04 08:00'] and query['created_to']==['2026-12-04 11:00'],query
    assert not any(key.startswith('task_created') for key in query)
    page.wait_for_function("()=>window.__taskyFixture.preferences().notifications?.task_created_from==='2026-12-01 10:00'")
    manual=page.evaluate('window.__taskyFixture.preferences().notifications')
    assert 'created_period' not in manual and 'task_created_period' not in manual,manual
    page.evaluate('window.__fixtureExtraNotifications=[]')
    reset_panel();open_filters()
    page.evaluate('window.__fixturePeriodPages=true;window.__fixtureManualPagination=true')
    panel.get_by_role('button',name='Фильтры',exact=True).click()
    start=len(requests('listNotifications'))
    period('Дата события — период').select_option('lastMonth')
    button('Применить').click()
    expect(page.locator('.content .list-summary')).to_have_text('Найдено: 61')
    expect(page.locator('.content .notification-card')).to_have_count(61)
    expect(page.locator('.content [data-timeline="feed"] > .timeline-day')).to_have_count(1)
    # Notifications 29 and 30 are on opposite sides of the page boundary.
    notices=page.locator('.content .notification-card')
    expect(notices.locator('.feed-run-size')).to_have_text(['3','2','2'])
    assert notices.evaluate_all("rows=>rows.slice(27,36).map(r=>r.dataset.feedPart)")==['single','first','middle','last','first','last','first','last','single']
    # Shared task, shared author, then both. Missing IDs never match.
    expect(notices.nth(28).locator('.feed-common .notification-task')).to_be_visible()
    action=notices.nth(29).locator('.notice-action')
    # Use a real touch sequence after scrolling settles. A pending scroll event
    # correctly cancels a hold, even one synthesized by a test.
    action.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    action.evaluate("el=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))")
    point=action.evaluate('''el=>{
        const r=el.getClientRects()[0],x=r.left+r.width/2,y=r.top+r.height/2;
        if(!el.contains(document.elementFromPoint(x,y)))throw Error('Event covered at touch point');
        return {x,y};
    }''')
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[point]})
    try:
        expect(actions).to_be_visible()
    finally:
        cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    expect(actions).to_have_attribute('aria-label','Задача #'+str(notices.nth(29).evaluate('n=>n.feedEntry.id')))
    page.keyboard.press('Escape')
    expect(actions).to_have_count(0)
    expect(notices.nth(29).locator('.notice-byline .person-inline')).to_be_visible()
    expect(notices.nth(30).locator('.notification-task')).to_be_hidden()
    expect(notices.nth(30).locator('.notice-when time')).to_be_visible()
    expect(notices.nth(31).locator('.feed-common .person-inline')).to_be_visible()
    expect(notices.nth(32).locator('.notice-byline .person-inline')).to_be_hidden()
    expect(notices.nth(32).locator('.notification-task')).to_be_visible()
    expect(notices.nth(33).locator('.feed-common .person-inline')).to_be_visible()
    expect(notices.nth(33).locator('.feed-common .notification-task')).to_be_visible()
    expect(notices.nth(34).locator('.notice-byline .person-inline')).to_be_hidden()
    expect(notices.nth(34).locator('.notification-task')).to_be_hidden()
    pages=[q for q in requests('listNotifications')[start:] if 'created_from' in q]
    assert [q.get('before_id') for q in pages]==[None,['66f1c0a2b3e4d5f6a7b8c9d2'],['66f1c0a2b3e4d5f6a7b8c9d1']],pages
    assert all(q.get('limit')==['30'] for q in pages),pages
    page.evaluate('window.__fixturePeriodPages=false;window.__fixtureManualPagination=false')
    reset_panel();open_filters();panel.get_by_role('button',name='Архив',exact=True).click()
    expect(page.locator('.current-filter')).to_contain_text('Архив')
    panel.get_by_role('button',name='Непрочитанные',exact=True).click()
    reset_panel();expect(page.locator('.current-filter')).to_have_text('Активные · Все')
    page.wait_for_function("()=>{const n=window.__taskyFixture.preferences().notifications;return n?.category==='active'&&Object.keys(n).length===1}")
    nav('Проекты');page.get_by_role('button',name=re.compile('Редизайн сайта')).click()
    project_heading=page.locator('.board-heading h1')
    expect(project_heading).to_have_text('Редизайн сайта')
    assert project_heading.evaluate('el=>el.getBoundingClientRect().bottom<=el.closest(".topbar").querySelector(".current-filter").getBoundingClientRect().top+1')
    check_header();open_filters();panel.get_by_role('button',name='Список',exact=True).click()
    expect(page.locator('.current-filter')).to_contain_text('Список')
    reset_panel();expect(page.locator('.current-filter')).to_have_text('Доска · Все этапы · Все статусы')
    expect(page.locator('.kanban-column')).to_have_count(3)
    expect(page.get_by_role('slider',name='Миникарта доски проекта')).to_be_visible()
    expect(page.locator('.kanban-mini-stage')).to_have_count(3)
    page.get_by_role('button',name='Новая задача в этапе «В работе»').click()
    form=page.locator('.overlay')
    form.get_by_label('Название',exact=True).fill('Новая задача без учтённого времени')
    expect(stage301).to_have_text('В работе')
    expect(form.get_by_label('Оценка',exact=True)).to_be_visible()
    desc=form.get_by_role('textbox',name='Описание',exact=True)
    desc.click()
    page.keyboard.insert_text('Один')
    page.keyboard.press('Enter')
    page.keyboard.insert_text('Два')
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')
    page.keyboard.insert_text('Три')
    assert not page.evaluate("window.__requests.some(r=>r.operation==='createTask')")
    form.get_by_role('button',name='Сохранить',exact=True).click()
    expect(page.locator('.task-topbar .task-name')).to_have_text('Новая задача без учтённого времени')
    expect(page.locator('.task-topbar').get_by_role('button',name='Старт',exact=True)).to_be_enabled()
    assert page.evaluate("JSON.parse(window.__requests.filter(r=>r.operation==='createTask').at(-1).body.text).body")=='Один\nДва\n\nТри'
    assert page.evaluate("window.__requests.filter(r=>r.operation==='moveTaskStage').some(r=>JSON.parse(r.body.text).stage_id===1205)")
    page.locator('.topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(page.locator('.kanban-column[data-stage-id="1205"]')).to_contain_text('Новая задача без учтённого времени')
    # Two independent stage choices must stay in the draft until Save.
    page.get_by_role('button',name='Новая задача в этапе «В работе»').click()
    form.get_by_label('Название',exact=True).fill('Разные этапы двух проектов')
    chooser.click()
    draft.get_by_role('checkbox',name='Мобильный клиент',exact=True).check()
    chooser.click()
    stage302=draft.locator('summary[aria-label="Этап проекта Мобильный клиент"]')
    expect(stage301).to_have_text('В работе')
    expect(stage302).to_have_text('План')
    stage302.click()
    draft.locator('.compose-stage [data-choice="1211"]').click()
    stage301.click()
    draft.locator('.compose-stage [data-choice="1206"]').click()
    expect(stage302).to_have_text('В работе')
    assert page.evaluate("window.__requests.filter(r=>r.operation==='createTask').length") == 1
    assert not page.evaluate("window.__requests.some(r=>r.operation==='changeTaskProjects')")
    form.get_by_role('button',name='Сохранить',exact=True).click()
    expect(page.locator('.task-topbar .task-name')).to_have_text('Разные этапы двух проектов')
    payload=page.evaluate("JSON.parse(window.__requests.filter(r=>r.operation==='changeTaskProjects').at(-1).body.text)")
    assert sorted(payload['add'],key=lambda x:x['project_id'])==[{'project_id':301,'stage_id':1206},{'project_id':302,'stage_id':1211}],payload
    page.locator('.topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(page.locator('.kanban-column[data-stage-id="1206"]')).to_contain_text('Разные этапы двух проектов')
    # Back is a separate action and must return to the project list.
    page.locator('.topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(page.locator('.topbar h1')).to_have_text('Проекты')
    nav('Настройки')
    expect(dock).to_be_visible()
    expect(page.locator('.settings-identity .identity-id')).to_have_text(['ID 10','ID 2118'])
    task_link.fill('5513')
    expect(page.locator('.filter-lookup [data-result="tasks:5513"]')).to_be_visible()
    assert any(q.get('resp_id[]')==['10'] and 'state[]' not in q for q in requests('listTasks'))
    task_link.press('Escape')
    task_link.fill('')
    page.get_by_text('Рабочие пространства',exact=True).click()
    expect(page.locator('.topbar .filter-toggle')).to_be_hidden()
    page.get_by_role('button',name='Фильтры сотрудников',exact=True).click()
    expect(page.get_by_label('Поиск сотрудников',exact=True)).to_be_visible()
    for menu,title in [('Отчёты','Отчёты')]:
        nav('Настройки');page.locator('.content .menu-item').filter(has_text=menu).click()
        expect(page.locator('.topbar h1')).to_have_text(title)
        panel.wait_for(state='attached');check_header()
    expect(page.locator('.bottom-nav .reports-link')).to_be_hidden()
    page.set_viewport_size({'width':852,'height':393})
    nav('Задачи')
    nav('Отчёты')
    expect(page.locator('.topbar h1')).to_have_text('Отчёты')
    expect(page.locator('.bottom-nav .reports-link')).to_have_attribute('aria-current','page')
    assert not errors,errors
    browser.close()
    print('Adaptive navigation, touch refresh, auto paging and timer dock smoke passed.')
