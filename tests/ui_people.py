"""CI only: deadline colors, grouped user search and coworker presets."""
import pathlib
import re
from datetime import datetime, timedelta, timezone
from playwright.sync_api import expect, sync_playwright

ROOT=pathlib.Path(__file__).resolve().parents[1]
ASSETS=ROOT/'app/src/main/assets'
SOURCE=(ASSETS/'index.html').read_text()
SCRIPTS=re.findall(r'<script defer src="([^"]+)"></script>',SOURCE)
HTML=re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>','',SOURCE)
HTML=re.sub(r'<script defer[^>]*></script>','',HTML).replace('<link rel="stylesheet" href="style.css">','<style>'+(ASSETS/'style.css').read_text()+'</style>').replace('<link rel="stylesheet" href="desktop.css">','')

with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':393,'height':852},is_mobile=True,has_touch=True,timezone_id='Europe/Moscow',locale='ru-RU')
    errors=[]
    page.on('pageerror',lambda error: errors.append(str(error)))
    page.set_content(HTML)
    now=datetime.now(timezone.utc)
    page.clock.set_fixed_time(now)
    page.evaluate('window.__fixtureDisableAutoRefresh=true;window.__fixtureManualPagination=true')
    for name in SCRIPTS:
        page.add_script_tag(content=(ASSETS/name).read_text())
        if name=='api.js':
            page.add_script_tag(content=(ROOT/'tests/mock-bridge.js').read_text())
            page.evaluate('window.__taskyFixture.seedProfiles()')
            page.evaluate("""() => {
                const f=window.__taskyFixture;
                const stamp=hours=>new Date(Date.now()+hours*3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' ');
                f.upsertUser({id:22,login:'maxim@example.test'});
                f.upsertUser({id:33,name:'Елена Соколова',role:'user',group_id:4,login:'elena@example.test'});
                f.upsertUser({id:44,name:'Уволенный сотрудник',role:'dismissed',group_id:3,login:'dismissed@example.test'});
                f.remoteEditTask(5513,{complete_at:stamp(2)});
                f.remoteEditTask(5514,{complete_at:stamp(-1)});
                f.remoteEditTask(5520,{complete_at:stamp(-1)});
            }""")
    def button(name):return page.get_by_role('button',name=name,exact=True)
    def nav(name):page.get_by_role('navigation',name='Разделы').get_by_role('button',name=name,exact=True).click()
    def task(id):return page.locator(f'.tasks-list [data-task-row-id="{id}"]')
    def checked():return page.locator('.task-inline-fields .user-options .choice input:checked').evaluate_all("nodes=>nodes.map(n=>n.getAttribute('aria-label')).sort()")
    def close():button('Закрыть').click();page.locator('.overlay').wait_for(state='detached')
    expect(task(5513).locator('.task-due')).to_have_class(re.compile('deadline-soon'))
    expect(task(5514).locator('.task-due')).to_have_class(re.compile('deadline-overdue'))
    expect(task(5520).locator('.task-due')).to_have_count(1)
    assert not task(5520).locator('.task-due').evaluate("n=>n.classList.contains('deadline-soon')||n.classList.contains('deadline-overdue')")
    page.clock.set_fixed_time(now+timedelta(hours=3))
    expect(task(5513).locator('.task-due')).to_have_class(re.compile('deadline-overdue'))
    nav('Настройки')
    page.get_by_text('Пресеты сотрудников',exact=True).click()
    button('+ Новый пресет').click()
    page.get_by_label('Название',exact=True).fill('Команда выпуска')
    page.get_by_label('Поиск: Сотрудники',exact=True).fill('maxim@example.test')
    expect(page.locator('.overlay .choice:not(.hidden)').filter(has_text='Максим Орлов')).to_be_visible()
    page.get_by_role('checkbox',name='Максим Орлов',exact=True).check()
    button('Сохранить').click()
    expect(page.locator('.overlay').get_by_text('Команда выпуска',exact=True)).to_be_visible()
    assert page.evaluate('window.TaskyPreferences.flush()') is True
    assert page.evaluate('window.__taskyFixture.preferences().userPresets')==[{'name':'Команда выпуска','userIds':[22]}]
    close()
    nav('Задачи')
    if page.locator('.filter-toggle').get_attribute('aria-expanded')=='false':
        page.locator('.filter-toggle').click()
    button('Фильтры').click()
    page.locator('.filter-group > summary').filter(has_text='Авторы и отделы').click()
    authors=page.locator('.overlay .field').filter(has=page.get_by_text('Авторы',exact=True))
    authors.get_by_role('checkbox',name='Елена Соколова').check()
    for name in ['Мой отдел','Команда выпуска','Добавить отдел Разработка','Мой отдел']:
        authors.get_by_role('button',name=name,exact=True).click()
    chosen=authors.locator('input:checked').evaluate_all("nodes=>nodes.map(n=>n.getAttribute('aria-label')).sort()")
    assert chosen==['Анна Смирнова','Елена Соколова','Иван Петров','Максим Орлов'],chosen
    close()
    task(5513).locator('.task-row-main').click()
    expect(page.locator('.task-property-button .deadline-value')).to_have_class(re.compile('deadline-overdue'))
    button('Изменить ответственного').click()
    expect(page.locator('.task-inline-fields')).to_be_visible()
    button('Изменить ответственного').click()
    expect(page.locator('.task-inline-fields')).to_have_count(0)
    button('Изменить ответственного').click()
    expect(page.locator('.overlay')).to_have_count(0)
    expect(page.locator('.task-inline-fields .pinned-user .user-name')).to_have_text('Иван Петров')
    page.get_by_label('Поиск: Ответственный',exact=True).fill('anna@example.test')
    expect(page.locator('.task-inline-fields .choice:not(.hidden)').filter(has_text='Анна Смирнова')).to_be_visible()
    assert page.locator('.task-inline-fields .user-options .choice:not(.hidden)').count()==1
    page.locator('.task-inline-fields button').last.press('Escape')
    button('Изменить соисполнители').click()
    expect(page.locator('.task-inline-fields .pinned-user .user-name')).to_have_text('Иван Петров')
    expect(page.get_by_role('checkbox',name='Уволенный сотрудник',exact=True)).to_have_count(0)
    button('Мой отдел').click()
    assert checked()==['Анна Смирнова','Иван Петров'],checked()
    button('Команда выпуска').click()
    assert checked()==['Анна Смирнова','Иван Петров','Максим Орлов'],checked()
    button('Добавить отдел Разработка').click()
    assert checked()==['Анна Смирнова','Елена Соколова','Иван Петров','Максим Орлов'],checked()
    for width in [320,393,720]:
        page.set_viewport_size({'width':width,'height':852})
        assert page.evaluate('Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=document.documentElement.clientWidth+1')
    page.locator('.task-inline-fields button').last.press('Escape')
    # Preset membership is checked against the fresh account directory, not the saved ids alone.
    page.evaluate("window.__taskyFixture.upsertUser({id:22,role:'dismissed'})")
    button('Изменить соисполнители').click()
    button('Команда выпуска').click()
    expect(page.get_by_role('checkbox',name='Максим Орлов',exact=True)).to_have_count(0)
    assert checked()==['Анна Смирнова'],checked()
    page.locator('.task-inline-fields button').last.press('Escape')
    nav('Настройки')
    page.get_by_text('Рабочие пространства',exact=True).click()
    search=page.get_by_label('Поиск сотрудников',exact=True)
    search.wait_for(state='attached')
    if page.get_by_role('button',name='Фильтры сотрудников').get_attribute('aria-expanded')=='false':
        page.get_by_role('button',name='Фильтры сотрудников').click()
    search.fill('anna@example.test')
    person=page.locator('.person-card').filter(has_text='Анна Смирнова')
    expect(person).to_be_visible()
    expect(person).not_to_contain_text('anna@example.test')
    person.click()
    expect(page.locator('.overlay').get_by_text('anna@example.test',exact=True)).to_have_count(0)
    assert not errors,errors
    browser.close()
