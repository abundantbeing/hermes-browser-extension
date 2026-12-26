import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChromiumCdpAdapter } from '../extension/lib/browser-control-browser-adapters.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';

const field='Улица', streets=['АВАЛСКА','АВИЈАТИЧАРСКА'];
function fixture(realWindow, urlFragment = '', mode = '') {
  const base = mode==='wrong-origin'?'https://example.test/RCN/IzdavanjePodatakaProfKorak1':mode==='step2'?'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak2':'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1';
  const url = base + urlFragment;
  const window = realWindow || new JSDOM(`<div class="bootstrap-select open">
    <select multiple style="opacity:0" aria-label="Улица">${streets.map(s => `<option>${s}</option>`).join('')}</select>
    <button type="button" class="dropdown-toggle" aria-expanded="true">Изаберите улицу...</button>
    <div class="dropdown-menu"><div class="bs-searchbox"><input aria-label="Search" aria-controls="results"></div>
    <ul id="results" class="inner" role="listbox"></ul></div></div>`, { url, runScripts: 'outside-only' }).window;
  const d = window.document;
  const [select, button, input, box] = ['select', 'button.dropdown-toggle', 'input', '[role=listbox]'].map(s => d.querySelector(s));
  const clicks = [], searches = [], cards = [], writes = [];

  input.addEventListener('input', () => {
    searches.push(input.value);
    if (realWindow) return;
    box.innerHTML = `<li><a role="option" aria-selected="false"><span class="text">${input.value}</span></a></li>`;
  });
  box.addEventListener('click', event => {
    const a = event.target.closest('a');
    clicks.push(a.textContent);
    if (realWindow) return;
    Array.from(select.options).find(o => o.label === a.textContent).selected = true;
    a.setAttribute('aria-selected', 'true');
    button.textContent = clicks.join(', ');
  });
  window.Element.prototype.getBoundingClientRect = function () {
    const top = this.matches('button') ? 0 : this === input ? 20 : 40;
    return { top, bottom: top + 20, left: 0, right: 150 };
  };
  d.elementFromPoint = (_, y) => y < 20 ? d.querySelector('button.dropdown-toggle') : y < 40 ? input : box.querySelector('li:not(.hidden) span.text');
  const objects = [null, d.querySelector('select[multiple]')];
  const groups = new Set();
  const ax = { backendDOMNodeId: 1, role: { value: 'listbox' }, name: { value: field } };
  const frame = { id: 'main', loaderId: 'loader', url: base, urlFragment };
  frame.active = mode==='unknown-active' ? undefined : ['active','full-active'].includes(mode);
  const browserApi = { tabs: { get: async () => ({ id: mode==='wrong-tab'?8:7, active:frame.active, url }) }, debugger: {
    attach: async () => {}, detach: async () => {},
    async sendCommand(_, method, p) {
      if (method === frame.failMethod) throw Object.assign(new Error('SECRET_PRIVATE'), { pickerReason: 'SECRET_PRIVATE' });
      if (method === 'Runtime.callFunctionOn' && frame.badProbe && p.arguments?.at(-1)?.value === 'read') {
        return { result: { value: 'SECRET_PRIVATE'.repeat(100) } };
      }
      if (method === 'Page.getFrameTree') return { frameTree: { frame:{...frame} } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 9 };
      if (method.startsWith('Accessibility.get') && p.backendNodeId!==1){
        const node=objects[p.backendNodeId];
        if(node.tagName==='BUTTON')return {nodes:[...(mode==='full-down'?[{backendDOMNodeId:90001,ignored:true}]:mode==='full-ax-duplicate'?[{backendDOMNodeId:p.backendNodeId,ignored:true}]:[]),{backendDOMNodeId:p.backendNodeId,role:{value:'button'},name:{value:mode==='full-ax-button'?'Друго':mode==='full-up'?' '+node.textContent.trim().replace(' ', '\u00a0 ')+' ':node.textContent.trim()}}]};
        return {nodes:[{backendDOMNodeId:p.backendNodeId,role:{value:node.multiple?'listbox':'combobox'},name:{value:mode==='wrong-ax'||(node.multiple&&mode==='street20-ax')?'Друго':node.labels[0].textContent}}]};
      }
      if (method.startsWith('Accessibility.get')) return { nodes: [ax] };
      if (method === 'DOM.resolveNode') {
        if (p.executionContextId) groups.add(p.objectGroup);
        return { object: { objectId: String(p.backendNodeId) } };
      }
      if (method === 'Runtime.releaseObjectGroup') groups.delete(p.objectGroup);
      if (method === 'DOM.describeNode') return { node: { backendNodeId: Number(p.objectId) } };
      if (method === 'Runtime.callFunctionOn') {
        if(p.arguments?.[2]?.value==='fill')frame.beforeFill?.();
        const op = p.arguments?.at(-1)?.value;
        if (op === 'choose') frame.beforeChoice?.();
        if (['choose', 'search', 'open'].includes(op)) writes.push(op);
        const fn = window.eval(`(${p.functionDeclaration})`);
        const value = fn.apply(objects[p.objectId], (p.arguments || []).map(a => a.objectId ? objects[a.objectId] : a.value));
        if (op === 'choose' && frame.disconnect) throw new Error('Debugger is not attached to the tab with id: 7');
        if (value instanceof window.Element) {
          if (!objects.includes(value)) objects.push(value);
          return { result: { objectId: String(objects.indexOf(value)) } };
        }
        // Chromium's dictionary transport need not preserve JS property order.
        const copy = value && typeof value === 'object' ? JSON.parse(JSON.stringify(value, (_, v) =>
          v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)) : value;
        return { result: { value: copy } };
      }
      return {};
    },
  } };
  const adapter = createChromiumCdpAdapter({ browserApi });
  const approvals = createBrowserControlApprovalStore();
  const refs = createBrowserControlRefStore();
  const scope = { controllerId: 'c', leaseOwnerId: 'c', leaseId: 'l', leaseGeneration: 1, tabId: 7, frameId: 0, documentGeneration: 1 };
  refs.replace({ ...scope, nodes: [{ role: 'listbox', name: field, backendDOMNodeId: 1 }] });
  const executor = createBrowserControlExecutor({ adapter: { ...adapter, settle: undefined }, approvals, refs, readYoloMode: async () => true });
  const run = (beforeGrant = () => {}, values = streets.slice(0, 2)) => executor.execute({ command_id: 'pick', action: 'browser_select',
    arguments: { ref: '@e1', values }, tab_id: 7, frame_id: 0, document_generation: 1 }, {
    scope, currentDocumentGeneration: () => frame.generation ?? 1, controlHalted: () => Boolean(frame.halted),
    backgroundTask: true, onApprovalRequest(card) {
      cards.push(...approvals.pending());
      assert.deepEqual([clicks, searches], [[], []]);
      if (beforeGrant() === false) return approvals.cancelRequest(card.approvalId, 'approval_denied');
      approvals.grant(card);
    },
  });
  return { run, cards, clicks, searches, select, button, input, box, frame, refs, scope, ax, writes, groups, adapter };
}


import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const req=process.env.LEGACY_PICKER_FIXTURE ? createRequire(process.env.LEGACY_PICKER_FIXTURE) : null;
if (!req) test('RGZ integration requires LEGACY_PICKER_FIXTURE', {skip:true}, () => {});
const tags=['RGZ16:НОВИ САД','KO:НОВИ САД II','N:НОВИ САД',...streets];
const refusedBefore = ['full-ax-duplicate','full-single-subtype','active','unknown-active','wrong-tab','full-active','full-edited-end','full-no-default','full-bad-attribute','covered-town','disabled-ko','full-outside-place','full-ax-button'];
const refusedAfter = ['active-grant','full-active-grant','covered-grant','full-covered-fill','full-default-grant'];
if (req) for(const mode of [...refusedBefore,...refusedAfter,'full-active-mid','full-up','full-down','full-edge-header','full-edge-fade','full-edge-fixed','full-edge','full-edge-blocked','full-outside','full-stuck','full-focus','full-cover','full-lost','full-short','full-both','full-name','full-approval-drift','full','full-deny','full-date','full-price','full-missing','full-drift','full-doc','full-late','street20','street20-late','street20-name','street20-doc','street20-parent','street20-extra','street20-dup','street20-ax','street20-form','street20-stop','ok','large','redraw','redraw-late','redraw-late-drift','redraw-late-halt','redraw-late-doc','redraw-doc','redraw-ax','redraw-payment','redraw-street','redraw-selection','redraw-mid','redraw-extra','wrong-ax','bad-url','bad-option','wrong-control','clone','bad-plan','deny','halt','replace','wrong-origin','duplicate','missing','selected','submit','unsafe','changed','lease','foreign','missing-street','cancel-mid','tamper','mismatch','wrong-role'])test('location '+mode,async t=>{
 const parts=['Opstina','KatastarskaOpstina','Naselje','Ulica'];
 const prompts=['Изаберите општину...','Изаберите катастарску општину...','Изаберите насеље...','Изаберите улицу...'];
 const labels=['Општина','Катастарска општина','Насеље','Улица'];
 const html=parts.map((part,i)=>`<label for="MainContent_ddl${part}">${labels[i]}</label><select id="MainContent_ddl${part}" name="ctl00$MainContent$ddl${part}" data-live-search="true" ${i===3?'multiple':''} title="${prompts[i]}">${i===0?'<option value=""> </option><option>НОВИ САД</option>':''}</select>`).join('');
 const base='https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1';
 const w=new (req('jsdom').JSDOM)(html,{url:mode==='wrong-origin'?'https://example.test/':base,runScripts:'outside-only',pretendToBeVisual:true}).window;
 t.after(()=>w.close());const d=w.document;
 Object.defineProperty(w.HTMLElement.prototype,'innerText',{get(){return this.textContent},set(v){this.textContent=v}});
 for(const lib of ['jquery/dist/jquery.js','bootstrap/dist/js/bootstrap.js','bootstrap-select/dist/js/bootstrap-select.js']) w.eval(readFileSync(req.resolve(lib),'utf8'));
 const full=mode.startsWith('full'),all=["RGZ21:НОВИ САД", "KO:НОВИ САД II", "N:НОВИ САД", "АВАЛСКА", "АВИЈАТИЧАРСКА", "D:01.01.2026-31.10.2026", "M:100-500", "T:индустријски објекти и складишта", "P:магацини и складишта - индустријски", "P:остали индустријски објекти"];
 const kind=all[7].slice(2),subs=all.slice(8).map(x=>x.slice(2));
 const inputs=['DatumOd','DatumDo','PovrsinaOd','PovrsinaDo'];
 if(full)d.body.insertAdjacentHTML('beforeend',`<label for="MainContent_ddlVrstaNepokretnosti">Врста непокретности</label><select data-live-search="true" name="ctl00$MainContent$ddlVrstaNepokretnosti" id="MainContent_ddlVrstaNepokretnosti" title="Изаберите врсту непокретности..."><option value=""></option><option>${kind}</option></select>
 <label for="MainContent_ddlPodvrstaNepokretnosti">Подврста непокретности</label><select multiple data-live-search="true" name="ctl00$MainContent$ddlPodvrstaNepokretnosti" id="MainContent_ddlPodvrstaNepokretnosti" title="Изаберите подврсту непокретности..."></select>`+inputs.map((x,i)=>`<input id="MainContent_txt${x}" name="ctl00$MainContent$txt${x}" value="${i===1?'26.12.2026':''}">`).join(''));
 const fields=inputs.map(x=>d.getElementById('MainContent_txt'+x));
 const s=[...d.querySelectorAll('select')];w.jQuery(s).selectpicker();s.forEach(el=>el.style.opacity='0');
 if(full){
  if(mode==='full-price')fields[2].name='ctl00$MainContent$txtCenaOd';
  if(mode==='full-short')for(const el of fields.slice(0,2))el.id=el.id.replace('MainContent_','');
  if(mode==='full-both'){const other=fields[0].cloneNode();other.id='txtDatumOd';fields[0].after(other)}
  if(mode==='full-name'){fields[0].id='txtDatumOd';fields[0].name='ctl00$MainContent$txtCenaOd'}
  if(mode==='full-date')fields[0].readOnly=true;
  s[4].addEventListener('change',()=>w.setTimeout(()=>{
   if(mode==='full-doc')f.frame.loaderId='changed';
   const q=w.jQuery;q(s[5]).selectpicker('destroy');const el=s[5].cloneNode(false);s[5].replaceWith(el);s[5]=el;
   for(const label of (mode==='full-missing'?subs.slice(0,1):subs))el.add(new w.Option(label,label));
   q(el).selectpicker();el.style.opacity='0';
  },mode==='full-late'?450:15));
  if(mode==='full-drift')s[0].addEventListener('change',()=>{s[4].selectedIndex=0});
 }
 const box=i=>s[i].parentElement;
 const f=fixture(w,mode==='bad-url'?'#other':'',mode);const events=[];
 const css=d.createElement('style');css.textContent='li.hidden {display:none!important}';d.head.append(css);
 d.elementFromPoint=(_,y)=>{const el=[...d.querySelectorAll('button,input,a')].find(n=>n.getBoundingClientRect().top===y-10 && (n.tagName!=='A'||!n.closest('li.hidden')));return el?.querySelector('span.text')||el};
 w.Element.prototype.checkVisibility=()=>true;
 w.Element.prototype.getBoundingClientRect=function(){const i=s.findIndex(e=>e.parentElement.contains(this));const top=i*100+(this.matches('button')?0:this.matches('input')?20:40);return {top,bottom:top+20,left:0,right:150,width:150,height:20}};
 let opened=0,typed=0,moved=0;
 if(mode==='full-up'||mode==='full-down'){
  const btn=box(3).querySelector('button'), search=box(3).querySelector('input');
  const rect=search.getBoundingClientRect.bind(search);
  btn.addEventListener('click',()=>{opened++;box(3).classList.toggle('dropup',mode==='full-up')});
  search.getBoundingClientRect=()=>{const top=mode==='full-up'?165:325;return {...rect(),top,bottom:top+20}};
  search.addEventListener('input',()=>typed++);
  w.scrollBy=()=>moved++;
 }
 if(mode.startsWith('full-edge')){
  const btn=box(3).querySelector('button'), streetInput=box(3).querySelector('input'),hit=d.elementFromPoint;
  const rect=btn.getBoundingClientRect.bind(btn);
  const start=mode==='full-edge-header'?395:730;
  let top=start;
  btn.getBoundingClientRect=()=>({...rect(),top,bottom:top+20});
  w.scrollBy=opts=>{assert.ok(!box(3).matches('.open,.show'));top-=opts.top;assert.ok(top>150&&top<270);moved++};

  btn.addEventListener('click',()=>opened++);
  streetInput.addEventListener('input',()=>typed++);
  const overlay=d.createElement('div');overlay.style.position='fixed';d.body.appendChild(overlay);
  let reads=0;
  d.elementFromPoint=(x,y)=>{const target=hit(x,y);
   if(target===streetInput && opened && ((mode==='full-edge-header'&&top>350)||mode==='full-edge-fixed'||(mode==='full-edge-fade'&&++reads<=2)))return overlay;
   return target===streetInput&&(!moved||mode==='full-edge-blocked')?d.body:target};
 }
 if(['full-outside','full-stuck','full-focus','full-cover','full-lost'].includes(mode)){
  const q=box(4).querySelector('input'), hit=d.elementFromPoint;
  q.addEventListener('input',()=>typed++);
  box(4).querySelector('button').addEventListener('click',()=>{
   opened++;
   if(mode==='full-outside'||mode==='full-stuck'){
    const rect=q.getBoundingClientRect.bind(q);
    q.getBoundingClientRect=()=>moved && mode==='full-outside'?rect():{...rect(),top:-80,bottom:-60};
    q.scrollIntoView=()=>{moved++};
   }
   if(mode==='full-focus'){w.setTimeout(()=>q.blur(),100);w.setTimeout(()=>q.focus(),520);}
   if(mode==='full-lost')w.setTimeout(()=>fields[0].focus(),90);
   if(mode==='full-cover')d.elementFromPoint=(x,y)=>hit(x,y)===q?d.body:hit(x,y);
  });
 }
 const vals=[['НОВИ САД II','НОВИ САД III'],['НОВИ САД'],streets];
 const handlers=[];for(let i=0;i<3;i++)s[i].addEventListener('change',handlers[i]=()=>{
   events.push(i);if(mode==='cancel-mid')f.frame.halted=true;
   if(mode==='tamper'&&i===1)s[0].selectedIndex=0;
   const next=s[i+1];let list=vals[i];if(i===2&&mode==='missing-street')list=streets.slice(0,1);
   if(i===2&&mode==='large')list=[...list,...Array.from({length:540},(_,i)=>'ДРУГА '+i)];
   if(i===2&&mode.startsWith('street20')){
    w.setTimeout(()=>{
     const q=w.jQuery;q(next).selectpicker('destroy');
     const el=next.cloneNode(false);next.replaceWith(el);s[3]=el;
     for(const v of [...list,...Array.from({length:540},(_,k)=>'ДРУГА '+k)])el.add(new w.Option(v,v));
     if(mode==='street20-doc')f.frame.loaderId='other';
     if(mode==='street20-parent')s[0].selectedIndex=0;
     if(mode==='street20-stop')f.frame.halted=true;
     if(mode==='street20-name')el.name='wrong';
     if(mode==='street20-extra')el.options[4].selected=true;
     if(mode==='street20-dup')el.after(el.cloneNode(false));
     if(mode==='street20-form'){const form=d.createElement('form');el.after(form);form.append(el)}
     q(el).selectpicker();el.style.opacity='0';
    },mode==='street20-late'?460:25);return;
   }
   const late=mode.startsWith('redraw-late')&&i===0;
   if(!late)for(const v of list)next.add(new w.Option(v,v));w.jQuery(next).selectpicker('refresh');
   if(mode.startsWith('redraw') && i===0)w.setTimeout(()=>{
    const q=w.jQuery;
    if(late)for(const v of list)next.add(new w.Option(v,v));
    for(let k=0;k<3;k++){
      const prev=s[k];const at=prev.selectedIndex;
      q(prev).selectpicker('destroy');
      const el=prev.cloneNode(true);prev.replaceWith(el);s[k]=el;
      el.selectedIndex=at;q(el).selectpicker();el.style.opacity='0';
      el.addEventListener('change',handlers[k]);
    }
    if(mode==='redraw-doc')f.frame.loaderId='new';
    if(mode==='redraw-ax')s[1].labels[0].textContent='Друго';
    if(mode==='redraw-payment')box(1).querySelector('button').setAttribute('aria-label','Плати');
    if(mode==='redraw-street')s[3].replaceWith(s[3].cloneNode(true));
    if(mode==='redraw-selection')s[0].selectedIndex=0;
    if(mode==='redraw-extra')s[1].selectedIndex=s[1].options.length-1;
    if(mode==='redraw-mid')box(1).querySelector('input').addEventListener('input',()=>{const b=box(1).querySelector('button');b.replaceWith(b.cloneNode(true))});
    if(mode==='redraw-late-drift')s[0].selectedIndex=0;
    if(mode==='redraw-late-halt')f.frame.halted=true;
    if(mode==='redraw-late-doc')f.frame.loaderId='different';
   },late?460:25);
 });
 if(mode==='wrong-control')box(0).querySelector('button').setAttribute('aria-label','Плати');
 if(mode==='bad-option')box(0).querySelectorAll('a[role=option]').forEach(a=>a.setAttribute('href','/pay'));
 if(mode==='duplicate')s[0].add(new w.Option('НОВИ САД','2'));
 if(mode==='selected')s[0].selectedIndex=s[0].options.length-1;
 if(mode==='submit')box(0).querySelector('button').type='submit';
 if(mode==='foreign')box(1).querySelector('button').dataset.id='other';
 if(mode==='wrong-role')f.ax.name.value='Друго';
 const cover=i=>{const hit=d.elementFromPoint;d.elementFromPoint=(x,y)=>box(i).contains(hit(x,y))?d.body:hit(x,y)};
 if(mode==='covered-town')cover(0);
 if(mode==='disabled-ko')s[1].disabled=true;
 if(mode==='full-outside-place')box(2).querySelector('button').getBoundingClientRect=()=>({left:0,top:2000,width:150,height:20});
 if(mode==='full-covered-fill')f.frame.beforeFill=()=>cover(2);
 if(mode==='full-edited-end')fields[1].value='01.12.2026';
 if(mode==='full-no-default'){fields[1].removeAttribute('value');fields[1].value='26.12.2026'}
 if(mode==='full-bad-attribute')Object.defineProperty(fields[1],'getAttribute',{value:key=>key==='value'?'01.12.2026':w.Element.prototype.getAttribute.call(fields[1],key)});
 if(mode==='full-active-mid')fields[0].addEventListener('input',()=>{f.frame.active=true});
 const before=fields.map(el=>el?.value);
 if(mode==='full-single-subtype')all.pop();
 const mutations=[];
 for(const event of ['click','input','change'])d.addEventListener(event,()=>mutations.push(event),true);
 const v=full?all:tags.slice();if(mode==='unsafe')v[2]='N:Плати';if(mode==='missing')v[0]='RGZ16:ДРУГО';if(mode==='mismatch')v[1]='XX:НОВИ САД II';
 if(mode==='bad-plan')v[0]='RGZ16:ПЛАТИ';
 const result=await f.run(()=>{
  if(['active-grant','full-active-grant'].includes(mode))f.frame.active=true;
  if(mode==='covered-grant')cover(1);
  if(mode==='full-default-grant'){fields[1].value=fields[1].value;fields[1].defaultValue='01.12.2026'}
  if(mode==='full-approval-drift')fields[1].value='01.12.2026';
  if(mode==='clone')box(1).querySelector('button').replaceWith(box(1).querySelector('button').cloneNode(true));
  if(mode==='deny'||mode==='full-deny')return false;
  if(mode==='halt')f.frame.halted=true;
  if(mode==='replace')s[0].replaceWith(s[0].cloneNode(true));
  if(mode==='changed')s[0].options[s[0].options.length-1].textContent='Changed';
  if(mode==='lease')f.frame.generation=2;
 },v);
 if(refusedBefore.includes(mode)||refusedAfter.includes(mode)){
   assert.equal(result.ok,false,JSON.stringify(result));
   assert.equal(f.cards.length,refusedBefore.includes(mode)?0:1,JSON.stringify(result));
   assert.deepEqual(mutations,[]);assert.deepEqual(fields.map(el=>el?.value),before);return;
 }
 if(mode==='full-active-mid'){
   assert.equal(result.ok,false);assert.equal(f.cards.length,1);
   assert.deepEqual(fields.map(el=>el.value),['01.01.2026','26.12.2026','','']);assert.deepEqual(events,[]);return;
 }
 if(full){
  if(mode==='full-up'||mode==='full-down'){assert.equal(opened,1);assert.equal(moved,0);assert.ok(typed>0,JSON.stringify(result))}
  if(mode.startsWith('full-edge')){assert.equal(moved,1,JSON.stringify(result));assert.equal(opened,1);if(mode==='full-edge-fixed'){assert.equal(typed,0);assert.match(result.error.message,/search-covered-fixed/)}if(mode==='full-edge-blocked'){assert.equal(typed,0);assert.match(result.error.message,/search-covered-page/)}}
  if(mode==='full-outside'||mode==='full-stuck'){assert.equal(moved,1,JSON.stringify(result));assert.equal(opened,1);assert.equal(typed,mode==='full-stuck'?0:1)}
  if(mode==='full-focus'){assert.equal(opened,1);assert.equal(typed,1,JSON.stringify(result))}
  if(['full-lost','full-cover'].includes(mode)){assert.equal(opened,1);assert.equal(typed,0);assert.deepEqual(events,[])}
  if(['full-up','full-down','full-edge-header','full-edge-fade','full-edge','full','full-late','full-short','full-focus','full-outside'].includes(mode)){
    assert.equal(result.ok,true,JSON.stringify([result,events]));assert.equal(f.cards.length,1);
    for(const value of all)assert.ok(f.cards[0].detail.includes(value.split(':').at(-1)));
    assert.deepEqual(fields.map(x=>x.value),['01.01.2026','31.10.2026','100','500']);
    assert.deepEqual(Array.from(s[5].selectedOptions,o=>o.label),subs);assert.equal(s[4].selectedOptions[0].label,kind);
    assert.deepEqual(events,[0,1,2]);assert.deepEqual(Array.from(s[3].selectedOptions,o=>o.label),streets);
  }else{assert.equal(result.ok,false);assert.equal(s[3].selectedOptions.length,0);assert.equal(f.cards.length,['full-price','full-date','full-both','full-name'].includes(mode)?0:1);
    if(mode==='full-approval-drift')assert.deepEqual(fields.map(x=>x.value),['','01.12.2026','','']);
    if(mode==='full-deny')assert.deepEqual(fields.map(x=>x.value),['','26.12.2026','','']);}
  return;
 }
 if(mode==='street20'||mode==='street20-late'||mode==='ok'||mode==='large'||mode==='redraw'||mode==='redraw-late'){
  assert.equal(result.ok,true,JSON.stringify([result,events]));assert.equal(f.cards.length,1);
  assert.equal(f.cards[0].detail,f.cards[0].reason);assert.match(f.cards[0].binding,/rgz-location:/);
  for(const x of ['НОВИ САД II',...streets])assert.ok(f.cards[0].reason.includes(x));
  assert.deepEqual(events,[0,1,2]);assert.deepEqual(Array.from(s[3].selectedOptions,o=>o.label),streets);
 }else{
  assert.equal(result.ok,false,mode);assert.deepEqual(Array.from(s[3].selectedOptions,o=>o.label),mode==='street20-extra'?['ДРУГА 2']:[]);assert.ok(f.cards.length<=1);
  if(mode.startsWith('street20')){assert.deepEqual(events,[0,1,2]);assert.equal(f.cards.length,1)}else if(mode.startsWith('redraw-')){assert.deepEqual(events,[0]);assert.equal(f.cards.length,1);}else if(!['tamper','cancel-mid','missing-street'].includes(mode))assert.deepEqual(events,[]);
  if(['deny','changed','replace','lease','clone','halt','missing-street','bad-option'].includes(mode))assert.equal(f.cards.length,1);
  if(['unsafe','bad-plan','wrong-ax','bad-url','submit','duplicate','foreign','wrong-role','wrong-control'].includes(mode))assert.equal(f.cards.length,0);
  if(mode==='cancel-mid')assert.deepEqual(events,[0]);
 }
});