import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { parseHTML } from 'linkedom';

import { YOLO_MODE_STORAGE_KEY } from '../extension/lib/yolo-mode.mjs';
import { createYoloModePanel } from '../extension/lib/yolo-mode-panel.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

async function flush(turns = 10) {
  for (let i = 0; i < turns; i += 1) await nextTurn();
}

function sessionArea(initial = {}) {
  const data = { ...initial };
  const listeners = [];
  const area = {
    data,
    async get(key) { return Object.hasOwn(data, key) ? { [key]: data[key] } : {}; },
    async set(items) {
      const changes = Object.fromEntries(Object.entries(items).map(([key, value]) => [key, { oldValue: data[key], newValue: value }]));
      Object.assign(data, items);
      listeners.forEach((listener) => listener(changes, 'session'));
    },
    async remove(key) {
      const changes = { [key]: { oldValue: data[key] } };
      delete data[key];
      listeners.forEach((listener) => listener(changes, 'session'));
    },
  };
  return { area, events: { addListener: (listener) => listeners.push(listener) }, emit: (changes, name) => listeners.forEach((listener) => listener(changes, name)) };
}

function mount(initial = {}) {
  const { document } = parseHTML(html);
  const session = sessionArea(initial);
  const panel = createYoloModePanel({
    root: document,
    storageSession: session.area,
    storageEvents: session.events,
    translate: (key) => `t:${key}`,
  });
  const $ = (id) => document.getElementById(id);
  const toggle = (checked) => {
    $('yoloModeInput').checked = checked;
    $('yoloModeInput').dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
  };
  const click = (id) => $(id).dispatchEvent(new document.defaultView.Event('click', { bubbles: true }));
  return { document, panel, session, $, toggle, click };
}

test('the YOLO mode row sits in Settings > Permissions & Control, inside the Hermes Control card', () => {
  const { document } = parseHTML(html);
  const row = document.getElementById('yoloModeSetting');
  assert.ok(row);
  assert.ok(row.closest('#settingsPane-permissions'));
  assert.ok(row.closest('#browserControlCard'));
  const input = document.getElementById('yoloModeInput');
  assert.equal(input.type, 'checkbox');
  assert.equal(input.getAttribute('role'), 'switch');
  assert.equal(input.hasAttribute('data-settings-live'), true, 'applies itself, never part of the saved settings record');
  assert.ok(document.getElementById('yoloModeWarning'));
  assert.ok(document.getElementById('yoloModeChip').closest('header.topbar'));
  assert.equal(document.getElementById('yoloModeChip').hidden, true);
  assert.equal(document.getElementById('yoloModeDialog').hidden, true);
});

test('switching YOLO mode on asks first and writes nothing until Go YOLO', async () => {
  const { panel, session, $, toggle, click, document } = mount();
  await flush();
  assert.ok(panel);
  assert.equal($('yoloModeSetting').hidden, false);
  assert.equal($('yoloModeInput').checked, false);
  assert.equal($('yoloModeState').textContent, 't:yolo.state_off');

  toggle(true);
  await flush();
  assert.equal($('yoloModeDialog').hidden, false);
  assert.equal($('yoloModeInput').checked, false, 'the switch stays off while the confirm is open');
  assert.deepEqual(session.area.data, {});

  click('yoloModeCancel');
  await flush();
  assert.equal($('yoloModeDialog').hidden, true);
  assert.deepEqual(session.area.data, {});

  toggle(true);
  await flush();
  click('yoloModeConfirm');
  await flush();
  assert.equal($('yoloModeDialog').hidden, true);
  assert.deepEqual(session.area.data, { [YOLO_MODE_STORAGE_KEY]: true });
  assert.equal($('yoloModeInput').checked, true);
  assert.equal($('yoloModeState').textContent, 't:yolo.state_on');
  assert.equal($('yoloModeSetting').dataset.yolo, 'on');
  assert.equal($('yoloModeChip').hidden, false);
  assert.equal(document.documentElement.hasAttribute('data-yolo-mode'), true);
});

test('Escape and the close button dismiss the confirm without turning YOLO mode on', async () => {
  const { session, $, toggle, click, document } = mount();
  await flush();
  toggle(true);
  await flush();
  const escape = new document.defaultView.Event('keydown', { bubbles: true });
  escape.key = 'Escape';
  $('yoloModeDialog').dispatchEvent(escape);
  await flush();
  assert.equal($('yoloModeDialog').hidden, true);
  toggle(true);
  await flush();
  click('yoloModeClose');
  await flush();
  assert.equal($('yoloModeDialog').hidden, true);
  assert.deepEqual(session.area.data, {});
});

test('one click on the header chip, or the switch, turns YOLO mode off with no confirm', async () => {
  const chip = mount({ [YOLO_MODE_STORAGE_KEY]: true });
  await flush();
  assert.equal(chip.$('yoloModeChip').hidden, false);
  chip.click('yoloModeChip');
  await flush();
  assert.deepEqual(chip.session.area.data, {});
  assert.equal(chip.$('yoloModeChip').hidden, true);
  assert.equal(chip.$('yoloModeInput').checked, false);
  assert.equal(chip.document.documentElement.hasAttribute('data-yolo-mode'), false);

  const toggle = mount({ [YOLO_MODE_STORAGE_KEY]: true });
  await flush();
  toggle.toggle(false);
  await flush();
  assert.equal(toggle.$('yoloModeDialog').hidden, true);
  assert.deepEqual(toggle.session.area.data, {});
});

test('another panel or a browser restart is reflected from the session store', async () => {
  const { session, $ } = mount();
  await flush();
  session.emit({ [YOLO_MODE_STORAGE_KEY]: { newValue: true } }, 'session');
  assert.equal($('yoloModeChip').hidden, false);
  session.emit({ [YOLO_MODE_STORAGE_KEY]: { newValue: true } }, 'local');
  session.emit({ [YOLO_MODE_STORAGE_KEY]: { oldValue: true } }, 'session');
  assert.equal($('yoloModeChip').hidden, true);
  assert.equal($('yoloModeInput').checked, false);
});

test('a browser without session storage hides YOLO mode instead of keeping it anywhere else', () => {
  const { document } = parseHTML(html);
  assert.equal(createYoloModePanel({ root: document, storageSession: undefined, translate: (key) => key }), null);
  assert.equal(document.getElementById('yoloModeSetting').hidden, true);
  assert.equal(document.getElementById('yoloModeChip').hidden, true);
});

test('a failed write leaves YOLO mode off and says so', async () => {
  const { document } = parseHTML(html);
  const area = {
    get: async () => ({}),
    set: async () => { throw new Error('quota'); },
    remove: async () => {},
  };
  createYoloModePanel({ root: document, storageSession: area, translate: (key) => `t:${key}` });
  await flush();
  const input = document.getElementById('yoloModeInput');
  input.checked = true;
  input.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
  await flush();
  document.getElementById('yoloModeConfirm').dispatchEvent(new document.defaultView.Event('click', { bubbles: true }));
  await flush();
  assert.equal(input.checked, false);
  assert.equal(document.getElementById('yoloModeStatus').textContent, 't:yolo.save_error');
  assert.equal(document.getElementById('yoloModeChip').hidden, true);
});

test('the YOLO switch styles reach the switch and beat the Settings label reset', async () => {
  const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  assert.equal(css.includes('.yolo-mode-toggle .yolo-mode-toggle'), false);
  assert.match(css, /\.yolo-mode-toggle:has\(input:checked\) \.settings-switch \{[^}]*background: var\(--yolo-hot\)/);
  assert.match(css, /\.yolo-mode-toggle:has\(input:checked\) \.settings-switch::after \{[^}]*translateX\(18px\)/);
  assert.match(css, /\.settings-dialog \.yolo-mode-toggle,\n\.yolo-mode-toggle \{\n {2}display: grid;/);
  assert.match(css, /\.yolo-mode-copy small \{[^}]*text-transform: none;/);
});

test('a slow first read never overwrites a newer YOLO change', async () => {
  const { document } = parseHTML(html);
  const session = sessionArea({ [YOLO_MODE_STORAGE_KEY]: true });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const realGet = session.area.get;
  session.area.get = async (key) => { const value = await realGet(key); await held; return value; };
  const panel = createYoloModePanel({ root: document, storageSession: session.area, storageEvents: session.events });
  session.emit({ [YOLO_MODE_STORAGE_KEY]: { oldValue: true } }, 'session');
  assert.equal(panel.isOn(), false);
  release();
  await flush();
  assert.equal(panel.isOn(), false, 'the stale true from the first read is dropped');
  assert.equal(document.getElementById('yoloModeChip').hidden, true);
});

test('a slow off write never hides YOLO mode that another panel turned on meanwhile', async () => {
  const { document } = parseHTML(html);
  const session = sessionArea({ [YOLO_MODE_STORAGE_KEY]: true });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const realRemove = session.area.remove;
  session.area.remove = async (key) => { await realRemove(key); await held; };
  const panel = createYoloModePanel({ root: document, storageSession: session.area, storageEvents: session.events });
  await flush();
  assert.equal(panel.isOn(), true);
  const off = panel.turnOff();
  await flush();
  assert.equal(session.area.data[YOLO_MODE_STORAGE_KEY], undefined);
  await session.area.set({ [YOLO_MODE_STORAGE_KEY]: true });
  assert.equal(panel.isOn(), true, 'the newer on event shows YOLO mode on');
  release();
  await off;
  await flush();
  assert.equal(session.area.data[YOLO_MODE_STORAGE_KEY], true, 'session storage stays on');
  assert.equal(panel.isOn(), true, 'the older off write does not render the panel off');
  assert.equal(document.getElementById('yoloModeChip').hidden, false, 'the turn-off chip stays visible');
  assert.equal(document.getElementById('yoloModeInput').checked, true);
});

test('a slow failed write never hides YOLO mode that another panel turned on meanwhile', async () => {
  const { document } = parseHTML(html);
  const session = sessionArea({ [YOLO_MODE_STORAGE_KEY]: true });
  let releaseWrite;
  let releaseRead;
  const heldWrite = new Promise((resolve) => { releaseWrite = resolve; });
  const heldRead = new Promise((resolve) => { releaseRead = resolve; });
  const realGet = session.area.get;
  session.area.remove = async () => { await heldWrite; throw new Error('quota'); };
  session.area.get = async (key) => { const value = await realGet(key); await heldRead; return value; };
  const panel = createYoloModePanel({ root: document, storageSession: session.area, storageEvents: session.events });
  releaseRead();
  await flush();
  assert.equal(panel.isOn(), true);
  let releaseStaleRead;
  const heldStaleRead = new Promise((resolve) => { releaseStaleRead = resolve; });
  session.area.get = async () => { await heldStaleRead; return {}; };
  const off = panel.turnOff();
  releaseWrite();
  await flush();
  session.emit({ [YOLO_MODE_STORAGE_KEY]: { newValue: true } }, 'session');
  assert.equal(panel.isOn(), true);
  releaseStaleRead();
  await off;
  await flush();
  assert.equal(panel.isOn(), true, 'the stale read after the failed write is dropped');
  assert.equal(document.getElementById('yoloModeChip').hidden, false);
});
