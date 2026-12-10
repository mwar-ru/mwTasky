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
    task_link=page.get_by_placeholder('Укажите ссылку на задачу')
    task_link.fill('https://example.org/tasks/5513')
    task_link.press('Enter')
    expect(row(5513)).to_be_visible()
    task_link.fill('https://d2118.tasky.online/tasks/5513')
    page.get_by_role('button',name='Открыть задачу по ссылке',exact=True).click()
    expect(page.locator('.task-topbar')).to_be_visible()
    page.locator('.task-topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(row(5513)).to_be_visible()
    toggle=page.locator('.filter-toggle')
    panel=page.locator('.filter-panel')
    expect(toggle).to_have_attribute('aria-expanded','false')
    expect(panel).to_be_hidden()
    expect(page.locator('.current-filter')).to_contain_text('Мои активные')
    geometry = toggle.evaluate("el=>{const h=el.closest('.topbar'),a=h.getBoundingClientRect(),r=el.querySelector('svg').getBoundingClientRect(),s=h.querySelector('.current-filter').getBoundingClientRect(),b=el.getBoundingClientRect(),grid=getComputedStyle(el.parentElement),style=getComputedStyle(el);const hidden=el.hidden,layout={rows:grid.gridTemplateRows,columns:grid.gridTemplateColumns,position:style.position,display:style.display};let without;try{el.hidden=true;without=h.getBoundingClientRect().height;}finally{el.hidden=hidden;}const xError=Math.abs(a.left+a.width/2-r.left-r.width/2),yError=Math.abs(s.top+s.height/2-r.top-r.height/2),overlap=Math.max(0,s.right-b.left),heightDelta=Math.abs(a.height-without);return {ok:!hidden&&b.width>0&&b.height>0&&r.width>0&&r.height>0&&xError<=1&&yError<=1&&overlap<=1&&heightDelta<=.5&&a.height-(h.querySelector('.header-task-link')?.offsetWidth&&innerWidth<=1100?36:0)<=68,xError,yError,overlap,heightDelta,headerHeight:a.height,heightWithoutToggle:without,header:a.toJSON(),arrow:r.toJSON(),summary:s.toJSON(),button:b.toJSON(),layout,viewport:innerWidth};}")
    assert geometry['ok'], geometry
    expect(page.locator('.topbar').get_by_role('button',name='Обновить',exact=True)).to_have_count(0)
    row(5516).wait_for()
    tones=page.locator('.tasks-list > .task-row').evaluate_all('rows=>rows.map(row=>row.dataset.cardTone)')
    assert len(tones)>=2 and tones==[str(i%2) for i in range(len(tones))],tones
    assert any(q.get('cursor')==['page2'] for q in requests('listTasks'))
    assert len([q for q in requests('listTasks') if q.get('cursor')==['page2'] and q.get('state[]')==['open']])==1
    expect(row(5513)).to_have_count(1)
    expect(page.get_by_role('button',name='Показать ещё',exact=True)).to_have_count(0)
    page.evaluate('document.querySelector(".page-scroll").scrollTo(0,0)')
    swipe(page.locator('.topbar-main'),64,track=True,cancel=True)
    expect(panel).to_be_hidden()
    expect(toggle).to_have_attribute('aria-expanded','false')
    swipe(page.locator('.topbar-main'),95,track=True)
    expect(toggle).to_have_attribute('aria-expanded','true')
    expect(panel).to_be_visible()
    page.wait_for_timeout(400)
    assert panel.locator('.filter-controls').evaluate("el=>[...el.querySelectorAll('button,select,input[type=search]')].every(c=>parseFloat(getComputedStyle(c).minHeight)<=38)")
    assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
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
    toggle.locator('svg').click();expect(panel).to_be_hidden()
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
    before=len(requests('listTasks'))
    page.keyboard.press('F5')
    expect(page.get_by_role('status').filter(has_text='Обновлено')).to_be_visible()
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
        geometry=state_action.evaluate("""el=>{const a=el.getBoundingClientRect(),b=el.querySelector('svg').getBoundingClientRect(),g=el.parentElement.getBoundingClientRect(),d=el.closest('.sidebar-dock-popover,.timer-dock').getBoundingClientRect();const inside=[...el.parentElement.children].every(c=>{const r=c.getBoundingClientRect();return r.left>=d.left-1&&r.right<=d.right+1&&r.top>=d.top-1&&r.bottom<=d.bottom+1;});return {centerX:Math.abs(a.x+a.width/2-b.x-b.width/2),centerY:Math.abs(a.y+a.height/2-b.y-b.height/2),inside,action:a.toJSON(),group:g.toJSON(),dock:d.toJSON()};}""")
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
    assert_dock_action_geometry()
    dock.locator('.dock-toggle').click()
    expect(state_action).to_have_count(0)
    dock.locator('.dock-toggle').click()
    finish_and_restart()
    page.set_viewport_size({'width':393,'height':852})
    page.set_viewport_size({'width':852,'height':393})
    expect(page.locator('#app')).to_have_class(re.compile('side-compact'))
    expect(page.locator('.sidebar-timer-slot .timer-dock')).to_have_attribute('data-task-id','5513')
    expect(dock.locator('.dock-close')).to_have_count(0)
    expect(state_action).to_have_count(0)
    dock.locator('.dock-toggle').click()
    expect(dock.locator('.sidebar-dock-popover')).to_be_visible()
    expect(dock.locator('.dock-toggle')).to_have_attribute('aria-expanded','true')
    expect(dock.locator('.sidebar-dock-popover .dock-state-action')).to_be_visible()
    finish_and_restart()
    dock.locator('.dock-toggle').click()
    expect(dock.locator('.sidebar-dock-popover')).to_have_count(0)
    expect(dock.locator('.dock-mini-title')).to_be_visible()
    expect(dock.locator('[data-timer-control]')).to_be_visible()
    sidebar_toggle=page.locator('.sidebar-toggle')
    content_left=page.locator('.page-scroll').bounding_box()['x']
    sidebar_toggle.click()
    expect(sidebar_toggle).to_have_attribute('aria-expanded','true')
    expect(dock.locator('.dock-close')).to_have_count(0)
    expect(dock.locator('.dock-toggle')).to_have_attribute('aria-expanded','true')
    assert abs(page.locator('.page-scroll').bounding_box()['x']-content_left)<1
    page.mouse.click(840,48)
    expect(sidebar_toggle).to_have_attribute('aria-expanded','false')
    expect(state_action).to_have_count(0)
    page.set_viewport_size({'width':1200,'height':720})
    expect(page.locator('#app')).not_to_have_class(re.compile('side-compact'))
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
        if toggle.get_attribute('aria-expanded')=='true':toggle.click()
        expect(panel).to_be_hidden()
        expect(panel.locator('.filter-reset:visible')).to_have_count(0)
        first_row=page.locator('.content > :first-child')
        reset=first_row.get_by_role('button',name='Сбросить фильтры',exact=True)
        expect(reset).to_be_visible()
        reset.click()
    def check_header():
        # Exercise the shared header for each route, including those with Back.
        if toggle.get_attribute('aria-expanded')=='true':toggle.click()
        expect(panel).to_be_hidden()
        page.locator('.topbar h1').tap();expect(panel).to_be_visible()
        page.locator('.current-filter').tap();expect(panel).to_be_hidden()
        geometry = toggle.evaluate("el=>{const h=el.closest('.topbar'),a=h.getBoundingClientRect(),r=el.querySelector('svg').getBoundingClientRect(),s=h.querySelector('.current-filter').getBoundingClientRect(),b=el.getBoundingClientRect(),grid=getComputedStyle(el.parentElement),style=getComputedStyle(el);const hidden=el.hidden,layout={rows:grid.gridTemplateRows,columns:grid.gridTemplateColumns,position:style.position,display:style.display};let without;try{el.hidden=true;without=h.getBoundingClientRect().height;}finally{el.hidden=hidden;}const xError=Math.abs(a.left+a.width/2-r.left-r.width/2),yError=Math.abs(s.top+s.height/2-r.top-r.height/2),overlap=Math.max(0,s.right-b.left),heightDelta=Math.abs(a.height-without);return {ok:!hidden&&b.width>0&&b.height>0&&r.width>0&&r.height>0&&xError<=1&&yError<=1&&overlap<=1&&heightDelta<=.5&&a.height-(h.querySelector('.header-task-link')?.offsetWidth&&innerWidth<=1100?36:0)<=68,xError,yError,overlap,heightDelta,headerHeight:a.height,heightWithoutToggle:without,header:a.toJSON(),arrow:r.toJSON(),summary:s.toJSON(),button:b.toJSON(),layout,viewport:innerWidth};}")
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
    feed_actions=page.locator('.content > .header-actions')
    expect(feed_actions.locator('.filter-reset + .header-create')).to_have_text('Новая задача')
    feed_actions.get_by_role('button',name='Новая задача',exact=True).click()
    expect(page.locator('.overlay').get_by_role('heading',name='Новая задача',exact=True)).to_be_visible()
    button('Отмена').click()
    check_header();open_filters();panel.get_by_role('button',name='Архив',exact=True).click()
    expect(page.locator('.current-filter')).to_contain_text('Архив')
    panel.get_by_role('button',name='Непрочитанные',exact=True).click()
    reset_panel();expect(page.locator('.current-filter')).to_have_text('Активные · Все')
    page.wait_for_function("()=>{const n=window.__taskyFixture.preferences().notifications;return n?.category==='active'&&Object.keys(n).length===1}")
    nav('Проекты');page.get_by_role('button',name=re.compile('Редизайн сайта')).click()
    check_header();open_filters();panel.get_by_role('button',name='Список',exact=True).click()
    expect(page.locator('.current-filter')).to_contain_text('Список')
    reset_panel();expect(page.locator('.current-filter')).to_have_text('Доска · Все этапы · Все статусы')
    expect(page.locator('.kanban-column')).to_have_count(3)
    expect(page.get_by_role('slider',name='Миникарта доски проекта')).to_be_visible()
    expect(page.locator('.kanban-mini-stage')).to_have_count(3)
    page.get_by_role('button',name='Новая задача в этапе «В работе»').click()
    form=page.locator('.overlay')
    form.get_by_label('Название',exact=True).fill('Новая задача без учтённого времени')
    form.get_by_role('button',name='Создать',exact=True).click()
    expect(page.locator('.task-topbar .task-name')).to_have_text('Новая задача без учтённого времени')
    expect(page.locator('.task-topbar').get_by_role('button',name='Старт',exact=True)).to_be_enabled()
    assert page.evaluate("window.__requests.filter(r=>r.operation==='moveTaskStage').some(r=>JSON.parse(r.body.text).stage_id===1205)")
    page.locator('.topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(page.locator('.kanban-column[data-stage-id="1205"]')).to_contain_text('Новая задача без учтённого времени')
    # Back is a separate action and must return to the project list.
    page.locator('.topbar').get_by_role('button',name='Назад',exact=True).click()
    expect(page.locator('.topbar h1')).to_have_text('Проекты')
    nav('Настройки');page.get_by_text('Рабочие пространства',exact=True).click()
    expect(page.locator('.topbar .filter-toggle')).to_be_hidden()
    page.get_by_role('button',name='Фильтры сотрудников',exact=True).click()
    expect(page.get_by_label('Поиск сотрудников',exact=True)).to_be_visible()
    for menu,title in [('Отчёты','Отчёты')]:
        nav('Настройки');page.locator('.content .menu-item').filter(has_text=menu).click()
        expect(page.locator('.topbar h1')).to_have_text(title)
        panel.wait_for(state='attached');check_header()
    assert not errors,errors
    browser.close()
    print('Adaptive navigation, touch refresh, auto paging and timer dock smoke passed.')
