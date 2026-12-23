"""CI checks for local and cloud model conversations with the shipped UI."""
import json
import re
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
        window.__fixtureJustUpdated=true;
        window.__taskyFixture.setHistory(5513);
        window.__fixtureActivity={5516:[{id:'66ffffff',owner_id:10,type:'timer_pause',created_at:'2099-01-01 10:00:00'}]};
        window.__fixtureDisableAutoRefresh=true;
        const originalCall=window.TaskyNative.call;
        const heldStreams=new Map();
        window.TaskyNative.call=(id,cmd,json)=>{
            if(cmd==='aiStop'){
                const {job}=JSON.parse(json),request=heldStreams.get(job);
                if(request){
                    heldStreams.delete(job);
                    window.taskyReply(request,false,'Запрос остановлен');
                    // A late frame from the old job must not alter the chat.
                    window.taskyAiChunk({job,line:JSON.stringify({message:{content:'Запоздавший фрагмент'}})});
                }
                return window.taskyReply(id,true,{});
            }
            if(cmd!=='aiProvider')return originalCall(id,cmd,json);
            const p=JSON.parse(json);
            setTimeout(async()=>{
                if(p.url==='http://127.0.0.1:8080'){
                    if(p.action==='models')return window.taskyReply(id,true,{data:[
                        {id:'qwen4'},{id:'gemma4',context_length:98304},{id:'unknown'}
                    ]});
                    if(p.action==='props')return window.taskyReply(id,true,
                        p.model==='qwen4'?{default_generation_settings:{n_ctx:262144}}:{});
                }
                if(p.action==='cloud'){
                    window.__cloudCalls??=[];window.__cloudCalls.push(p);
                    const reply=data=>window.taskyReply(id,true,{status:200,raw:JSON.stringify(data)});
                    if(p.path.startsWith('models?type'))return reply([{code:'demo',type:'llm',available:true}]);
                    if(p.path.startsWith('models?page'))return reply({models:[{name:'models/demo',inputTokenLimit:262144,supportedGenerationMethods:['generateContent']}]});
                    if(p.path==='models')return reply({data:[{id:'demo'}]});
                    if(p.path==='conversations')return reply({id:'c123'});
                    if(p.remove)return reply({deleted:true});
                    const frames=p.path.includes('streamGenerateContent')?
                        [{candidates:[{content:{parts:[{text:'Облачный ответ'}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:15,candidatesTokenCount:4}}]:
                        [{type:'response.output_text.delta',delta:'Облачный ответ'},{type:'response.completed',response:{usage:{input_tokens:15,output_tokens:4}}}];
                    const text=frames.map(f=>'data: '+JSON.stringify(f)+'\\r\\n\\r\\n').join('');
                    window.__lastStream=text;
                    for(const chunk of [text.slice(0,7),text.slice(7)])window.taskyAiChunk({job:p.job,chunk});
                    return window.taskyReply(id,true,{status:200});
                }
                if(p.action==='ollama'){
                    window.__modelBodies??=[];window.__modelBodies.push(JSON.parse(p.bodyText));
                    if(window.__modelBodies.at(-1).model==='missing'){
                        window.__failReplay=()=>{
                            window.taskyAiChunk({job:p.job,line:JSON.stringify({error:'Модель недоступна'})});
                            window.taskyReply(id,true,{});
                        };
                        document.documentElement.dataset.replay='waiting';
                        return;
                    }
                    if(window.__modelBodies.length===1)await new Promise(resolve=>{
                        window.__startFirstThinking=()=>window.taskyAiChunk({job:p.job,line:JSON.stringify({message:{thinking:'Сверяю данные выборки'}})});
                        window.__finishFirstAnswer=resolve;
                        document.documentElement.dataset.heldAnswer='1';
                    });
                    const last=JSON.parse(p.bodyText).messages.at(-1).content;
                    if(last.startsWith('Включить во время генерации')&&!last.includes('context_source=related')){
                        await new Promise(resolve=>{
                            window.__finishEnrichmentOriginal=resolve;
                            document.documentElement.dataset.enrichment='waiting';
                        });
                    }
                    if(last==='Проверка переподключения'&&window.__networkFailures>0){
                        window.__networkFailures--;
                        return window.taskyReply(id,false,'Ошибка сети (ECONNRESET)');
                    }
                    if(last==='Запрос для остановки'){
                        heldStreams.set(p.job,id);
                        window.__appendHeldText=text=>window.taskyAiChunk({job:p.job,line:JSON.stringify({message:{content:text}})});
                        window.taskyAiChunk({job:p.job,line:JSON.stringify({message:{content:'Часть ответа'}})});
                        return;
                    }
                    if(window.__rejectDirectContext&&last.includes('Выборка ')&&!last.includes('Часть ')){
                        window.taskyAiChunk({job:p.job,line:JSON.stringify({error:{code:'context_length_exceeded',message:'context length exceeded'}})});
                        return window.taskyReply(id,true,{});
                    }
                    const compact=last.startsWith('Сожми предыдущий контекст');
                    if(compact&&window.__failEnrichmentCompaction){
                        window.__failEnrichmentCompaction=false;
                        window.__reportHighUsage=false;
                        window.taskyAiChunk({job:p.job,line:JSON.stringify({error:'Сжатие прервано'})});
                        return window.taskyReply(id,true,{});
                    }
                    if(compact)window.taskyAiChunk({job:p.job,line:JSON.stringify({message:{thinking:'Сохраняю ключевые факты'}})});
                    let answer=compact?'Краткая сводка':window.__longSummary&&last.includes('Составь один итоговый ответ')?'Итог по задачам. '.repeat(170):'Ответ';
                    if(last==='Уточни этапы'){
                        answer='Т`12345`, T`23456`, `34567`\\n\\n`#5513` [Название модели](tasky-ref:5513)\\n\\n`5513` [ссылка недоступна]\\n\\n[https://d2118.tasky.online/tasks/5513]';
                    }
                    for(const frame of [{message:{content:answer}},{done:true,prompt_eval_count:!compact&&window.__reportHighUsage?40000:42,eval_count:3,eval_duration:250000000}]){
                        window.taskyAiChunk({job:p.job,line:JSON.stringify(frame)});
                    }
                }
                window.taskyReply(id,true,p.action==='models'?{data:[{id:'demo'},{id:'missing'}]}:{});
            },5);
        };
    """)
    page.goto('https://fixture.test/index.html')
    button = lambda name: page.get_by_role('button', name=name, exact=True)
    def open_chat_menu():
        menu = page.locator('.ai-chat-options')
        if menu.count() and menu.get_attribute('open') is None:
            toggle = page.locator('.topbar > .ai-toggle')
            summary = page.locator('.topbar > .ai-chat-options > summary')
            burger, ai = summary.bounding_box(), toggle.bounding_box()
            assert burger and ai and 0 <= ai['x'] - burger['x'] - burger['width'] <= 10
            assert abs(burger['y'] + burger['height']/2 - ai['y'] - ai['height']/2) < 2
            summary.click()

    expect(page.get_by_role('heading', name='История обновлений')).to_be_visible()
    expect(page.locator('.update-history .markdown strong')).to_have_text('Новые функции')
    expect(page.locator('.update-history details[open]')).to_have_count(2)
    expect(page.locator('.update-history summary time[datetime]')).to_have_count(2)
    expect(page.locator('.update-history summary time').first).to_have_attribute('datetime','2026-12-10T12:15:00Z')
    expect(page.locator('.update-history')).to_contain_text('Исправления')
    button('Готово').click()
    expect(page.locator('.timer-dock')).to_have_attribute('data-task-id','5516')
    button('Настройки').click()
    expect(page.locator('.footnote')).to_contain_text('mwTasky 9.8.7')
    button('AI-анализ').click()
    expect(button('Задать системный промпт')).to_be_visible()
    button('AI-анализ').click()
    expect(page.locator('.ai-panel')).to_have_count(0)
    page.get_by_role('button', name='ИИ и промпты', exact=False).click()
    # A model router can expose different runtime windows at one URL.
    button('Добавить провайдера').click()
    page.get_by_label('Совместимость').select_option('llamacpp')
    page.get_by_label('Название',exact=True).fill('llama.cpp Basalt')
    page.get_by_label('Адрес сервера',exact=True).fill('http://127.0.0.1:8080')
    button('Подключиться и получить модели').click()
    router_model=page.get_by_label('Модель по умолчанию')
    router_window=page.get_by_label('Контекст по умолчанию, токенов')
    expect(router_model).to_have_value('qwen4')
    expect(router_window).to_have_value('262144')
    router_model.select_option('gemma4')
    expect(router_window).to_have_value('98304')
    router_model.select_option('unknown')
    expect(page.get_by_text('Сервер не сообщил размер окна. Используем 131072 токенов.',exact=True)).to_be_visible()
    expect(router_window).to_have_value('131072')
    page.keyboard.press('Escape')
    button('Ollama').click()
    auto_context=page.get_by_label('Автоопределение контекста',exact=True)
    expect(auto_context).to_be_checked()
    expect(page.get_by_label('Контекст по умолчанию, токенов')).to_have_value('131072')
    provider_context=page.get_by_label('Контекст по умолчанию, токенов')
    expect(provider_context).to_be_disabled()
    auto_context.uncheck()
    provider_context.fill('1048577')
    button('Подключиться и получить модели').click()
    expect(page.get_by_text('Укажите целое число токенов от 1024 до 1048576.',exact=True)).to_be_visible()
    provider_context.fill('262144')
    button('Подключиться и получить модели').click()
    expect(page.get_by_label('Модель по умолчанию')).to_have_value('demo')
    button('Сохранить').click()
    button('Ollama').click()
    expect(auto_context).not_to_be_checked()
    expect(provider_context).to_have_value('262144')
    auto_context.check()
    expect(provider_context).to_have_value('131072')
    expect(page.get_by_text('Сервер не сообщил размер окна. Используем 131072 токенов.',exact=True)).to_be_visible()
    auto_context.uncheck()
    expect(provider_context).to_have_value('262144')
    provider_context.fill('65536')
    button('Подключиться и получить модели').click()
    expect(page.get_by_label('Модель по умолчанию')).to_have_value('demo')
    button('Сохранить').click()
    button('Системный промпт').click()
    system_prompt = page.get_by_label('Текст системного промпта')
    default_prompt = system_prompt.input_value()
    assert 'названием текущего этапа' in default_prompt
    assert 'Т`12345`, T`12345`, `12345`' in default_prompt
    custom_prompt = default_prompt + '\nНачинай ответ с резюме.'
    prompt_notes = page.get_by_label('Замечания к системному промпту')
    custom_notes = 'Указывай, если обсуждение требует продолжения.'
    system_prompt.fill(custom_prompt)
    prompt_notes.fill(custom_notes)
    button('Сохранить').click()
    expect(page.locator('.page-scroll').get_by_role('heading', name='История запросов')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.get_by_role('heading', name='Настройки', exact=True)).to_be_visible()
    button('Задачи').click()
    button('AI-анализ').click()
    page.get_by_label('Лимит задач · 0 без ограничения').fill('1')
    prompt_box=page.get_by_label('Сообщение для ИИ')
    expand_prompt=page.locator('.ai-composer .writer-toggle')
    prompt_box.fill('длинный текст '*45)
    expect(expand_prompt).to_be_visible()
    prompt_box.fill('Раз\nДва\nТри')
    expect(expand_prompt).to_be_hidden()
    long_prompt='Раз\nДва\nТри\nЧетыре'
    prompt_box.fill(long_prompt)
    expect(expand_prompt).to_be_visible()
    expand_prompt.click()
    expect(expand_prompt).to_have_attribute('aria-expanded','true')
    expect(page.locator('.ai-panel:not(.writer-moving) > .ai-composer.writer-full')).to_be_visible()

    assert prompt_box.evaluate("el=>el.getBoundingClientRect().top>=el.parentNode.querySelector('.ai-send').getBoundingClientRect().bottom")
    page.keyboard.press('Escape')
    expect(prompt_box).to_have_value(long_prompt)
    expect(expand_prompt).to_have_attribute('aria-expanded','false')
    expand_prompt.click()
    expect(page.locator('.ai-panel:not(.writer-moving) > .ai-composer.writer-full')).to_be_visible()
    prompt_box.fill('Кратко')
    expand_prompt.click()
    expect(expand_prompt).to_be_hidden()
    expect(prompt_box).to_have_value('Кратко')
    expect(page.locator('.ai-composer.writer-full')).to_have_count(0)

    page.get_by_label('Сообщение для ИИ').fill('Дай краткое резюме')
    def composer_geometry():
        prompt_box.evaluate("el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})))")
        return page.locator('.ai-composer').evaluate("""node=>{
            const input=node.querySelector('textarea').getBoundingClientRect();
            const send=node.querySelector('button').getBoundingClientRect();
            const nav=document.querySelector('.bottom-nav').getBoundingClientRect();
            return Math.abs(input.bottom-nav.top)<1 && Math.abs(send.bottom-nav.top)<1 &&
                Math.abs(input.height-send.height)<1 && send.width<=44 && !!node.querySelector('button svg');
        }""")
    assert composer_geometry()
    page.get_by_label('Сообщение для ИИ').fill('Дай краткое резюме\nпо задачам')
    assert composer_geometry()
    button('Проанализировать').click()
    expect(page.locator('.ai-status')).to_contain_text('Ожидаем первый фрагмент')
    selection = page.locator('.ai-thread .ai-selection')
    expect(selection.get_by_text('Задачи в выборке · 1', exact=True)).to_be_visible()
    expect(selection.get_by_role('button', name=re.compile(r'^#\d+'))).to_be_enabled()
    expect(page.locator('.ai-status')).to_contain_text('Вход: ≈')
    assert page.locator('.ai-scroll').evaluate("""node=>{
        const chat=node.getBoundingClientRect();
        return Math.abs(chat.top-document.querySelector('.topbar').getBoundingClientRect().bottom)<1 &&
               Math.abs(chat.bottom-document.querySelector('.ai-composer').getBoundingClientRect().top)<1;
    }""")
    stats = button('Состояние анализа')
    expect(stats.locator('.ai-compact-status')).to_be_visible()
    expect(stats.locator('.ai-model-name')).to_have_text('demo')
    stats.click()
    expect(stats.locator('.ai-status')).to_be_visible()
    expect(stats.locator('.ai-chat-usage')).to_be_visible()
    stats.click()
    expect(stats).to_have_attribute('aria-expanded','false')
    button('AI-анализ').click()
    expect(page.locator('.ai-panel')).to_have_count(0)
    button('Настройки').click()
    expect(page.locator('.ai-toggle.ai-running')).to_be_visible()
    button('AI-анализ').click()
    expect(page.locator('.ai-status')).to_contain_text('Ожидаем первый фрагмент')
    page.evaluate('() => window.__startFirstThinking()')
    expect(page.locator('.ai-status')).to_contain_text('Модель рассуждает')
    live_thinking = page.locator('.ai-scroll > .ai-reasoning')
    expect(live_thinking).to_be_visible()
    expect(live_thinking).not_to_have_attribute('open', '')
    live_thinking.locator('summary').click()
    expect(live_thinking).to_contain_text('Сверяю данные выборки')
    button('AI-анализ').click()
    expect(page.locator('html')).to_have_attribute('data-held-answer','1')
    page.evaluate('() => window.__finishFirstAnswer()')
    expect(page.locator('.ai-toggle.ai-running')).to_have_count(0)
    expect(page.locator('.ai-toggle.ai-ready')).to_be_visible()
    button('AI-анализ').click()
    expect(page.locator('.ai-answer-stats')).to_have_text('Ollama · demo · 12 ток/с')
    expect(stats.locator('.ai-current-speed')).to_have_text('12 ток/с')
    expect(page.locator('.ai-thread')).to_contain_text('42 входных токенов')
    expect(page.locator('.ai-thread')).to_contain_text('Ответ')
    collection = page.locator('.ai-step').filter(has_text='Сбор данных для анализа')
    expect(collection).to_contain_text(re.compile(r'Готово · (?:[\d,]+ с|\d+ мс)'))
    expect(collection.locator('details')).not_to_have_attribute('open', '')
    collection.locator('summary').click()
    expect(collection).to_contain_text('Записей в выборке:')
    saved_thinking = page.locator('.ai-thread > .ai-reasoning')
    expect(saved_thinking).to_have_count(1)
    expect(saved_thinking).not_to_have_attribute('open', '')
    expect(page.locator('.ai-message .ai-reasoning')).to_have_count(0)
    saved_thinking.locator('summary').click()
    expect(saved_thinking).to_contain_text('Сверяю данные выборки')
    for role in ('user', 'assistant'):
        expect(page.locator(f'.ai-message[data-role={role}] time')).to_have_attribute('datetime', re.compile(r'^\d{4}-\d{2}-\d{2}T'))
    first = page.evaluate('window.__modelBodies[0].messages.at(-1).content')
    assert '"task":' in first and '"comment":' in first and '"event":' in first
    clock_prefix = '\n\nТекущие дата и время на устройстве пользователя: '
    system, clock = page.evaluate('window.__modelBodies[0].messages[0].content').split(clock_prefix)
    assert system == custom_prompt + '\n\nЗамечания к системному промпту:\n' + custom_notes
    assert page.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone') in clock
    expect(page.locator('.topbar .ai-chat-usage')).to_contain_text('42 входных / 3 выходных')
    task_facts = [json.loads(line)['facts'] for line in first.splitlines() if line.startswith('{"task":')]
    assert task_facts and all(project['stage_name'] for facts in task_facts for project in facts['projects'])
    assert 'Период по датам постановки задач: ' + task_facts[0]['created_at'][:10] in first
    page.get_by_label('Сообщение для ИИ').fill('Уточни')
    page.get_by_label('Сообщение для ИИ').press('Control+Enter')
    expect(page.locator('.ai-message')).to_have_count(4)
    assert page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content') == 'Уточни'
    assert not page.evaluate("window.__modelBodies.at(-1).messages.some(message=>message.content.includes('Сверяю данные выборки'))")
    button('AI-анализ').click()
    button('AI-анализ').click()
    expect(page.locator('.ai-message')).to_have_count(4)
    open_chat_menu()
    button('Сброс').click()
    button('Подтвердить').click()
    expect(button('Проанализировать')).to_be_visible()
    expect(page.locator('.ai-message')).to_have_count(0)
    # Locator assertions retry in Playwright's isolated world under the shipped CSP.
    # Publish only the fixture clipboard value on the DOM so both worlds can read it.
    page.evaluate("""() => { Object.defineProperty(window, '__lastCopiedText', {
        configurable: true,
        get: () => document.documentElement.getAttribute('data-fixture-clipboard'),
        set: text => document.documentElement.setAttribute('data-fixture-clipboard', text)
    }); }""")
    def check_copy(control, expected):
        assert isinstance(expected, str) and expected
        root = page.locator('html')
        root.evaluate("el => el.removeAttribute('data-fixture-clipboard')")
        control.click()
        expect(root).to_have_attribute('data-fixture-clipboard', expected)

    for kind in ('f5', 'f5conversation', 'openai', 'gemini'):
        button('AI-анализ').click()
        button('Настройки').click()
        page.get_by_role('button', name='ИИ и промпты', exact=False).click()
        button('Добавить провайдера').click()
        page.get_by_label('Совместимость').select_option(kind)
        page.get_by_label('Название', exact=True).fill(kind)
        expect(auto_context).to_be_checked()
        button('Подключиться и получить модели').click()
        expect(page.get_by_label('Модель по умолчанию')).to_have_value('demo')
        button('Сохранить').click()
        page.get_by_label('Предпочтительный провайдер').select_option(label=kind)
        button('Назад').click()
        button('Задачи').click()
        button('AI-анализ').click()
        page.get_by_label('Лимит задач · 0 без ограничения').fill('1')
        expect(auto_context).to_be_checked()
        expect(page.get_by_label('Окно контекста, токенов')).to_have_value('262144' if kind=='gemini' else '131072')
        page.get_by_label('Сообщение для ИИ').fill('Проверь задачу')
        button('Проанализировать').click()
        expect(page.locator('.overlay')).to_contain_text('рекомендуются локальные модели')
        button('Отправить').click()
        messages = page.locator('.ai-message')
        expect(messages).to_have_count(2)
        expect(messages.last).to_contain_text('Облачный ответ')
        received = messages.last.locator('details').filter(has_text='Полное тело ответа')
        stream = received.nth(1 if kind == 'f5conversation' else 0)
        stream.locator('summary').click()
        check_copy(stream.get_by_role('button', name='Копировать тело'), page.evaluate('window.__lastStream'))
        check_copy(messages.last.get_by_role('button', name='С контекстом'), 'Облачный ответ')
        inspect = messages.first.locator('details').filter(has_text='Полное тело запроса')
        request = inspect.nth(1 if kind == 'f5conversation' else 0)
        request.locator('summary').click()
        check_copy(request.get_by_role('button', name='Копировать тело'),
                   page.evaluate("window.__cloudCalls.filter(x=>x.stream).at(-1).bodyText"))
        body = page.evaluate("JSON.parse(window.__lastCopiedText)")
        if kind == 'gemini':
            assert body['contents'][-1]['role'] == 'user'
            assert body['generationConfig']['maxOutputTokens']==int(262144*.2)
        elif kind == 'openai':
            assert body['store'] is False
        else:
            assert body['background'] is False
            if kind == 'f5conversation':
                assert body['conversation'] == 'c123'
                assert page.evaluate("window.__cloudCalls.at(-1).remove")
        open_chat_menu()
        button('Сброс').click()
        button('Подтвердить').click()
        expect(button('Проанализировать')).to_be_visible()
        expect(page.get_by_label('Модель', exact=True)).to_be_visible()
    # Force multiple packets and a final report taller than the viewport.
    task_record = next(json.loads(line) for line in first.splitlines() if line.startswith('{"task":'))
    assert {'responsible', 'creator', 'created_at', 'projects'} <= task_record['facts'].keys()
    page.evaluate("""id => {
        window.__longSummary=true;
        window.__taskyFixture.remoteEditTask(id,{body_markdown:'large selection '.repeat(1800)});
    }""", task_record['task']['id'])
    page.get_by_label('Модель', exact=True).select_option(label='Ollama · demo')
    page.get_by_label('Окно контекста, токенов').fill('8192')
    page.get_by_label('Лимит задач · 0 без ограничения').fill('1')
    page.get_by_label('Сообщение для ИИ').fill('Подведи итоги')
    # Scrolling through the setup controls must not disable following the new chat.
    page.evaluate("document.querySelector('.ai-scroll').style.maxHeight='180px'")
    page.locator('.ai-scroll').evaluate('el=>el.scrollTop=40')
    button('Проанализировать').click()
    final = page.locator('.ai-message[data-final=true]')
    expect(final).to_have_count(1)
    expect(page.locator('.ai-message').last).to_contain_text('Итог по задачам')
    assert page.get_by_text('Промежуточный ответ', exact=True).count() >= 2
    progress_notes = page.locator('.ai-thread > .ai-event').filter(
        has=page.get_by_text('Ход анализа', exact=True)
    )
    expect(progress_notes.first).to_contain_text('Включено авторазбиение')
    expect(progress_notes.last).to_contain_text('в итоговый ответ')
    expect(button('Отправить сообщение')).to_be_enabled()
    packet_requests = page.evaluate("""
        window.__modelBodies.map(body => body.messages.at(-1).content)
            .filter(text => text.startsWith('Подведи итоги\\n') && text.includes('Часть '))
    """)
    assert len(packet_requests) >= 2
    for request in packet_requests:
        refs = next(line for line in request.splitlines() if line.startswith('Справочник задач этой части: '))
        assert json.loads(refs.split(': ', 1)[1]) == [{
            'id': str(task_record['task']['id']), 'title': task_record['task']['title'], 'url': task_record['link']
        }]
    geometry = final.evaluate("""el=>{
        const scroll=el.closest('.ai-scroll');
        return {offset:el.getBoundingClientRect().top-scroll.getBoundingClientRect().top,
            top:scroll.scrollTop, max:scroll.scrollHeight-scroll.clientHeight};
    }""")
    assert abs(geometry['offset']) < 3, geometry
    bubble_colors = page.locator('.ai-message').evaluate_all("els=>els.map(el=>getComputedStyle(el).backgroundColor)")
    assert bubble_colors[0] != bubble_colors[-1]
    page.locator('.ai-scroll').evaluate('el=>el.scrollTop=0')
    page.get_by_label('Сообщение для ИИ').fill('Уточни')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-message').last).to_contain_text('Ответ')
    assert page.locator('.ai-scroll').evaluate('el=>el.scrollTop') < 2
    expect(button('Отправить сообщение')).to_be_enabled()
    page.locator('.ai-scroll').evaluate('el=>el.scrollTop=el.scrollHeight')
    expect(page.locator('.ai-toggle.ai-ready')).to_have_count(0)
    # Distinct notifications for the same task survive, while repeated IDs and
    # alternate numeric representations of the task ID do not duplicate data.
    page.evaluate("""() => {
        window.__longSummary=false;
        const notification={id:'extra-notice',task_id:'5513',type:'resp_changed',readed:0,date:'2026-12-03 15:00:00'};
        window.__fixtureExtraNotifications=[notification,{...notification}];
    }""")
    button('Лента').click()
    button('AI-анализ').click()
    page.get_by_label('Модель', exact=True).select_option(label='Ollama · demo')
    page.get_by_label('Окно контекста, токенов').fill('65536')
    page.get_by_label('Лимит событий · 0 без ограничения').fill('2')
    page.get_by_label('Сообщение для ИИ').fill('Подведи итоги по уведомлениям')
    button('Проанализировать').click()
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(1)
    feed_input = page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content')
    assert 'Период уведомлений по их датам: 2026-12-03 — 2026-12-04.' in feed_input
    feed_records = [json.loads(line) for line in feed_input.splitlines() if line.startswith('{')]
    assert sum('notification' in entry for entry in feed_records) == 2
    assert [entry['task']['id'] for entry in feed_records if 'task' in entry] == [5513]
    assert len({entry['event']['id'] for entry in feed_records if 'event' in entry}) == sum(
        'event' in entry for entry in feed_records)
    composer = page.get_by_label('Сообщение для ИИ')
    expect(button('Отправить сообщение')).to_be_enabled()
    composer.fill('Запрос для остановки')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-stream')).to_contain_text('Часть ответа')
    stream = page.locator('.ai-stream')
    scroller = page.locator('.ai-scroll')
    page.evaluate("window.__appendHeldText((' длинная строка'.repeat(12)+'\\n\\n').repeat(45))")
    expect(stream).to_contain_text('длинная строка')
    bottom = scroller.evaluate('el => {el.scrollTop=el.scrollHeight;return el.scrollTop}')
    assert bottom > scroller.evaluate('el=>el.clientHeight')
    page.evaluate("window.__appendHeldText('новый фрагмент')")
    expect(stream).to_contain_text('новый фрагмент')
    assert scroller.evaluate('el=>el.scrollTop') >= bottom - 2
    middle = scroller.evaluate('el=>{el.scrollTop/=2;return el.scrollTop}')
    page.evaluate("window.__appendHeldText('ещё текст')")
    expect(stream).to_contain_text('ещё текст')
    assert abs(scroller.evaluate('el=>el.scrollTop') - middle) < 2
    button('Настройки').click()
    page.get_by_role('button', name='ИИ и промпты', exact=False).click()
    page.locator('.ai-history-item').filter(has=page.get_by_text('Подведи итоги', exact=True)).click()
    expect(page.locator('.ai-scope')).to_contain_text('Список задач')
    expect(button('STOP')).to_have_count(0)
    button('AI-анализ').click()
    expect(page.locator('.ai-scope')).to_contain_text('Лента событий')
    expect(button('STOP')).to_be_enabled()
    button('STOP').click()
    expect(button('Отправить сообщение')).to_be_enabled()
    expect(page.locator('.ai-status')).to_contain_text('Генерация остановлена')
    expect(page.locator('.ai-message').last).to_contain_text('Часть ответа')
    expect(page.locator('.ai-thread')).not_to_contain_text('Запоздавший фрагмент')
    composer.fill('Можно продолжать')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-message').last).to_contain_text('Ответ')
    expect(button('Отправить сообщение')).to_be_enabled()
    assert page.evaluate("window.__modelBodies.at(-1).messages.some(m=>m.role==='assistant' && m.content.includes('Часть ответа') && m.content.endsWith('ещё текст'))")
    def set_compaction(enabled, split=True):
        button('Настройки').click()
        page.get_by_role('button', name='ИИ и промпты', exact=False).click()
        button('Сжатие контекста').click()
        page.get_by_label('Автоматически разбивать выборку').set_checked(split)
        auto = page.get_by_label('Автоматически сжимать контекст')
        auto.set_checked(enabled)
        threshold = page.get_by_label('Порог сжатия, %')
        if enabled:
            threshold.fill('50')
        else:
            expect(threshold).to_be_disabled()
        button('Сохранить').click()
        button('Назад').click()
        button('Лента').click()
        button('AI-анализ').click()

    expect(button('Отправить сообщение')).to_be_enabled()
    set_compaction(False)
    page.evaluate('window.__reportHighUsage=true')
    composer.fill('Без автоматического сжатия')
    button('Отправить сообщение').click()
    expect(button('Отправить сообщение')).to_be_enabled()
    assert page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content') == 'Без автоматического сжатия'
    message_count = page.locator('.ai-message').count()
    open_chat_menu()
    button('Сжать контекст').click()
    expect(page.locator('.ai-status')).to_contain_text('Контекст сжат')
    expect(page.locator('.ai-message')).to_have_count(message_count)
    expect(progress_notes.last).to_contain_text('Сводка истории готова')
    compact_thinking = page.locator('.ai-thread > .ai-reasoning').last
    expect(compact_thinking).not_to_have_attribute('open', '')
    compact_thinking.locator('summary').click()
    expect(compact_thinking).to_contain_text('Сохраняю ключевые факты')

    set_compaction(True)
    composer.fill('Превысить новый порог')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-status')).to_contain_text('Контекст сжат')
    assert page.evaluate("window.__modelBodies.at(-1).messages.at(-1).content.startsWith('Сожми предыдущий контекст')")
    set_compaction(False, split=False)
    open_chat_menu()
    button('Сброс').click()
    button('Подтвердить').click()
    expect(page.locator('.ai-event')).to_have_count(0)
    # Reset restores the preferred provider, which the cloud cases left on Gemini.
    # This scenario injects a context error through the Ollama fixture.
    page.get_by_label('Модель', exact=True).select_option(label='Ollama · demo')
    page.get_by_label('Лимит событий · 0 без ограничения').fill('1')
    page.evaluate('window.__rejectDirectContext=true')
    composer.fill('Проанализируй ленту сразу')
    button('Проанализировать').click()
    expect(page.locator('.ai-scroll .error')).to_contain_text('Выборка не помещается')
    expect(progress_notes.last).to_contain_text('Провайдер отклонил отправленный запрос')
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(0)
    direct_request = page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content')
    assert 'Проанализируй ленту сразу' in direct_request
    assert 'Выборка ' in direct_request and 'Часть ' not in direct_request

    set_compaction(True, split=False)
    page.evaluate('window.__reportHighUsage=false')
    button('Продолжить анализ').click()
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(1)
    expect(page.get_by_text('Промежуточный ответ', exact=True)).to_have_count(0)
    expect(progress_notes.filter(has_text='Автосжатие подготовит сводки по частям')).to_have_count(1)
    expect(progress_notes.filter(has_text='Сводка по части').first).to_be_visible()
    assert not page.evaluate("""
        window.__modelBodies.some(body => body.messages.some(message =>
            message.content.includes('Автосжатие подготовит сводки по частям')))
    """)
    expect(button('Отправить сообщение')).to_be_enabled()
    button('Настройки').click()
    page.get_by_role('button', name='ИИ и промпты', exact=False).click()
    button('Системный промпт').click()
    expect(system_prompt).to_have_value(custom_prompt)
    expect(prompt_notes).to_have_value(custom_notes)
    button('Восстановить стандартный').click()
    expect(system_prompt).to_have_value(default_prompt)
    expect(prompt_notes).to_have_value(custom_notes)
    prompt_notes.fill('')
    button('Сохранить').click()
    button('Назад').click()
    button('Лента').click()
    button('AI-анализ').click()
    composer.fill('Уточни этапы')
    button('Отправить сообщение').click()
    expect(button('Отправить сообщение')).to_be_enabled()
    tickets = page.locator('.ai-message').last
    expect(tickets.locator('code')).to_have_text(['12345', '23456', '34567', '#5513', '#5513'])
    expect(tickets).to_contain_text('Т12345, T23456, 34567')
    task_url = 'https://d2118.tasky.online/tasks/5513'
    task_links = tickets.get_by_role('link', name='Подготовить договор для клиента', exact=True)
    expect(task_links).to_have_count(3)
    expect(task_links.first).to_have_attribute('href', task_url)
    task_links.first.click(button='right')
    check_copy(button('Копировать ссылку'), task_url)
    task_links.nth(1).dispatch_event('pointerdown', {'pointerType': 'touch', 'isPrimary': True, 'pointerId': 7})
    expect(button('Копировать ссылку')).to_be_visible()
    task_links.nth(1).dispatch_event('pointerup', {'pointerType': 'touch', 'isPrimary': True, 'pointerId': 7})
    check_copy(button('Копировать ссылку'), task_url)
    tickets.get_by_role('button', name='Копировать', exact=True).click()
    expect(page.locator('html')).to_have_attribute(
        'data-fixture-clipboard', re.compile(r'\]\(https://d2118\.tasky\.online/tasks/5513\)'))
    assert page.evaluate('window.__modelBodies.at(-1).messages[0].content').split(clock_prefix)[0] == default_prompt
    task_links.last.click()
    expect(page.locator('.ai-panel')).to_have_count(0)
    button('Настройки').click()
    page.get_by_role('button', name='ИИ и промпты', exact=False).click()
    page.get_by_label('Предпочтительный провайдер').select_option(label='Ollama')
    page.get_by_label('Предпочтительная модель').select_option('missing')
    replay_row = page.locator('.ai-history-entry').filter(has=page.get_by_text('Проанализируй ленту сразу', exact=True)).filter(has=button('Удалить'))
    replay_row.get_by_role('button', name='Закрепить', exact=True).click()
    page.get_by_label('Название', exact=True).fill('Проверка этапов')
    button('Сохранить').click()
    pinned = page.locator('.ai-history-entry').filter(has=page.get_by_text('Проверка этапов', exact=True))
    expect(pinned).to_have_count(1)
    expect(replay_row).to_have_count(0)
    pinned.get_by_role('button', name='Перезапустить').click()
    expect(page.locator('html')).to_have_attribute('data-replay','waiting')
    rerun = page.evaluate('window.__modelBodies.at(-1)')
    assert rerun['model'] == 'missing' and rerun['options']['num_ctx'] == 65536
    assert [message['role'] for message in rerun['messages']] == ['system','user']
    assert rerun['messages'][-1]['content'].startswith('Проанализируй ленту сразу\n')
    assert '"notification":' in rerun['messages'][-1]['content']
    page.keyboard.press('Escape')
    expect(pinned.locator('.ai-history-state')).to_have_attribute('data-state','running')
    page.evaluate('() => window.__failReplay()')
    expect(page.locator('.ai-toggle.ai-error')).to_be_visible()
    expect(pinned.locator('.ai-history-state')).to_have_attribute('data-state','error')
    button('AI-анализ').click()
    expect(page.locator('.ai-scroll .error')).to_contain_text('Модель недоступна')
    page.locator('.ai-scroll').evaluate('el=>el.scrollTop=el.scrollHeight')
    expect(page.locator('.ai-toggle.ai-error')).to_have_count(0)
    page.keyboard.press('Escape')
    button('Очистить историю').click()
    button('Подтвердить').click()
    expect(page.get_by_text('История запросов пуста', exact=True)).to_be_visible()
    expect(pinned).to_have_count(1)
    page.get_by_label('Предпочтительная модель').select_option('demo')
    page.evaluate("""() => {
        window.__rejectDirectContext=false;
        window.__taskyFixture.remoteEditTask(5513,{body_markdown:
            'Для проверки нужна задача №5516. См. [связь](https://d2118.tasky.online/tasks/5514). Тикет T5515. https://other.tasky.online/tasks/5515. [старая](https://d2118.tasky.online/tasks/999999)'});
    }""")
    button('Лента').click()
    button('AI-анализ').click()
    auto_enrich=page.get_by_label('Автонасыщение контекста дополнительными задачами')
    expect(auto_enrich).not_to_be_checked()
    page.get_by_label('Лимит событий · 0 без ограничения').fill('1')
    composer.fill('Уточни связанные задачи')
    button('Проанализировать').click()
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(1)
    expect(button('Отправить сообщение')).to_be_enabled()
    page.get_by_text('Упомянутые задачи · 3',exact=True).click()
    expect(page.locator('.ai-related-item').filter(has_text='#5516')).to_contain_text('задача №5516')
    related_link=page.locator('.ai-related-item').filter(has_text='#5514').get_by_role('link', name='связь', exact=True)
    expect(related_link).to_be_visible()
    expect(related_link).to_have_attribute('href','https://d2118.tasky.online/tasks/5514')
    id_link=page.get_by_role('link', name='#5516', exact=True)
    expect(id_link).to_have_attribute('href','https://d2118.tasky.online/tasks/5516')
    page.get_by_role('link',name='старая',exact=True).click()
    expect(page.locator('details[data-ai-related]').get_by_role('status')).to_have_text('Задача #999999 не найдена.')
    expect(page.locator('.ai-panel')).to_be_visible()
    button('Исключить задачу #999999').click()
    button('Исключить задачу #5516').click()
    expect(page.get_by_text('Упомянутые задачи · 1',exact=True)).to_be_visible()
    expect(page.locator('.ai-related-item > .row code',has_text='#5515')).to_have_count(0)
    button('Добавить в контекст найденные задачи').click()
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(2)
    expect(button('Отправить сообщение')).to_be_enabled()
    enriched=page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content')
    assert 'Уточни итоги с учётом добавленных задач' in enriched
    records=[json.loads(line) for line in enriched.splitlines() if line.startswith('{')]
    assert {item['task']['id'] for item in records if 'task' in item and item.get('context_source')=='related'} == {5514}
    expect(button('Добавить в контекст найденные задачи')).to_have_count(0)
    open_chat_menu()
    auto_enrich.check()
    open_chat_menu()
    button('Сброс').click()
    button('Подтвердить').click()
    expect(auto_enrich).to_be_checked()
    page.get_by_label('Лимит событий · 0 без ограничения').fill('1')
    composer.fill('Проверь автонасыщение')
    button('Проанализировать').click()
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(1)
    assert page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content').count('"context_source":"related"') >= 2
    expect(button('Отправить сообщение')).to_be_enabled()
    open_chat_menu()
    auto_enrich.uncheck()
    open_chat_menu()
    button('Сброс').click()
    button('Подтвердить').click()
    expect(auto_enrich).not_to_be_checked()
    page.get_by_label('Лимит событий · 0 без ограничения').fill('1')
    composer.fill('Включить во время генерации')
    button('Проанализировать').click()
    expect(page.locator('html')).to_have_attribute('data-enrichment','waiting')
    expect(button('STOP')).to_be_enabled()
    open_chat_menu()
    auto_enrich.check()
    expect(page.locator('.ai-status')).to_contain_text('Автонасыщение: проверю упомянутые задачи после ответа')
    page.evaluate('() => {window.__reportHighUsage=true;window.__failEnrichmentCompaction=true;}')
    page.evaluate('() => window.__finishEnrichmentOriginal()')
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(2)
    expect(button('Отправить сообщение')).to_be_enabled()
    assert '"context_source":"related"' in page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content')
    open_chat_menu()
    refresh = button('Дополнить контекст актуальными данными по фильтру')
    calls = page.evaluate('window.__modelBodies.length')
    refresh.click()
    expect(page.get_by_text('Новых или изменённых данных по фильтру нет.', exact=True)).to_be_visible()
    assert page.evaluate('window.__modelBodies.length') == calls
    page.evaluate("window.__taskyFixture.remoteEditTask(5513,{body_markdown:'Обновление выборки из CI'})")
    open_chat_menu()
    refresh.click()
    expect(page.locator('.ai-message[data-final=true]')).to_have_count(3)
    latest = page.evaluate('window.__modelBodies.at(-1).messages.at(-1).content')
    assert 'Обновление выборки из CI' in latest and '"notification":' not in latest
    page.evaluate('window.__networkFailures=3')
    composer.fill('Проверка переподключения')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-scroll .error')).to_contain_text('ECONNRESET',timeout=12000)
    count = page.evaluate("window.__modelBodies.filter(b=>b.messages.at(-1).content==='Проверка переподключения').length")
    assert count == 3
    button('Повторить попытку').click()
    expect(page.locator('.ai-scroll .error')).to_have_count(0)
    expect(button('Отправить сообщение')).to_be_enabled()
    expect(page.locator('.ai-message[data-role=user]').filter(has_text='Проверка переподключения')).to_have_count(1)
    # Standalone prompts do not inherit Tasky instructions, selection or enrichment.
    open_chat_menu()
    button('Обычный чат').click()
    expect(page.locator('.ai-enrich')).to_have_count(0)
    page.get_by_label('Модель', exact=True).select_option(label='Ollama · demo')
    calls = page.evaluate('window.__modelBodies.length')
    auto_context.check()
    expect(page.get_by_label('Окно контекста, токенов')).to_be_disabled()
    auto_context.uncheck()
    page.get_by_label('Окно контекста, токенов').fill('262144')
    composer.fill('Ты переводчик.')
    button('Задать системный промпт').click()
    expect(button('Отправить сообщение')).to_be_enabled()
    assert page.evaluate('window.__modelBodies.length') == calls
    composer.fill('Переведи приветствие')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-message[data-role=assistant]')).to_have_count(1)
    expect(button('Отправить сообщение')).to_be_enabled()
    turns = [{'role':'system','content':'Ты переводчик.'},
             {'role':'user','content':'Переведи приветствие'}]
    assert page.evaluate('window.__modelBodies.at(-1).messages') == turns
    assert page.evaluate('window.__modelBodies.at(-1).options.num_ctx') == 262144
    expect(page.locator('.ai-selection, .ai-enrich')).to_have_count(0)
    page.locator('.ai-scroll').evaluate('el=>el.scrollTop=el.scrollHeight')
    expect(page.locator('.ai-toggle.ai-ready')).to_have_count(0)
    button('AI-анализ').click()
    button('Настройки').click()
    button('AI-анализ').click()
    expect(page.locator('.ai-scroll')).to_contain_text('Ты переводчик.')
    composer.fill('И прощание')
    button('Отправить сообщение').click()
    expect(page.locator('.ai-message[data-role=assistant]')).to_have_count(2)
    assert page.evaluate('window.__modelBodies.at(-1).messages') == turns + [
        {'role':'assistant','content':'Ответ'}, {'role':'user','content':'И прощание'}]
    assert not errors, errors
    browser.close()
