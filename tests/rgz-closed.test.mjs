import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChromiumCdpAdapter } from '../extension/lib/browser-control-browser-adapters.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';

for (const field of ['Улица','Подврста непокретности']) {
const streets = field === 'Подврста непокретности' ? ['магацини и складишта - индустријски','остали индустријски објекти','резервоари и силоси','објекти лаке индустрије','објекат тешке индустрије'] : ['Главна', 'Друга', 'Стара'];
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
  const objects = [null, select];
  const groups = new Set();
  const ax = { backendDOMNodeId: 1, role: { value: 'listbox' }, name: { value: field } };
  const frame = { id: 'main', loaderId: 'loader', url: base, urlFragment };
  const browserApi = { tabs: { get: async () => ({ id: 7, url }) }, debugger: {
    attach: async () => {}, detach: async () => {},
    async sendCommand(_, method, p) {
      if (method === frame.failMethod) throw Object.assign(new Error('SECRET_PRIVATE'), { pickerReason: 'SECRET_PRIVATE' });
      if (method === 'Runtime.callFunctionOn' && frame.badProbe && p.arguments?.at(-1)?.value === 'read') {
        return { result: { value: 'SECRET_PRIVATE'.repeat(100) } };
      }
      if (method === 'Page.getFrameTree') return { frameTree: { frame } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 9 };
      if (method.startsWith('Accessibility.get')) return { nodes: [ax] };
      if (method === 'DOM.resolveNode') {
        if (p.executionContextId) groups.add(p.objectGroup);
        return { object: { objectId: String(p.backendNodeId) } };
      }
      if (method === 'Runtime.releaseObjectGroup') groups.delete(p.objectGroup);
      if (method === 'DOM.describeNode') return { node: { backendNodeId: Number(p.objectId) } };
      if (method === 'Runtime.callFunctionOn') {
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

for (const [fixtureKey, version, bootstrap] of [
  ['PICKER_FIXTURE', '1.13.18', 'bootstrap.bundle.js'],
  ['LEGACY_PICKER_FIXTURE', '1.12.4', 'bootstrap.js'],
]) if (process.env[fixtureKey]) for (const mode of ['pair','deny','drift','submit','wrong-page','all','sensitive','disabled','halt','wrong-field','payment-sr','wrong-origin','step2','aspnet','asp-price','asp-mismatch','asp-suffix','asp-deny', ...(field==='Улица' && version==='1.12.4' ? ['asp-large','asp-wide','asp-index','asp-space','asp-changed'] : [])]) test(`${mode} ${field} Bootstrap-select ${version} offline integration`, async t => {
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const req = createRequire(process.env[fixtureKey]);
  const w = new (req('jsdom').JSDOM)(`<label for="streets">${field}</label><select id="streets" multiple data-live-search="true" data-actions-box="true" title="Изаберите улицу...">${streets.map(s => `<option>${s}</option>`).join('')}</select>`,
    { url: mode==='wrong-origin'?'https://example.test/RCN/IzdavanjePodatakaProfKorak1':mode==='step2'?'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak2':'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  t.after(() => w.close());
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, set(v) { this.textContent = v; } });
  for (const name of ['jquery/dist/jquery.js', `bootstrap/dist/js/${bootstrap}`, 'bootstrap-select/dist/js/bootstrap-select.js']) w.eval(readFileSync(req.resolve(name), 'utf8'));
  const select = w.jQuery('#streets');
  if (mode.startsWith('asp')) {
    const part = field === 'Улица' ? 'ddlUlica' : 'ddlPodvrstaNepokretnosti';
    select[0].id = mode==='asp-mismatch' ? 'other' : 'MainContent_' + part;
    w.document.querySelector('label').htmlFor = select[0].id;
    select[0].name = 'ctl00$MainContent$' + part + (mode==='asp-suffix' ? 'Extra' : '');
  }
  const large = ['asp-large','asp-wide','asp-index','asp-space','asp-changed'].includes(mode);
  if (large) {
    for (let i=0;i<520;i++) select[0].add(new w.Option((mode==='asp-wide'?'Главна ':'Улица ')+i));
    if (mode==='asp-space') select[0].lastElementChild.textContent = 'Улица  519 ';
    const css = w.document.createElement('style');
    css.textContent = 'li.hidden {display:none!important}';
    w.document.head.append(css);
  }
  if (version === '1.12.4') select.selectpicker();
  else await new Promise(resolve => select.one('loaded.bs.select', () => resolve()).selectpicker({ virtualScroll: false }));
  select[0].style.opacity = '0';

  if (version === '1.12.4') {
    assert.equal(w.document.querySelector('button.dropdown-toggle').hasAttribute('aria-expanded'), false);
    assert.equal(w.document.querySelector('ul.inner').getAttribute('aria-expanded') !== 'true', true);
  }
  const f = fixture(w,mode==='wrong-page'?'#other':'',mode);
  if (mode==='asp-changed') f.input.addEventListener('input',()=>f.box.lastElementChild.querySelector('span.text').textContent='Other');
  if (mode==='asp-index') f.input.addEventListener('input',()=>f.box.lastElementChild.setAttribute('data-original-index','0'));
  let toggles=0;
  f.button.addEventListener('click', () => toggles++);
  if (mode==='wrong-field') {
    f.ax.name.value='Друго';
    f.refs.replace({...f.scope,nodes:[{role:'listbox',name:'Друго',backendDOMNodeId:1}]});
  }
  if (mode==='asp-price') f.button.setAttribute('aria-label','25 $');
  if (mode==='payment-sr') f.button.setAttribute('aria-label','Платите');
  if (mode==='submit') f.button.type='submit';
  if (mode==='disabled') f.select.options[0].disabled=true;
  if (mode==='sensitive') f.button.setAttribute('aria-label','Pay now');
  const result = await f.run(() => {
    if (mode==='deny'||mode==='asp-deny') return false;
    if (mode==='drift') f.select.options[1].textContent='Changed';
    if (mode==='halt') f.frame.halted=true;
  }, mode==='all'?streets:streets.slice(0,2));
  if (large && !['asp-space','asp-large'].includes(mode)) {
    assert.match(result.error.message, mode==='asp-index' ? /match:option-index/ : mode==='asp-changed' ? /match:option-text/ : /match:option-limit/);
    assert.equal(result.ok,false);
    assert.equal(f.cards.length,1);
    assert.deepEqual(f.clicks,[]);
    assert.equal(f.select.selectedOptions.length,0);
    return;
  }
  if (!['pair','all','aspnet','asp-large','asp-space'].includes(mode)) {
    assert.equal(result.ok,false);
    assert.equal(toggles,0);
    if (['payment-sr','sensitive'].includes(mode)) assert.match(result.error.message,mode==='payment-sr'?/policy-field-button-aria-label-local/:/policy-field-button-aria-label-action/);
    assert.deepEqual(f.writes,[]);
    if (['deny','drift','halt','asp-deny'].includes(mode)) assert.equal(f.cards.length,1);
    return;
  }
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(toggles,1);
  assert.equal(f.cards.length,1);
  assert.match(f.cards[0].reason,/open/i);
  assert.deepEqual(Array.from(f.select.selectedOptions, o => o.label), mode==='all'?streets:streets.slice(0, 2));
});
}