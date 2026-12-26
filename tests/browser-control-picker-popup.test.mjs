import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createChromiumCdpAdapter } from '../extension/lib/browser-control-browser-adapters.mjs';
import { renderControlSnapshot } from '../extension/lib/browser-control-snapshot-view.mjs';

function fixture({ moved = false, fragment = '' } = {}) {
  const url = 'https://example.test/' + fragment;
  const { window } = new JSDOM(`<div class="bootstrap-select open">
    <select><option>Native only</option></select>
    <div class="dropdown-menu open"><div class="bs-searchbox">
      <input type="text" role="textbox" aria-label="Search" aria-controls="results" value="PRIVATE">
    </div><ul class="dropdown-menu inner" id="results" role="listbox">
      <li class="active"><a role="option"><span class="text">Главна</span></a></li>
      <li class="selected"><a role="option"><span class="text">Друга</span></a></li>
    </ul></div></div>`, { url, runScripts: 'outside-only' });
  const { document } = window;
  const input = document.querySelector('input');
  input.focus();
  const rows = [...document.querySelectorAll('li')];
  window.Element.prototype.getBoundingClientRect = function () {
    const top = this === input ? 0 : rows.includes(this.closest('li')) ? 20 + rows.indexOf(this.closest('li')) * 20 : 20;
    return { top, bottom: top + (this.matches('ul') ? 60 : 20), left: 0, right: 150 };
  };
  document.elementFromPoint = (_, y) => y < 20 ? input : rows[Math.floor(y / 20) - 1]?.querySelector('span');
  const nodes = [
    { role: 'listbox', name: 'Улица', backendDOMNodeId: 1 },
    { role: 'textbox', name: 'Search', backendDOMNodeId: 2, properties: [{ name: 'focused', value: true }] },
    { role: 'listbox', name: '', backendDOMNodeId: 3 },
  ];
  const calls = [];
  const browserApi = {
    tabs: { get: async () => ({ id: 7, url: moved && calls.some(([cmd]) => cmd === 'Runtime.callFunctionOn') ? `${url}checkout` : url }) },
    debugger: {
      attach: async () => {}, detach: async () => {},
      async sendCommand(_, method, params) {
        calls.push([method, params]);
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: 'https://example.test/', urlFragment: fragment } } };
        if (method === 'Accessibility.getFullAXTree') return { nodes };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 11 };
        if (method === 'DOM.resolveNode' && params.backendNodeId === 2 && params.executionContextId === 11) return { object: { objectId: 'search' } };
        if (method === 'Runtime.callFunctionOn' && params.objectId === 'search') {
          const probe = window.eval(`(${params.functionDeclaration})`);
          return { result: { value: probe.call(input) } };
        }
        return {};
      },
    },
  };
  const adapter = createChromiumCdpAdapter({ browserApi });
  const snapshot = () => adapter.execute('browser_snapshot', {}, { scope: { tabId: 7, frameId: 0 }, signal: new AbortController().signal });
  return { snapshot, document, input, nodes, rows, calls };
}

test('focused popup accepts CDP split fragments only for the same tab URL', async () => {
  const { snapshot } = fixture({ fragment: '#/map' });
  assert.match((await snapshot()).text, /Главна/);
});

test('fresh focused popup evidence survives snapshot rendering without new refs or values', async () => {
  const { snapshot, rows, calls } = fixture();
  const raw = await snapshot();
  const view = renderControlSnapshot({ ...raw, refs: raw.nodes });
  assert.match(view.text, /Focused Search popup.*Главна.*active=true selected=false/s);
  assert.match(view.text, /Друга.*active=false selected=true/);
  assert.deepEqual(raw.nodes.map(n => n.backendDOMNodeId), [1, 2, 3]);
  assert.doesNotMatch(JSON.stringify(raw), /PRIVATE|Native only/);
  assert.equal(calls.at(-1)[0], 'Runtime.releaseObject');
  rows[0].querySelector('span').textContent = 'Нова';
  const next = await snapshot();
  assert.match(next.text, /Нова/);
  assert.doesNotMatch(next.text, /Главна/);
});
test('only visibly rendered, hit-tested labels in the list viewport are evidence', async () => {
  const { snapshot, rows, document } = fixture();
  for (const style of ['display:none', 'visibility:hidden', 'opacity:0']) {
    rows[1].style.cssText = style;
    const { text } = await snapshot();
    assert.match(text, /Главна/);
    assert.doesNotMatch(text, /Друга/);
  }
  rows[1].removeAttribute('style');
  rows[1].querySelector('span').getBoundingClientRect = () => ({ left: 0, right: 150, top: 90, bottom: 100 });
  assert.doesNotMatch((await snapshot()).text, /Друга/);
  document.elementFromPoint = () => document.body;
  assert.equal((await snapshot()).text, '');
});

test('rejects ambiguous, closed, mismatched or stale popup ownership', async () => {
  for (const change of [
    ({ input }) => input.setAttribute('aria-controls', 'elsewhere'),
    ({ document }) => document.querySelector('.bootstrap-select').classList.remove('open'),
    ({ document }) => document.querySelector('ul').after(document.querySelector('ul').cloneNode(true)),
    ({ input }) => input.after(input.cloneNode(true)),
    ({ nodes }) => nodes.push({ ...nodes[1], backendDOMNodeId: 9 }),
    ({ rows }) => rows[1].classList.add('active'),
    ({ input }) => input.blur(),
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await f.snapshot()).text, '', String(change));
  }
});

test('protected, secret and editable content never supplies popup evidence', async () => {
  for (const change of [
    ({ nodes }) => nodes[1].properties.push({ name: 'protected', value: true }),
    ({ nodes }) => nodes[1].properties.push({ name: 'autocomplete', value: 'one-time-code' }),
    ({ input }) => input.type = 'password',
    ({ input }) => input.name = 'card_number',
    ({ input }) => input.autocomplete = 'cc-number',
    ({ document }) => document.querySelector('select').id = 'wallet',
    ({ document }) => document.querySelector('ul').setAttribute('contenteditable', 'true'),
    ({ rows }) => rows[0].querySelector('span').innerHTML = '<textarea>PRIVATE</textarea>',
    ({ rows }) => rows[0].querySelector('span').textContent = 'password=PRIVATE',
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await f.snapshot()).text, '', String(change));
  }
});

test('nested Bootstrap listbox honors aria active descendant and selected, rejects conflicting states', async () => {
  const { snapshot, rows, input, document } = fixture();
  const ul = document.querySelector('ul');
  const box = document.createElement('div');
  box.className = 'inner show';
  box.setAttribute('role', 'listbox');
  box.id = 'results';
  ul.removeAttribute('role');
  ul.removeAttribute('id');
  ul.replaceWith(box);
  box.append(ul);
  box.getBoundingClientRect = () => ul.getBoundingClientRect();
  rows[0].className = '';
  rows[0].querySelector('a').id = 'active';
  input.setAttribute('aria-activedescendant', 'active');
  rows[1].className = '';
  rows[1].querySelector('a').setAttribute('aria-selected', 'true');
  const { text } = await snapshot();
  assert.match(text, /Главна.*active=true selected=false/);
  assert.match(text, /Друга.*active=false selected=true/);
  rows[1].className = 'active';
  assert.equal((await snapshot()).text, '');
  rows[1].className = 'selected';
  rows[1].querySelector('a').setAttribute('aria-selected', 'false');
  assert.equal((await snapshot()).text, '');
});

test('oversized and ambiguous evidence is omitted, never clipped into an exact match', async () => {
  const { snapshot, rows, document } = fixture();
  const label = rows[0].querySelector('span');
  label.textContent = 'A'.repeat(97);
  assert.equal((await snapshot()).text, '');
  label.textContent = 'Street';
  const list = document.querySelector('ul');
  list.getBoundingClientRect = () => ({ left: 0, right: 150, top: 20, bottom: 500 });
  while (rows.length < 9) {
    const row = rows[1].cloneNode(true);
    list.append(row);
    rows.push(row);
  }
  assert.equal((await snapshot()).text, '');
});

test('navigation during the optional probe discards popup evidence and reports the new URL to policy', async () => {
  const { snapshot } = fixture({ moved: true });
  const raw = await snapshot();
  assert.equal(raw.text, '');
  assert.equal(raw.url, 'https://example.test/checkout');
});

test('duplicate identities and indirect sensitive descriptors fail closed', async () => {
  for (const change of [
    ({ rows }) => rows[1].querySelector('span').textContent = 'Главна',
    ({ document }) => document.body.id = 'results',
    ({ rows }) => rows[0].append(rows[0].firstElementChild.cloneNode(true)),
    ({ document }) => {
      const label = document.createElement('label');
      label.id = 'street';
      label.textContent = 'One-time code';
      document.body.append(label);
      document.querySelector('select').setAttribute('aria-labelledby', label.id);
    },
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await f.snapshot()).text, '', String(change));
  }
});
