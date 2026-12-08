"""CI checks for a streamed local-model conversation with the shipped UI."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
assets = root / 'app/src/main/assets'

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 393, 'height': 852})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    # A local test origin exercises IndexedDB across page reloads.
    page.route('https://fixture.test/**', lambda route: route.fulfill(
        path=assets / route.request.url.rsplit('/', 1)[-1]))
    page.add_init_script((root / 'tests/mock-bridge.js').read_text() + """
        window.__taskyFixture.seedProfiles();
        window.__taskyFixture.setHistory(5513);
        window.__fixtureActivity={5516:[{id:'66ffffff',owner_id:10,type:'timer_pause',created_at:'2099-01-01 10:00:00'}]};
        window.__fixtureDisableAutoRefresh=true;
        const originalCall=window.TaskyNative.call;
        window.TaskyNative.call=(id,cmd,json)=>{
            if(cmd!=='aiProvider')return originalCall(id,cmd,json);
            const p=JSON.parse(json);
            setTimeout(()=>{
                if(p.action==='ollama'){
                    window.__modelBodies??=[];window.__modelBodies.push(p.body);
                    for(const frame of [{message:{content:'Ответ'}},{done:true,prompt_eval_count:42,eval_count:3}]){
                        window.taskyAiChunk({job:p.job,line:JSON.stringify(frame)});
                    }
                }
                window.taskyReply(id,true,p.action==='models'?{data:[{id:'demo'}]}:{});
            },5);
        };
    """)
    page.goto('https://fixture.test/index.html')
    button = lambda name: page.get_by_role('button', name=name, exact=True)
    expect(page.locator('.timer-dock')).to_have_attribute('data-task-id','5516')
    button('Ещё').click()
    page.get_by_role('button', name='ИИ и промпты', exact=False).click()
    button('Ollama').click()
    page.get_by_label('Контекст по умолчанию, токенов').fill('65536')
    button('Подключиться и получить модели').click()
    expect(page.get_by_label('Модель по умолчанию')).to_have_value('demo')
    button('Сохранить').click()
    button('Закрыть').click()
    button('Задачи').click()
    button('AI-анализ').click()
    page.get_by_label('Лимит задач · 0 без ограничения').fill('1')
    page.get_by_label('Сообщение для ИИ').fill('Дай краткое резюме')
    button('Проанализировать').click()
    expect(page.locator('.ai-thread')).to_contain_text('Ответ')
    first = page.evaluate('window.__modelBodies[0].messages.at(-1).content')
    assert '"task":' in first and '"comment":' in first and '"event":' in first
    page.get_by_label('Сообщение для ИИ').fill('Уточни')
    page.get_by_label('Сообщение для ИИ').press('Control+Enter')
    expect(page.locator('.ai-message')).to_have_count(4)
    assert page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content') == 'Уточни'
    button('AI-анализ').click()
    button('AI-анализ').click()
    expect(page.locator('.ai-message')).to_have_count(4)
    button('Сброс').click()
    button('Подтвердить').click()
    expect(button('Проанализировать')).to_be_visible()
    expect(page.locator('.ai-message')).to_have_count(0)
    assert not errors, errors
    browser.close()
