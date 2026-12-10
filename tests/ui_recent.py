"""GitHub Actions only: compact layout, recent completed tasks and keyed refresh."""
import os
import pathlib
import re
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT=pathlib.Path(__file__).resolve().parents[1]
ASSETS=ROOT/'app/src/main/assets'
SHOTS=pathlib.Path(os.environ.get('SCREENSHOT_DIR',ROOT/'previews'))
SHOTS.mkdir(parents=True,exist_ok=True)
SOURCE=(ASSETS/'index.html').read_text()
SCRIPTS=re.findall(r'<script defer src="([^"]+)"></script>',SOURCE)
HTML=re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>','',SOURCE)
HTML=re.sub(r'<script defer[^>]*></script>','',HTML).replace('<link rel="stylesheet" href="style.css">','<style>'+(ASSETS/'style.css').read_text()+'</style>')

HTML = HTML.replace('<link rel="stylesheet" href="desktop.css">', '')

with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':393,'height':852},is_mobile=True,has_touch=True,timezone_id='Europe/Moscow',locale='ru-RU')
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.set_content(HTML)
    page.evaluate("""() => {
        window.__fixtureDisableAutoRefresh=true;window.__fixtureManualPagination=true;window.__motionEvents=[];
        const original=Element.prototype.animate;
        Element.prototype.animate=function(frames,options){
            if(this.dataset.listKey||this.classList.contains('list-exit-ghost'))window.__motionEvents.push({key:this.dataset.listKey||'exit',frames});
            return original.call(this,frames,options);
        };
    }""")
    for name in SCRIPTS:
        page.add_script_tag(content=(ASSETS/name).read_text())
        if name=='api.js':
            page.add_script_tag(content=(ROOT/'tests/mock-bridge.js').read_text())
            page.evaluate('window.__taskyFixture.seedProfiles({includeReadonly:true})')
    def row(id): return page.locator(f'.tasks-list [data-task-row-id="{id}"]')
    def button(name):
        if name=='Период показа завершённых задач' and page.locator('.filter-toggle').get_attribute('aria-expanded')=='false':
            page.locator('.filter-toggle').click()
            page.locator('.filter-panel').wait_for()
        return page.get_by_role('button',name=name,exact=True)
    def period(hours):
        button('Период показа завершённых задач').click()
        page.get_by_label('Показывать после завершения (часов)',exact=True).fill(str(hours))
        button('Сохранить').click()
        page.locator('.overlay').wait_for(state='detached')
        row(5513).wait_for()
    def refresh():
        page.evaluate('document.activeElement?.blur()')
        page.evaluate('window.taskyRefreshNow()')
    def list_requests():
        return [parse_qs(urlsplit(q['url']).query) for q in page.evaluate("window.__requests.filter(r=>r.operation==='listTasks')")]
    row(5513).wait_for()
    expect(row(5520)).to_have_attribute('data-task-state','done')
    expect(row(5517)).to_have_count(0)
    expect(page.locator('.recent-done-heading')).to_have_text('Недавно завершённые')
    queries=list_requests()
    assert any(q.get('state[]')==['open'] and q.get('resp_id[]')==['10'] and 'closed_from' not in q for q in queries),queries
    assert any(q.get('state[]')==['done'] and q.get('resp_id[]')==['10'] and 'closed_from' in q and q.get('sort[closed_at]')==['desc'] for q in queries),queries
    for width in [320,393,720]:
        page.set_viewport_size({'width':width,'height':852})
        page.emulate_media(reduced_motion='reduce')
        rects=row(5513).evaluate("""row=>Object.fromEntries(['.task-state-button','.task-row-main','.task-row-meta','.task-row-menu','.task-timer-action','.task-time','.task-row-actions'].map(s=>[s,row.querySelector(s).getBoundingClientRect().toJSON()]))""")
        assert rects['.task-row-meta']['left']<rects['.task-row-main']['left']-20,rects
        assert rects['.task-row-menu']['bottom']<=rects['.task-timer-action']['top']+1,rects
        assert rects['.task-timer-action']['bottom']<=rects['.task-time']['top']+1,rects
        assert rects['.task-row-actions']['width']<=65,rects
        assert page.evaluate('Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=document.documentElement.clientWidth+1')
        page.screenshot(path=str(SHOTS/f'compact-tasks-{width}.png'),animations='disabled')
    page.set_viewport_size({'width':1440,'height':900})
    wide=row(5513)
    expect(wide.locator('.task-row-actions')).to_have_css('display','grid')
    menu,play,time_box=wide.evaluate("""row=>['.task-row-menu','.task-timer-action','.task-time']
        .map(selector=>row.querySelector(selector).getBoundingClientRect().toJSON())""")
    boxes=(play,time_box,menu)
    assert play['right']<=time_box['left']+1 and time_box['right']<=menu['left']+1, boxes
    centers=[box['y']+box['height']/2 for box in boxes]
    assert max(centers)-min(centers)<2, boxes
    page.screenshot(path=str(SHOTS/'wide-task-list.png'),animations='disabled')
    page.set_viewport_size({'width':393,'height':852});page.emulate_media(reduced_motion='no-preference')
    button('Показать ещё').click();row(5516).wait_for()
    page.evaluate("window.__oldList=document.querySelector('.tasks-list');window.__oldRow=document.querySelector('[data-task-row-id=\"5513\"]');window.__motionEvents=[]")
    # The update succeeds, but the filtered server list temporarily omits the row.
    page.evaluate("window.__taskyFixture.omitDoneRow(5514)")
    row(5514).locator('.task-state-button').click()
    expect(row(5514)).to_have_attribute('data-task-state','done')
    refresh();expect(row(5514)).to_have_attribute('data-task-state','done')
    page.evaluate("window.__taskyFixture.omitDoneRow(5514,false)")
    expect(row(5514)).to_have_count(1)
    assert page.evaluate("window.__oldList===document.querySelector('.tasks-list')&&window.__oldRow===document.querySelector('[data-task-row-id=\"5513\"]')")
    row(5514).locator('.task-state-button').click()
    expect(row(5514)).to_have_attribute('data-task-state','open')
    row(5516).scroll_into_view_if_needed()
    # A zone-less server timestamp may be ahead of the phone's clock.
    page.evaluate("""window.__taskyFixture.remoteState(5516,'done',new Date(Date.now()+3*3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' '));window.__motionEvents=[]""")
    refresh();expect(row(5516)).to_have_attribute('data-task-state','done')
    assert page.evaluate("window.__motionEvents.some(e=>e.key==='item:5516')||window.__motionEvents.some(e=>e.key==='exit')"),page.evaluate('window.__motionEvents')
    page.evaluate("""window.__taskyFixture.remoteState(5516,'done',new Date(Date.now()-49*3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' '))""")
    refresh();expect(row(5516)).to_have_count(0)
    # Reduced motion disables new WAAPI animations; expired tasks can still disappear.
    page.emulate_media(reduced_motion='reduce');page.evaluate('window.__motionEvents=[]')
    page.evaluate("window.__taskyFixture.remoteState(5514,'done')");refresh()
    expect(row(5514)).to_have_attribute('data-task-state','done')
    assert page.evaluate('window.__motionEvents.length')==0
    before=len(list_requests());period(0);expect(row(5520)).to_have_count(0);expect(row(5514)).to_have_count(0)
    assert not any(q.get('state[]')==['done'] for q in list_requests()[before:])
    period(168)
    for _ in range(5):
        if row(5517).count():break
        button('Показать ещё').click()
        page.wait_for_timeout(200)
    expect(row(5517)).to_have_attribute('data-task-state','done')
    assert page.evaluate('window.TaskyPreferences.flush()') is True
    assert page.evaluate('window.__taskyFixture.preferences().recentDoneHours')==168
    button('Период показа завершённых задач').click()
    expect(page.get_by_label('Показывать после завершения (часов)',exact=True)).to_have_value('168')
    page.get_by_label('Показывать после завершения (часов)',exact=True).fill('169');button('Сохранить').click()
    expect(page.locator('.overlay .error')).to_contain_text('0 до 168')
    button('Закрыть').click()
    assert not errors,errors
    browser.close()
