"""CI-only mobile UI checks with a mock native bridge and no real Tasky calls."""
import json
import os
import pathlib
import re
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = pathlib.Path(__file__).resolve().parents[1]
assets = ROOT / 'app/src/main/assets'
shots = pathlib.Path(os.getenv('SCREENSHOT_DIR', ROOT / 'previews'))
shots.mkdir(parents=True, exist_ok=True)

with sync_playwright() as pw:
    chromium = os.environ.get('CHROMIUM_PATH') or (
        '/usr/bin/chromium'
        if not os.environ.get('CI') and pathlib.Path('/usr/bin/chromium').exists()
        else None
    )
    browser = pw.chromium.launch(executable_path=chromium, args=['--no-sandbox'])
    # Persistent avatar cache on an isolated origin. Do not rely on the bridge's own RAM cache.
    probe=browser.new_page()
    probe.route('https://avatars.test/**',lambda route:route.fulfill(content_type='text/html',body='<body></body>'))
    def check_photo(owner,photo,online):
        probe.goto('https://avatars.test/index.html')
        probe.add_script_tag(content=(assets/'avatars.js').read_text())
        probe.evaluate('''([owner,photo,online])=>{
            window.calls=0;
            const canvas=document.createElement('canvas');
            canvas.width=canvas.height=2;
            canvas.getContext('2d').fillRect(0,0,2,2);
            TaskyAvatars.configure({
                scope:()=>[owner,1,2],getUser:()=>({name:'Анна',photo}),
                native:async()=>{window.calls++;if(!online)throw Error('offline');return {data_url:canvas.toDataURL()}}
            });
            document.body.append(TaskyAvatars.avatar(17));
        }''',[owner,photo,online])
    check_photo('one','v1',True)
    expect(probe.locator('img')).to_have_attribute('data-avatar-ready','true')
    probe.wait_for_function('''()=>new Promise(resolve=>{
        const open=indexedDB.open('mwTasky-avatars');
        open.onsuccess=()=>{
            const db=open.result,req=db.transaction('photos').objectStore('photos').count();
            req.onsuccess=()=>{db.close();resolve(req.result===1)};
        };
    })''')
    check_photo('one','v1',False)
    expect(probe.locator('img')).to_have_attribute('data-avatar-ready','true')
    assert probe.evaluate('calls')==0
    check_photo('one','v2',False)
    probe.wait_for_function('()=>calls===1')
    expect(probe.locator('img')).to_have_attribute('data-avatar-ready','true')
    check_photo('two','v1',False)
    probe.wait_for_function('()=>calls===1')
    expect(probe.locator('.avatar-media')).to_have_attribute('data-avatar-state','fallback')
    expect(probe.locator('img')).to_have_count(0)
    probe.evaluate("TaskyAvatars.forgetProfile('one')")
    check_photo('one','v1',False)
    probe.wait_for_function('()=>calls===1')
    expect(probe.locator('img')).to_have_count(0)
    probe.close()

    page = browser.new_page(
        viewport={'width': 393, 'height': 852},
        device_scale_factor=1,
        is_mobile=True,
        has_touch=True,
        timezone_id='Europe/Moscow',
        locale='ru-RU',
        color_scheme='light',
    )
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    html = (assets / 'index.html').read_text()
    html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', '', html)
    html = re.sub(r'<script defer[^>]*></script>', '', html)
    html = html.replace(
        '<link rel="stylesheet" href="style.css">',
        '<style>' + (assets / 'style.css').read_text() + '</style>',
    )
    html = html.replace('<link rel="stylesheet" href="desktop.css">', '')
    page.set_content(html)
    page.evaluate('window.__fixtureDisableAutoRefresh=true;window.__fixtureManualPagination=true')
    for path in [assets / 'spec.js', assets / 'project-icons.js', assets / 'api.js', ROOT / 'tests/mock-bridge.js', assets / 'avatars.js', assets / 'reports.js', assets / 'ui-state.js', assets / 'app.js']:
        page.add_script_tag(content=path.read_text())

    def ensure_filters():
        toggle=page.locator('.filter-toggle')
        if toggle.is_visible() and toggle.get_attribute('aria-expanded')=='false':
            toggle.click()
            page.locator('.filter-panel').wait_for()
    def button(name):
        if name in ('Только мои','Фильтры','В работе','Список','Доска','Статусы','Период показа завершённых задач','Найти','Вернуться к списку'):
            ensure_filters()
        return page.get_by_role('button', name=name, exact=True)

    def heading(name):
        return page.get_by_role('heading', name=name, exact=True)

    def task_title(title):
        return page.locator('.content').get_by_text(title, exact=True)

    def snapshot(name):
        page.evaluate("document.getElementById('toast').classList.remove('visible')")
        page.screenshot(path=str(shots / (name + '.png')), animations='disabled')

    def wait_req(operation):
        page.wait_for_function(
            'op => window.__requests.some(request => request.operation === op)',
            arg=operation,
        )

    def last_req(operation):
        return page.evaluate(
            'op => window.__requests.filter(request => request.operation === op).at(-1)',
            operation,
        )

    def request_query(operation):
        request = last_req(operation)
        assert request is not None, operation
        return parse_qs(urlsplit(request['url']).query)

    def request_body(operation):
        return json.loads(last_req(operation)['body']['text'])

    def nav(name):
        page.get_by_role('navigation', name='Разделы').get_by_role('button', name=name, exact=True).click()

    def avatar_loaded(container, user_id):
        image = container.locator(f'.avatar-media[data-user-id="{user_id}"] img').first
        image.wait_for(state='visible')
        expect(image).to_have_attribute('data-avatar-ready', 'true')
        assert image.evaluate('image => image.complete && image.naturalWidth > 0')
        assert image.get_attribute('src').startswith('data:image/'), image.get_attribute('src')

    def assert_no_horizontal_overflow():
        dimensions = page.evaluate('''() => ({
            viewport: document.documentElement.clientWidth,
            body: document.body.scrollWidth,
            document: document.documentElement.scrollWidth
        })''')
        assert max(dimensions['body'], dimensions['document']) <= dimensions['viewport'] + 1, dimensions

    # Authentication, the first task page, and responsive list screenshots.
    page.get_by_label('API-ключ', exact=True).fill('bad-token')
    button('Подключиться').click()
    page.get_by_text('Некорректный API-ключ', exact=True).wait_for()
    page.get_by_label('API-ключ', exact=True).fill('fixture-token')
    # Hold two activity requests and place later loaded rows below the viewport.
    # The old viewport-only single worker could not satisfy this condition.
    page.evaluate("""() => {const style=document.createElement('style');style.id='activity-ci-layout';style.textContent='.task-row { min-height: 1100px !important; }';document.head.append(style);window.__taskyFixture.holdNext('getTaskFeed');window.__taskyFixture.holdNext('getTaskFeed');}""")
    button('Подключиться').click()
    try:
        heading('Задачи').wait_for()
        task_title('Подготовить договор для клиента').wait_for()
    except Exception:
        print('Ошибки страницы:', errors, flush=True)
        page.screenshot(path=str(shots / 'first-task-list-failure.png'), timeout=5000)
        raise
    page.wait_for_function("window.__taskyFixture.heldResponses().filter(r=>r.operation==='getTaskFeed').length>=2")
    assert page.locator('[data-task-activity]').evaluate_all('nodes=>nodes.some(n=>n.getBoundingClientRect().top>=innerHeight)')
    page.evaluate('window.__taskyFixture.releaseHeld()')
    page.wait_for_function("[...document.querySelectorAll('[data-task-activity]')].every(n=>!n.textContent.includes('загрузка'))")
    page.evaluate("document.getElementById('activity-ci-layout').remove();document.querySelector('.page-scroll').scrollTo(0,0)")
    activity=page.locator('.task-row[data-task-row-id="5513"] .task-last-activity')
    expect(activity).to_be_visible()
    page.wait_for_function("!document.querySelector('.task-row[data-task-row-id=\"5513\"] .task-last-activity')?.textContent.includes('загрузка')")
    assert activity.evaluate("n=>getComputedStyle(n).whiteSpace==='nowrap'&&getComputedStyle(n).textOverflow==='ellipsis'")
    assert request_query('listTasks')['resp_id[]'] == ['10']
    snapshot('task-filter-and-link')
    filter_rect=page.locator('.filter-toggle').bounding_box()
    link_rect=page.locator('.header-task-link input').bounding_box()
    ai_rect=page.locator('.topbar .ai-toggle').bounding_box()
    assert filter_rect and link_rect and ai_rect
    head=page.locator('.topbar').bounding_box()
    assert abs(ai_rect['y']+ai_rect['height']/2-head['y']-head['height']/2)<=1
    assert link_rect['y']+link_rect['height']<=filter_rect['y']+1
    assert abs(link_rect['y']+link_rect['height']/2-ai_rect['y']-ai_rect['height']/2)<=1
    expect(button('Только мои')).to_have_attribute('aria-pressed', 'true')
    avatar_loaded(page.locator('.tasks-list'), 10)
    assert_no_horizontal_overflow()
    snapshot('tasks')
    badge=page.locator('.task-row[data-task-row-id="5513"] .task-project').first
    def verify_project_strip(row):
        expect(row.locator('.task-stage').first).to_be_visible()
        result=row.locator('.row-projects').evaluate('''strip=>{
            const area=strip.closest('.tasks-list');
            const probe=document.createElement('div');
            probe.className='task-row arranged-task';
            probe.style.cssText='position:absolute;visibility:hidden;display:block;max-width:100%;pointer-events:none';
            const run=document.createElement('div');
            run.className='layout-run';
            const copy=strip.cloneNode(false);
            const head=strip.querySelector('.project-strip-part').cloneNode(false);
            const tail=head.cloneNode(false);
            const first=strip.querySelector('.task-project').cloneNode(true);
            first.querySelector('.badge-name').textContent='Сайт';
            first.querySelector('.task-stage span').textContent='План';
            const last=first.cloneNode(true);
            const words=last.querySelectorAll('.badge-name,.task-stage span');
            for(const word of words)word.textContent='Разработка личного кабинета '.repeat(5);
            copy.append(head);head.append(first,tail);tail.append(last);
            run.append(copy);probe.append(run);area.append(probe);
            try {
                run.style.width='240px';
                const before=first.offsetWidth;
                tail.style.display='none';
                const natural=first.offsetWidth;
                tail.style.removeProperty('display');
                return {before,natural,last:last.offsetWidth,fit:copy.scrollWidth<=copy.clientWidth+1,
                    single:first.offsetHeight===last.offsetHeight&&first.offsetTop===last.offsetTop,
                    clipped:[...words].every(w=>getComputedStyle(w).whiteSpace==='nowrap'&&
                        getComputedStyle(w).textOverflow==='ellipsis'&&w.scrollWidth>w.clientWidth)};
            } finally {probe.remove();}
        }''')
        assert result['before']==result['natural'] and result['last']>0 and result['fit'] and result['single'] and result['clipped'],result
    verify_project_strip(page.locator('.content .tasks-list [data-task-row-id="5513"]').first)
    expect(badge).to_have_attribute('data-badge-color','#2563eb')
    expect(badge.locator('.project-icon')).to_have_count(0)
    assert page.evaluate('window.TaskyProjectIcons.render(43,"#16a34a") === null')
    assert page.evaluate('window.TaskyProjectIcons.render(-1,"#16a34a") === null')
    assert page.evaluate('window.createTaskyProjectIconRenderer({41:{viewBox:[0,0,24,24],paths:[{d:"<script>"}]}}).render(41,"#2563eb") === null')
    assert page.evaluate('window.createTaskyProjectIconRenderer().render(41,"#2563eb") === null')
    expect(page.locator('.task-row[data-task-row-id="5513"] .color-dot circle').first).to_have_attribute('fill', '#d97706')
    def open_in_browser(expected_url):
        page.evaluate('window.__lastOpenedWeb=null')
        page.locator('.overlay').get_by_role('button',name='Открыть в браузере',exact=True).click()
        expect(page.locator('.overlay')).to_have_count(0)
        assert page.evaluate('window.__lastOpenedWeb')==expected_url
    button('Действия с задачей #5513').click()
    open_in_browser('https://d2118.tasky.online/tasks/5513')
    task_title('Подготовить договор для клиента').wait_for()
    button('Действия с задачей #5513').click()
    button('Копировать ссылку').click()
    page.wait_for_function("window.__lastCopiedText === 'https://d2118.tasky.online/tasks/5513'")
    button('Закрыть').click()
    page.set_viewport_size({'width': 320, 'height': 720})
    assert_no_horizontal_overflow()
    snapshot('tasks-narrow-320')
    page.set_viewport_size({'width': 393, 'height': 852})
    page.emulate_media(color_scheme='dark')
    assert_no_horizontal_overflow()
    snapshot('tasks-dark')
    page.emulate_media(color_scheme='light')

    # Matching a later page must not advance or replace the visible list.
    lookup=page.locator('.header-task-link input')
    expect(page.locator('.tasks-list [data-task-row-id="5516"]')).to_have_count(0)
    lookup.fill('план релиза')
    expect(page.locator('.filter-lookup [data-result="tasks:5516"]')).to_be_visible()
    expect(page.locator('.tasks-list [data-task-row-id="5516"]')).to_have_count(0)
    lookup.press('Escape')
    lookup.fill('')
    lookup.blur()
    button('Показать ещё').click()
    task_title('Составить план релиза').wait_for()
    assert request_query('listTasks')['cursor'] == ['page2']

    # Start/pause in a loaded list keeps its DOM, cursor pages and scroll.
    dock = page.locator('.timer-dock')
    row_timer = page.locator('.task-row-timer[data-task-timer-id="5513"]')
    expect(row_timer.locator('.task-time')).to_have_text('01:00:00')
    expect(dock).to_have_attribute('data-timer-status','paused')
    list_request_count = page.evaluate("window.__requests.filter(r => r.operation === 'listTasks').length")
    page.evaluate("window.__taskListNode = document.querySelector('.tasks-list')")
    start_button = button('Запустить таймер задачи #5513')
    start_button.scroll_into_view_if_needed()
    scroll_before = page.locator('.page-scroll').evaluate('el=>el.scrollTop')
    # Two immediate taps must cause only one mutation while the bridge is busy.
    start_button.evaluate('(button) => { button.click(); button.click(); }')
    expect(button('Приостановить таймер задачи #5513')).to_be_enabled()
    expect(dock).to_have_attribute('data-timer-status', 'running')
    expect(dock).to_have_attribute('data-task-id', '5513')
    assert page.evaluate("window.__requests.filter(r => r.operation === 'taskTimer' && JSON.parse(r.body.text).action === 'start').length") == 1
    assert page.evaluate("window.__requests.filter(r => r.operation === 'listTasks').length") == list_request_count
    assert page.evaluate("document.querySelector('.tasks-list') === window.__taskListNode")
    assert abs(page.locator('.page-scroll').evaluate('el=>el.scrollTop') - scroll_before) <= 2
    expect(task_title('Составить план релиза')).to_have_count(1)
    page.wait_for_function('window.__taskyFixture.history() === 5513')
    assert_no_horizontal_overflow()
    snapshot('tasks-timer-running')
    page.set_viewport_size({'width': 320, 'height': 720})
    assert_no_horizontal_overflow()
    layout = page.evaluate('''() => ({
        dock: document.querySelector('.timer-dock').getBoundingClientRect().toJSON(),
        nav: document.querySelector('.bottom-nav').getBoundingClientRect().toJSON()
    })''')
    assert abs(layout['dock']['bottom']-layout['nav']['top'])<1, layout
    snapshot('timer-dock-narrow-320')
    page.emulate_media(color_scheme='dark')
    snapshot('timer-dock-dark')
    page.emulate_media(color_scheme='light')
    page.set_viewport_size({'width': 393, 'height': 852})

    # The server's total_time includes the running interval exactly once.
    page.evaluate('window.__taskyFixture.elapse(90)')
    page.wait_for_timeout(1300)  # Deliberately pass the 1200 ms resume-event debounce.
    page.evaluate('window.taskyResume()')
    page.wait_for_function("(() => { const t=document.querySelector('.timer-dock-time')?.textContent.split(':').map(Number); return t?.length===3 && t[0]*3600+t[1]*60+t[2]>=3690; })()")
    counter_error = page.evaluate('''() => {
        const parts=document.querySelector('.timer-dock-time').textContent.split(':').map(Number);
        const task=window.__taskyFixture.task(5513);
        return Math.abs(parts[0]*3600+parts[1]*60+parts[2]-task.work_time-Math.max(0,Math.floor(Date.now()/1000)-task.start_stamp));
    }''')
    assert counter_error <= 2, counter_error
    snapshot('tasks-timer-elapsed')

    nav('Проекты')
    known_icon=page.locator('.projects-list .project-card .project-icon[data-project-icon="41"]').first
    expect(known_icon).to_be_visible()
    expect(known_icon).to_have_attribute('data-icon-source','catalogue')
    expect(known_icon.locator('path').first).to_have_attribute('fill','#2563eb')
    expect(dock).to_have_attribute('data-task-id', '5513')
    nav('Настройки')
    expect(page.locator('.settings-identity')).to_be_visible()
    expect(dock).to_be_visible()
    expect(dock).to_have_attribute('data-task-id', '5513')
    expect(dock).to_have_attribute('data-timer-status', 'running')
    page.get_by_text('Рабочие пространства', exact=True).click()
    expect(dock).to_have_attribute('data-task-id', '5513')
    nav('Задачи')
    task_title('Согласовать макеты главной страницы').click()
    heading('Согласовать макеты главной страницы').wait_for()
    expect(dock).to_have_attribute('data-task-id', '5513')
    snapshot('other-task-with-timer-dock')
    button('Открыть задачу таймера #5513').click()
    heading('Подготовить договор для клиента').wait_for()
    expect(dock).to_have_count(0)
    page.get_by_role('button', name=re.compile('^Комментарии')).click()
    expect(dock).to_have_count(0)
    nav('Задачи')
    button('Приостановить таймер задачи #5513').click()
    expect(button('Запустить таймер задачи #5513')).to_be_enabled()
    expect(dock).to_have_attribute('data-timer-status', 'paused')
    assert request_body('taskTimer') == {'action':'pause'}
    page.wait_for_function('window.__taskyFixture.history() === 5513')
    frozen_time = dock.locator('.timer-dock-time').inner_text()
    page.wait_for_timeout(1100)  # One display tick must not grow a paused timer.
    expect(dock.locator('.timer-dock-time')).to_have_text(frozen_time)
    snapshot('timer-dock-last-task')
    button('Свернуть таймер').click()
    expect(dock).to_have_class(re.compile('collapsed'))
    expect(dock.locator('.dock-mini-title')).not_to_have_text('')
    assert dock.locator('.timer-dock-time').evaluate("el => { const c=getComputedStyle(el); const probe=document.createElement('span');probe.style.color='var(--muted)';el.append(probe);const ok=c.color===getComputedStyle(probe).color;probe.remove();return ok; }")
    page.wait_for_function("()=>window.__taskyFixture.preferences().timerDockMode==='collapsed'")
    assert dock.evaluate('''dock=>{
        const box=dock.getBoundingClientRect(),nav=document.querySelector('.bottom-nav').getBoundingClientRect();
        const play=dock.querySelector('[data-timer-control]').getBoundingClientRect();
        return Math.abs(box.bottom-nav.top)<1 && box.height<=33 && play.width===play.height &&
            [...dock.children].every(el=>{const r=el.getBoundingClientRect();return r.top>=box.top-1&&r.bottom<=box.bottom+1;});
    }''')
    snapshot('timer-dock-collapsed')
    button('Развернуть таймер').click()
    page.wait_for_function("()=>window.__taskyFixture.preferences().timerDockMode==='expanded'")

    # A preset preserves the explicitly selected personal scope. The review
    # fixture belongs to another employee, so it appears only after opting out.
    ensure_filters()
    page.get_by_label('Вид задач', exact=True).select_option('review')
    page.get_by_text('По выбранным условиям задач нет', exact=True).wait_for()
    expect(button('Только мои')).to_have_attribute('aria-pressed', 'true')
    query = request_query('listTasks')
    assert query['state[]'] == ['review'] and query['resp_id[]'] == ['10'], query
    button('Только мои').click()
    task_title('Проверить интеграцию API').wait_for()
    expect(button('Только мои')).to_have_attribute('aria-pressed', 'false')
    query = request_query('listTasks')
    assert query['state[]'] == ['review'] and 'resp_id[]' not in query, query

    for preset, title in [
        ('done', 'Передать материалы клиенту'),
        ('deferred', 'Вернуться к плану следующего месяца'),
    ]:
        ensure_filters()
        page.get_by_label('Вид задач', exact=True).select_option(preset)
        task_title(title).wait_for()
        expect(button('Только мои')).to_have_attribute('aria-pressed', 'false')
        query = request_query('listTasks')
        assert query['state[]'] == [preset], query
        assert 'resp_id[]' not in query and 'cursor' not in query and 'complete_to' not in query, query

    ensure_filters()

    page.get_by_label('Вид задач', exact=True).select_option('overdue')
    task_title('Согласовать доступы к рабочему пространству').wait_for()
    expect(button('Только мои')).to_have_attribute('aria-pressed', 'false')
    query = request_query('listTasks')
    assert query['state[]'] == ['open'] and query['sort[complete_at]'] == ['asc'], query
    assert 'resp_id[]' not in query, query
    assert re.fullmatch(r'\d{4}-\d{2}-\d{2} \d{2}:\d{2}', query['complete_to'][0]), query
    expect(task_title('Передать материалы клиенту')).to_have_count(0)
    expect(task_title('Вернуться к плану следующего месяца')).to_have_count(0)

    # The project selector must read the second directory page. Applying a
    # project filter must keep "Only mine" until the user explicitly changes it.
    ensure_filters()
    page.get_by_label('Вид задач', exact=True).select_option('mine_active')
    task_title('Подготовить договор для клиента').wait_for()
    button('Фильтры').click()
    heading('Фильтры задач').wait_for()
    project = page.get_by_role('checkbox', name='Внутренние задачи', exact=True)
    expect(project).to_be_visible()
    assert request_query('listProjects')['cursor'] == ['projects-page2']
    project.check()
    button('Применить').click()
    page.locator('.overlay').wait_for(state='detached')
    page.get_by_text('По выбранным условиям задач нет', exact=True).wait_for()
    expect(button('Только мои')).to_have_attribute('aria-pressed', 'true')
    query = request_query('listTasks')
    assert query['projects[]'] == ['303'] and query['resp_id[]'] == ['10'], query
    button('Только мои').click()
    task_title('Согласовать доступы к рабочему пространству').wait_for()
    query = request_query('listTasks')
    assert query['projects[]'] == ['303'] and 'resp_id[]' not in query, query
    ensure_filters()
    page.get_by_label('Вид задач', exact=True).select_option('mine_active')
    task_title('Подготовить договор для клиента').wait_for()

    # Departments are expanded into API author/assignee filters, never sent as unknown API parameters.
    ensure_filters()
    page.get_by_label('Вид задач', exact=True).select_option('all')
    button('Фильтры').click()
    heading('Фильтры задач').wait_for()
    for group in ('Ответственные и отделы','Авторы и отделы'):
        page.locator('.filter-group > summary').filter(has_text=group).click()
    def filter_field(name):
        return page.locator('.overlay .field').filter(has=page.get_by_text(name,exact=True))
    filter_field('Ответственные').get_by_role('checkbox',name='Иван Петров',exact=True).check()
    filter_field('Отделы ответственных').get_by_role('checkbox',name='Дизайн',exact=True).check()
    filter_field('Отделы авторов').get_by_role('checkbox',name='Дизайн',exact=True).check()
    button('Применить').click()
    page.locator('.overlay').wait_for(state='detached')
    page.wait_for_function("window.__requests.some(r=>r.operation==='listTasks'&&new URL(r.url).searchParams.getAll('created_by[]').includes('17')&&new URL(r.url).searchParams.getAll('resp_id[]').includes('10'))")
    task_title('Подготовить договор для клиента').wait_for()
    query=request_query('listTasks')
    assert 'resp_group_ids' not in query and 'author_group_ids' not in query,query
    ensure_filters()
    page.get_by_label('Вид задач', exact=True).select_option('mine_active')
    task_title('Подготовить договор для клиента').wait_for()

    # A full editor must send only changed fields, including when existing API
    # date values contain seconds and the native datetime control uses minutes.
    task_title('Подготовить договор для клиента').click()
    heading('Подготовить договор для клиента').wait_for()
    avatar_loaded(page.locator('.task-description .description-meta'), 10)
    expect(page.locator('.task-description + .task-facts .task-project-section').get_by_role('button',name='Добавить проект')).to_be_visible()
    button('Действия с задачей #5513').click()
    page.evaluate('window.__lastCopiedText = null')
    button('Копировать ссылку').click()
    page.wait_for_function("window.__lastCopiedText === 'https://d2118.tasky.online/tasks/5513'")
    button('Закрыть').click()
    def check_task_facts(screen):
        facts=screen.locator('.task-fact-grid')
        expect(facts).to_be_visible()
        geometry=facts.evaluate('''grid=>{
            const [author,created]=[...grid.children].map(node=>node.getBoundingClientRect());
            const width=grid.closest('.task-details-pane').clientWidth;
            return {width,inline:Math.abs(author.top-created.top)<1,
                fits:grid.scrollWidth<=grid.clientWidth+1,rows:[author.height,created.height]};
        }''')
        assert geometry['fits'],geometry
        if geometry['width']>=530:
            assert geometry['inline'],geometry
        elif geometry['width']<510:
            assert not geometry['inline'],geometry
    def check_editor_fill(editor,frosted=False):
        result=editor.evaluate('''el=>{
            const style=getComputedStyle(el);
            const color=style.backgroundColor;
            const alpha=color.startsWith('rgba(')?parseFloat(color.split(',').pop()):1;
            return {paper:style.getPropertyValue("--editor-paper").trim(),alpha,blur:style.backdropFilter,supported:CSS.supports('backdrop-filter','blur(1px)')};
        }''')
        assert result['alpha']>=0.94,result
        channels=[int(result['paper'][i:i+2],16) for i in (1,3,5)]
        assert all(29<=v<=67 for v in channels) or all(214<=v<=249 for v in channels),result
        if frosted and result['supported']:
            assert result['blur']=='blur(6px)',result
    check_task_facts(page)
    priority=page.locator('.task-custom-fields .enum-pill').filter(has_text='Высокий')
    expect(priority).to_have_attribute('data-badge-color','#2563eb')
    expect(page.locator('.task-project-section .project-icon')).to_have_count(0)
    expect(page.locator('.task-facts > h2')).to_have_count(0)
    check_editor_fill(page.locator('.task-description .rich-editor'))
    description_markdown = page.locator('.task-description .markdown')
    expect(description_markdown.locator('strong').filter(has_text='юристами')).to_be_visible()
    expect(page.get_by_label('Описание задачи',exact=True)).to_be_editable()
    expect(description_markdown.locator('pre code')).to_have_text('if ready:\n    do_work()\n\treturn 1')
    assert description_markdown.locator('pre').evaluate("el=>getComputedStyle(el).fontFamily.includes('monospace')")
    expect(description_markdown.locator('li').filter(has_text='Проверить сроки')).to_be_visible()
    expect(description_markdown.locator('[data-attachment-id="9033"]:visible')).to_have_count(1)
    expect(page.locator('.attachment-registry').get_by_role('button',name='Скачать скриншот.png',exact=True)).to_be_visible()
    inline_description = button('Просмотр Макет в описании')
    inline_description.scroll_into_view_if_needed()
    expect(inline_description.locator('img')).to_be_visible()
    expect(inline_description.locator('img')).to_have_attribute('src', re.compile(r'^data:image/'))
    assert page.evaluate("window.__nativeRequests.some(r=>r.command==='previewImage'&&r.thumbnail&&r.file_id===9033)")
    snapshot('description-inline-image')
    # Pinch directly on the inline image. It must not open the modal as a side effect.
    inline_zoom = inline_description.locator('.inline-preview-zoom')
    inline_zoom.wait_for(state='visible')
    inline_zoom.evaluate('''el => {
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      function emit(type,id,dx){el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'touch',pointerId:id,clientX:x+dx,clientY:y}));}
      emit('pointerdown',31,-30);emit('pointerdown',32,30);emit('pointermove',31,-60);emit('pointermove',32,60);emit('pointerup',32,60);emit('pointerup',31,-60);
      el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
    }''')
    expect(inline_zoom).to_have_class(re.compile(r'zoomed'))
    expect(page.locator('.image-viewer')).to_have_count(0)
    snapshot('description-inline-pinch')
    button('Сбросить масштаб превью Макет в описании').click()
    expect(inline_zoom).not_to_have_class(re.compile(r'zoomed'))
    mention = description_markdown.locator('.user-mention').filter(has_text='Анна Смирнова')
    mention.scroll_into_view_if_needed()
    avatar_loaded(mention, 17)
    author = page.locator('.detail-row').filter(has_text='Постановщик')
    author.scroll_into_view_if_needed()
    avatar_loaded(author, 17)
    coworkers = page.locator('.detail-row').filter(has_text='Участники')
    coworkers.scroll_into_view_if_needed()
    avatar_loaded(coworkers, 17)
    page.evaluate('document.querySelector(".page-scroll").scrollTo(0,0)')
    snapshot('task')
    expect(button('Изменить')).to_have_count(0)
    button('Изменить ответственного').click()
    responsible_picker = page.locator('.user-select').first
    expect(page.locator('.overlay')).to_have_count(0)
    avatar_loaded(responsible_picker.locator('.user-options'), 10)
    button('Готово').click()
    page.locator('.overlay').wait_for(state='detached')
    prior_writes=page.evaluate("window.__requests.filter(r=>r.operation==='updateTask').length")
    # Simulate a different client changing the very same field after editing began.
    page.locator('.task-inline-title').fill('Мой черновик')
    page.evaluate("window.__taskyFixture.remoteEditTask(5513,{title:'Изменение другого пользователя'})")
    page.locator('.task-inline-title').press('Enter')
    expect(page.locator('.overlay').get_by_role('heading',name='Конфликт изменений',exact=True)).to_be_visible()
    expect(page.locator('.overlay')).to_contain_text('Изменение другого пользователя')
    expect(page.locator('.overlay')).to_contain_text('Мой черновик')
    assert page.evaluate("window.__requests.filter(r=>r.operation==='updateTask').length")==prior_writes
    button('Продолжить редактирование').click()
    expect(page.locator('.task-inline-title')).to_have_text('Мой черновик')
    page.locator('.description-actions').get_by_role('button',name='Сохранить',exact=True).click()
    button('Отменить мои изменения').click()
    expect(page.locator('.task-inline-title')).to_have_text('Изменение другого пользователя')
    expect(page.locator('.description-actions')).to_be_hidden()
    assert page.evaluate("window.__requests.filter(r=>r.operation==='updateTask').length")==prior_writes
    page.locator('.task-inline-title').fill('Обновлённый договор')
    assert page.evaluate("window.__requests.filter(r=>r.operation==='updateTask').length")==prior_writes
    page.locator('.task-inline-title').press('Enter')
    page.wait_for_function("n=>window.__requests.filter(r=>r.operation==='updateTask').length===n+1",arg=prior_writes)
    expect(page.locator('.description-actions')).to_be_hidden()
    assert request_body('updateTask') == {'title':'Обновлённый договор'}
    for stage, name in [('1205','В работе'),('1204','План')]:
        writes = page.evaluate("window.__requests.filter(r=>r.operation==='changeTaskProjects').length")
        button('Изменить этап Редизайн сайта').click()
        page.locator(f'.project-choice[data-choice="{stage}"]').click()
        expect(page.locator('.project-choices')).to_have_count(0)
        expect(button('Изменить этап Редизайн сайта')).to_contain_text(name)
        assert page.evaluate("window.__requests.filter(r=>r.operation==='changeTaskProjects').length") == writes + 1
        assert request_body('changeTaskProjects') == {'add':[{'project_id':301,'stage_id':int(stage)}]}
    expect(page.locator('.task-inline-title')).to_have_text('Обновлённый договор')

    # Tasky accepts calendar values without a timezone. A non-UTC browser
    # context catches accidental conversion of the chosen 18:45 into UTC.
    button('Изменить срок выполнения').click()
    deadline = page.get_by_label('Срок выполнения', exact=True)
    expect(deadline).to_have_count(1)
    expect(deadline).to_have_attribute('type', 'datetime-local')
    deadline.fill('2031-07-18T18:45')
    deadline.press('Enter')
    page.wait_for_function("window.__requests.filter(r=>r.operation==='updateTask').at(-1)?.body?.text?.includes('2031-07-18 18:45')")
    expect(page.locator('.description-actions')).to_be_hidden()
    assert request_body('updateTask') == {'complete_at': '2031-07-18 18:45'}, last_req('updateTask')
    page.get_by_text('18.07.2031 18:45', exact=True).wait_for()

    expect(button('Старт').locator('svg')).to_be_visible()
    expect(button('Старт')).to_have_text('')
    button('Старт').click()
    button('Пауза').wait_for()
    button('Пауза').click()
    button('Старт').wait_for()
    assert request_body('taskTimer') == {'action': 'pause'}

    # New installations include events. Opt out before the comments-only checks.
    page.locator('.task-topbar > .task-more-control').click()
    initial_events=page.get_by_role('checkbox',name='События',exact=True)
    expect(initial_events).to_be_checked()
    initial_events.uncheck()
    page.keyboard.press('Escape')
    expect(page.locator('.overlay')).to_have_count(0)
    page.evaluate('''window.__fixtureExtraNotifications=[{
        id:'thread-notice',task_id:5513,readed:0,type:'task_comment_created',
        date:'2026-12-01 09:00:00',data:{comment_id:'66f1c0a2b3e4d5f6a7b8c9d0'}
    },{id:'other-task-notice',task_id:5516,readed:0,type:'task_comment_created',date:'2026-12-01 09:00:00'},
       {id:'server-read',task_id:5513,readed:1,type:'task_comment_created',date:'2026-12-01 09:00:00'}]''')
    assert not page.evaluate("window.__taskyFixture.readIds().includes('thread-notice')")
    # Comments retain Markdown and two multipart attachments; task files retain
    # the native download flow.
    page.get_by_role('button', name=re.compile('^Комментарии')).click()
    editor = page.get_by_label('Комментарий', exact=True)
    expect(editor).to_be_visible()
    check_editor_fill(editor)
    comment_list = page.locator('.comment-list')
    comment_list.get_by_text('Согласовала первый вариант.', exact=False).wait_for()
    avatar_loaded(comment_list, 17)
    reaction=comment_list.locator('.reaction-users').filter(has_text='👍 1').first
    expect(reaction).to_be_visible()
    expect(reaction.locator('[data-user-id="10"]')).to_have_count(1)
    new_line = page.locator('.thread-new-divider')
    expect(new_line).to_have_text('Новые')
    page.wait_for_function("()=>window.__taskyFixture.readIds().includes('thread-notice')")
    assert not {'other-task-notice','server-read'}.intersection(page.evaluate('window.__taskyFixture.readIds()'))
    page.evaluate('window.__fixtureExtraNotifications=[]')
    thread = page.locator('.task-thread-scroll')
    def check_comment_width():
        geometry=thread.evaluate("""thread=>{
            const outer=thread.closest('.page-scroll');
            const composer=thread.parentElement.querySelector('.comment-composer');
            const [page,list,form]=[outer,thread,composer].map(n=>n.getBoundingClientRect());
            const editor=composer.querySelector('.rich-editor').getBoundingClientRect();
            const send=composer.querySelector('.comment-send').getBoundingClientRect();
            return {edges:[list.left-page.left,list.right-page.right,form.left-page.left,form.right-page.right,
                    list.bottom-form.top],insets:[editor.left-form.left,form.right-send.right],
                    gutter:outer.offsetWidth-outer.clientWidth,scrollbar:getComputedStyle(thread).scrollbarWidth};
        }""")
        assert max(map(abs,geometry['edges']))<=1 and geometry['gutter']==0,geometry
        assert geometry['scrollbar']=='thin' and all(0<=x<=8 for x in geometry['insets']),geometry
        return geometry['insets']
    collapsed_insets=check_comment_width()
    latest = page.locator('#app > .scroll-jump.to-latest')
    thread.evaluate("""el=>{
        const pad=document.createElement('div')
        pad.id='thread-pad'
        pad.style.cssText='height:1200px;flex:none'
        el.prepend(pad)
        el.scrollTop=el.scrollHeight-el.clientHeight-240
    }""")
    expect(latest).to_be_visible()
    assert check_comment_width()==collapsed_insets
    expect(new_line).to_have_count(0)
    latest.click()
    expect(latest).to_be_hidden()
    assert thread.evaluate("el=>el.scrollHeight-el.clientHeight-el.scrollTop<=2")
    # Late media sizing should keep the last row visible only while following it.
    follow_result=thread.evaluate('''async pane=>{
        const list=pane.querySelector('.comment-list'),old=list.style.paddingBottom;
        const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        try{
            await frame();
            list.style.paddingBottom='47px';await frame();
            const gap=pane.scrollHeight-pane.clientHeight-pane.scrollTop;
            pane.scrollTop-=115;await frame();
            const top=pane.scrollTop;
            list.style.paddingBottom='93px';await frame();
            return {gap,top,after:pane.scrollTop,range:pane.scrollHeight-pane.clientHeight};
        }finally{list.style.paddingBottom=old;await frame();}
    }''')
    assert abs(follow_result['gap'])<=1 and abs(follow_result['after']-follow_result['top'])<2,follow_result
    thread.evaluate("el=>{el.querySelector('#thread-pad').remove();el.scrollTop=el.scrollHeight}")
    expect(comment_list.locator('.markdown a.md-link').filter(has_text='Инструкция')).to_have_attribute('href','https://example.test/guide_(new)')
    guide = comment_list.locator('.markdown a.md-link').filter(has_text='Инструкция')
    guide.evaluate("link=>link.scrollIntoView({block:'center'})")
    guide.click(button='right')
    page.locator('.link-copy-menu').get_by_role('button', name='Копировать ссылку', exact=True).click()
    page.wait_for_function("window.__lastCopiedText === 'https://example.test/guide_(new)'")
    expect(page.locator('.link-copy-menu')).to_have_count(0)
    expect(comment_list.locator('.markdown [data-attachment-id="9033"]')).to_have_count(1)
    inline_comment = comment_list.get_by_role('button', name='Просмотр Скриншот', exact=True)
    inline_comment.scroll_into_view_if_needed()
    expect(inline_comment.locator('img')).to_be_visible()
    snapshot('comments-inline-image')
    inline_comment.click()
    image_screen = page.locator('.image-screen')
    expect(image_screen).to_be_visible()
    expect(page.locator('.overlay')).to_have_count(0)
    assert image_screen.evaluate("""el => {
        const r=el.getBoundingClientRect();
        return r.top===0 && r.left===0 && r.width===innerWidth && r.height===innerHeight &&
            document.elementFromPoint(innerWidth/2,4).closest('.image-screen')===el &&
            document.elementFromPoint(innerWidth/2,innerHeight-4).closest('.image-screen')===el &&
            document.querySelector('#app').inert;
    }""")
    viewer = page.locator('.image-viewer')
    expect(viewer.locator('img')).to_be_visible()
    page.wait_for_function("document.querySelector('.image-viewer img')?.naturalWidth > 0")
    zoom = page.get_by_label('Масштаб изображения', exact=True)
    expect(zoom).to_have_value('100')
    # Exercise pointer geometry, two fingers, pan, cancellation, and slider sync.
    viewer.evaluate('''el => {
      const r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
      function emit(type,id,dx,dy){el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'touch',pointerId:id,clientX:x+dx,clientY:y+dy,button:0}));}
      emit('pointerdown',11,-30,0);emit('pointerdown',12,30,0);
      emit('pointermove',11,-60,0);emit('pointermove',12,60,0);
      emit('pointerup',12,60,0);emit('pointerup',11,-60,0);
    }''')
    expect(zoom).to_have_value('200')
    expect(page.locator('.zoom-percent')).to_have_text('200%')
    before = viewer.locator('img').evaluate('el => el.style.transform')
    viewer.evaluate('''el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      for(const [type,dx] of [['pointerdown',0],['pointermove',35],['pointercancel',35]])el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'touch',pointerId:13,clientX:x+dx,clientY:y}));}''')
    assert viewer.locator('img').evaluate('el=>el.style.transform') != before
    snapshot('image-viewer-pinch')
    # Converging fingers shrink the same scale back to the fitted image.
    viewer.evaluate('''el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      function emit(type,id,dx){el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'touch',pointerId:id,clientX:x+dx,clientY:y}));}
      emit('pointerdown',21,-60);emit('pointerdown',22,60);emit('pointermove',21,-30);emit('pointermove',22,30);emit('pointerup',22,30);emit('pointerup',21,-30);}''')
    expect(zoom).to_have_value('100')
    zoom.evaluate("el=>{el.value='250';el.dispatchEvent(new Event('input',{bubbles:true}));}")
    expect(page.locator('.zoom-percent')).to_have_text('250%')
    button('Сбросить масштаб').click()
    expect(zoom).to_have_value('100')
    snapshot('image-viewer')
    image_screen.get_by_role('button',name='Назад',exact=True).click()
    expect(image_screen).to_have_count(0)
    expect(inline_comment).to_be_focused()
    remote = button('Просмотр Изображение по ссылке')
    remote.scroll_into_view_if_needed()
    expect(remote.locator('img')).to_be_visible()
    assert page.evaluate("window.__nativeRequests.some(r=>r.command==='previewImage'&&r.thumbnail&&r.allowExternal&&r.url==='https://example.test/picture.png')")
    remote.click()
    expect(page.locator('.image-viewer img')).to_be_visible()
    page.keyboard.press('Escape')
    expect(image_screen).to_have_count(0)
    remote.click()
    expect(image_screen).to_be_visible()
    assert page.evaluate('window.taskyBack()') is True
    expect(image_screen).to_have_count(0)
    snapshot('comments')
    send = page.locator('.comment-composer').get_by_role('button', name='Отправить', exact=True)
    expect(editor).to_be_visible()
    expect(send.locator('svg')).to_be_visible()
    assert send.bounding_box()['x'] >= editor.bounding_box()['x'] + editor.bounding_box()['width']
    expect(button('Жирный')).to_be_hidden()
    editor.click()
    expect(button('Жирный')).to_be_visible()
    storage=editor.locator('..').locator('textarea.markdown-storage')
    # Real keystrokes: typing a marker, automatic formatting, one native Undo.
    editor.press_sequentially('1)Text')
    expect(storage).to_have_value('1)Text')
    expect(editor.locator('li')).to_have_count(0)
    editor.fill('')
    for marker,tag in [('1)','ol'),('1.','ol'),('3)','ol'),('-','ul'),('+','ul'),('*','ul')]:
        editor.press_sequentially(marker+' ')
        expect(editor.locator(tag+' > li')).to_have_count(1)
        editor.press('Control+z')
        expect(editor.locator('li')).to_have_count(0)
        page.keyboard.insert_text('Текст')
        assert storage.input_value().replace('\u00a0',' ')==marker+' Текст',storage.input_value()
        editor.fill('')
    editor.press_sequentially('1) ')
    page.keyboard.insert_text('Один')
    editor.press('Enter')
    page.keyboard.insert_text('Два')
    expect(storage).to_have_value('1. Один\n2. Два')
    editor.fill('')
    expect(editor.locator('ol,ul,li')).to_have_count(0)
    expect(storage).to_have_value('')
    editor.press_sequentially('1)')
    expect(editor.locator('li')).to_have_count(0)
    editor.press('Enter')
    page.keyboard.insert_text('Строка')
    expect(storage).to_have_value('1)\nСтрока')
    editor.fill('')
    editor.press_sequentially('A - B')
    expect(editor.locator('li')).to_have_count(0)
    editor.fill('')
    storage.evaluate(r'''el=>{el.value='\\1) Текст';el.dispatchEvent(new Event('input',{bubbles:true}))}''')
    expect(editor).to_have_text('1) Текст')
    storage.evaluate("el=>{el.value='';el.dispatchEvent(new Event('input',{bubbles:true}))}")
    editor.click()
    expect(editor).to_have_attribute('data-empty','true')
    assert editor.evaluate("el=>getComputedStyle(el,'::before').position")== 'absolute'
    editor.press('Enter')
    expect(editor).to_have_attribute('data-empty','false')
    expect(storage).to_have_value('\n')
    page.keyboard.insert_text('Тест')
    expect(storage).to_have_value('\nТест')
    editor.press('Control+a')
    editor.press('Backspace')
    expect(editor).to_have_attribute('data-empty','true')
    page.keyboard.insert_text('А')
    editor.press('Backspace')
    expect(storage).to_have_value('')
    expect(editor).to_have_attribute('data-empty','true')
    assert editor.evaluate('''el=>{
        const selection=getSelection();
        if(!selection.isCollapsed||!el.contains(selection.anchorNode))return false;
        const before=document.createRange();
        before.setStart(el,0);
        before.setEnd(selection.anchorNode,selection.anchorOffset);
        return !before.toString()&&!before.cloneContents().querySelector('br');
    }''')
    page.keyboard.insert_text('Один')
    editor.press('Enter')
    page.keyboard.insert_text('Два')
    expect(storage).to_have_value('Один\nДва')
    editor.press('Shift+Enter')
    page.keyboard.insert_text('Три')
    expect(storage).to_have_value('Один\nДва\nТри')
    assert editor.evaluate('''el=>{
        const lines=['Один','Два','Три'].map(word=>{
            const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
            for(let n=walker.nextNode();n;n=walker.nextNode()){
                const i=n.data.indexOf(word);
                if(i<0)continue;
                const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);
                return r.getBoundingClientRect().top;
            }
        });
        const step=parseFloat(getComputedStyle(el).lineHeight);
        return lines.slice(1).every((y,i)=>Math.abs(y-lines[i]-step)<2);
    }''')
    long_comment='Один\nДва\nТри\nЧетыре'
    editor.fill(long_comment)
    expand_comment=page.locator('.comment-composer .writer-toggle')
    expect(expand_comment).to_be_visible()
    expect(expand_comment).to_have_attribute('aria-expanded','false')
    editor.evaluate("el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})))")
    short_height=editor.bounding_box()['height']
    expand_comment.click()
    expect(expand_comment).to_have_attribute('aria-expanded','true')
    expect(page.locator('.task-thread-pane:not(.writer-moving) > .comment-composer.writer-full')).to_be_visible()

    assert editor.bounding_box()['height']>short_height
    assert editor.evaluate('''input=>{
        const box=input.closest('.comment-composer'),r=input.getBoundingClientRect();
        const tabs=document.querySelector('.task-panel-switch').getBoundingClientRect();
        return Math.abs(box.getBoundingClientRect().top-tabs.bottom)<2 &&
            ['.comment-send','.comment-attach','.writer-toggle','.format-toolbar'].every(sel=>
                box.querySelector(sel).getBoundingClientRect().bottom<=r.top+1);
    }''')
    page.evaluate('window.taskyBack()')
    expect(expand_comment).to_have_attribute('aria-expanded','false')
    expect(editor).to_have_text('Один Два Три Четыре',use_inner_text=True)
    editor.fill('Текст до выбора ответа')
    comment_list.get_by_role('button', name='Ответить', exact=True).first.click()
    reply_banner = page.locator('.comment-composer .reply-banner')
    expect(reply_banner).to_be_visible()
    original = comment_list.locator(':scope > [data-list-key]').filter(has=button('Ответить')).first
    expect(reply_banner.locator('.user-name')).to_have_text(original.locator('.user-name').first.inner_text())
    assert original.locator(':scope > .thread-comment').evaluate('''card=>{
        const head=card.querySelector('.thread-comment-head');
        const actions=head.querySelector('.thread-comment-actions');
        const style=getComputedStyle(card);
        const box=head.getBoundingClientRect();
        return parseFloat(style.paddingTop)<=6 && parseFloat(style.paddingBottom)<=6 &&
            parseFloat(style.rowGap)<=4 && card.scrollWidth<=card.clientWidth+1 &&
            actions.getBoundingClientRect().right<=box.right+1 &&
            actions.getBoundingClientRect().bottom<=box.bottom+1;
    }''')
    original_time=original.locator('.comment-clock')
    expect(original_time).to_have_text(re.compile(r'^\d{2}:\d{2}$'))
    expect(reply_banner.locator('time')).to_have_text(original_time.inner_text())
    expect(reply_banner.locator('time')).to_have_attribute('title',original_time.get_attribute('title'))
    expect(reply_banner.locator('[data-tasky-avatar]')).to_be_visible()
    expect(editor).to_have_text('Текст до выбора ответа')
    reply_banner.get_by_role('button', name='Отменить ответ').click()
    expect(reply_banner).to_be_hidden()
    expect(editor).to_have_text('Текст до выбора ответа')
    editor.fill('@Анна')
    matches=page.get_by_role('listbox',name='Сотрудники',exact=True)
    expect(matches.get_by_role('option',name='Анна Смирнова')).to_be_visible()
    expect(editor.locator('.user-mention')).to_have_count(0)
    editor.press('Escape')
    expect(editor).to_have_text('@Анна')
    editor.fill('')
    editor.fill('@Анна Смирнова')
    editor.press('Enter')
    expect(editor.locator('[data-md-atom]')).to_have_attribute('data-person-details','17')
    sample_url = 'https://123.12312.любойтекстпохожийнассылку'
    editor.fill(sample_url)
    editor.press('End')
    editor.press('Space')
    expect(editor.get_by_role('link', name=sample_url, exact=True)).to_be_visible()
    editor.press('Control+z')
    expect(editor.get_by_role('link')).to_have_count(0)
    assert editor.evaluate("el=>el.textContent.replace(/\u00a0/g,' ')") == sample_url + ' '
    editor.press('End')
    editor.press('Backspace')
    editor.press('Space')
    expect(editor.get_by_role('link', name=sample_url, exact=True)).to_be_visible()
    editor.fill('Курсив')
    editor.select_text()
    editor.press('Control+i')
    expect(editor.locator('em,i')).to_have_text('Курсив')
    editor.press('Control+z')
    expect(editor.locator('em,i')).to_have_count(0)
    editor.fill('Проверено')
    editor.select_text()
    editor.press('Control+b')
    expect(editor.locator('strong,b')).to_have_text('Проверено')
    expect(editor.locator('..').locator('textarea.markdown-storage')).to_have_value('**Проверено**')
    expect(editor.locator('..').locator('textarea.markdown-storage')).not_to_be_visible()
    assert check_comment_width()==collapsed_insets
    snapshot('markdown-editor')
    composer = page.locator('.comment-composer')
    composer.get_by_role('button', name='Выбрать файлы', exact=True).click()
    queued_files = composer.locator('.picked-files')
    expect(queued_files.get_by_text('тест.pdf', exact=True)).to_be_visible()
    expect(queued_files.get_by_text('данные.txt', exact=True)).to_be_visible()
    expect(editor).to_be_focused()
    assert send.evaluate('el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1}')
    button('Отправить').click()
    expect(page.locator('.content .markdown strong').filter(has_text='Проверено')).to_be_visible()
    expect(page.locator('.comment-list > [data-list-key]').last).to_contain_text('Проверено')
    incoming=comment_list.locator('.thread-message.incoming').filter(has_text='Согласовала первый вариант.').first
    outgoing=comment_list.locator('.thread-message.outgoing').filter(has_text='Проверено').last
    def bubble_style(item,own):
        expect(item.get_by_role('button',name='Копировать текст',exact=True)).to_be_visible()
        return item.evaluate('''(row,own)=>{
            const avatar=row.querySelector(':scope > [data-tasky-avatar]');
            const bubble=row.querySelector(':scope > .thread-comment');
            const a=avatar.getBoundingClientRect(),b=bubble.getBoundingClientRect(),r=row.getBoundingClientRect();
            const placed=own ? a.left>=b.right && Math.abs(a.right-r.right)<2 :
                a.right<=b.left && Math.abs(a.left-r.left)<2;
            const fits=r.width>520 ? b.width<=r.width*.78+1 : (own?b.left-r.left:r.right-b.right)>=15;
            return placed && fits && a.width>0 && row.scrollWidth<=row.clientWidth+1 && getComputedStyle(bubble).backgroundColor;
        }''',own)
    expect(incoming.locator('.peer-delete')).to_be_hidden()
    expect(outgoing.get_by_role('button',name='Удалить',exact=True)).to_be_visible()
    left=bubble_style(incoming,False)
    right=bubble_style(outgoing,True)
    assert left and right and left!=right,(left,right)
    incoming.get_by_role('button',name='Копировать текст',exact=True).click()
    expect(page.locator('#toast')).to_have_text('Текст скопирован')
    assert 'Согласовала первый вариант.' in page.evaluate('window.__lastCopiedText')

    request = last_req('addComment')
    assert request['body']['type'] == 'multipart/form-data'
    assert [field['name'] for field in request['body']['fields']].count('files[]') == 2
    page.locator('.task-topbar > .task-more-control').click()
    history_toggle = page.get_by_role('checkbox', name='События', exact=True)
    peer_delete=page.get_by_role('checkbox',name='Показывать удаление чужих комментариев',exact=True)
    expect(peer_delete).not_to_be_checked()
    peer_delete.check()
    expect(incoming.locator('.peer-delete')).to_be_visible()
    peer_delete.uncheck()
    expect(incoming.locator('.peer-delete')).to_be_hidden()
    expect(history_toggle).not_to_be_checked()
    history_toggle.check()
    page.keyboard.press('Escape')
    expect(page.locator('.overlay')).to_have_count(0)
    page.get_by_text('Ответственный изменён', exact=True).wait_for()
    changed=comment_list.locator('.event-people').filter(has_text='Ответственный изменён')
    expect(changed.locator('.user-name')).to_have_text(['Анна Смирнова','Иван Петров'])
    expect(changed.locator('.avatar-media')).to_have_count(2)
    expect(changed).to_contain_text('→')
    event_card=comment_list.locator('.task-history-event').first
    expand=event_card.get_by_role('button',name='Показать данные события')
    expand.click()
    expect(event_card.locator('.event-data')).to_be_visible()
    event_card.get_by_role('button',name='Скрыть данные события').click()
    expect(event_card.locator('.event-data')).to_be_hidden()
    expect(page.get_by_text('Поля удалены',exact=True)).to_be_visible()
    expect(page.get_by_text('Таймер приостановлен',exact=True)).to_be_visible()
    expect(page.locator('.comment-list').get_by_text('Проверено', exact=True)).to_be_visible()
    page.locator('.task-topbar > .task-more-control').click()
    history_toggle.uncheck()
    assert page.evaluate('window.taskyBack()') is True
    expect(page.locator('.overlay')).to_have_count(0)
    expect(comment_list.locator(':scope > .task-history-event[data-list-key]')).to_have_count(0)
    avatar_loaded(comment_list, 17)
    button('Карточка').click()
    button('+ Файл').click()
    button('Выбрать файл').click()
    expect(page.locator('.overlay .picked-files').get_by_text('тест.pdf', exact=True)).to_be_visible()
    button('Загрузить').click()
    registry_download = page.locator('.attachment-registry').get_by_role('button', name='Скачать тест.pdf', exact=True)
    expect(registry_download).to_be_visible()
    wait_req('uploadTaskFile')
    registry_download.click()
    wait_req('downloadTaskFile')
    page.get_by_text('Файл сохранён', exact=True).wait_for()

    # Paste a screenshot and drop a document into the comment editor; text paste
    # stays text, queued files are not sent until submission, removal works.
    page.get_by_role('button', name=re.compile('^Комментарии')).click()
    page.get_by_label('Комментарий', exact=True).click()
    editor = page.get_by_label('Комментарий', exact=True)
    editor.fill('Текст перед первой картинкойТекст между картинками')
    editor.evaluate("el=>{el.focus();const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);const n=w.nextNode(),r=document.createRange();r.setStart(n,'Текст перед первой картинкой'.length);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r)}")
    previous_comments = page.evaluate("window.__requests.filter(r=>r.operation==='addComment').length")
    editor.evaluate('''el=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII='),c=>c.charCodeAt(0))],'capture.png',{type:'application/octet-stream'}));const same=d.files[0];d.items.add(new File([same],'capture.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));}''')
    expect(page.locator('.picked-files [data-presentation=image]').get_by_text('capture.png',exact=True)).to_be_visible()
    expect(page.locator('.picked-files .row')).to_have_count(1)
    expect(page.locator('.inline-editor .pending-inline-preview img')).to_have_count(1)
    pending_preview=editor.locator('.pending-inline-preview')
    expect(pending_preview.locator('.inline-preview-zoom')).to_be_visible()
    page.evaluate("document.documentElement.dataset.smallCommentImages='true'")
    expect(pending_preview.locator('.inline-preview-zoom')).to_have_count(0)
    expect(pending_preview.locator('img')).to_be_visible()
    page.evaluate("document.documentElement.dataset.smallCommentImages='false'")
    expect(pending_preview.locator('.inline-preview-zoom')).to_be_visible()
    # A two-pixel scroll range must not collapse the tab inset.
    assert page.locator('.task-thread-scroll').evaluate('''pane=>{
        const host=pane.closest('.task-detail');
        const prior=host.classList.contains('thread-scrolled');
        try {
            host.classList.remove('thread-scrolled');
            Object.defineProperties(pane,{
                scrollHeight:{configurable:true,value:pane.clientHeight+2},
                scrollTop:{configurable:true,value:2}
            });
            pane.dispatchEvent(new Event('scroll'));
            return !host.classList.contains('thread-scrolled');
        } finally {
            delete pane.scrollHeight;delete pane.scrollTop;
            host.classList.toggle('thread-scrolled',prior);
        }
    }''')
    # Insert another image after the existing text, then type a caption after it.
    editor.evaluate("el=>{el.focus();const r=document.createRange();r.selectNodeContents(el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);const d=new DataTransfer();d.items.add(new File(['fixture image'],'second.webp',{type:'image/webp'}));el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));}")
    expect(page.locator('.picked-files [data-presentation=image]').get_by_text('second.webp',exact=True)).to_be_visible()
    editor.evaluate("el=>{const p=document.createElement('p');p.textContent='Текст после второй картинки';el.append(p);el.dispatchEvent(new Event('input',{bubbles:true}));}")
    expect(page.locator('.inline-editor .pending-inline-preview img')).to_have_count(2)
    assert page.evaluate("Array.from(document.querySelectorAll('.rich-editor')).some(el=>el.textContent.includes('Текст между картинками'))")
    # Remove a third image and its marker before submit.
    editor.evaluate("el=>{const d=new DataTransfer();d.items.add(new File(['remove image'],'remove.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));}")
    expect(page.locator('.picked-files [data-presentation=image]').get_by_text('remove.png',exact=True)).to_be_visible()
    button('Удалить remove.png').click()
    assert 'remove.png' not in editor.locator('..').locator('textarea.markdown-storage').input_value()
    expect(page.locator('.inline-editor .pending-inline-preview')).to_have_count(2)
    editor.evaluate("el=>{const d=new DataTransfer();d.items.add(new File(['sample'],'drop.txt',{type:'text/plain'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));}")
    expect(page.locator('.picked-files [data-presentation=document]').get_by_text('drop.txt',exact=True)).to_be_visible()
    assert page.evaluate("window.__requests.filter(r=>r.operation==='addComment').length") == previous_comments
    button('Удалить drop.txt').click()
    expect(page.locator('.picked-files').get_by_text('drop.txt',exact=True)).to_have_count(0)
    expect(editor).to_be_visible()
    expect(editor.locator('..').locator('textarea.markdown-storage')).not_to_be_visible()
    page.evaluate("window.__taskyFixture.holdNext('addComment')")
    editor.press('Control+Enter')
    progress=page.locator('.comment-send-progress')
    expect(progress).to_contain_text('Отправляем комментарий')
    expect(page.locator('.comment-composer .rich-editor')).to_be_editable()
    page.wait_for_function("()=>window.__taskyFixture.heldResponses().some(r=>r.operation==='addComment')")
    editor.fill('Отменённый второй комментарий')
    editor.press('Control+Enter')
    waiting=page.locator('.outbox-item[data-state=waiting]')
    expect(waiting).to_contain_text('Отменённый второй комментарий')
    waiting.get_by_role('button',name='Отменить отправку').click()
    cancelled=page.locator('.outbox-item[data-state=failed]')
    cancelled.get_by_role('button',name='Удалить',exact=True).click()
    button('Подтвердить').click()
    expect(page.locator('.outbox-item')).to_have_count(1)
    assert page.evaluate('window.__taskyFixture.releaseHeld()')>=1
    expect(page.locator('.outbox-item')).to_have_count(0)
    expect(progress).to_have_count(0)
    comment_request=last_req('addComment')
    comment_text=json.loads(comment_request['body']['text'])['text']
    assert comment_text.index('Текст перед первой картинкой') < comment_text.index('![capture.png](') < comment_text.index('Текст между картинками') < comment_text.index('![second.webp](') < comment_text.index('Текст после второй картинки')
    assert 'mw-pending:' not in comment_text and 'remove.png' not in comment_text
    assert 'https://cdn.example.test/files/' in comment_text
    page.wait_for_function("Object.values(window.__taskyFixture.task(5513).files).filter(f=>f.name==='capture.png').length===1")
    expect(button('Просмотр capture.png')).to_have_count(1)
    expect(button('Просмотр second.webp')).to_have_count(1)
    expect(button('Скачать second.webp')).to_have_count(0)
    expect(button('Скачать capture.png')).to_have_count(0)

    # Force a series taller than two viewports without relying on fixture dates.
    assert comment_list.evaluate('''async list=>{
        const pane=list.parentElement, saved=pane.scrollTop;
        const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        function message(){
            const row=document.createElement('div'),avatar=document.createElement('span'),bubble=document.createElement('div');
            row.className='thread-message outgoing';avatar.className='avatar';avatar.dataset.userId='987654';
            bubble.className='card thread-comment';bubble.style.height=pane.clientHeight+150+'px';
            row.append(avatar,bubble);return row;
        }
        const a=message(),b=message();
        try{
            list.append(a,b);await frame();
            pane.scrollTop=pane.scrollHeight;await frame();
            const bottom=el=>el.getBoundingClientRect().bottom;
            const height=pane.scrollHeight;
            if(getComputedStyle(a.firstChild).visibility!=='hidden'||getComputedStyle(b.firstChild).visibility!=='visible'||
                Math.abs(bottom(b.firstChild)-bottom(b.lastChild))>2)return false;
            pane.scrollTop-=b.offsetHeight+55;await frame();
            const edge=pane.getBoundingClientRect().top+pane.clientTop+pane.clientHeight;
            return b.getBoundingClientRect().top>edge && Math.abs(bottom(b.firstChild)-edge)<3 && height===pane.scrollHeight;
        }finally{a.remove();b.remove();pane.scrollTop=saved;await frame();}
    }''')

    # When the upload response omits the CDN URL, use the registered task file.
    page.get_by_label('Комментарий', exact=True).click()
    editor = page.get_by_label('Комментарий', exact=True)
    editor.fill('НачалоКонец')
    editor.evaluate("el=>{el.focus();const n=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode(),r=document.createRange();r.setStart(n,6);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);const d=new DataTransfer();d.items.add(new File(['fixture image'],'protected.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));}")
    expect(page.locator('.inline-editor .pending-inline-preview img')).to_have_count(1)
    page.evaluate('window.__taskyFixture.omitImageUrl(true)')
    prior_uploads=page.evaluate("window.__requests.filter(r=>r.operation==='uploadTaskFile').length")
    button('Отправить').click()
    expect(page.locator('.outbox-item')).to_have_count(0)
    assert '![protected.png](https://cdn1.tasky.online/account/' in json.loads(last_req('addComment')['body']['text'])['text']
    assert page.evaluate("window.__requests.filter(r=>r.operation==='uploadTaskFile').length")==prior_uploads+1
    expect(button('Просмотр protected.png')).to_have_count(1)
    # Non-native image formats still use the separate endpoint. A protected link is
    # allowed without blocking submission; the registered file remains accessible.
    page.get_by_label('Комментарий', exact=True).click()
    editor=page.get_by_label('Комментарий',exact=True)
    editor.fill('Другой формат')
    editor.evaluate("el=>{el.focus();const r=document.createRange();r.selectNodeContents(el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);const d=new DataTransfer();d.items.add(new File(['fixture image'],'fallback.webp',{type:'image/webp'}));el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));}")
    expect(page.locator('.inline-editor .pending-inline-preview img')).to_have_count(1)
    button('Отправить').click()
    expect(page.locator('.outbox-item')).to_have_count(0)
    fallback=json.loads(last_req('addComment')['body']['text'])['text']
    uploaded=page.evaluate("Object.values(window.__taskyFixture.task(5513).files).find(f=>f.name==='fallback.webp')")
    account_id=last_req('addComment')['accountId']
    expected_url=f"https://cdn1.tasky.online/account/{account_id}/ajax/files/{uploaded['remote_id']}/download?hash={uploaded['remote_hash']}"
    assert f'![fallback.webp]({expected_url})' in fallback and 'mw-pending:' not in fallback
    expect(button('Просмотр fallback.webp')).to_have_count(1)
    page.evaluate('window.__taskyFixture.omitImageUrl(false)')
    # Preserve an image at the end of the comment.
    page.get_by_label('Комментарий', exact=True).click()
    editor = page.get_by_label('Комментарий', exact=True)
    editor.fill('Картинка в конце')
    editor.evaluate("el=>{el.focus();const r=document.createRange();r.selectNodeContents(el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);const d=new DataTransfer();d.items.add(new File(['fixture image'],'tail.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));}")
    expect(page.locator('.inline-editor .pending-inline-preview img')).to_have_count(1)
    editor.press('Control+Enter')
    expect(page.locator('.outbox-item')).to_have_count(0)
    assert '![tail.png](' in json.loads(last_req('addComment')['body']['text'])['text']
    expect(button('Просмотр tail.png')).to_have_count(1)

    # File selection and paste both embed an image exactly once.
    page.get_by_label('Комментарий', exact=True).click()
    editor = page.get_by_label('Комментарий', exact=True)
    editor.fill('Документ через выбор файла')
    page.evaluate("window.__taskyFixture.nextPick([{name:'paperclip.png',mime:'image/png'}])")
    composer.get_by_role('button',name='Выбрать файлы',exact=True).click()
    expect(page.locator('.picked-files [data-presentation=image]').get_by_text('paperclip.png',exact=True)).to_be_visible()
    prior_uploads=page.evaluate("window.__requests.filter(r=>r.operation==='uploadTaskFile').length")
    # Retry a rejected comment without uploading the already prepared file twice.
    page.evaluate('window.__taskyFixture.failNextCommentWrite()')
    button('Отправить').click()
    failed=page.locator('.outbox-item[data-state=failed]')
    expect(failed).to_contain_text('Уже загружен')
    failed.get_by_role('button',name='Повторить').click()
    button('Подтвердить').click()
    expect(page.locator('.outbox-item')).to_have_count(0)
    assert page.evaluate("window.__requests.filter(r=>r.operation==='uploadTaskFile').length")==prior_uploads+1
    comment_text=json.loads(last_req('addComment')['body']['text'])['text']
    assert '![paperclip.png](' in comment_text and 'mw-pending:' not in comment_text
    expect(button('Скачать paperclip.png')).to_have_count(0)
    expect(button('Просмотр paperclip.png')).to_have_count(1)
    button('Карточка').click()
    description = page.get_by_label('Описание задачи',exact=True)
    expect(description).to_be_editable()
    original_description=description.locator('..').locator('textarea.markdown-storage').input_value()
    description.evaluate("el=>{const p=document.createElement('p');p.textContent='Описание перед картинкойОписание после картинки';el.append(p);el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();const r=document.createRange();r.setStart(p.firstChild,'Описание перед картинкой'.length);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r)}")
    description.evaluate("el=>{const d=new DataTransfer();d.items.add(new File(['file content'],'description.txt',{type:'text/plain'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));}")
    expect(page.locator('.picked-files [data-presentation=document]').get_by_text('description.txt',exact=True)).to_be_visible()
    description.evaluate("el=>{const p=[...el.querySelectorAll('p')].find(x=>x.textContent==='Описание перед картинкойОписание после картинки'),r=document.createRange();el.focus();r.setStart(p.firstChild,'Описание перед картинкой'.length);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);const d=new DataTransfer();d.items.add(new File(['fixture image'],'inline.JPG',{type:'application/octet-stream'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));}")
    expect(page.locator('.picked-files [data-presentation=image]').get_by_text('inline.JPG',exact=True)).to_be_visible()
    expect(page.locator('.inline-editor .pending-inline-preview img')).to_have_count(1)
    page.evaluate("window.__taskyFixture.nextPick([{name:'description-paperclip.jpg',mime:'image/jpeg'}])")
    page.locator('.task-description').get_by_role('button',name='Выбрать файлы',exact=True).click()
    expect(page.locator('.picked-files [data-presentation=image]').get_by_text('description-paperclip.jpg',exact=True)).to_be_visible()
    snapshot('description-attachment-queue')
    # Complete editing via focus exit. A screenshot can outlast the autosave debounce.
    page.evaluate("""() => { const editor=document.querySelector('.task-description .rich-editor');
        if(editor?.isConnected){editor.focus();editor.blur();} }""")
    page.wait_for_function("window.__requests.some(r=>r.operation==='updateTask'&&r.body?.text?.includes('[description.txt](https://cdn1.tasky.online/account/'))")
    body=json.loads(last_req('updateTask')['body']['text'])['body']
    assert body.index('Описание перед картинкой') < body.index('![inline.JPG](') < body.index('Описание после картинки') < body.index('[description.txt](')
    assert 'mw-pending:' not in body
    assert '**юристами**' in body and '```python\nif ready:\n    do_work()\n\treturn 1\n```' in body
    expect(page.locator('.markdown').get_by_role('button',name='Скачать description.txt').first).to_be_visible()
    expect(page.locator('.markdown').get_by_role('button',name='Просмотр inline.JPG',exact=True)).to_have_count(1)
    expect(page.locator('.markdown').get_by_role('button',name='Скачать inline.JPG',exact=True)).to_have_count(0)
    expect(page.locator('.markdown').get_by_role('button',name='Скачать description-paperclip.jpg',exact=True)).to_have_count(0)
    expect(page.locator('.markdown').get_by_role('button',name='Просмотр description-paperclip.jpg',exact=True)).to_have_count(1)
    for filename in ['inline.JPG','capture.png','second.webp','protected.png','fallback.webp','tail.png']:
        expect(page.locator('.attachment-registry').get_by_role('button',name='Скачать '+filename,exact=True)).to_have_count(1)
        expect(page.locator('.attachment-registry').get_by_role('button',name='Скачать '+filename,exact=True)).to_be_visible()

    # Shared two-endpoint palette, both live theme samples regardless of selected mode,
    # gradient toggling, contrast across the full fill, migration/persistence and cancel.
    nav('Настройки')
    page.get_by_text('Оформление',exact=True).click()
    scale=page.get_by_role('slider',name='Масштаб интерфейса',exact=True)
    expect(scale).to_have_value('100')
    mode=page.get_by_label('Тема',exact=True)
    first=page.get_by_label('Цвет №1 — HEX',exact=True)
    second=page.get_by_label('Цвет №2 — HEX',exact=True)
    gradient=page.get_by_label('Использовать градиенты',exact=True)
    intensity=page.get_by_label('Интенсивность акцентных цветов',exact=True)
    expect(intensity).to_have_value('0')
    pattern=page.get_by_label('Узор фона',exact=True)
    noise_strength=page.get_by_label('Интенсивность шума',exact=True)
    pattern_elements=page.get_by_label('Прозрачные фоны элементов',exact=True)
    expect(noise_strength).to_have_value('0')
    expect(noise_strength).to_be_enabled()
    expect(pattern_elements).not_to_be_checked()
    expect(pattern_elements).to_be_enabled()
    expect(page.get_by_label('Эффект шума',exact=True)).to_have_count(0)
    expect(pattern).to_have_value('none')
    # The same action buttons remain visible at either end of a long form.
    footer=page.locator('.sheet-actions')
    scroll=page.locator('.action-sheet .sheet-scroll')
    assert scroll.evaluate('el=>el.scrollHeight>el.clientHeight')
    for pos in [0,100000,0]:
        scroll.evaluate('(el,pos)=>el.scrollTop=pos',pos)
        assert footer.get_by_role('button',name='Сохранить',exact=True).evaluate('el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1}')
    def tint_percent(value):
        intensity.evaluate("(el,v)=>{el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));}",value)
        expect(intensity).to_have_value(str(value))
    light_sample=page.locator('.appearance-preview[data-theme="light"]')
    dark_sample=page.locator('.appearance-preview[data-theme="dark"]')
    expect(light_sample).to_be_visible()
    expect(dark_sample).to_be_visible()
    def assert_appearance_widths(label):
        previous=page.viewport_size
        for width in [280,320,393,600,1000]:
            page.set_viewport_size({'width':width,'height':852})
            assert_no_horizontal_overflow()
            overflowing=page.evaluate('''() => [...document.querySelectorAll('.appearance-editor, .appearance-editor .sheet-scroll, .appearance-editor .stack, .appearance-editor .field, .appearance-editor .row, .appearance-editor .appearance-preview, .appearance-editor .appearance-preview-nav, .appearance-editor .appearance-preview-grid, .appearance-editor .appearance-color-row')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1).map(el=>({class:el.className,client:el.clientWidth,scroll:el.scrollWidth}))''')
            assert not overflowing,(label,width,overflowing)
            assert footer.get_by_role('button',name='Сохранить',exact=True).evaluate('el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1}')
            assert light_sample.count()==dark_sample.count()==1
        page.set_viewport_size(previous)
    assert_appearance_widths('default')
    contrast_test='''() => {
      const lum=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
      const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
      const mix=(a,b,t)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('');
      return [document.documentElement,...document.querySelectorAll('.appearance-preview')].every(node=>{
        const s=getComputedStyle(node),c=k=>s.getPropertyValue(k).trim();
        return Array.from({length:101},(_,i)=>mix(c('--action-start'),c('--action-end'),i/100)).every(bg=>ratio(c('--action-text'),bg)>=4.5) &&
          ['--accent-ink','--accent-mid-ink','--accent-alt-ink'].every(k=>['--bg','--nav','--surface','--surface2','--tint','--tint-mid','--tint-alt'].every(bg=>ratio(c(k),c(bg))>=4.5)) &&
          ['--text','--muted'].every(k=>['--bg','--nav','--surface','--surface2','--tint','--tint-mid','--tint-alt'].every(bg=>ratio(c(k),c(bg))>=4.5));
      });
    }'''
    mode.select_option('light')
    first.fill('#ffffff')
    second.fill('#000000')
    gradient.check()
    page.wait_for_function("document.documentElement.dataset.theme==='light'")
    assert page.evaluate(contrast_test)
    tint_percent(100)
    assert page.evaluate(contrast_test)
    mode.select_option('dark')
    page.wait_for_function("document.documentElement.dataset.theme==='dark'")
    expect(light_sample).to_be_visible()
    expect(dark_sample).to_be_visible()
    assert page.evaluate(contrast_test)
    first.fill('#9d174d')
    second.fill('#84cc16')
    tint_percent(0)
    surface_values="() => [...document.querySelectorAll('.appearance-preview')].map(el=>['--bg','--surface','--surface2','--nav'].map(key=>getComputedStyle(el).getPropertyValue(key).trim()))"
    neutral=page.evaluate(surface_values)
    assert neutral==[['#ffffff','#ffffff','#f5f6f8','#ffffff'],['#171b22','#1c212a','#252c37','#1c212a']]
    spread=page.get_by_label('Разброс оттенков карточек',exact=True)
    expect(spread).to_have_value('35')
    def set_spread(percent):
        spread.evaluate("(el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));}",percent)
        for sample in (light_sample,dark_sample):
            colors=sample.locator('.appearance-preview-task').evaluate_all("els=>els.map(e=>getComputedStyle(e).backgroundColor)")
            assert len(colors)==2 and (colors[0]==colors[1])==(percent==0),colors
    set_spread(0)
    set_spread(100)
    def check_card_fills():
        for sample,dark in [(light_sample,False),(dark_sample,True)]:
            colors=sample.evaluate("""el=>{
                const s=getComputedStyle(el);
                return ['--bg',...Array.from({length:2},(_,i)=>'--card-tone-'+i)].map(k=>s.getPropertyValue(k).trim());
            }""")
            def luminance(color):
                rgb=[int(color[i:i+2],16)/255 for i in (1,3,5)]
                return sum(w*(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4) for w,x in zip((.2126,.7152,.0722),rgb))
            bg,*cards=map(luminance,colors)
            assert (max(cards)+.05)/(min(cards)+.05)>1.12
            for card in cards:
                assert ((card+.05)/(bg+.05) if dark else (bg+.05)/(card+.05))>1.12
    check_card_fills()
    tint_percent(75)
    check_card_fills()
    tinted=page.evaluate(surface_values)
    assert all(all(max(abs(int(bg[i:i+2],16)-int(surface[i:i+2],16)) for i in [1,3,5])<=25 for surface in surfaces) for bg,*surfaces in tinted)
    assert all(all(a!=b for a,b in zip(old,new)) for old,new in zip(neutral,tinted))
    assert page.evaluate(contrast_test)
    tint_percent(100)
    assert page.evaluate(contrast_test)
    tint_percent(75)
    assert page.evaluate("document.querySelector('.appearance-palette-swatch:first-child').style.backgroundColor==='rgb(157, 23, 77)' && document.querySelector('.appearance-palette-swatch:last-child').style.backgroundColor==='rgb(132, 204, 22)'")
    for sample in [light_sample,dark_sample]:
        assert sample.locator('.appearance-sample-action').evaluate("el=>getComputedStyle(el).backgroundImage.includes('linear-gradient')")
        assert sample.evaluate("el=>getComputedStyle(el).getPropertyValue('--accent').trim()!==getComputedStyle(el).getPropertyValue('--accent-alt').trim()")
    gradient.uncheck()
    assert page.evaluate(surface_values)==tinted
    for sample in [light_sample,dark_sample]:
        assert sample.locator('.appearance-sample-action').evaluate("el=>getComputedStyle(el).backgroundImage==='none'")
    gradient.check()
    assert page.evaluate(contrast_test)
    # Real backgrounds and the two previews use the same static image layers.
    background_images="() => [document.body,...document.querySelectorAll('.appearance-preview')].map(el=>getComputedStyle(el).backgroundImage)"
    assert page.evaluate(background_images)==['none']*3
    noise_strength.fill('35')
    grain=page.evaluate(background_images)
    assert all(v.count('data:image/svg+xml')==1 for v in grain)
    expect(noise_strength).to_be_enabled()
    noise_strength.fill('0')
    assert page.evaluate(background_images)==['none']*3
    noise_strength.fill('80')
    assert all(a!=b for a,b in zip(grain,page.evaluate(background_images)))
    assert page.evaluate(contrast_test)
    for choice in ['dots','grid','diagonal','waves','diamonds','illustrations']:
        pattern.select_option(choice)
        images=page.evaluate(background_images)
        assert all(v.count('data:image/svg+xml')==2 for v in images)
        assert page.evaluate(contrast_test)
    pattern_only=page.evaluate(background_images)
    element_images="() => [...document.querySelectorAll('.appearance-preview-task')].map(el=>getComputedStyle(el).backgroundImage)"
    element_fills="() => [...document.querySelectorAll('.appearance-preview-task')].map(el=>getComputedStyle(el).backgroundColor)"
    opaque=page.evaluate(element_fills)
    assert all(v.startswith('rgb(') for v in opaque)
    assert page.evaluate(element_images)==['none']*4
    pattern_elements.check()
    assert page.evaluate(element_images)==['none']*4
    assert all(v.startswith('rgba(') and v.endswith(', 0.72)') for v in page.evaluate(element_fills))
    assert page.locator('.appearance-editor').evaluate("el=>getComputedStyle(el).backgroundImage==='none'&&getComputedStyle(el).backgroundColor.startsWith('rgb(')")
    pattern_elements.uncheck()
    assert page.evaluate(element_fills)==opaque
    pattern_elements.check()
    assert page.evaluate(background_images)==pattern_only
    assert page.evaluate(contrast_test)
    # The illustrated option is real artwork, not just a simple repeating mark.
    from urllib.parse import unquote
    for image in pattern_only:
        decoded=unquote(image)
        assert 'viewBox="0 0 480 480"' in decoded
        assert decoded.count('transform="translate(')>=15
        assert '<linearGradient' in decoded
    for sample in [light_sample,dark_sample]:
        expect(sample.locator('.appearance-wallpaper-sample')).to_be_visible()
    assert_appearance_widths('illustrations and noise')
    snapshot('appearance-illustrations')
    noise_strength.fill('0')
    assert all(v.count('data:image/svg+xml')==1 for v in page.evaluate(background_images))
    gradient.uncheck()
    flat=page.evaluate(background_images)
    gradient.check()
    assert all(a!=b for a,b in zip(flat,page.evaluate(background_images)))
    noise_strength.fill('80')
    assert page.evaluate(background_images)==pattern_only
    tint_percent(100)
    assert page.evaluate(contrast_test)
    tint_percent(75)
    brightness=page.get_by_role('slider',name='Яркость фонового узора')
    expect(brightness).to_have_value('40')
    brightness.fill('0')
    assert all(v.count('data:image/svg+xml')==1 for v in page.evaluate(background_images))
    brightness.fill('85')
    assert all(v.count('data:image/svg+xml')==2 for v in page.evaluate(background_images))
    assert page.evaluate(contrast_test)
    scale.fill('115')
    snapshot('appearance-both-themes')
    mode.select_option('system')
    button('Сохранить').click()
    page.locator('.overlay').wait_for(state='detached')
    expected={'mode':'system','first':'#9d174d','second':'#84cc16','gradient':True,'intensity':75,'cardSpread':100,'patternBrightness':85,'noise':True,'noiseIntensity':80,'pattern':'illustrations','patternElements':True}
    assert page.evaluate('window.__taskyFixture.preferences().appearance')==expected
    page.emulate_media(color_scheme='dark')
    page.wait_for_function("document.documentElement.dataset.theme==='dark'")
    assert page.evaluate(contrast_test)
    page.emulate_media(color_scheme='light')
    page.wait_for_function("document.documentElement.dataset.theme==='light'")
    assert page.evaluate(contrast_test)
    page.get_by_text('Оформление',exact=True).click()
    expect(scale).to_have_value('115')
    expect(first).to_have_value('#9d174d')
    expect(second).to_have_value('#84cc16')
    expect(gradient).to_be_checked()
    expect(intensity).to_have_value('75')
    expect(noise_strength).to_have_value('80')
    expect(pattern_elements).to_be_checked()
    expect(pattern).to_have_value('illustrations')
    button('Вернуть стандартное оформление').click()
    expect(noise_strength).to_have_value('0')
    expect(pattern).to_have_value('none')
    expect(intensity).to_have_value('0')
    button('Отмена').click()
    page.locator('.overlay').wait_for(state='detached')
    assert page.evaluate('window.__taskyFixture.preferences().appearance')==expected
    page.get_by_text('Оформление',exact=True).click()
    button('Вернуть стандартное оформление').click()
    button('Сохранить').click()
    page.locator('.overlay').wait_for(state='detached')
    assert page.evaluate('window.__taskyFixture.preferences().appearance')=={'mode':'system','first':'#4c85f5','second':'#7da8ff','gradient':False,'intensity':0,'cardSpread':35,'noise':False,'noiseIntensity':0,'pattern':'none','patternElements':False}

    # Device-global updater preferences are independent from the appearance/profile.
    nav('Настройки')
    page.get_by_text('Настройки обновлений',exact=True).click()
    download_updates=page.get_by_label('Автоматически скачивать обновления',exact=True)
    install_updates=page.get_by_label('Автоматически устанавливать обновления',exact=True)
    expect(download_updates).not_to_be_checked()
    expect(install_updates).to_be_disabled()
    download_updates.check()
    expect(install_updates).to_be_enabled()
    install_updates.check()
    button('Сохранить').click()
    page.locator('.overlay').wait_for(state='detached')
    page.get_by_text('Настройки обновлений',exact=True).click()
    expect(page.get_by_label('Автоматически скачивать обновления',exact=True)).to_be_checked()
    expect(page.get_by_label('Автоматически устанавливать обновления',exact=True)).to_be_checked()
    page.get_by_label('Автоматически проверять обновления',exact=True).uncheck()
    expect(page.get_by_label('Автоматически скачивать обновления',exact=True)).to_be_disabled()
    expect(page.get_by_label('Автоматически устанавливать обновления',exact=True)).not_to_be_checked()
    button('Сохранить').click()
    page.locator('.overlay').wait_for(state='detached')

    # Show the same transfer on the settings card and in its submenu.
    nav('Настройки')
    expect(page.locator('.settings-update-row .update-check')).to_be_visible()
    page.evaluate("window.__taskyFixture.updateState({phase:'downloading',version:'0.7.1',percent:42,receivedBytes:42*1048576,totalBytes:100*1048576,bytesPerSecond:2*1048576,lastDataAt:Date.now()+10000})")
    expect(page.locator('.update-control .update-title')).to_have_text('Скачивание обновления · 42%')
    page.get_by_text('Настройки обновлений',exact=True).click()
    expect(page.locator('.overlay .update-control progress')).to_be_visible()
    expect(page.locator('.overlay .update-control .update-size')).to_have_text('42 МБ из 100 МБ')
    expect(page.locator('.overlay .update-control .update-rate')).to_have_text('2 МБ/с')
    expect(page.locator('.overlay .update-control .update-eta')).to_have_text('Осталось ≈ 29 сек.')
    page.evaluate("window.__taskyFixture.updateState({phase:'downloading',version:'0.7.1',percent:42,receivedBytes:42*1048576,totalBytes:100*1048576,bytesPerSecond:2*1048576,lastDataAt:Date.now()-5000})")
    expect(page.locator('.overlay .update-control .update-rate')).to_have_text('Ожидание данных')
    expect(page.locator('.overlay .update-control .update-eta')).to_have_text('')
    assert page.locator('.overlay .update-control progress').get_attribute('value')=='42' or page.locator('.overlay .update-control progress').evaluate('el=>el.value')==42
    page.evaluate("window.__taskyFixture.updateState({phase:'ready',version:'0.6.17',percent:100})")
    expect(page.locator('.overlay .update-control .update-details')).to_have_text('Версия 0.6.17 скачана')
    page.locator('.overlay').get_by_role('button',name='Установить обновление',exact=True).click()
    page.wait_for_function('window.__updateInstalls===1')
    page.evaluate("window.__taskyFixture.updateState({phase:'idle'})")
    button('Закрыть').click()

    # Project board moves and reports keep their original API contracts.
    nav('Проекты')
    page.get_by_text('Редизайн сайта', exact=True).wait_for()
    page.get_by_text('Редизайн сайта', exact=True).click()
    heading('Редизайн сайта').wait_for()
    expect(page.locator('.current-filter')).to_contain_text('Все этапы')
    expect(page.locator('.kanban-column')).to_have_count(3)
    task_title('Обновлённый договор').wait_for()
    snapshot('board')
    page.locator('.board-task').filter(has_text='Обновлённый договор').get_by_role('button',name='В следующий этап').click()
    expect(page.locator('.kanban-column[data-stage-id="1205"]')).to_contain_text('Обновлённый договор')
    task_title('Обновлённый договор').wait_for()
    assert request_body('moveTaskStage')['stage_id'] == 1205
    button('Действия с проектом').click()
    open_in_browser('https://d2118.tasky.online/projects/301')
    button('Действия с проектом').click()
    button('Статистика').click()
    heading('Статистика проекта').last.wait_for()
    page.get_by_text('12:00:00', exact=True).wait_for()
    employees=page.locator('.report-employee')
    expect(employees).to_have_count(2)
    expect(employees.first.locator('button.report-count')).to_have_text('8')
    expect(employees.first.locator('.report-duration')).to_have_text('08:00:00')
    expect(employees.first.locator('.report-share')).to_have_attribute('max','43200')
    assert employees.evaluate_all('''rows=>rows.every(row=>{
        const box=row.getBoundingClientRect(),time=row.querySelector('.report-duration');
        return box.height>0 && box.height<65 && row.scrollWidth<=row.clientWidth+1 &&
            time.getBoundingClientRect().right<=box.right+1 && row.querySelector('[data-tasky-avatar]');
    })''')
    snapshot('report')
    wait_req('getProjectReport')
    # The shared header also expands project report filters from the title.
    if page.locator('.filter-toggle').get_attribute('aria-expanded')=='true':
        page.locator('.filter-handle').click()
        expect(page.locator('.filter-panel')).to_be_hidden()
    geometry = page.locator('.filter-toggle').evaluate("el=>{const h=el.closest('.topbar'),a=h.getBoundingClientRect(),r=el.querySelector('svg').getBoundingClientRect(),s=h.querySelector('.current-filter').getBoundingClientRect(),b=el.getBoundingClientRect(),grid=getComputedStyle(el.parentElement),style=getComputedStyle(el);const hidden=el.hidden,layout={rows:grid.gridTemplateRows,columns:grid.gridTemplateColumns,position:style.position,display:style.display};let without;try{el.hidden=true;without=h.getBoundingClientRect().height;}finally{el.hidden=hidden;}const xError=Math.abs(a.left+a.width/2-r.left-r.width/2),yError=Math.abs(s.top+s.height/2-r.top-r.height/2),overlap=Math.max(0,s.right-b.left),heightDelta=Math.abs(a.height-without);return {ok:!hidden&&b.width>0&&b.height>0&&r.width>0&&r.height>0&&xError<=1&&yError<=1&&overlap<=1&&heightDelta<=.5&&a.height<=68,xError,yError,overlap,heightDelta,headerHeight:a.height,heightWithoutToggle:without,header:a.toJSON(),arrow:r.toJSON(),summary:s.toJSON(),button:b.toJSON(),layout,viewport:innerWidth};}")
    assert geometry['ok'], geometry
    page.locator('.topbar h1').tap()
    expect(page.locator('.filter-panel')).to_be_visible()
    page.locator('.current-filter').tap()
    expect(page.locator('.filter-panel')).to_be_hidden()

    page.evaluate('''window.__fixtureExtraNotifications=[
        {id:'inline-meta',type:'task_event',title:'Добавлен комментарий',owner_id:17,task_id:5516,date:'2026-12-05 11:21:00',data:{}},
        {id:'like-event',type:'task_comment_reaction_added',owner_id:10,task_id:5513,date:'2026-12-05 11:20:00',data:{reaction:'like'}},
        {id:'removed-event',type:'task_comment_reaction_removed',owner_id:17,task_id:5513,date:'2026-12-05 11:19:00',data:{reaction:{emoji:'🔥'}}},
        {id:'active',readed:0,type:'status_changed_actived',title:'Изменение задачи',owner_id:10,task_id:5513,date:'2026-12-05 11:10:00',data:{old_val:'deferred',new_val:'open'}},
        {id:'thread-notice',readed:'0',type:'task_status_changed_actived',title:'Изменение задачи',owner_id:10,task_id:5513,date:'2026-12-05 11:05:00',data:{old_val:'deferred',new_val:'open'}},
        {id:'resp',readed:1,type:'task_resp_changed',owner_id:10,task_id:5513,date:'2026-12-05 11:00:00',data:{old_id:10,new_id:17}},
        {id:'attach',type:'task_coworker_attach',owner_id:17,task_id:5513,date:'2026-12-05 10:01:00',data:{users:[4647,179,161,6102,10981,62,4854,4647],coworker_id:4647}},
        {id:'members',type:'task_coworkers_added',owner_id:17,task_id:5513,date:'2026-12-05 10:00:00',data:{user_ids:[17,10,'17']}}
    ]''')
    nav('Лента')
    activated=page.locator('.content .notification-card').filter(has_text='Статус задачи изменен: В работе')
    expect(activated).to_have_count(2)
    # A common task keeps each distinct action and its actor.
    expect(activated.first.locator('.notification-task')).to_be_hidden()
    expect(activated.first.locator('.notice-byline .person-inline')).to_be_visible()
    expect(activated.last.locator('.notice-byline .person-inline')).to_be_hidden()
    expect(activated.last.locator('.notice-when time')).to_be_visible()
    assert activated.last.evaluate("el=>getComputedStyle(el).borderTopWidth==='1px'")

    added=page.locator('.notification-card .reaction-event').filter(has_text='поставил реакцию 👍')
    expect(added.locator('.user-name')).to_have_text('Иван Петров')
    removed=page.locator('.notification-card .reaction-event').filter(has_text='снял реакцию 🔥')
    expect(removed.locator('.user-name')).to_have_text('Анна Смирнова')
    expect(activated.locator('.notification-dot.unread')).to_have_count(1)
    local_dot=activated.locator('.notification-dot.local-read')
    expect(local_dot).to_be_visible()
    expect(local_dot).to_have_attribute('aria-label','Прочитано на этом устройстве, в Tasky ещё не прочитано')
    assert local_dot.evaluate("el=>getComputedStyle(el).borderTopWidth==='2px'")
    expect(page.locator('.notification-card').filter(has_text='Ответственный изменён').locator('.notification-dot.server-read')).to_be_visible()
    expect(page.locator('.content .notification-card .notification-dot.unread').first).to_be_visible()
    expect(page.locator('.content .notification-card').get_by_text('Новое',exact=True)).to_have_count(0)
    expect(activated.locator('.feed-event-body')).to_have_count(0)
    moved=page.locator('.notification-card .event-people').filter(has_text='Ответственный изменён')
    expect(moved.locator('.user-name')).to_have_text(['Иван Петров','Анна Смирнова'])
    assert moved.locator('.avatar').first.evaluate('el=>el.offsetHeight>0 && el.offsetHeight<=parseFloat(getComputedStyle(el.parentElement).lineHeight)+1')
    attached=page.locator('.notification-card .event-members')
    expect(attached).to_contain_text('Участники добавлены')
    expect(attached.locator('.avatar-media')).to_have_count(7)
    members=page.locator('.notification-card .event-people').filter(has_text='Добавлены участники')
    expect(members.locator('.user-name')).to_have_text(['Анна Смирнова','Иван Петров'])
    expect(members.locator('.avatar-media')).to_have_count(2)
    expect(members).to_contain_text(', ')
    page.get_by_text('Вас упомянули в комментарии', exact=True).wait_for()
    expect(page.locator('.feed-event-body strong')).to_have_text('Проверьте договор')
    expect(page.locator('.content')).to_have_class(re.compile(r'feed-compact'))
    assert page.locator('.feed-event-body').first.evaluate("el=>el.getBoundingClientRect().height<=parseFloat(getComputedStyle(el).lineHeight)+1")
    meta=page.locator('.notification-card .notice-meta').filter(has_text='Добавлен комментарий')
    def assert_feed_header():
        expect(meta).to_have_count(1)
        layout=meta.evaluate('''el=>{
            const boxes=['.user-name','.notice-action','.notice-time'].map(s=>el.querySelector(s).getBoundingClientRect());
            const centers=boxes.map(r=>r.y+r.height/2);
            return {delta:Math.max(...centers)-Math.min(...centers),gap:Math.min(boxes[1].left-boxes[0].right,boxes[2].left-boxes[1].right)};
        }''')
        assert layout['delta']<2 and layout['gap']>=4,layout
        wrapping=meta.evaluate('''source=>{
            const probe=source.cloneNode(true);
            probe.querySelector('.notice-byline')?.remove();
            probe.style.cssText='position:absolute;visibility:hidden;width:240px;max-width:none';
            const text=probe.querySelector('.notice-action strong'),time=probe.querySelector('time');
            time.textContent='12:15';
            source.after(probe);
            try {
                const results=[];
                for(const width of [70,225]){
                    const first=document.createElement('span'),last=document.createElement('span');
                    first.style.cssText='display:inline-block;width:210px;height:12px';
                    last.style.cssText='display:inline-block;width:'+width+'px;height:12px';
                    text.replaceChildren(first,' ',last);
                    const a=first.getBoundingClientRect(),b=last.getBoundingClientRect(),t=time.getBoundingClientRect();
                    results.push([b.top-a.top,t.top-b.top,probe.getBoundingClientRect().right-t.right]);
                }
                return results;
            }finally{probe.remove();}
        }''')
        assert all(r[0]>8 and abs(r[2])<2 for r in wrapping),wrapping
        assert abs(wrapping[0][1])<6 and wrapping[1][1]>7,wrapping
    page.set_viewport_size({'width':540,'height':852})
    assert_feed_header()
    compact=page.locator('.filter-results').get_by_role('button',name='Компактно',exact=True)
    expect(compact).to_have_attribute('aria-pressed','true')
    expect(page.locator('.feed-display-switch')).to_have_count(1)
    expect(button('Полный текст')).to_have_count(0)
    for width in (320,393,540):
        page.set_viewport_size({'width':width,'height':852})
        assert compact.evaluate('''btn=>{
            const reset=btn.nextElementSibling;
            if(!reset.matches('.filter-reset'))return false;
            const a=btn.getBoundingClientRect(),b=reset.getBoundingClientRect();
            const count=btn.previousElementSibling.getBoundingClientRect();
            return count.right<=a.left && a.right<=b.left && a.height<=b.height &&
                Math.abs(a.top+a.height/2-b.top-b.height/2)<1 && b.right<=innerWidth+1;
        }''')
    compact.click()
    expect(compact).to_have_attribute('aria-pressed','false')
    # The inactive toggle is neutral even when the feed uses saturated accents.
    expect(compact).not_to_have_class(re.compile(r'\bselected\b'))
    page.wait_for_function('''()=> {
        const button=document.querySelector('.filter-results .feed-display-switch');
        const style=getComputedStyle(button);
        return [style.color,style.borderTopColor,style.backgroundColor,getComputedStyle(button.querySelector('svg')).color]
            .every(value=>{const [r,g,b]=value.match(/[0-9]+/g);return r===g && g===b;});
    }''',timeout=3000)
    assert_feed_header()
    page.set_viewport_size({'width':393,'height':852})
    assert_no_horizontal_overflow()
    expect(page.locator('.content')).not_to_have_class(re.compile(r'feed-compact'))
    expect(page.locator('.feed-event-body pre code')).to_have_text('value = 1')
    expect(page.locator('.feed-event-body')).to_contain_text('Конец полного комментария без сокращения.')
    assert page.locator('.feed-event-body').evaluate("el=>el.scrollHeight<=el.clientHeight+1")
    feed_mention=page.locator('.feed-event-body .user-mention')
    # The enclosing mention also contains avatar fallback initials.
    expect(feed_mention.locator('.user-name')).to_have_text('Анна Смирнова')
    avatar_loaded(feed_mention,17)
    feed_mention.click()
    expect(page.locator('.overlay').get_by_role('heading',name='Анна Смирнова',exact=True)).to_be_visible()
    button('Закрыть').click()
    compact.click()
    expect(compact).to_have_attribute('aria-pressed','true')
    expect(page.locator('.content')).to_have_class(re.compile(r'feed-compact'))
    avatar_loaded(page.locator('.notification-card'), 17)
    snapshot('notifications')
    mark=page.locator('.filter-results > .feed-mark-read')
    dots=page.locator('.content .notification-card .notification-dot.unread')
    expect(mark).to_be_visible()
    expect(mark).to_have_text(str(dots.count()))
    expect(mark.locator('.notification-dot.unread')).to_be_visible()
    assert mark.evaluate("""btn=>{
        const mode=btn.nextElementSibling;
        return mode.matches('.feed-display-switch') &&
            btn.getBoundingClientRect().right<=mode.getBoundingClientRect().left;
    }""")
    mark.click()
    expect(mark).to_be_hidden()
    expect(dots).to_have_count(0)
    expect(activated.locator('.notification-dot.local-read')).to_have_count(2)
    read_ids=page.evaluate('window.__taskyFixture.readIds()')
    assert 'active' in read_ids and 'resp' not in read_ids and 'other-task-notice' not in read_ids
    expect(button('На устройстве')).to_have_count(0)
    nav('Настройки')
    page.locator('.content .menu-item').filter(has_text='Уведомления устройства').click()
    page.get_by_label('График уведомлений', exact=True).wait_for()
    # Simulate a system notification click from the device-notification settings.
    page.evaluate('window.__taskyFixture.openNotification()')
    heading('Лента').wait_for()
    page.get_by_text('Вас упомянули в комментарии', exact=True).wait_for()
    nav('Настройки')
    page.locator('.content .menu-item').filter(has_text='Уведомления устройства').click()
    sounds=page.get_by_label('Включить звуки приложения', exact=True)
    expect(sounds).not_to_be_checked()
    sounds.check()
    assert page.evaluate('''() => {
        const p=window.TaskyPreferences, cfg=p.defaults().sounds;
        cfg.enabled=true;
        const batch=[{type:'task_comment_created',owner_id:17,readed:0},
            {type:'task_comment_mention',owner_id:17,readed:1}];
        const high=p.prioritySound(batch,cfg,10);
        cfg.unreadOnly=true;
        return [high,p.prioritySound(batch,cfg,10),p.prioritySound(batch,cfg,17)??null];
    }''')==['mention','comment',None]
    page.get_by_text('Сигналы по событиям',exact=True).click()
    assert page.evaluate('''() => {
        const p=window.TaskyPreferences,c=p.defaults().sounds;
        c.enabled=true;
        const move={type:'project_moved',data:{old_id:1,new_id:2},owner_id:17,readed:0};
        const join={type:'task_coworker_attach',data:{users:[17,10],coworker_id:17},owner_id:17,readed:0};
        const result=[p.prioritySound([move,join],c,10),p.prioritySound([join],c,22)];
        c.events.joined.tone=0;
        return [...result,p.prioritySound([join,move],c,10),p.prioritySound([join],c,10)??null];
    }''')==['joined','member','stage',None]
    page.get_by_label('Звук · Меня добавили в участники',exact=True).select_option('11')
    page.get_by_label('Звук · Смена статуса (этап проекта)',exact=True).select_option('12')
    page.get_by_role('checkbox',name='Смена статуса (этап проекта)',exact=True).uncheck()
    page.get_by_label('Звук · Ответ ИИ',exact=True).select_option('5')
    page.get_by_label('График уведомлений', exact=True).select_option('week')
    unread_only = page.get_by_text('Только непрочитанные в Tasky и на этом устройстве.', exact=False)
    expect(unread_only).to_be_visible()
    page.get_by_label('Начало рабочего времени', exact=True).fill('08:00')
    page.get_by_label('Конец рабочего времени', exact=True).fill('15:00')
    page.get_by_label('Сб', exact=True).check()
    page.evaluate('document.querySelector(".page-scroll").scrollTo(0,document.querySelector(".page-scroll").scrollHeight)')
    assert page.locator('.topbar .page-save').evaluate('el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1}')
    page.locator('.schedule-editor').evaluate("el => el.dataset.oldEditor='1'")
    button('Сохранить настройки').click()
    expect(page.locator('.schedule-editor[data-old-editor]')).to_have_count(0)
    expect(page.get_by_label('График уведомлений', exact=True)).to_have_value('week')
    expect(unread_only).to_be_visible()
    expect(sounds).to_be_checked()
    page.get_by_text('Сигналы по событиям',exact=True).click()
    expect(page.get_by_label('Звук · Ответ ИИ',exact=True)).to_have_value('5')
    expect(page.get_by_label('Звук · Меня добавили в участники',exact=True)).to_have_value('11')
    expect(page.get_by_label('Звук · Смена статуса (этап проекта)',exact=True)).to_have_value('12')
    expect(page.get_by_role('checkbox',name='Смена статуса (этап проекта)',exact=True)).not_to_be_checked()
    expect(page.get_by_label('Сб', exact=True)).to_be_checked()
    page.get_by_label('График уведомлений', exact=True).select_option('cycle')
    page.get_by_label('Рабочих дней подряд', exact=True).fill('2')
    page.get_by_label('Выходных дней подряд', exact=True).fill('3')
    page.get_by_label('Первый рабочий день цикла', exact=True).fill('2026-12-03')
    page.locator('.schedule-editor').evaluate("el => el.dataset.oldEditor='1'")
    button('Сохранить настройки').click()
    expect(page.locator('.schedule-editor[data-old-editor]')).to_have_count(0)
    expect(page.get_by_label('График уведомлений', exact=True)).to_have_value('cycle')
    expect(page.get_by_label('Выходных дней подряд', exact=True)).to_have_value('3')
    expect(page.get_by_label('Первый рабочий день цикла', exact=True)).to_have_value('2026-12-03')
    snapshot('notification-schedule-cycle')
    nav('Настройки')
    page.get_by_text('Рабочие пространства', exact=True).click()
    person = page.locator('.person-card').filter(has_text='Анна Смирнова')
    person.wait_for()
    avatar_loaded(person, 17)
    old_photo = person.locator('img').get_attribute('src')
    person.click()
    expect(page.locator('.overlay').get_by_text('E-mail', exact=True)).to_have_count(0)
    avatar_loaded(page.locator('.overlay'), 17)
    button('Установить фото').click()
    button('Выбрать JPEG или PNG').click()
    page.get_by_text('фото.png', exact=True).wait_for()
    button('Загрузить').click()
    wait_req('setUserPhoto')
    assert last_req('setUserPhoto')['body']['type'] == 'image/png'
    page.locator('.overlay').wait_for(state='detached')

    # Uploaded photos invalidate mounted avatars without reinstalling the app.
    avatar_loaded(page.locator('.person-card').filter(has_text='Анна Смирнова'), 17)
    changed_photo = page.locator('.person-card').filter(has_text='Анна Смирнова').locator('img').get_attribute('src')
    assert changed_photo != old_photo
    missing_photo = page.locator('.person-card').filter(has_text='Максим Орлов')
    expect(missing_photo.locator('.avatar-media')).to_have_attribute('data-avatar-state', 'fallback')
    expect(missing_photo.locator('img')).to_have_count(0)

    # Real task URLs and accessible named controls replace the expert forms.
    nav('Настройки')
    button('Проверить обновления').click()
    expect(page.locator('.update-control .update-details')).to_have_text('Установлена последняя версия 9.8.7')
    expect(button('Скачать и установить обновление')).to_be_hidden()
    button('Проверить обновления').click()
    expect(page.locator('.update-control .update-details')).to_have_text('Доступна версия 9.8.8')
    expect(page.locator('.settings-update-row .update-installed')).to_have_text('9.8.8')
    expect(button('Скачать и установить обновление').locator('svg')).to_be_visible()
    button('Скачать и установить обновление').click()
    page.wait_for_function('window.__updateInstalls === 2')
    expect(page.locator('.update-control .update-title')).to_have_text('Установка обновления…')
    page.evaluate("window.__taskyFixture.updateState({phase:'idle'})")
    expect(page.get_by_text('Все методы API', exact=True)).to_have_count(0)
    page.get_by_text('Открыть ссылку на задачу', exact=True).click()
    page.get_by_label('Ссылка Tasky', exact=True).fill('https://d2118.tasky.online/tasks/5513')
    button('Открыть').click()
    heading('Обновлённый договор').wait_for()
    page.evaluate("window.__taskyFixture.openLink('https://d2118.tasky.online/tasks/5513')")
    heading('Обновлённый договор').wait_for()
    nav('Настройки')
    page.get_by_text('Приложение', exact=True).click()
    expect(page.locator('.overlay').get_by_text('Открывать ссылки Tasky',exact=True)).to_be_visible()
    expect(page.locator('.overlay').get_by_text('Иконки проектов',exact=True)).to_be_visible()
    page.get_by_text('Изображения', exact=True).click()
    page.get_by_label('Автоматически загружать превью', exact=True).select_option('no')
    button('Сохранить').click()
    page.locator('.overlay').wait_for(state='detached')
    page.get_by_text('Приложение', exact=True).click()
    expect(page.locator('.overlay').get_by_text('Автоматическая загрузка превью: выкл.', exact=True)).to_be_visible()
    button('Закрыть').click()
    before_preview = page.evaluate("window.__nativeRequests.filter(r=>r.command==='previewImage').length")
    page.get_by_text('Открыть ссылку на задачу', exact=True).click()
    page.get_by_label('Ссылка Tasky', exact=True).fill('https://d2118.tasky.online/tasks/5513')
    button('Открыть').click()
    heading('Обновлённый договор').wait_for()
    manual_preview=button('Просмотр Макет в описании')
    manual_preview.scroll_into_view_if_needed()
    expect(manual_preview.locator('img')).to_have_count(0)
    assert page.evaluate("window.__nativeRequests.filter(r=>r.command==='previewImage').length") == before_preview
    button('Загрузить превью Макет в описании').click()
    expect(manual_preview.locator('img')).to_be_visible()
    page.get_by_role('button', name=re.compile('^Комментарии')).click()
    remote_manual=button('Просмотр Изображение по ссылке')
    remote_manual.scroll_into_view_if_needed()
    expect(remote_manual.locator('img')).to_have_count(0)
    button('Загрузить превью Изображение по ссылке').click()
    expect(remote_manual.locator('img')).to_be_visible()
    nav('Настройки')
    signed_out_profile = page.evaluate('window.__taskyFixture.activeProfileId()')
    button('Выйти из подключения').click()
    button('Подтвердить').click()
    page.get_by_label('API-ключ', exact=True).wait_for()
    assert page.evaluate('window.__taskyFixture.history()') is None
    assert page.evaluate('id => window.__taskyFixture.history(id)', signed_out_profile) == 5513
    assert len(page.evaluate('window.__taskyFixture.profiles()')) == 1
    expect(page.locator('.profile-item')).to_have_count(1)
    assert not errors, errors

    # A fresh UI instance restores only the persisted ID, then verifies it with
    # getTask. Server changes and failed refreshes must not fabricate a new last task.
    restored = browser.new_page(viewport={'width':393,'height':852}, is_mobile=True,
                                has_touch=True, color_scheme='light')
    restored_errors = []
    restored.on('pageerror', lambda error: restored_errors.append(str(error)))
    restored.set_content(html)
    for path in [assets/'spec.js',assets/'project-icons.js',assets/'api.js',ROOT/'tests/mock-bridge.js',assets/'avatars.js',assets/'reports.js',assets/'ui-state.js']:
        code = path.read_text()
        restored.add_script_tag(content=code)
    restored.evaluate('window.__taskyFixture.seedProfiles(); window.__taskyFixture.setHistory(5513)')
    restored.evaluate('window.__fixtureDisableAutoRefresh=true;window.__fixtureManualPagination=true')
    restored.evaluate('''()=>{
        const fixture=window.__taskyFixture,state=fixture.exportLocalState();
        state.uiStates[state.activeProfileId]={timerDockMode:'collapsed'};
        state.extras={};
        fixture.importLocalState(state);
    }''')
    restored.add_script_tag(content=(assets/'app.js').read_text())
    restored_dock = restored.locator('.timer-dock')
    expect(restored_dock).to_have_attribute('data-task-id','5513')
    expect(restored_dock).to_have_attribute('data-timer-status','paused')
    restored.wait_for_function("window.__requests.some(r => r.operation==='getTask' && r.url.endsWith('/5513'))")
    expect(restored_dock).to_have_class(re.compile('collapsed'))
    restored_dock.locator('.dock-toggle').click()
    expect(restored_dock.locator('.timer-dock-main')).to_be_visible()
    restored.screenshot(path=str(shots/'timer-history-restored.png'),animations='disabled')
    restored.get_by_role('button',name='Скрыть плашку таймера',exact=True).click()
    expect(restored_dock).to_have_count(0)
    restored.wait_for_function("window.__nativeRequests.some(r=>r.command==='timerDock'&&r.action==='write'&&r.collapsed?.hidden===true)")
    restored.wait_for_timeout(1300)
    restored.evaluate('window.taskyResume()')
    restored.wait_for_timeout(400)
    expect(restored_dock).to_have_count(0)
    mini=restored.locator('.topbar .header-timer')
    expect(mini).to_be_visible()
    assert mini.inner_text().strip()
    expect(mini.locator('.timer-digits,svg')).to_have_count(0)
    mini.click()
    expect(restored_dock.locator('.timer-dock-main')).to_be_visible()
    expect(mini).to_have_count(0)
    restored_dock.locator('.dock-close').click()
    assert restored.evaluate('window.__taskyFixture.history()') == 5513

    restored.evaluate('window.__taskyFixture.remoteStart(5516,120)')
    restored.wait_for_timeout(1300)
    restored.evaluate('window.taskyResume()')
    restored.wait_for_function('window.__taskyFixture.history() === 5516')
    expect(mini).to_be_visible()
    mini.click()
    expect(restored_dock).to_have_attribute('data-task-id','5516')
    expect(restored_dock).to_have_attribute('data-timer-status','running')
    restored.wait_for_function('window.__taskyFixture.history() === 5516')

    # A concurrent timer never silently pauses the existing one.
    restored.get_by_role('button',name='Запустить таймер задачи #5513',exact=True).click()
    restored.get_by_role('heading',name='Трекер занят',exact=True).wait_for()
    assert restored.evaluate('window.__taskyFixture.task(5516).start_stamp') is not None
    assert restored.evaluate("window.__requests.filter(r=>r.operation==='taskTimer'&&JSON.parse(r.body.text).action==='pause').length") == 0
    restored.get_by_role('button',name='Закрыть',exact=True).click()
    expect(restored_dock).to_have_attribute('data-task-id','5516')

    restored.wait_for_timeout(1300)
    restored.evaluate('window.__taskyFixture.failNextTimerRead(); window.taskyResume()')
    expect(restored_dock.locator('.timer-dock-state')).to_contain_text('не удалось обновить')
    assert restored.evaluate('window.__taskyFixture.history()') == 5516

    restored.evaluate('window.__taskyFixture.remotePause()')
    restored.wait_for_timeout(1300)
    restored.evaluate('window.taskyResume()')
    expect(restored_dock).to_have_attribute('data-timer-status','paused')
    expect(restored_dock).to_have_attribute('data-task-id','5516')

    restored.evaluate('window.__taskyFixture.setResponsible(5516,17)')
    restored.wait_for_timeout(1300)
    restored.evaluate('window.taskyResume()')
    expect(restored_dock).to_have_count(0)
    restored.wait_for_function('window.__taskyFixture.history() === null')
    assert not restored_errors, restored_errors
    restored.close()
    desktop_page = browser.new_page(viewport={'width':1000,'height':650}, color_scheme='light')
    desktop_errors=[]
    desktop_page.on('pageerror', lambda error: desktop_errors.append(str(error)))
    desktop_page.set_content(html.replace('</head>', '<style>'+(assets/'desktop.css').read_text()+'</style></head>'))
    desktop_page.evaluate('''() => {
        window.__taskyDesktopPreview=true;window.__fixtureDisableAutoRefresh=true;window.__fixtureManualPagination=true;
        const store=window.__railStore={};
        Object.defineProperty(window,'localStorage',{configurable:true,value:{
            getItem:key=>store[key]??null,setItem:(key,value)=>{store[key]=String(value)},removeItem:key=>{delete store[key]}
        }});
    }''')
    for path in [assets/'spec.js',assets/'project-icons.js',assets/'api.js',ROOT/'tests/mock-bridge.js',assets/'avatars.js',assets/'reports.js',assets/'ui-state.js']:
        desktop_page.add_script_tag(content=path.read_text())
    desktop_page.evaluate('''() => {
        const fixture=window.__taskyFixture;fixture.seedProfiles();const state=fixture.exportLocalState();
        state.uiStates[state.activeProfileId]={appearance:{mode:'system',first:'#274c77',second:'#b56576',gradient:true,intensity:85,noise:true,noiseIntensity:50,pattern:'diamonds',patternElements:true}};
        fixture.importLocalState(state);
    }''')
    desktop_page.add_script_tag(content=(assets/'app.js').read_text())
    # Genuine pointer hover: a transparent task card must change its fill,
    # keep the wallpaper visible, and revert on mouse leave in both themes.
    desktop_page.locator('.task-row[data-task-row-id="5513"]').wait_for()
    rail=desktop_page.locator('.desktop-companion')
    expect(rail).to_be_hidden()
    assert rail.locator('.desktop-companion-list').evaluate('el=>!el.childElementCount')
    desktop_page.set_viewport_size({'width':1680,'height':860})
    grip=rail.locator('.rail-resize')
    expect(grip).to_be_visible()
    before=rail.bounding_box()['width']
    box=grip.bounding_box()
    x,y=box['x']+box['width']/2,box['y']+100
    desktop_page.mouse.move(x,y)
    desktop_page.mouse.down()
    desktop_page.mouse.move(x+120,y,steps=6)
    desktop_page.mouse.up()
    assert rail.bounding_box()['width']>before+90
    grip.dblclick()
    assert abs(rail.bounding_box()['width']-before)<2
    desktop_page.set_viewport_size({'width':1000,'height':650})
    expect(rail).to_be_hidden()
    hover_row=desktop_page.locator('.task-row[data-task-row-id="5513"]')
    hover_row.wait_for()
    for scheme in ['light','dark']:
        desktop_page.emulate_media(color_scheme=scheme)
        desktop_page.wait_for_function('scheme=>document.documentElement.dataset.theme===scheme',arg=scheme)
        desktop_page.mouse.move(1,1)
        original=hover_row.evaluate('el=>getComputedStyle(el).backgroundColor')
        assert original.startswith('rgba(') and original.endswith(', 0.72)'),original
        hover_row.locator('.task-row-main').hover()
        assert hover_row.evaluate('el=>el.matches(":hover")')
        hovered=hover_row.evaluate('el=>getComputedStyle(el).backgroundColor')
        assert hovered!=original and hovered.startswith('rgba(') and hovered.endswith(', 0.72)'),(original,hovered)
        assert hover_row.locator('.task-row-main').evaluate('el=>getComputedStyle(el).backgroundColor')=='rgba(0, 0, 0, 0)'
        desktop_page.mouse.move(1,1)
        assert hover_row.evaluate('el=>getComputedStyle(el).backgroundColor')==original
    desktop_page.emulate_media(color_scheme='light')
    desktop_page.locator('.task-row-main').filter(has_text='Подготовить договор для клиента').click()
    check_task_facts(desktop_page)
    for scheme in ['dark','light']:
        desktop_page.emulate_media(color_scheme=scheme)
        desktop_page.wait_for_function('scheme=>document.documentElement.dataset.theme===scheme',arg=scheme)
        check_editor_fill(desktop_page.locator('.task-description .rich-editor'),True)
    preview_tile=desktop_page.get_by_role('button',name='Просмотр Макет в описании',exact=True)
    preview_tile.scroll_into_view_if_needed()
    preview=preview_tile.locator('.inline-preview-zoom')
    preview.scroll_into_view_if_needed()
    preview.wait_for(state='visible')
    # Normal wheel over clipped preview scrolls its ancestor, never the image.
    offsets="el => {let n=el,total=window.scrollY;while(n){if(n!==document.scrollingElement)total+=n.scrollTop;n=n.parentElement;}return total;}"
    preview.hover()
    before=preview.evaluate(offsets)
    desktop_page.mouse.wheel(0,160)
    desktop_page.wait_for_timeout(350)
    after=preview.evaluate(offsets)
    if after==before:
        desktop_page.mouse.wheel(0,-160)
        desktop_page.wait_for_timeout(350)
        after=preview.evaluate(offsets)
    assert after!=before, (before,after)
    expect(preview).not_to_have_class(re.compile(r'zoomed'))
    preview.scroll_into_view_if_needed()
    preview.hover()
    desktop_page.keyboard.down('Control')
    try:
        desktop_page.mouse.wheel(0,-240)
        expect(preview).to_have_class(re.compile(r'zoomed'))
    finally:
        desktop_page.keyboard.up('Control')
    desktop_page.get_by_role('button',name='Сбросить масштаб превью Макет в описании',exact=True).click()
    # A rail uses the same event cards and retains the exact click within a group.
    desktop_page.set_viewport_size({'width':1680,'height':860})
    desktop_page.evaluate('''() => {
        const d=new Date(),date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
        window.__fixtureExtraNotifications=[1,2,3].map(i=>({id:'rail-'+i,owner_id:17,task_id:5513,
            type:'timer_start',readed:1,date:date+' 12:1'+(7-i)+':00',data:{work_time:751}}));
        window.__fixtureExtraNotifications.push({id:'rail-other',owner_id:17,task_id:5516,
            type:'timer_pause',readed:0,date:date+' 11:10:00',data:{work_time:1}});
    }''')
    desktop_page.get_by_role('navigation',name='Разделы').get_by_role('button',name='Лента',exact=True).click()
    main_mode=desktop_page.locator('.content .feed-display-switch')
    if main_mode.get_attribute('aria-pressed')=='true':
        main_mode.click()
    expect(main_mode).to_have_attribute('aria-pressed','false')
    timers=desktop_page.locator('.content .notification-card').filter(has_text='Таймер запущен · 00:12:31')
    timers.nth(1).locator('.notice-action').click()
    selected=rail.locator('.rail-notice.active')
    expect(selected).to_have_attribute('data-notice-id','rail-2')
    expect(rail.locator('.rail-notice.selected-run')).to_have_count(3)
    expect(rail.locator('[data-notice-id="rail-other"].selected-run')).to_have_count(0)
    expect(rail.locator('[data-notice-id="rail-3"].run-end')).to_have_count(1)
    assert selected.evaluate('''el=>{
        const time=el.querySelector('time'),action=el.querySelector('.notice-action');
        return Math.abs(time.getBoundingClientRect().top-action.getBoundingClientRect().top)<5 &&
            getComputedStyle(el).boxShadow!=='none' && el.scrollWidth<=el.clientWidth+1;
    }''')
    switch=rail.locator('.feed-display-switch')
    expect(switch).to_have_attribute('aria-pressed','true')
    switch.click()
    expect(switch).to_have_attribute('aria-pressed','false')
    switch.click()
    expect(switch).to_have_attribute('aria-pressed','true')
    expect(rail.locator('.feed-mark-read')).to_be_visible()
    rail.locator('.feed-mark-read').click()
    expect(rail.locator('.feed-mark-read')).to_be_hidden()
    expect(rail.locator('[data-notice-id="rail-other"] .notification-dot.local-read')).to_be_visible()
    expect(rail.locator('.filter-reset')).to_be_visible()
    expect(rail.locator('.rail-filter-open')).to_be_visible()
    desktop_page.wait_for_function("()=>window.__taskyFixture.preferences().railFeedDisplay==='compact' && window.__taskyFixture.preferences().feedDisplay==='full'")
    rail.get_by_role('button',name='К ленте',exact=True).click()
    expect(main_mode).to_have_attribute('aria-pressed','false')
    desktop_page.get_by_role('navigation',name='Разделы').get_by_role('button',name='Настройки',exact=True).click()
    # Desktop preview has no Electron bridge. Report rendering failures before clicking the menu.
    settings=desktop_page.locator('.content')
    entry=settings.locator('[data-settings-entry="Настройки ленты"]')
    entry.or_(settings.locator('.error:visible')).first.wait_for()
    assert not desktop_errors, desktop_errors
    assert not settings.locator('.error:visible').count(), settings.inner_text()
    expect(settings.locator('.app-version')).to_contain_text(' · ПК · ')
    entry.click()
    share=desktop_page.get_by_role('checkbox',name='Общие фильтры и режим отображения для обеих лент')
    expect(share).not_to_be_checked()
    share.check()
    desktop_page.locator('.sheet-actions').get_by_role('button',name='Сохранить',exact=True).click()
    desktop_page.wait_for_function("()=>window.__taskyFixture.preferences().sharedFeeds===true")
    desktop_page.get_by_role('navigation',name='Разделы').get_by_role('button',name='Лента',exact=True).click()
    timers.nth(1).locator('.notice-action').click()
    expect(switch).to_have_attribute('aria-pressed','false')
    switch.click()
    rail.get_by_role('button',name='К ленте',exact=True).click()
    expect(main_mode).to_have_attribute('aria-pressed','true')
    # Wide screens keep both lists, but the main feed must not be duplicated.
    desktop_page.set_viewport_size({'width':2100,'height':900})
    expect(rail).to_have_count(1)
    timers.nth(1).locator('.notice-action').click()
    expect(rail).to_have_count(2)
    expect(desktop_page.locator('.notice-rail .rail-notice.active')).to_have_attribute('data-notice-id','rail-2')
    expect(desktop_page.locator('.extra-rail .desktop-task-link').first).to_be_visible()
    assert desktop_page.evaluate('''()=>{
        const [left,right]=[...document.querySelectorAll('.desktop-companion')].map(e=>e.getBoundingClientRect());
        const main=document.querySelector('.page-scroll').getBoundingClientRect();
        return left.width>=260 && right.width>=260 && left.right<=right.left+1 && right.right<=main.left+1 && main.width>=832;
    }''')
    recent_grip=desktop_page.get_by_role('separator',name='Ширина недавних задач')
    feed_grip=desktop_page.get_by_role('separator',name='Ширина миниленты')
    def sizes():
        return tuple(int(g.get_attribute('aria-valuenow')) for g in (recent_grip,feed_grip))
    recent0,feed0=sizes()
    recent_grip.press('ArrowRight')
    assert sizes()==(recent0+16,feed0)
    feed_grip.press('ArrowRight')
    assert sizes()==(recent0+16,feed0+16)
    assert desktop_page.evaluate("['recent','feed'].map(k=>Number(window.__railStore['mwTasky.railWidth.'+k]))")==[recent0+16,feed0+16]
    desktop_page.set_viewport_size({'width':1680,'height':860})
    expect(rail).to_have_count(1)
    expect(rail.locator('.rail-notice.active')).to_have_attribute('data-notice-id','rail-2')
    expect(feed_grip).to_have_attribute('aria-valuenow',str(feed0+16))
    desktop_page.set_viewport_size({'width':2100,'height':900})
    expect(rail).to_have_count(2)
    assert sizes()==(recent0+16,feed0+16)
    recent_grip.dblclick()
    assert sizes()==(recent0,feed0+16)
    feed_grip.dblclick()
    assert sizes()==(recent0,feed0)
    first_recent=desktop_page.locator('.recent-rail .desktop-companion-list > .desktop-task-link:first-child.active')
    expect(first_recent).to_have_attribute('data-recent-id','5513')
    desktop_page.locator('.notice-rail [data-notice-id="rail-other"] .notice-action').click()
    expect(first_recent).to_have_attribute('data-recent-id','5516')
    desktop_page.wait_for_function("()=>Number(window.__taskyFixture.preferences().recentTaskIds?.[0])===5516")
    expect(desktop_page.locator('.recent-rail [data-recent-id="5516"]')).to_have_count(1)
    desktop_page.locator('.recent-rail [data-recent-id="5513"]').click()
    expect(first_recent).to_have_attribute('data-recent-id','5513')
    desktop_page.wait_for_function("()=>Number(window.__taskyFixture.preferences().recentTaskIds?.[0])===5513")
    expect(desktop_page.locator('.recent-rail [data-recent-id="5513"]')).to_have_count(1)
    nav_sections=desktop_page.get_by_role('navigation',name='Разделы')
    def open_display():
        nav_sections.get_by_role('button',name='Настройки',exact=True).click()
        desktop_page.locator('[data-settings-entry="Отображение"]').click()
    open_display()
    options=desktop_page.locator('.display-options')
    options.get_by_role('checkbox',name='Ответственный',exact=True).uncheck()
    options.get_by_role('checkbox',name='Номер задачи',exact=True).check()
    options.get_by_role('checkbox',name='Приоритет',exact=True).check()
    preview=options.locator('.layout-preview')
    expect(preview.locator('.preview-list .task-title')).to_be_visible()
    sample=preview.locator('.task-title').inner_text()
    assert sample
    expect(preview.locator('.list-task-number')).to_have_text(re.compile(r'^#[0-9]+$'))
    expect(preview.locator('[data-task-row-id],[data-task-timer-id]')).to_have_count(0)
    preview.locator('.task-title').first.evaluate('el=>el.parentElement.click()')
    expect(options).to_be_visible()
    expect(preview.locator('[data-layout-key=assignee]')).to_have_count(0)
    priority=preview.get_by_role('button',name='Приоритет',exact=True)
    priority.click()
    keep=options.get_by_role('checkbox',name='Не обрезать текст',exact=True)
    expect(keep).not_to_be_checked()
    keep.check()
    expect(priority).to_have_class(re.compile(r'\bkeep-text\b'))
    caption=options.get_by_role('checkbox',name='Показывать название',exact=True)
    expect(caption).to_be_checked()
    caption.uncheck()
    expect(priority.locator('.field-caption')).to_have_count(0)
    options.get_by_role('button',name='По словам',exact=True).click()
    expect(priority).to_have_attribute('data-field-wrap','words')
    preview.locator('[data-layout-key=projects]').click()
    expect(options.locator('.field-wrap-options')).to_have_count(0)
    expect(preview.locator('[data-layout-key=closed]')).to_be_visible()
    completion=preview.locator('[data-layout-key=completion]')
    completion.click()
    expect(options.locator('.field-wrap-options')).to_have_count(0)
    expect(options.locator('.layout-caption')).to_have_count(0)
    completion.drag_to(preview.locator('[data-layout-key=title]'))
    expect(preview).to_have_attribute('data-first-field','title')
    priority.drag_to(preview.locator('[data-layout-key=title]'))
    expect(preview).to_have_attribute('data-first-field','65a1f0c2e4b0a1b2c3d4e5f7')
    preview.locator('[data-layout-key=title]').click()
    options.get_by_role('button',name='С новой строки',exact=True).click()
    priority.click()
    alignment=options.locator('.field-align-options')
    alignment.get_by_role('button',name='По центру',exact=True).click()
    def verify_placement(item,center):
        edges=item.evaluate('''item=>{
            const line=item.closest('.layout-line').getBoundingClientRect(),box=item.getBoundingClientRect();
            return [box.left-line.left,line.right-box.right];
        }''')
        assert edges[0]>10 and (abs(edges[0]-edges[1])<2 if center else abs(edges[1])<2),edges
    verify_placement(priority,True)
    alignment.get_by_role('button',name='Справа',exact=True).click()
    verify_placement(priority,False)
    options.locator('.card-mode-tabs [data-mode=vertical]').click()
    expect(preview.locator('.task-title')).to_have_text(sample)
    expect(options.get_by_role('checkbox',name='Ответственный',exact=True)).to_be_checked()
    expect(options.get_by_role('checkbox',name='Приоритет',exact=True)).not_to_be_checked()
    options.get_by_role('checkbox',name='Проекты и этапы',exact=True).uncheck()
    options.locator('.card-mode-tabs [data-mode=horizontal]').click()
    expect(options.get_by_role('checkbox',name='Проекты и этапы',exact=True)).to_be_checked()
    expect(preview).to_have_attribute('data-first-field','65a1f0c2e4b0a1b2c3d4e5f7')
    options.get_by_role('checkbox',name='События в комментариях',exact=True).uncheck()
    desktop_page.locator('.sheet-actions').get_by_role('button',name='Сохранить',exact=True).click()
    expect(options).to_have_count(0)
    nav_sections.get_by_role('button',name='Задачи',exact=True).click()
    changed=desktop_page.locator('.content .tasks-list [data-task-row-id="5513"]')
    expect(changed.locator('.layout-line').first).to_contain_text('Высокий')
    expect(changed.locator('.keep-text')).to_contain_text('Высокий')
    verify_placement(changed.locator('.keep-text'),False)
    priority_widths=changed.evaluate('''row=>{
        const run=document.createElement('div');
        run.className='layout-run';
        run.style.cssText='position:absolute;visibility:hidden;width:240px';
        const first=document.createElement('span'),second=document.createElement('span');
        for(const node of [first,second]){
            node.style.cssText='white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font:14px monospace';
            node.textContent='123456789012345678';
            run.append(node);
        }
        row.append(run);
        const sizes=()=>[first.clientWidth,second.clientWidth,run.scrollWidth,run.clientWidth];
        try{
            const natural=first.scrollWidth;
            first.className='keep-text';
            const a=sizes();
            second.className='keep-text';
            const both=sizes();
            first.className='';
            const b=sizes();
            return {natural,a,b,both};
        } finally {run.remove();}
    }''')
    for key,index in [('a',0),('b',1)]:
        widths=priority_widths[key]
        assert widths[index]>=priority_widths['natural']-1 and widths[1-index]<widths[index],priority_widths
    both=priority_widths['both']
    assert 0<both[0]<priority_widths['natural'] and abs(both[0]-both[1])<=1 and both[2]<=both[3]+1,priority_widths
    expect(changed.locator('[data-layout-key="65a1f0c2e4b0a1b2c3d4e5f7"]')).to_have_attribute('data-field-wrap','words')
    expect(changed.locator('.layout-line').nth(1).locator('.task-row-main')).to_be_visible()
    expect(changed.locator('.list-task-number')).to_have_text('#5513')
    expect(changed.locator('.task-assignee')).to_have_count(0)
    expect(changed.locator('.layout-line').nth(1).locator('.task-state-button')).to_have_count(1)
    assert changed.evaluate('''row=>{
        const lines=row.querySelectorAll('.layout-line'),box=row.querySelector('.task-state-button').getBoundingClientRect();
        return box.height<=24.5 && Math.abs(lines[0].getBoundingClientRect().left-lines[1].getBoundingClientRect().left)<1 &&
            Math.abs(lines[0].getBoundingClientRect().left-row.getBoundingClientRect().left)<14;
    }''')
    verify_project_strip(changed)
    expect(changed.locator('.enum-values')).to_contain_text('Высокий')
    expect(changed.locator('[data-layout-key="65a1f0c2e4b0a1b2c3d4e5f7"] .field-caption')).to_have_count(0)
    prior_size=desktop_page.viewport_size
    desktop_page.set_viewport_size({'width':390,'height':820})
    expect(changed.locator('.list-task-number')).to_have_count(0)
    expect(changed.locator('.task-assignee')).to_be_visible()
    desktop_page.set_viewport_size(prior_size)
    expect(changed.locator('.list-task-number')).to_have_text('#5513')
    row_geometry='''row=>{const style=getComputedStyle(row);return [row.getBoundingClientRect().width,
        style.paddingInlineStart,style.paddingBlockStart,style.columnGap,style.gridTemplateColumns]}'''
    actual_geometry=changed.evaluate(row_geometry)
    changed.locator('.task-row-main').click()
    desktop_page.locator('.task-topbar > .task-more-control').click()
    event_option=desktop_page.get_by_role('checkbox',name='События',exact=True)
    expect(event_option).not_to_be_checked()
    event_option.check()
    desktop_page.keyboard.press('Escape')
    open_display()
    expect(options.get_by_role('checkbox',name='События в комментариях',exact=True)).to_be_checked()
    expect(options.get_by_role('checkbox',name='Приоритет',exact=True)).to_be_checked()
    expect(options.locator('.layout-preview')).to_have_attribute('data-first-field','65a1f0c2e4b0a1b2c3d4e5f7')
    priority.click()
    expect(caption).not_to_be_checked()
    expect(keep).to_be_checked()
    expect(alignment.get_by_role('button',name='Справа',exact=True)).to_have_attribute('aria-pressed','true')
    preview_geometry=preview.locator('.task-row').evaluate(row_geometry)
    assert abs(actual_geometry[0]-preview_geometry[0])<2 and actual_geometry[1:4]==preview_geometry[1:4],(actual_geometry,preview_geometry)
    expect(options.get_by_role('button',name='По словам',exact=True)).to_have_attribute('aria-pressed','true')
    options.get_by_role('button',name='Сбросить поля списка задач').click()
    expect(options.locator('.layout-piece').first).to_have_attribute('data-layout-key','completion')
    expect(options.get_by_role('checkbox',name='Приоритет',exact=True)).not_to_be_checked()
    expect(options.get_by_role('checkbox',name='Ответственный',exact=True)).to_be_checked()
    assert not desktop_errors, desktop_errors
    desktop_page.close()
    # Cold start with a fresh JS context and only device storage carried over.
    def restart(saved=None):
        screen=browser.new_page(viewport={'width':393,'height':852},is_mobile=True,has_touch=True,timezone_id='UTC')
        screen.clock.set_fixed_time('2026-12-17T10:00:00Z')
        screen.set_content(html)
        screen.evaluate('''saved=>{
            window.__fixtureDisableAutoRefresh=true;
            window.__fixtureManualPagination=true;
            const store=window.__screenStore={...(saved||{})};
            Object.defineProperty(window,'localStorage',{configurable:true,value:{
                getItem:k=>store[k]??null,setItem:(k,v)=>store[k]=String(v),removeItem:k=>delete store[k]
            }});
        }''',saved)
        for path in [assets/'spec.js',assets/'project-icons.js',assets/'api.js',ROOT/'tests/mock-bridge.js',assets/'avatars.js',assets/'reports.js',assets/'ui-state.js']:
            screen.add_script_tag(content=path.read_text())
        screen.evaluate('window.__taskyFixture.seedProfiles()')
        screen.add_script_tag(content=(assets/'app.js').read_text())
        return screen
    # Opening a read feed item or a task directly leaves unseen siblings alone.
    screen=restart({'task-history-visible':'false'})
    screen.evaluate('''window.__fixtureExtraNotifications=[
        {id:'old',readed:1,task_id:5513},{id:'fresh',readed:0,task_id:5513,data:{comment_id:'66f1c0a2b3e4d5f6a7b8c9d0'}},
        {id:'sibling',readed:0,task_id:5513},{id:'different',readed:0,task_id:5516}
    ].map(e=>({...e,type:'task_event',owner_id:17,title:e.id,date:e.id==='fresh'?'2026-12-01 09:00:00':'2026-12-17 09:00:00'}))''')
    screen.get_by_role('navigation',name='Разделы').get_by_role('button',name='Лента',exact=True).click()
    def open_feed_item(key):
        screen.locator(f'.notification-card[data-list-key="item:{key}"] .notice-action').first.click()
        expect(screen.locator('.task-workspace')).to_have_attribute('data-panel','details')
        expect(screen.locator('.comment-clock').first).to_be_attached()
    open_feed_item('old')
    screen.locator('.task-topbar > .task-more-control').click()
    expect(screen.get_by_role('checkbox',name='События',exact=True)).not_to_be_checked()
    screen.keyboard.press('Escape')
    expect(screen.locator('.overlay')).to_have_count(0)
    assert 'fresh' not in screen.evaluate('window.__taskyFixture.readIds()')
    screen.evaluate('window.taskyBack()')
    open_feed_item('fresh')
    screen.wait_for_function("()=>['fresh','sibling'].every(id=>window.__taskyFixture.readIds().includes(id))")
    assert not {'different','old'}.intersection(screen.evaluate('window.__taskyFixture.readIds()'))
    # The boundary survives local acknowledgement until the first comments visit.
    comments_tab=screen.get_by_role('button',name=re.compile('^Комментарии'))
    # Force both older content above the boundary and a long unread tail.
    screen.locator('.comment-list').evaluate("list=>{list.style.paddingTop='380px';list.style.paddingBottom='1200px'}")
    comments_tab.click()
    divider=screen.locator('.thread-new-divider')
    expect(divider).to_have_text('Новые')
    expect(screen.locator('.thread-new-divider + [data-list-key]')).to_contain_text('Согласовала первый вариант.')
    anchor=divider.evaluate('''async line=>{
        const pane=line.closest('.task-thread-scroll'),list=line.parentElement;
        const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const y=()=>line.getBoundingClientRect().top-pane.getBoundingClientRect().top-pane.clientTop;
        await frame();
        const initial=y(),tail=pane.scrollHeight-pane.scrollTop-pane.clientHeight;
        list.style.paddingTop='470px';await frame();
        return {initial,tail,after:y()};
    }''')
    assert anchor['tail']>100 and abs(anchor['initial']-8)<2 and abs(anchor['after']-8)<2,anchor
    screen.locator('.task-panel-switch').get_by_role('button',name='Карточка').click()
    expect(divider).to_have_count(0)
    comments_tab.click()
    expect(screen.locator('.comment-clock').first).to_be_visible()
    expect(divider).to_have_count(0)
    screen.wait_for_function('''()=>{const p=document.querySelector('.task-thread-scroll');
        return p.clientHeight>0 && p.scrollHeight-p.clientHeight-p.scrollTop<=1}''')
    screen.locator('.comment-list').evaluate("list=>{list.style.paddingTop='';list.style.paddingBottom=''}")
    screen.locator('.task-panel-switch').get_by_role('button',name='Карточка').click()
    screen.evaluate('window.taskyBack()')
    expect(screen.locator('[data-list-key="item:fresh"] .notification-dot.local-read')).to_be_visible()
    screen.evaluate("window.__fixtureExtraNotifications.push({...window.__fixtureExtraNotifications[1],id:'later'})")
    open_feed_item('fresh')
    assert 'later' not in screen.evaluate('window.__taskyFixture.readIds()')
    # A short unread tail should end flush with the bottom, even with a long history.
    screen.locator('.comment-list').evaluate('''list=>{
        list.style.paddingTop='1200px';
        for(const row of list.querySelectorAll('.thread-message'))row.style.cssText='height:55px;overflow:hidden';
    }''')
    screen.get_by_role('button',name=re.compile('^Комментарии')).click()
    screen.wait_for_function("()=>window.__taskyFixture.readIds().includes('later')")
    expect(divider).to_be_visible()
    short_tail=divider.evaluate('''line=>{
        const p=line.closest('.task-thread-scroll');
        return {top:p.scrollTop,gap:p.scrollHeight-p.clientHeight-p.scrollTop};
    }''')
    assert short_tail['top']>0 and abs(short_tail['gap'])<=1,short_tail
    screen.close()
    original=restart()
    original.locator('.task-row[data-task-row-id="5513"] .task-row-main').click()
    original.get_by_role('button',name=re.compile('^Комментарии')).click()
    state=original.evaluate('window.__screenStore')
    original.close()
    reopened=restart(state)
    expect(reopened.locator('.task-topbar .task-name')).to_have_text('Подготовить договор для клиента')
    expect(reopened.locator('.task-workspace')).to_have_attribute('data-panel','comments')
    expect(reopened.locator('.comment-clock')).to_have_text(['09:00','14:30'])
    expect(reopened.locator('.comment-list > .timeline-day').filter(has_text='Вчера')).to_have_count(1)
    reopened.clock.set_fixed_time('2026-12-18T10:00:00Z')
    reopened.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(reopened.locator('.comment-list > .timeline-day').filter(has_text='16 декабря 2026')).to_have_count(1)
    reopened.evaluate('''window.__fixtureExtraNotifications=[
        {id:'today',task_id:5513,owner_id:17,readed:1,type:'task_event',title:'Первое',date:'2026-12-18 08:04:00'},
        {id:'yesterday',task_id:5513,owner_id:17,readed:1,type:'task_event',title:'Второе',date:'2026-12-17 13:06:00'}
    ]''')
    reopened.get_by_role('navigation',name='Разделы').get_by_role('button',name='Лента',exact=True).click()
    expect(reopened.locator('.content [data-timeline="feed"] > .timeline-day')).to_have_text(['Сегодня','Вчера','Ранее'])
    times=reopened.locator('.content .notification-card .notice-time')
    expect(times.nth(0)).to_have_text('08:04')
    expect(times.nth(1)).to_have_text('13:06')
    expect(times.nth(2)).to_have_text('04 декабря 2026 09:00')
    expect(reopened.locator('.content .notification-card').first).to_have_attribute('data-feed-part','single')
    reopened.close()
    reopened=restart()
    # Two pairs cross a cursor. Same author, time and text with another ID must stay separate.
    reopened.evaluate('window.__fixturePairedComments=true')
    reopened.get_by_role('navigation',name='Разделы').get_by_role('button',name='Лента',exact=True).click()
    bulk=reopened.locator('.filter-results .feed-mark-read')
    expect(bulk).to_have_text('3')
    reopened.locator('.content [data-list-more]').click()
    notices=reopened.locator('.content .notification-card')
    expect(notices.filter(has_text='Вас упомянули в комментарии')).to_have_count(2)
    expect(notices.filter(has_text='Добавлен комментарий')).to_have_count(1)
    expect(notices).to_have_count(3)
    expect(notices.locator('.notification-dot.unread')).to_have_count(3)
    expect(bulk).to_have_text('3')
    bulk.click()
    expect(bulk).to_be_hidden()
    expect(notices.locator('.notification-dot.local-read')).to_have_count(3)
    saved_ids=set(reopened.evaluate('window.__taskyFixture.readIds()'))
    assert {'add1','add2','mention1','other'}<=saved_ids and 'mention2' not in saved_ids
    reopened.close()
    reopened=restart()
    reopened.evaluate('window.__fixtureUnreadPages=true;window.__fixtureExtraNotifications=[]')
    reopened.get_by_role('navigation',name='Разделы').get_by_role('button',name='Лента',exact=True).click()
    bulk=reopened.locator('.filter-results .feed-mark-read')
    expect(bulk).to_have_text('2')
    expect(reopened.locator('.notification-card .notification-dot.unread')).to_have_count(1)
    bulk.click()
    expect(bulk).to_be_hidden()
    assert {'page-one','page-two'} <= set(reopened.evaluate('window.__taskyFixture.readIds()'))
    reopened.close()

    print(
        'UI smoke test passed: invalid key, login, cursor paging, responsive/dark lists, '
        'review/done/deferred/overdue presets, explicit personal scope, project directory paging, '
        'title-only PATCH, calendar deadline, avatars and photo replacement, in-list timer, dock visibility, '
        'timer history, conflicts, failed refresh, multipart/files, reports, 31-method explorer, logout.'
    )
    browser.close()
