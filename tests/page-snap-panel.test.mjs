import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { PAGE_SNAP_MESSAGES, SNAP_AREAS } from '../extension/lib/page-snap.mjs';
import { SCREENSHOT_PERMISSION_STATES } from '../extension/lib/firefox-screenshot-permission.mjs';

const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const between = (from, to) => panel.slice(panel.indexOf(from), panel.indexOf(to));

function snapPanel({ product = { id: 'chrome' }, permission = SCREENSHOT_PERMISSION_STATES.NOT_APPLICABLE, request = null } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body><div id="attachScreenshotView">
    <button data-snap="region" type="button">Snap region</button><button data-snap="full" type="button">Snap full page</button>
  </div><textarea id="input"></textarea></body></html>`);
  const { document } = dom.window;
  const tab = { id: 7, url: 'https://example.com/', title: 'Example' };
  const sent = [];
  const runs = [];
  const statuses = [];
  const requests = [];
  const context = vm.createContext({
    document,
    els: { attachScreenshotView: document.getElementById('attachScreenshotView'), input: document.getElementById('input') },
    SNAP_AREAS,
    PAGE_SNAP_MESSAGES,
    SCREENSHOT_PERMISSION_STATES,
    CONTEXT_SCOPE_MODES: { CHAT_ONLY: 'chat-only', PINNED_TAB: 'pinned-tab' },
    contextScope: {},
    settings: {},
    browserProduct: product,
    firefoxScreenshotState: permission,
    browserApi: { permissions: request ? { request } : {} },
    effectiveContextGate: () => ({ scope: { mode: 'follow-active' }, allowed: true }),
    snapTargetTab: async () => tab,
    pageContextInjectionDecision: () => ({ inject: true }),
    pageContextAllowLocalDocumentsForUrl: () => false,
    snapUnavailableReason: () => '',
    pageContextSkipMessageKey: () => '',
    translateUiText: (text) => text,
    warnSnap: (reason) => statuses.push(['warn', reason]),
    setStatus: (...args) => statuses.push(args),
    t: (key) => key,
    sendContentMessageWithInstallFallback: async (_id, message) => { sent.push({ ...message }); return { ok: true }; },
    pageSnapDeps: () => ({}),
    pageSnapOverlayStrings: () => ({}),
    pageCommentThemeFromPanel: () => ({}),
    addAttachment: () => {},
    snapAttachment: (value) => value,
    runPageSnap: (args) => new Promise((resolve, reject) => runs.push({ args, resolve, reject })),
    closeAttachMenuForSnap: () => {},
    isFirefoxProduct: (value) => value?.id === 'firefox',
    requestScreenshotPermission: (api) => { requests.push(api); return api.permissions.request(); },
    refreshFirefoxScreenshotState: async () => {},
  });
  vm.runInContext(`${between('function handleSnapOptionClick(', 'async function loadSnapImage(')}
${between('let pageSnapRunning = false;', 'function visibleAttachMenuItems(')}
globalThis.api = { handleSnapOptionClick, snapToComposer };`, context);
  const click = (area) => context.api.handleSnapOptionClick({ target: document.querySelector(`[data-snap="${area}"]`) });
  return { api: context.api, document, window: dom.window, sent, runs, statuses, requests, click };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a second snap while one runs starts nothing, and the Snap choices are off until it ends', async () => {
  const p = snapPanel();
  const first = p.api.snapToComposer(SNAP_AREAS.FULL);
  await settle();
  assert.equal(p.runs.length, 1);
  assert.ok([...p.document.querySelectorAll('[data-snap]')].every((option) => option.disabled));
  assert.equal(await p.api.snapToComposer(SNAP_AREAS.FULL), false);
  await settle();
  assert.equal(p.runs.length, 1, 'only one capture runs at a time');
  p.runs[0].resolve({ shots: [{ dataUrl: 'data:image/png;base64,AA', type: 'image/png' }], truncated: false });
  assert.equal(await first, true);
  assert.ok([...p.document.querySelectorAll('[data-snap]')].every((option) => !option.disabled));
  const again = p.api.snapToComposer(SNAP_AREAS.VISIBLE);
  await settle();
  assert.equal(p.runs.length, 2, 'a new snap can start once the last one ended');
  p.runs[1].reject(Object.assign(new Error('x'), { reason: 'too-large' }));
  assert.equal(await again, false);
  assert.ok([...p.document.querySelectorAll('[data-snap]')].every((option) => !option.disabled), 'a failed snap frees the choices too');
});

test('Esc in the panel cancels a region snap, with the same token the region was opened with', async () => {
  const p = snapPanel();
  const run = p.api.snapToComposer(SNAP_AREAS.REGION);
  await settle();
  const token = p.runs[0].args.options.token;
  assert.match(token, /^snap-/);
  const esc = new p.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  p.document.getElementById('input').dispatchEvent(esc);
  await settle();
  assert.deepEqual(p.sent, [{ type: PAGE_SNAP_MESSAGES.CANCEL, token }]);
  assert.equal(esc.defaultPrevented, true);
  p.runs[0].reject(Object.assign(new Error('cancelled'), { reason: 'cancelled' }));
  assert.equal(await run, false);
  p.document.getElementById('input').dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  assert.equal(p.sent.length, 1, 'Esc goes back to normal once the snap ended');
});

test('Firefox asks for the screenshot permission whenever it is not known to be held', async () => {
  for (const permission of [SCREENSHOT_PERMISSION_STATES.MISSING, SCREENSHOT_PERMISSION_STATES.UNKNOWN, SCREENSHOT_PERMISSION_STATES.NOT_APPLICABLE]) {
    const p = snapPanel({ product: { id: 'firefox' }, permission, request: async () => false });
    p.click('full');
    await settle();
    await settle();
    assert.equal(p.requests.length, 1, `asked when the permission is ${permission}`);
    assert.equal(p.runs.length, 0);
    assert.deepEqual(p.statuses.at(-1).slice(0, 3), ['warn', 'screenshot.failed', 'screenshot.firefox_permission']);
  }
  const held = snapPanel({ product: { id: 'firefox' }, permission: SCREENSHOT_PERMISSION_STATES.GRANTED, request: async () => true });
  held.click('full');
  await settle();
  assert.equal(held.requests.length, 0);
  assert.equal(held.runs.length, 1);
  const chrome = snapPanel();
  chrome.click('full');
  await settle();
  assert.equal(chrome.runs.length, 1, 'Chromium never asks');
});
