import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

import { PAGE_ANNOTATION_CONTENT_API, PAGE_ANNOTATION_MESSAGES } from '../extension/lib/page-annotation-content.mjs';

const contentSource = await readFile(new URL('../extension/content.js', import.meta.url), 'utf8');
const HREF = 'https://example.test/pricing';
const ORIGIN = 'https://example.test';

function loadContentScript({ allowed = true, blocked = false, latestInject = true } = {}) {
  const { document, window } = parseHTML('<!doctype html><html><body><main><button id="buy">Buy</button></main></body></html>');
  const state = { allowed, blocked, latestInject };
  const listeners = new Set();
  const sandbox = {
    console,
    document,
    window,
    location: { href: HREF, origin: ORIGIN },
    CSS: { escape: (value) => String(value) },
    HermesContentExtractor: { clampExtractedText: (value, limit) => ({ text: String(value).slice(0, limit) }) },
    HermesPageAnnotation: PAGE_ANNOTATION_CONTENT_API,
    chrome: {
      runtime: {
        sendMessage: () => Promise.resolve(),
        onMessage: {
          addListener(fn) { listeners.add(fn); },
          removeListener(fn) { listeners.delete(fn); },
        },
      },
      storage: { local: { get: () => Promise.resolve({}) } },
    },
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  sandbox.hermesBrowserApi = sandbox.chrome;
  sandbox.hermesAwaitPageScriptPolicy = (boot) => boot();
  sandbox.hermesRefreshPageScriptPolicy = async () => state.allowed;
  sandbox.hermesIsPageContextCaptureUrlBlocked = () => state.blocked;
  Object.defineProperty(sandbox, '__HERMES_PAGE_SCRIPT_POLICY__', {
    get: () => ({ latestInject: state.latestInject, policyLocationToken: `${ORIGIN}\u0000${HREF}` }),
    configurable: true,
  });
  vm.createContext(sandbox);
  vm.runInContext(contentSource, sandbox);
  const send = (message) => new Promise((resolve) => {
    const listener = sandbox.__HERMES_BROWSER_CONTENT_LISTENER__;
    const keepOpen = listener(message, {}, resolve);
    if (keepOpen !== true) resolve(undefined);
  });
  const host = () => document.querySelector('[data-hermes-page-annotation-host]');
  return { document, state, send, host };
}

const start = { type: PAGE_ANNOTATION_MESSAGES.START, version: 1, sessionId: 'page-annotation-1', mode: 'comment' };

test('comment mode starts on a page the user allows', async () => {
  const page = loadContentScript();
  const response = await page.send(start);
  assert.equal(response.ok, true);
  assert.ok(page.host(), 'the overlay is on the page');
  await page.send({ type: PAGE_ANNOTATION_MESSAGES.ABORT });
  assert.equal(page.host(), null);
});

test('comment mode refuses when page access is off for the site', async () => {
  const page = loadContentScript({ allowed: false });
  const response = await page.send(start);
  assert.equal(response.ok, false);
  assert.equal(response.reason, 'page_context_capture_refused');
  assert.equal(page.host(), null);
});

test('comment mode refuses on a site the user excluded', async () => {
  const page = loadContentScript({ blocked: true });
  const response = await page.send(start);
  assert.equal(response.ok, false);
  assert.equal(response.reasonKey, 'status.page_context_capture_blocked');
  assert.equal(page.host(), null);
});

test('comment mode refuses when the page script gate has not allowed this document', async () => {
  const page = loadContentScript({ latestInject: false });
  const response = await page.send(start);
  assert.equal(response.ok, false);
  assert.equal(page.host(), null);
});

test('pins are taken off the page once the site is excluded', async () => {
  const page = loadContentScript();
  await page.send({
    ...start,
    pins: [{ id: 'pin-1-a', number: 1, note: 'keep', selector: 'button#buy', rect: { x: 1, y: 1, width: 10, height: 10 } }],
  });
  assert.ok(page.host());
  page.state.blocked = true;
  const synced = await page.send({ type: PAGE_ANNOTATION_MESSAGES.SYNC, pins: [{ id: 'pin-1-a', number: 1 }] });
  assert.equal(synced.ok, false);
  assert.equal(synced.reason, 'page_context_capture_refused');
  assert.equal(page.host(), null);
});
