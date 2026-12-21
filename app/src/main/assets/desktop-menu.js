'use strict';
(() => {
    const bridge=window.TaskyDesktop;
    if(!bridge||bridge.taskId||!['win32','linux'].includes(bridge.platform))return;
    const menus=[
        {title:'Файл',items:[['quit','Выход','Ctrl+Q']]},
        {title:'Правка',items:[['undo','Отменить','Ctrl+Z'],['redo','Повторить','Ctrl+Y'],null,['cut','Вырезать','Ctrl+X'],['copy','Копировать','Ctrl+C'],['paste','Вставить','Ctrl+V'],['selectAll','Выделить всё','Ctrl+A']]},
        {title:'Вид',items:[['resetZoom','Обычный масштаб','Ctrl+0'],['zoomIn','Увеличить','Ctrl++'],['zoomOut','Уменьшить','Ctrl+−'],null,['togglefullscreen','Полноэкранный режим','F11']]}
    ];
    const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;};
    const bar=el('nav','desktop-menubar');bar.setAttribute('role','menubar');bar.setAttribute('aria-label','Меню приложения');
    const popup=el('div','desktop-menu-popup');popup.id='desktop-menu-popup';popup.hidden=true;popup.setAttribute('role','menu');
    const buttons=[];let current=-1,previous=null,context=false,altOnly=false,ready=false,anchor=null;
    function remember(){const node=document.activeElement;if(node instanceof HTMLElement&&!bar.contains(node)&&!popup.contains(node)&&node!==document.body)previous=node;}
    function close(restore=true){
        const wasOpen=!popup.hidden;popup.hidden=true;popup.replaceChildren();current=-1;context=false;anchor=null;
        for(const b of buttons)b.setAttribute('aria-expanded','false');
        if(restore&&wasOpen&&previous?.isConnected)previous.focus({preventScroll:true});
        if(restore)previous=null;
    }
    function run(action){close(true);void bridge.request('desktopMenuAction',{action}).then(result=>{if(!result?.ok)throw Error(result?.error||'Menu action failed');}).catch(error=>console.warn('Desktop menu action:',error.message));}
    function entries(){return [...popup.querySelectorAll('button:not(:disabled)')];}
    function position(){
        if(popup.hidden||!anchor)return;
        let {x,y}=anchor;
        if(current>=0){const trigger=buttons[current].getBoundingClientRect();x=trigger.left;y=trigger.bottom;}
        const rect=popup.getBoundingClientRect();
        popup.style.left=Math.max(2,Math.min(x,innerWidth-rect.width-2))+'px';
        popup.style.top=Math.max(2,Math.min(y,innerHeight-rect.height-2))+'px';
    }
    function open(items,x,y,index=-1,focus=true){
        if(!ready)return;
        close(false);current=index;context=index<0;anchor={x,y};popup.replaceChildren();
        for(const item of items){
            if(!item){const line=el('div','desktop-menu-separator');line.setAttribute('role','separator');popup.append(line);continue;}
            const [action,label,shortcut,disabled]=item,b=el('button','desktop-menu-entry');b.type='button';b.dataset.menuAction=action;b.setAttribute('role','menuitem');b.disabled=!!disabled;b.append(el('span','desktop-menu-label',label));if(shortcut)b.append(el('span','desktop-menu-shortcut',shortcut));b.addEventListener('click',()=>run(action));popup.append(b);
        }
        if(index>=0)buttons[index].setAttribute('aria-expanded','true');
        popup.hidden=false;position();
        if(focus)entries()[0]?.focus({preventScroll:true});
    }
    function openTop(index,focus=true){if(bar.hidden)return;remember();const rect=buttons[index].getBoundingClientRect();open(menus[index].items,rect.left,rect.bottom,index,focus);}
    menus.forEach((m,index)=>{const b=el('button','desktop-menu-trigger',m.title);b.type='button';b.setAttribute('role','menuitem');b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls',popup.id);b.addEventListener('pointerdown',remember);b.addEventListener('click',()=>{if(current===index)close();else openTop(index);});b.addEventListener('pointerenter',()=>{if(current>=0&&current!==index)openTop(index,false);});buttons.push(b);bar.append(b);});
    // Pointer selection is preserved in the underlying text field. The popup
    // is not an editable DOM region; native editing commands run after focus is restored.
    popup.addEventListener('pointerdown',e=>e.preventDefault());
    // Do not expose clickable renderer chrome until main has acknowledged
    // hiding the native menubar. That change can resize the webContents on Windows.
    let latestVisibility;
    function setVisible(visible){
        if(!visible){
            altOnly=false;
            if(current>=0)close();
            if(bar.contains(document.activeElement))document.activeElement.blur();
        }
        bar.hidden=!visible;
        document.documentElement.classList.toggle('desktop-menu-hidden',!visible);
    }
    bridge.onSignal((kind,value)=>{
        if(kind!=='menuVisibility')return;
        latestVisibility=value;
        if(ready)setVisible(value);
    });
    void bridge.request('desktopMenuReady',{}).then(result=>{
        if(!result?.ok||result.value?.ready!==true)throw Error(result?.error||'Native menu unavailable');
        document.body.prepend(bar);document.body.append(popup);
        ready=true;document.documentElement.classList.add('desktop-chrome');
        setVisible(latestVisibility??result.value.visible!==false);
        bar.dataset.ready='true';
    }).catch(error=>{console.warn('Desktop menu initialization:',error.message);ready=false;close(false);bar.remove();popup.remove();document.documentElement.classList.remove('desktop-chrome');});
    document.addEventListener('pointerdown',e=>{if(!popup.hidden&&!popup.contains(e.target)&&!bar.contains(e.target))close(false);});
    document.addEventListener('contextmenu',e=>{
        if(!ready||e.defaultPrevented||bar.contains(e.target)||popup.contains(e.target)||!(e.target instanceof Element))return;
        const field=e.target.closest('textarea,input,[contenteditable=true]');
        const editable=field&&(field instanceof HTMLTextAreaElement||field instanceof HTMLInputElement&&['text','search','email','url','tel','password','number'].includes(field.type)||field.isContentEditable);
        const password=field instanceof HTMLInputElement&&field.type==='password';
        const selection=editable&&!password?(field.isContentEditable?!!window.getSelection()?.toString():Number.isInteger(field.selectionStart)&&field.selectionStart!==field.selectionEnd):!password&&!!window.getSelection()?.toString();
        if(!editable&&!selection)return;
        e.preventDefault();if(editable)field.focus({preventScroll:true});remember();
        const writable=editable&&!field.readOnly&&!field.disabled;
        const items=[['cut','Вырезать','Ctrl+X',!writable||!selection||password],['copy','Копировать','Ctrl+C',!selection||password],['paste','Вставить','Ctrl+V',!writable],null,['selectAll','Выделить всё','Ctrl+A',false]];
        const rect=e.target.getBoundingClientRect();open(items,e.clientX||rect.left,e.clientY||rect.bottom,-1,false);
    });
    document.addEventListener('keydown',e=>{
        if(!ready)return;
        if(e.key==='Alt'&&!e.repeat){altOnly=!bar.hidden;return;}if(e.altKey)altOnly=false;
        const top=buttons.indexOf(document.activeElement),inMenu=!popup.hidden&&(popup.contains(document.activeElement)||top>=0||context);
        if(!inMenu&&top<0)return;
        if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();const index=current;close();if(index>=0)buttons[index].focus({preventScroll:true});return;}
        if(e.key==='Tab'){close(false);return;}
        if((e.key==='ArrowRight'||e.key==='ArrowLeft')&&!context){e.preventDefault();e.stopImmediatePropagation();const next=((current>=0?current:top)+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;if(popup.hidden)buttons[next].focus();else openTop(next);return;}
        if(popup.hidden&&top>=0&&['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();openTop(top);return;}
        if(!popup.hidden&&['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
            e.preventDefault();e.stopImmediatePropagation();const list=entries(),i=list.indexOf(document.activeElement);if(!list.length)return;
            const n=e.key==='Home'?0:e.key==='End'?list.length-1:e.key==='ArrowDown'?(i+1)%list.length:i<0?list.length-1:(i+list.length-1)%list.length;list[n].focus({preventScroll:true});
        }
    },true);
    document.addEventListener('keyup',e=>{if(ready&&!bar.hidden&&e.key==='Alt'&&altOnly){altOnly=false;if(!popup.hidden)close();else{remember();buttons[0].focus({preventScroll:true});}e.preventDefault();}},true);
    window.addEventListener('blur',()=>{if(!document.hasFocus())close(false);});
    // Native-bar removal, zoom and window resize should re-anchor an open
    // menu, not discard the user's click. Outside clicks and Escape still close it.
    window.addEventListener('resize',position);
})();
