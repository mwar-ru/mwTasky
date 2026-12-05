/* Original Tasky icon IDs need a verified, redistributable ID-to-vector catalogue.
 * No mappings are guessed; mock definitions live only in tests/mock-bridge.js.
 * See docs/PROJECT_ICONS.md for the format and provenance requirements.
 */
'use strict';
(() => {
    const NS='http://www.w3.org/2000/svg';
    const officialCatalogue=Object.freeze({});
    function createRenderer(catalogue=officialCatalogue) {
        function render(id,color) {
            if(!Number.isInteger(id)||id<1||id>2000||!Object.prototype.hasOwnProperty.call(catalogue,id))return null;
            const item=catalogue[id];
            if(!item||!Array.isArray(item.viewBox)||item.viewBox.length!==4||!item.viewBox.every(Number.isFinite)||item.viewBox[2]<=0||item.viewBox[3]<=0||!Array.isArray(item.paths)||!item.paths.length||item.paths.length>64)return null;
            const ink=/^#[0-9a-f]{6}$/i.test(color||'')?color:'currentColor';
            const svg=document.createElementNS(NS,'svg');
            svg.setAttribute('viewBox',item.viewBox.join(' '));svg.setAttribute('class','icon-svg');svg.setAttribute('aria-hidden','true');
            for(const entry of item.paths){
                if(!entry||typeof entry.d!=='string'||entry.d.length>65536||!/^\s*[Mm][MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]*$/.test(entry.d))return null;
                const p=document.createElementNS(NS,'path');p.setAttribute('d',entry.d);
                p.setAttribute('fill',entry.stroke===true?'none':ink);
                p.setAttribute('fill-rule','evenodd');
                if(entry.stroke===true){p.setAttribute('stroke',ink);p.setAttribute('stroke-width',String(Number.isFinite(entry.width)&&entry.width>0?entry.width:1.8));p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');}
                svg.append(p);
            }
            return svg;
        }
        return Object.freeze({render});
    }
    window.TaskyProjectIcons=createRenderer();
    // Factory also permits deterministic test fixtures, not a network-loaded script.
    window.createTaskyProjectIconRenderer=createRenderer;
})();
