"""GitHub Actions only: saved connections, navigation and persisted preferences.

This verifies the production UI against a deterministic native/API fixture.
Android Keystore migration is additionally reviewed and covered by native policy
tests; the mock does not pretend to exercise platform cryptography.
"""
import json
import os
import pathlib
import re

from playwright.sync_api import expect, sync_playwright


ROOT = pathlib.Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'app/src/main/assets'
SHOTS = pathlib.Path(os.environ.get('SCREENSHOT_DIR', ROOT / 'previews'))
SHOTS.mkdir(parents=True, exist_ok=True)
SOURCE_HTML = (ASSETS / 'index.html').read_text()
SCRIPT_NAMES = re.findall(r'<script defer src="([^"]+)"></script>', SOURCE_HTML)
HTML = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', '', SOURCE_HTML)
HTML = re.sub(r'<script defer[^>]*></script>', '', HTML)
HTML = HTML.replace('<link rel="stylesheet" href="style.css">',
                    '<style>' + (ASSETS / 'style.css').read_text() + '</style>')

HTML = HTML.replace('<link rel="stylesheet" href="desktop.css">', '')


def mount(browser, initial=None, seed=True, before_app=None):
    page = browser.new_page(viewport={'width': 393, 'height': 740},
                            is_mobile=True, has_touch=True,
                            timezone_id='Europe/Moscow', locale='ru-RU')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_content(HTML)
    page.evaluate("window.__fixtureDisableAutoRefresh=true;window.__fixtureManualPagination=true")
    if initial is not None:
        page.evaluate('state => { window.__fixtureLocalState = state; }', initial)
    for name in SCRIPT_NAMES:
        if name == 'app.js' and before_app is not None:
            page.evaluate(before_app)
        page.add_script_tag(content=(ASSETS / name).read_text())
        # Restoring a saved profile validates its AI settings through TaskyPreferences.
        if name == 'ui-state.js':
            page.add_script_tag(content=(ROOT / 'tests/mock-bridge.js').read_text())
            if initial is None and seed:
                page.evaluate('window.__taskyFixture.seedProfiles({includeReadonly:true})')
    return page, errors


def ensure_filters(page):
    toggle=page.locator('.filter-toggle')
    if toggle.is_visible() and toggle.get_attribute('aria-expanded')=='false':
        toggle.click()
        page.locator('.filter-panel').wait_for()

def btn(page, name):
    if name in ('В работе','Список','Доска','Статусы','Только мои','Фильтры'):
        ensure_filters(page)
    return page.get_by_role('button', name=name, exact=True)


def nav(page, name):
    page.get_by_role('navigation', name='Разделы').get_by_role('button', name=name, exact=True).click()


def task_title(page, value):
    # A title may itself be the .task-title element, not a descendant.
    return page.locator('.tasks-list .task-title').filter(has_text=re.compile('^' + re.escape(value) + '$'))


def flush(page):
    assert page.evaluate('window.TaskyPreferences.flush()') is True


def profiles(page):
    return page.evaluate('window.__taskyFixture.profiles()')


def open_connections(page):
    nav(page, 'Настройки')
    page.get_by_text('Рабочие пространства', exact=True).click()
    page.get_by_role('heading', name='Рабочие пространства', exact=True).wait_for()


def connection(page, profile_id):
    return page.locator(f'.profile-item[data-profile-id="{profile_id}"]')


def switch(page, profile_id, account_name):
    connection(page, profile_id).locator('.profile-main').click()
    expect(page.locator('.top-account')).to_have_text(account_name)
    page.get_by_role('heading', name='Задачи', exact=True).wait_for()
    page.wait_for_function('id => window.__taskyFixture.activeProfileId() === id', arg=profile_id)


def snapshot(page, name):
    page.evaluate("document.getElementById('toast').classList.remove('visible')")
    page.screenshot(path=str(SHOTS / (name + '.png')), animations='disabled')


def no_overflow(page):
    assert page.evaluate('Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= document.documentElement.clientWidth + 1')


with sync_playwright() as pw:
    browser = pw.chromium.launch(args=['--no-sandbox'])
    page, errors = mount(browser)
    task_title(page, 'Подготовить договор для клиента').wait_for()
    records = profiles(page)
    assert len(records) == 3
    primary = next(p for p in records if p['accountName'] == 'Студия Север' and p['keyId'] == '3f9a1c02b7e45d18')
    eastern = next(p for p in records if p['accountName'] == 'Команда Восток')
    readonly = next(p for p in records if p['accountName'] == 'Студия Север' and p['id'] != primary['id'])
    assert primary['userName'] == 'Иван Петров'
    assert eastern['userName'] == 'Мария Волкова'
    assert 'fixture-token' not in json.dumps(records)
    assert primary['avatarDataUrl'].startswith('data:image/png;base64,')

    # Back restores the entire already-loaded list, its cursor and its position.
    page.set_viewport_size({'width': 393, 'height': 500})
    btn(page, 'Показать ещё').click()
    row = task_title(page, 'Составить план релиза')
    row.wait_for()
    row.scroll_into_view_if_needed()
    # Playwright can scroll the element again during click actionability/focus.
    # Record the offset at the actual navigation click, before the app handler.
    page.evaluate("""() => {
        window.__savedList = document.querySelector('.tasks-list');
        window.__savedScroll = null;
        window.addEventListener('click', () => {
            window.__savedScroll = document.querySelector(".page-scroll").scrollTop;
        }, {capture: true, once: true});
    }""")
    list_count = page.evaluate("window.__requests.filter(r => r.operation === 'listTasks').length")
    row.click()
    assert page.evaluate('Number.isFinite(window.__savedScroll) && window.__savedScroll > 0'), 'Navigation must start from a scrolled list'
    assert page.evaluate('window.scrollY') == 0
    bounds = page.locator('.page-scroll').evaluate('''el => ({
        top: el.getBoundingClientRect().top,
        bottom: el.getBoundingClientRect().bottom,
        header: document.querySelector('.topbar').getBoundingClientRect().bottom,
        nav: document.querySelector('.bottom-nav').getBoundingClientRect().top
    })''')
    assert abs(bounds['top'] - bounds['header']) <= 1, bounds
    assert abs(bounds['bottom'] - bounds['nav']) <= 1, bounds
    page.get_by_role('heading', name='Составить план релиза', exact=True).wait_for()
    btn(page, 'Назад').click()
    task_title(page, 'Составить план релиза').wait_for()
    try:
        page.wait_for_function('Math.abs(document.querySelector(".page-scroll").scrollTop - window.__savedScroll) <= 2')
    except Exception as error:
        details = page.evaluate("""() => ({
            expected: window.__savedScroll, actual: document.querySelector(".page-scroll").scrollTop,
            maxScroll: document.querySelector(".page-scroll").scrollHeight - document.querySelector(".page-scroll").clientHeight,
            sameList: document.querySelector('.tasks-list') === window.__savedList
        })""")
        raise AssertionError(f'List scroll restoration failed: {details}') from error
    assert page.evaluate("document.querySelector('.tasks-list') === window.__savedList")
    assert page.evaluate("window.__requests.filter(r => r.operation === 'listTasks').length") == list_count
    snapshot(page, 'list-position-restored')
    page.set_viewport_size({'width': 393, 'height': 740})

    btn(page, 'Недавние задачи').click()
    expect(page.locator('.overlay')).to_contain_text('Составить план релиза')
    btn(page, 'Закрыть').click()

    # Task presets and sort survive a full UI restart, not only tab navigation.
    ensure_filters(page)
    page.get_by_label('Вид задач', exact=True).select_option('done')
    task_title(page, 'Передать материалы клиенту').wait_for()
    flush(page)
    assert page.evaluate('window.__taskyFixture.preferences().tasks.preset') == 'done'

    nav(page, 'Проекты')
    btn(page, 'Избранные проекты').click()
    expect(page.locator('.overlay')).to_contain_text('Редизайн сайта')
    btn(page, 'Закрыть').click()
    page.locator('.content').get_by_text('Редизайн сайта', exact=True).click()
    page.get_by_role('heading', name='Редизайн сайта', exact=True).wait_for()
    btn(page, 'В работе').click()
    btn(page, 'Список').click()
    flush(page)
    board_state = page.evaluate("window.__taskyFixture.preferences().boards['301']")
    assert board_state['mode'] == 'list' and board_state['stageIds'] == [1204,1206]
    no_overflow(page)
    snapshot(page, 'project-list-view')

    # A text draft is not thrown away on dismiss or on a failed API write.
    nav(page, 'Задачи')
    ensure_filters(page)
    page.get_by_label('Вид задач', exact=True).select_option('mine_active')
    task_title(page, 'Подготовить договор для клиента').click()
    page.get_by_role('button', name=re.compile('^Комментарии')).click()
    page.get_by_label('Комментарий', exact=True).click()
    draft = 'Черновик первого рабочего пространства — сохранить после перезапуска.'
    page.get_by_label('Комментарий', exact=True).fill(draft)
    page.locator('.task-topbar .task-number').click()
    expect(page.locator('.comment-composer.expanded')).to_have_count(0)
    flush(page)
    assert page.evaluate("window.__taskyFixture.preferences().drafts['5513'].text") == draft
    page.get_by_label('Комментарий', exact=True).click()
    expect(page.get_by_label('Комментарий', exact=True)).to_have_text(draft)
    page.evaluate('window.__taskyFixture.failNextCommentWrite()')
    btn(page, 'Отправить').click()
    failed = page.locator('.outbox-item[data-state=failed]')
    expect(failed.locator('.outbox-copy')).to_have_text(draft)
    editor = page.get_by_label('Комментарий', exact=True)
    expect(editor).to_be_editable()
    expect(editor).to_be_empty()
    editor.fill('Новый текст')
    restore = failed.get_by_role('button', name='В черновик', exact=True)
    restore.click()
    expect(editor).to_have_text('Новый текст')
    expect(failed.locator('.outbox-copy')).to_have_text(draft)
    editor.fill('')
    restore.click()
    expect(failed).to_have_count(0)
    expect(editor).to_have_text(draft)
    expect(editor).to_be_focused()
    flush(page)
    assert page.evaluate("window.__taskyFixture.preferences().drafts['5513'].text") == draft
    snapshot(page, 'comment-draft-after-error')
    page.locator('.task-topbar .task-number').click()
    expect(page.locator('.comment-composer.expanded')).to_have_count(0)

    # Keep a distinct remembered task filter for the first connection.
    nav(page, 'Задачи')
    ensure_filters(page)
    page.get_by_label('Вид задач', exact=True).select_option('done')
    task_title(page, 'Передать материалы клиенту').wait_for()
    flush(page)
    initial = page.evaluate('window.__taskyFixture.exportLocalState()')
    assert initial['uiStates'][primary['id']]['tasks']['preset'] == 'done'
    assert not errors, errors
    page.close()
    page, errors = mount(browser, initial=initial)
    ensure_filters(page)
    expect(page.get_by_label('Вид задач', exact=True)).to_have_value('done')
    task_title(page, 'Передать материалы клиенту').wait_for()
    nav(page, 'Проекты')
    page.locator('.content').get_by_text('Редизайн сайта', exact=True).click()
    expect(btn(page, 'Список')).to_have_attribute('aria-pressed', 'true')

    open_connections(page)
    expect(connection(page, primary['id']).locator('.profile-current')).to_contain_text('Текущее')
    expect(connection(page, eastern['id'])).to_contain_text('Мария Волкова')
    expect(connection(page, eastern['id'])).to_contain_text('Команда Восток')
    assert connection(page, primary['id']).locator('img').get_attribute('src').startswith('data:image/png;base64,')
    no_overflow(page)
    snapshot(page, 'saved-connections')
    page.set_viewport_size({'width': 320, 'height': 720})
    no_overflow(page)
    snapshot(page, 'saved-connections-narrow-320')
    page.emulate_media(color_scheme='dark')
    no_overflow(page)
    snapshot(page, 'saved-connections-dark')
    page.emulate_media(color_scheme='light')
    page.set_viewport_size({'width': 393, 'height': 740})

    # Candidate validation must fail without deactivating the current profile.
    page.evaluate('window.__taskyFixture.failNextProfileSwitch()')
    connection(page, eastern['id']).locator('.profile-main').click()
    page.locator('.content .error').wait_for()
    assert page.evaluate('window.__taskyFixture.activeProfileId()') == primary['id']
    expect(page.locator('.top-account')).to_have_text('Студия Север')
    switch(page, eastern['id'], 'Команда Восток')
    ensure_filters(page)
    expect(page.get_by_label('Вид задач', exact=True)).to_have_value('mine_active')
    expect(page.locator('.content')).not_to_contain_text('Передать материалы клиенту')
    assert not page.evaluate('window.__taskyFixture.preferences().drafts || {}')
    assert not page.evaluate('window.__taskyFixture.preferences().recentTaskIds || []')
    page.wait_for_function('window.__taskyFixture.history() === 8811')
    no_overflow(page)
    snapshot(page, 'second-workspace')

    # Even two keys for the same account/user have independent state and scopes.
    open_connections(page)
    switch(page, readonly['id'], 'Студия Север')
    ensure_filters(page)
    expect(page.get_by_label('Вид задач', exact=True)).to_have_value('mine_active')
    assert not page.evaluate('window.__taskyFixture.preferences().drafts || {}')
    expect(btn(page, 'Запустить таймер задачи #5513')).to_have_count(0)
    actions = page.locator('.header-actions')
    for name in ('Недавние задачи', 'Избранные проекты'):
        expect(actions.get_by_role('button', name=name, exact=True)).to_be_visible()
    expect(actions.locator('.header-create')).to_have_count(0)
    page.get_by_label('Вид задач', exact=True).select_option('all')
    expect(page.locator('.current-filter')).to_have_text('Все задачи')
    page.get_by_role('button', name='Свернуть фильтры', exact=True).click()
    expect(page.locator('.filter-panel')).to_be_hidden()
    page.locator('.filter-results').get_by_role('button', name='Сбросить фильтр', exact=True).click()
    expect(page.locator('.current-filter')).to_have_text('Мои активные')
    open_connections(page)
    switch(page, primary['id'], 'Студия Север')
    ensure_filters(page)
    expect(page.get_by_label('Вид задач', exact=True)).to_have_value('done')
    ensure_filters(page)
    page.get_by_label('Вид задач', exact=True).select_option('mine_active')
    task_title(page, 'Подготовить договор для клиента').click()
    page.get_by_role('button', name=re.compile('^Комментарии')).click()
    page.get_by_label('Комментарий', exact=True).click()
    expect(page.get_by_label('Комментарий', exact=True)).to_have_text(draft)
    btn(page, 'Отправить').click()
    expect(page.locator('.outbox-item')).to_have_count(0)
    page.locator('.comment-list').get_by_text(draft, exact=True).wait_for()
    flush(page)
    assert page.evaluate("window.__taskyFixture.preferences().drafts?.['5513'] ?? null") is None

    # Adding the same token does not duplicate it. Invalid tokens add no profile.
    open_connections(page)
    btn(page, 'Добавить подключение').click()
    page.get_by_label('API-ключ', exact=True).fill('bad-token')
    btn(page, 'Подключиться').click()
    page.locator('.overlay .error').wait_for()
    assert len(profiles(page)) == 3
    assert page.evaluate('window.__taskyFixture.activeProfileId()') == primary['id']
    page.get_by_label('API-ключ', exact=True).fill('fixture-token')
    btn(page, 'Подключиться').click()
    page.get_by_role('heading', name='Задачи', exact=True).wait_for()
    assert len(profiles(page)) == 3

    # A deliberately delayed response from A cannot populate workspace B.
    # The review task belongs to another employee, so the held response must
    # include all responsible users and contain real data rather than be empty.
    if btn(page, 'Только мои').get_attribute('aria-pressed') == 'true':
        btn(page, 'Только мои').click()
        task_title(page, 'Подготовить договор для клиента').wait_for()
    expect(btn(page, 'Только мои')).to_have_attribute('aria-pressed', 'false')
    page.evaluate("window.__taskyFixture.holdNext('listTasks')")
    ensure_filters(page)
    page.get_by_label('Вид задач', exact=True).select_option('review')
    page.wait_for_function('window.__taskyFixture.pendingResponses() > 0')
    open_connections(page)
    switch(page, eastern['id'], 'Команда Восток')
    page.evaluate('window.__taskyFixture.releaseHeld()')
    page.wait_for_function('window.__taskyFixture.pendingResponses() === 0')
    expect(page.locator('.content')).not_to_contain_text('Проверить интеграцию API')
    expect(page.locator('.top-account')).to_have_text('Команда Восток')

    # Session exit retains all profiles. Removing one is a separate confirmation.
    nav(page, 'Настройки')
    version=page.locator('.app-version')
    assert not page.evaluate("window.__nativeRequests.some(x=>x.command==='connectionNotice')")
    version.click(click_count=6)
    expect(page.locator('.connection-json')).to_have_count(0)
    version.click()
    preview=page.locator('.connection-json')
    expect(preview).to_contain_text('mwTasky')
    original=json.loads(preview.text_content())
    assert original['app_name']=='mwTasky' and original['app_version']=='9.8.7'
    assert original['workspace_id']==4317 and original['user_id']==71
    assert original['other_connections_count']==2 and 'other_connection_1' not in original
    assert not page.evaluate('window.__testReports?.length')
    page.get_by_role('checkbox',name=re.compile('Добавить названия других')).check()
    reviewed=preview.text_content()
    assert 'other_connection_2' in json.loads(reviewed)
    assert 'fixture-token' not in reviewed and primary['keyId'] not in reviewed
    address=page.get_by_label('URL вебхука')
    expect(address).to_have_attribute('type','url')
    address.fill('https://example.org/receive?source=app')
    page.locator('.overlay').get_by_role('button',name='Отправить',exact=True).click()
    expect(preview).to_have_count(0)
    assert page.evaluate('window.__testReports')==[reviewed]
    version.click(click_count=7)
    expect(address).to_have_value('https://example.org/receive?source=app')
    expect(preview).not_to_contain_text('example.org')
    page.locator('.overlay').get_by_role('button',name='Удалить адрес').click()
    expect(address).to_have_value('')
    expect(page.locator('.overlay')).to_contain_text('Адрес удалён')
    page.locator('.overlay').get_by_role('button',name='Отмена',exact=True).click()
    assert page.evaluate('window.__testReports')==[reviewed]
    btn(page, 'Выйти из подключения').click()
    btn(page, 'Подтвердить').click()
    page.get_by_label('API-ключ', exact=True).wait_for()
    assert page.evaluate('window.__taskyFixture.activeProfileId()') is None
    assert len(profiles(page)) == 3
    expect(connection(page, primary['id'])).to_contain_text('Иван Петров')
    snapshot(page, 'saved-connections-login')
    connection(page, readonly['id']).locator('.profile-remove').click()
    page.get_by_role('heading', name='Удалить подключение?', exact=True).wait_for()
    btn(page, 'Подтвердить').click()
    expect(connection(page, readonly['id'])).to_have_count(0)
    assert len(profiles(page)) == 2
    switch(page, primary['id'], 'Студия Север')
    assert not errors, errors
    page.close()

    # A failed legacy bootstrap followed by a different key must not hide the
    # previously stored token. It is retried directly, without entering it again.
    legacy, legacy_errors = mount(browser, seed=False, before_app='''() => {
        window.__taskyFixture.seedLegacy();
        window.__taskyFixture.setLegacyRevoked(true);
    }''')
    legacy.get_by_label('API-ключ', exact=True).wait_for()
    assert legacy.evaluate('window.__taskyFixture.legacyPending()') is True
    legacy.get_by_label('API-ключ', exact=True).fill('fixture-token-2')
    btn(legacy, 'Подключиться').click()
    expect(legacy.locator('.top-account')).to_have_text('Команда Восток')
    assert len(profiles(legacy)) == 1
    assert legacy.evaluate('window.__taskyFixture.legacyPending()') is True
    open_connections(legacy)
    expect(btn(legacy, 'Проверить прежний ключ')).to_be_visible()
    snapshot(legacy, 'legacy-key-pending')
    legacy.evaluate('window.__taskyFixture.setLegacyRevoked(false)')
    btn(legacy, 'Проверить прежний ключ').click()
    expect(legacy.locator('.top-account')).to_have_text('Студия Север')
    legacy.get_by_role('heading', name='Задачи', exact=True).wait_for()
    assert len(profiles(legacy)) == 2
    assert legacy.evaluate('window.__taskyFixture.legacyPending()') is False

    # An unexpected identity change is never applied to the live UI session.
    old_profile = legacy.evaluate('window.__taskyFixture.activeProfileId()')
    nav(legacy, 'Настройки')
    legacy.get_by_text('Аккаунт', exact=True).click()
    btn(legacy, 'Проверить подключение').wait_for()
    legacy.evaluate('window.__taskyFixture.changeIdentityOnNextMe({accountId:9999})')
    btn(legacy, 'Проверить подключение').click()
    legacy.get_by_label('API-ключ', exact=True).wait_for()
    assert legacy.evaluate('window.__taskyFixture.activeProfileId()') is None
    assert next(p for p in profiles(legacy) if p['id'] == old_profile)['accountId'] == 2118
    expect(legacy.locator('.bottom-nav')).to_have_count(0)
    switch(legacy, old_profile, 'Студия Север')
    nav(legacy,'Настройки')
    legacy.evaluate("window.__taskyFixture.openLink('https://d2118.tasky.online/tasks/999999')")
    expect(legacy.locator('#toast')).to_have_text('Задача #999999 не найдена.')
    expect(legacy.locator('.topbar h1')).to_have_text('Настройки')
    # A task URL from another domain must not query that task under the current key.
    legacy.evaluate("window.__taskyFixture.openLink('https://d4317.tasky.online/tasks/8811')")
    legacy.get_by_role('heading', name='Задача в другом пространстве', exact=True).wait_for()
    assert legacy.evaluate("window.__requests.filter(r=>r.operation==='getTask'&&r.url.endsWith('/8811')&&r.accountId===2118).length") == 0
    legacy.locator('.overlay').get_by_text('Команда Восток', exact=True).click()
    legacy.get_by_role('heading', name='Провести интервью с клиентами', exact=True).wait_for()
    active_id = legacy.evaluate('window.__taskyFixture.activeProfileId()')
    active_profile = next(profile for profile in profiles(legacy) if profile['id'] == active_id)
    assert active_profile['accountId'] == 4317
    assert legacy.evaluate("window.__requests.some(r=>r.operation==='getTask'&&r.url.endsWith('/8811')&&r.accountId===4317)")
    assert not legacy_errors, legacy_errors
    legacy.close()
    browser.close()
    print('Connection UI checks passed: profile metadata, failure-safe switching, same-user scope isolation, '
          'list restoration, filters, project views, drafts, delayed responses, sign out and removal.')
