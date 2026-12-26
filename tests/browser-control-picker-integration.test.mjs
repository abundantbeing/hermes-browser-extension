import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChromiumCdpAdapter } from '../extension/lib/browser-control-browser-adapters.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';

const streets = ['Главна', 'Друга', 'Стара'];
function fixture(realWindow, urlFragment = '') {
  const base = 'https://example.test/map';
  const url = base + urlFragment;
  const window = realWindow || new JSDOM(`<div class="bootstrap-select open">
    <select multiple style="opacity:0" aria-label="Улица">${streets.map(s => `<option>${s}</option>`).join('')}</select>
    <button type="button" class="dropdown-toggle" aria-expanded="true">Изаберите улицу...</button>
    <div class="dropdown-menu"><div class="bs-searchbox"><input aria-label="Search" aria-controls="results"></div>
    <ul id="results" class="inner" role="listbox"></ul></div></div>`, { url, runScripts: 'outside-only' }).window;
  const d = window.document;
  const [select, button, input, box] = ['select', 'button.dropdown-toggle', 'input', '[role=listbox]'].map(s => d.querySelector(s));
  const clicks = [], searches = [], cards = [], writes = [];
  input.focus();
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
  const ax = { backendDOMNodeId: 1, role: { value: 'listbox' }, name: { value: 'Улица' } };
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
        if (['choose', 'search'].includes(op)) writes.push(op);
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
  refs.replace({ ...scope, nodes: [{ role: 'listbox', name: 'Улица', backendDOMNodeId: 1 }] });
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

test('one explicit picker card releases two visible exact choices, even in YOLO', async () => {
  const f = fixture();
  const result = await f.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(f.cards.length, 1);
  assert.match(f.cards[0].reason, /2 options.*Улица.*visible picker/i);
  assert.doesNotMatch(JSON.stringify(f.cards), /Главна|Друга|Стара/);
  assert.deepEqual(f.clicks, streets.slice(0, 2));
  assert.deepEqual(f.searches, f.clicks);
  assert.equal(f.groups.size, 0);
});

test('CDP split fragments are bound exactly, including fragment-only navigation', async () => {
  for (const moved of [false, true]) {
    const f = fixture(null, '#/map');
    const result = await f.run(() => { if (moved) f.frame.urlFragment = '#/other'; });
    assert.equal(f.cards.length, 1, JSON.stringify(result));
    assert.equal(result.ok, !moved);
    assert.deepEqual(f.clicks, moved ? [] : streets.slice(0, 2));
  }
});

test('explicit native listbox is not a second popup; placeholder and actions are never activated', async () => {
  const f = fixture();
  f.select.setAttribute('role', 'listbox');
  f.select.insertAdjacentHTML('afterbegin', '<option disabled value="">Изаберите улицу...</option>');
  f.box.insertAdjacentHTML('beforebegin', '<div class="bs-actionsbox"><button>Select All</button><button>Deselect All</button></div>');
  const result = await f.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(f.clicks, streets.slice(0, 2));
  assert.equal(f.select.options[0].selected, false);
  const other = fixture();
  other.box.after(other.box.cloneNode(true));
  assert.equal((await other.run()).ok, false);
  assert.deepEqual(other.cards, []);
});

test('preflight diagnostics are bounded, distinct, and never echo DOM, CDP or requested data', async () => {
  for (const [reason, change] of [
    ['native', f => { f.select.multiple = false; }],
    ['ax', f => { f.ax.ignored = true; }],
    ['toggle', f => f.button.removeAttribute('aria-expanded')],
    ...['false', null].map(expanded => ['toggle', f => {
      f.select.id = 'streets';
      f.button.dataset.id = 'streets';
      f.button.dataset.toggle = 'dropdown';
      f.button.setAttribute('role', 'button');
      f.button.parentElement.classList.add('btn-group');
      f.box.parentElement.classList.add('open');
      f.box.parentElement.setAttribute('role', 'combobox');
      f.box.classList.add('dropdown-menu');
      f.box.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      if (expanded) f.button.setAttribute('aria-expanded', expanded);
      else f.button.removeAttribute('aria-expanded');
    }]),
    ['search-focus', f => f.input.blur()],
    ['search-blocked', f => f.input.parentElement.setAttribute('aria-hidden', 'true')],
    ['search-style', f => { f.input.style.opacity = '0'; }],
    ['search-size', f => { f.input.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 30 }); }],
    ['search-outside', f => { f.input.getBoundingClientRect = () => ({ left: 0, right: 50, top: -80, bottom: -20 }); }],
    ['search-covered', f => {
      const doc = f.input.ownerDocument;
      const hit = doc.elementFromPoint;
      doc.elementFromPoint = (x, y) => hit(x, y) === f.input ? f.button : hit(x, y);
    }],
    ['search-no-hit', f => {
      const doc = f.input.ownerDocument;
      const hit = doc.elementFromPoint;
      doc.elementFromPoint = (x, y) => hit(x, y) === f.input ? null : hit(x, y);
    }],
    ['search-query', f => { f.input.value = 'SECRET_PRIVATE'; }],
    ['association', f => f.input.setAttribute('aria-controls', 'SECRET_PRIVATE')],
    ['toggle-visibility', f => { f.button.style.opacity = '0'; }],
    ['catalog-duplicate', f => { f.select.options[2].text = streets[1]; }],
    ['catalog-missing', f => { f.select.options[0].text = 'SECRET_PRIVATE'; }],
    ['selection-extra', f => { f.select.options[2].selected = true; }],
    ['permission', f => { f.frame.halted = true; }],
    ['generation', f => { f.frame.generation = 2; }],
    ['probe', f => { f.frame.badProbe = true; }],
    ['cdp-describe', f => { f.frame.failMethod = 'DOM.describeNode'; }],
    ['cdp-ax', f => { f.frame.failMethod = 'Accessibility.getPartialAXTree'; }],
    ['cdp-world', f => { f.frame.failMethod = 'Page.createIsolatedWorld'; }],
  ]) {
    const f = fixture();
    change(f);
    const { error } = await f.run();
    assert.equal(error.code, 'stale_ref');
    assert.ok(error.message.includes(`[picker:preflight:${reason}]`), `${reason}: ${error.message}`);
    assert.ok(error.message.length < 160);
    assert.doesNotMatch(JSON.stringify(error), /SECRET_PRIVATE|Главна|Друга|Стара|example.test|Улица/);
    assert.deepEqual([f.cards, f.writes], [[], []]);
  }
});

test('diagnostics distinguish revalidation, matching and post-click failures', async () => {
  const f = fixture();
  const changed = await f.run(() => { f.select.options[0].selected = true; });
  assert.match(changed.error.message, /\[picker:recheck:state-drift\]/);
  assert.deepEqual(f.writes, []);
  const g = fixture();
  g.input.addEventListener('input', () => g.box.replaceChildren());
  assert.match((await g.run()).error.message, /\[picker:match:option-missing\]/);
  assert.deepEqual(g.clicks, []);
  const h = fixture();
  h.box.addEventListener('click', () => { h.select.options[2].selected = true; });
  assert.match((await h.run()).error.message, /\[picker:verify:selection-extra\].*partial/i);
  assert.deepEqual(h.clicks, [streets[0]]);
});

test('20 labels use one card and an equal final set, never a 21st selection', async () => {
  const f = fixture();
  for (let n = 4; n <= 21; n++) f.select.add(new f.select.ownerDocument.defaultView.Option(`Улица ${n}`));
  const all = Array.from(f.select.options, o => o.label);
  assert.equal((await f.run(undefined, all)).ok, false);
  assert.deepEqual(f.cards, []);
  assert.equal((await f.run(undefined, all.slice(0, 20))).ok, true);
  assert.equal(f.cards.length, 1);
  assert.deepEqual(f.clicks, all.slice(0, 20));
  assert.deepEqual(Array.from(f.select.selectedOptions, o => o.label), f.clicks);
});

test('malformed popup list or unexpected control association never receives a search', async () => {
  for (const change of [f => f.box.classList.remove('inner'), f => f.button.setAttribute('data-id', 'other'),
    f => f.select.setAttribute('aria-hidden', 'true'), f => f.input.setAttribute('role', 'button')]) {
    const f = fixture();
    change(f);
    assert.equal((await f.run()).ok, false, String(change));
    assert.deepEqual([f.cards, f.writes], [[], []]);
  }
});

test('pause or document change during search stops before activation', async () => {
  for (const flag of [{ halted: true }, { generation: 2 }]) {
    const f = fixture();
    f.input.addEventListener('input', () => Object.assign(f.frame, flag));
    assert.match((await f.run()).error.message, /\[picker:match:permission\]/);
    assert.deepEqual(f.writes, ['search']);
    assert.equal(f.groups.size, 0);
  }
});

test('scalar select cannot write the hidden backing field either', async () => {
  const f = fixture();
  await assert.rejects(f.adapter.execute('browser_select', { value: streets[0] }, {
    scope: f.scope, signal: new AbortController().signal, target: { backendDOMNodeId: 1 },
  }), { code: 'select_not_visible' });
  assert.equal(f.select.selectedOptions.length, 0);
});

test('a denial and stale approval evidence never edit the search or selection', async () => {
  for (const change of [() => false, f => f.button.replaceWith(f.button.cloneNode(true)),
    f => { f.select.options[0].selected = true; }, f => { f.frame.loaderId = 'new'; },
    f => { f.input.name = 'paymentMethod'; }, f => { f.button.textContent = 'Other'; },
    f => { f.select.options[2].text = 'Changed'; }, f => f.refs.invalidateScope(f.scope)]) {
    const f = fixture();
    assert.equal((await f.run(() => change(f))).ok, false, String(change));
    assert.equal(f.cards.length, 1);
    assert.deepEqual(f.writes, []);
  }
});

test('never silently adds to an unrelated selection; explicitly included options are not toggled', async () => {
  const f = fixture();
  f.select.options[2].selected = true;
  assert.equal((await f.run()).ok, false);
  assert.deepEqual(f.cards, []);
  assert.equal((await f.run(undefined, streets)).ok, true);
  assert.deepEqual(f.clicks, streets.slice(0, 2));
});

test('preflight refuses protected, hidden, disabled or ambiguous inputs without a card', async () => {
  for (const change of [f => { f.input.type = 'password'; }, f => { f.button.title = 'Credit card'; },
    f => { f.select.options[0].disabled = true; }, f => { f.select.options[0].hidden = true; },
    f => { f.select.options[2].text = streets[0]; }, f => { f.input.value = 'private'; },
    f => f.input.setAttribute('aria-controls', 'wrong'), f => f.input.blur(),
    f => f.select.options[0].setAttribute('aria-disabled', 'true')]) {
    const f = fixture();
    change(f);
    assert.equal((await f.run()).ok, false, String(change));
    assert.deepEqual([f.cards, f.writes], [[], []]);
  }
});

test('last-moment ambiguity, replacement, overlay or unsupported option prevents any click', async () => {
  for (const change of [a => a.after(a.cloneNode(true)), a => a.setAttribute('href', '/'),
    a => { a.style.display = 'none'; }, a => a.setAttribute('aria-disabled', 'true'),
    a => { a.ownerDocument.elementFromPoint = () => a.ownerDocument.body; },
    a => a.setAttribute('title', 'payment'), a => a.replaceWith(a.cloneNode(true))]) {
    const f = fixture();
    f.frame.beforeChoice = () => change(f.box.querySelector('a'));
    assert.equal((await f.run()).ok, false, String(change));
    assert.deepEqual(f.clicks, []);
  }
});

test('postcondition drift or revoked permission stops immediately after the first choice', async () => {
  for (const change of [f => { f.select.options[2].selected = true; }, f => { f.select.options[0].selected = false; },
    f => f.refs.invalidateScope(f.scope), f => { f.input.name = 'otp_codes'; },
    f => { f.ax.name.value = 'Other'; }, f => { f.frame.loaderId = 'new'; },
    f => f.box.querySelector('a').setAttribute('aria-selected', 'false')]) {
    const f = fixture();
    f.box.addEventListener('click', () => change(f));
    assert.equal((await f.run()).ok, false, String(change));
    assert.deepEqual(f.writes, ['search', 'choose']);
  }
});

test('an ambiguous transport failure cannot replay a picker mutation', async () => {
  const f = fixture();
  f.frame.disconnect = true;
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.deepEqual(f.writes, ['search', 'choose']);
  assert.match(result.error.message, /partial/i);
});

for (const [fixtureKey, version, bootstrap] of [
  ['PICKER_FIXTURE', '1.13.18', 'bootstrap.bundle.js'],
  ['LEGACY_PICKER_FIXTURE', '1.12.4', 'bootstrap.js'],
]) if (process.env[fixtureKey]) test(`Bootstrap-select ${version} offline integration`, async t => {
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const req = createRequire(process.env[fixtureKey]);
  const w = new (req('jsdom').JSDOM)(`<label for="streets">Улица</label><select id="streets" multiple data-live-search="true" data-actions-box="true" title="Изаберите улицу...">${streets.map(s => `<option>${s}</option>`).join('')}</select>`,
    { url: 'https://example.test/map', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  t.after(() => w.close());
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, set(v) { this.textContent = v; } });
  for (const name of ['jquery/dist/jquery.js', `bootstrap/dist/js/${bootstrap}`, 'bootstrap-select/dist/js/bootstrap-select.js']) w.eval(readFileSync(req.resolve(name), 'utf8'));
  const select = w.jQuery('#streets');
  if (version === '1.12.4') select.selectpicker();
  else await new Promise(resolve => select.one('loaded.bs.select', () => resolve()).selectpicker({ virtualScroll: false }));
  select[0].style.opacity = '0';
  w.jQuery('button.dropdown-toggle').trigger('click');
  if (version === '1.12.4') {
    assert.equal(w.document.querySelector('button.dropdown-toggle').hasAttribute('aria-expanded'), false);
    assert.equal(w.document.querySelector('ul.inner').getAttribute('aria-expanded'), 'true');
  }
  const f = fixture(w);
  const result = await f.run();
  assert.equal(result.ok, true, JSON.stringify([result, f.searches, f.clicks, w.document.body.innerHTML]));
  assert.deepEqual(Array.from(f.select.selectedOptions, o => o.label), streets.slice(0, 2));
});
