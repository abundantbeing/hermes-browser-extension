import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';

import {
  YOLO_MODE_STORAGE_KEY,
  applyYoloToolbarBadge,
  readYoloMode,
  serialYoloBadgeSync,
  writeYoloMode,
  yoloModeBadge,
  yoloModeChange,
  yoloModeSupported,
} from '../extension/lib/yolo-mode.mjs';
import { createBackgroundApprovalSurface } from '../extension/lib/background-approval-surface.mjs';

function sessionArea(initial = {}) {
  const data = { ...initial };
  const calls = [];
  return {
    data,
    calls,
    async get(key) { calls.push(['get', key]); return Object.hasOwn(data, key) ? { [key]: data[key] } : {}; },
    async set(items) { calls.push(['set', items]); Object.assign(data, items); },
    async remove(key) { calls.push(['remove', key]); delete data[key]; },
  };
}

async function flush(turns = 10) {
  for (let i = 0; i < turns; i += 1) await nextTurn();
}

test('YOLO mode is off unless this browser session holds a literal true', async () => {
  assert.equal(await readYoloMode(sessionArea()), false);
  for (const value of ['true', 1, {}, [], 'yes', null]) {
    assert.equal(await readYoloMode(sessionArea({ [YOLO_MODE_STORAGE_KEY]: value })), false, JSON.stringify(value));
  }
  assert.equal(await readYoloMode(sessionArea({ [YOLO_MODE_STORAGE_KEY]: true })), true);
  assert.equal(await readYoloMode(undefined), false);
  assert.equal(await readYoloMode({ get: async () => { throw new Error('gone'); } }), false);
});

test('turning YOLO mode on and off writes only the session area', async () => {
  const area = sessionArea();
  await writeYoloMode(area, true);
  assert.deepEqual(area.data, { [YOLO_MODE_STORAGE_KEY]: true });
  await writeYoloMode(area, 'true');
  assert.deepEqual(area.data, {}, 'anything but true turns it off');
  await writeYoloMode(area, true);
  await writeYoloMode(area, false);
  assert.deepEqual(area.data, {});
  assert.equal(yoloModeSupported(area), true);
  assert.equal(yoloModeSupported(undefined), false);
  assert.equal(yoloModeSupported({ get() {} }), false);
  await assert.rejects(writeYoloMode(undefined, true), /yolo_mode_unavailable/);
});

test('only a change to the session key counts as a YOLO mode change', () => {
  assert.equal(yoloModeChange({ [YOLO_MODE_STORAGE_KEY]: { newValue: true } }, 'session'), true);
  assert.equal(yoloModeChange({ [YOLO_MODE_STORAGE_KEY]: { oldValue: true } }, 'session'), false);
  assert.equal(yoloModeChange({ [YOLO_MODE_STORAGE_KEY]: { newValue: true } }, 'local'), null);
  assert.equal(yoloModeChange({ [YOLO_MODE_STORAGE_KEY]: { newValue: true } }, 'sync'), null);
  assert.equal(yoloModeChange({ other: { newValue: true } }, 'session'), null);
  assert.equal(yoloModeChange(undefined, 'session'), null);
});

test('YOLO mode lives in storage.session, so a browser restart turns it off, and no other storage area or settings record names it', () => {
  const source = readFileSync(new URL('../extension/lib/yolo-mode.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /storage\.local|storage\.sync|hermesBrowserSettings/);
  const offenders = [];
  const visit = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const relative = `${dir}${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'vendor' && entry.name !== 'locales') visit(`${relative}/`);
        continue;
      }
      if (!/\.(?:m?js)$/.test(entry.name) || relative.endsWith('/yolo-mode.mjs')) continue;
      const text = readFileSync(new URL(relative, import.meta.url), 'utf8');
      if (text.includes(YOLO_MODE_STORAGE_KEY)) offenders.push(relative);
    }
  };
  visit('../extension/');
  assert.deepEqual(offenders, [], 'every reader and writer goes through yolo-mode.mjs');
});

test('no gateway or controller code path can set YOLO mode', () => {
  for (const file of [
    '../extension/lib/controller-service-worker.mjs',
    '../extension/lib/controller-connector.mjs',
    '../extension/lib/controller-protocol.mjs',
    '../extension/lib/background-task-browser.mjs',
    '../extension/lib/browser-control-executor.mjs',
    '../extension/lib/gateway-ws.mjs',
    '../extension/content.js',
  ]) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /writeYoloMode|yolo-mode\.mjs/, file);
  }
  const background = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  assert.doesNotMatch(background, /writeYoloMode/, 'the worker only reads YOLO mode; the panel toggle is the only writer');
  assert.match(background, /readYoloMode:\s*\(\)\s*=>\s*readYoloMode\(browserApi\.storage\?\.session\)/);
  const writers = [];
  const visit = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const relative = `${dir}${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'vendor' && entry.name !== 'locales') visit(`${relative}/`);
        continue;
      }
      if (!/\.(?:m?js)$/.test(entry.name) || relative.endsWith('/yolo-mode.mjs')) continue;
      if (/writeYoloMode\(/.test(readFileSync(new URL(relative, import.meta.url), 'utf8'))) writers.push(relative);
    }
  };
  visit('../extension/');
  assert.deepEqual(writers, ['../extension/lib/yolo-mode-panel.mjs']);
});

test('the YOLO toolbar badge reads YOLO while on and clears when off', async () => {
  assert.equal(yoloModeBadge(false, (key) => key), null);
  assert.equal(yoloModeBadge('true', (key) => key), null);
  const badge = yoloModeBadge(true, (key) => `t:${key}`);
  assert.equal(badge.text, 'YOLO');
  assert.equal(badge.title, 't:yolo.badge_title');
  assert.match(badge.color, /^#[0-9a-f]{6}$/i);

  const calls = [];
  const action = {
    getTitle: async () => 'Open Hermes',
    setTitle: async ({ title }) => calls.push(['title', title]),
    setBadgeText: async ({ text }) => calls.push(['text', text]),
    setBadgeBackgroundColor: async ({ color }) => calls.push(['color', color]),
  };
  const state = {};
  await applyYoloToolbarBadge(action, badge, state);
  assert.deepEqual(calls.filter(([kind]) => kind !== 'color'), [['title', 't:yolo.badge_title'], ['text', 'YOLO']]);
  calls.length = 0;
  await applyYoloToolbarBadge(action, null, state);
  assert.deepEqual(calls, [['text', ''], ['title', 'Open Hermes']]);
  await applyYoloToolbarBadge(undefined, badge, {});
});

test('the background approval badge shows YOLO while idle and the waiting count while a request waits', async () => {
  const calls = { badge: [], titles: [], colors: [] };
  const browserApi = {
    runtime: { getURL: (path) => `chrome-extension://fixture/${path}` },
    windows: { create: async () => ({ id: 1 }), remove: async () => {}, onRemoved: { addListener() {} } },
    tabs: { query: async () => [], remove: async () => {} },
    action: {
      getTitle: async () => 'Open Hermes',
      setTitle: async ({ title }) => { calls.titles.push(title); },
      setBadgeText: async ({ text }) => { calls.badge.push(text); },
      setBadgeBackgroundColor: async ({ color }) => { calls.colors.push(color); },
    },
  };
  const surface = createBackgroundApprovalSurface({
    browserApi,
    translate: (key) => `t:${key}`,
    setTimer: () => 0,
    clearTimer: () => {},
  });
  await flush();
  surface.setIdleBadge(yoloModeBadge(true, (key) => `t:${key}`));
  await flush();
  assert.equal(calls.badge.at(-1), 'YOLO');
  assert.equal(calls.titles.at(-1), 't:yolo.badge_title');

  let settle;
  surface.show({ approvalId: 'a1' }, new Promise((resolve) => { settle = resolve; }));
  await flush();
  assert.equal(calls.badge.at(-1), '1');
  assert.equal(calls.titles.at(-1), 't:browser_control.approval_waiting');

  settle({ ok: true });
  await flush();
  assert.equal(calls.badge.at(-1), 'YOLO', 'back to the YOLO badge once nothing waits');

  surface.setIdleBadge(null);
  await flush();
  assert.equal(calls.badge.at(-1), '');
  assert.equal(calls.titles.at(-1), 'Open Hermes');
});

test('YOLO badge syncs run one at a time, so the last change paints last', async () => {
  const painted = [];
  let stored = true;
  const gates = [];
  const sync = serialYoloBadgeSync(async () => {
    const seen = stored;
    await new Promise((resolve) => gates.push(resolve));
    painted.push(seen);
  });
  const first = sync();
  await new Promise((resolve) => setTimeout(resolve, 0));
  stored = false;
  const second = sync();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(gates.length, 1, 'the second sync waits for the first');
  gates.shift()();
  await first;
  await new Promise((resolve) => setTimeout(resolve, 0));
  gates.shift()();
  await second;
  assert.deepEqual(painted, [true, false]);
  const failing = serialYoloBadgeSync(async () => { throw new Error('badge'); });
  await assert.rejects(failing());
  await assert.rejects(failing(), 'a failed sync never jams the next one');
});
