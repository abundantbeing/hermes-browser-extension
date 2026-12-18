import assert from 'node:assert/strict';
import test from 'node:test';
import { followTabToSession, openHermesWebapp, resolveWebappTarget, webappSessionUrl } from '../extension/lib/hermes-webapp.mjs';

const local = { connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:8642' };

function fakeBrowser({ tabs = [] } = {}) {
  const calls = { create: [], update: [] };
  const listeners = { updated: new Set(), removed: new Set() };
  return {
    calls,
    listeners,
    tabsApi: {
      query: async () => tabs,
      create: async (info) => { calls.create.push(info); return { id: 99, ...info }; },
      update: async (id, info) => { calls.update.push([id, info]); return { id }; },
      onUpdated: { addListener: (fn) => listeners.updated.add(fn), removeListener: (fn) => listeners.updated.delete(fn) },
      onRemoved: { addListener: (fn) => listeners.removed.add(fn), removeListener: (fn) => listeners.removed.delete(fn) },
    },
    windowsApi: { update: async () => {} },
    permissionsApi: { request: async () => true, contains: async () => true },
    storageArea: { get: async () => ({}), set: async () => {} },
    fetchImpl: async () => ({ status: 200, type: 'basic' }),
  };
}

test('the chat link opens the chat in Hermes Web, with the profile in both places Hermes Web reads it', () => {
  assert.equal(webappSessionUrl(resolveWebappTarget(local), '20261218_101500_ab12cd'), 'http://127.0.0.1:9120/#/20261218_101500_ab12cd');
  assert.equal(webappSessionUrl(resolveWebappTarget({ ...local, activeProfile: 'work' }), 'abc'), 'http://127.0.0.1:9120/?profile=work#/abc?profile=work');
  assert.equal(webappSessionUrl(resolveWebappTarget(local), ''), 'http://127.0.0.1:9120/');
  assert.equal(webappSessionUrl(resolveWebappTarget(local), '../../etc'), 'http://127.0.0.1:9120/');
  assert.equal(webappSessionUrl(resolveWebappTarget(local), 'a b'), 'http://127.0.0.1:9120/');
});

test('a new tab opens straight on the current chat', async () => {
  const browser = fakeBrowser();
  const result = await openHermesWebapp({ settings: local, ...browser, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.deepEqual(browser.calls.create, [{ url: 'http://127.0.0.1:9120/#/chat-1', active: true }]);
});

test('an open Hermes Web tab is brought forward and moved to the current chat', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/#/other', active: false }] });
  const result = await openHermesWebapp({ settings: local, ...browser, sessionId: 'chat-1' });
  assert.equal(result.status, 'focused');
  assert.deepEqual(browser.calls.update, [[4, { active: true }], [4, { url: 'http://127.0.0.1:9120/#/chat-1' }]]);
});

test('with no chat the button still opens the Hermes Web home, as before', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/#/other' }] });
  await openHermesWebapp({ settings: local, ...browser });
  assert.deepEqual(browser.calls.update, [[4, { active: true }]]);
});

test('a signed-in launch tab moves to the chat once Hermes Web has loaded, never on the hand-off page', async () => {
  const browser = fakeBrowser();
  const target = resolveWebappTarget(local);
  const moved = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1');
  const [listener] = browser.listeners.updated;
  listener(7, { status: 'complete' }, { url: 'http://127.0.0.1:9120/webapp/launch' });
  listener(8, { status: 'complete' }, { url: 'http://127.0.0.1:9120/' });
  listener(7, { status: 'loading' }, { url: 'http://127.0.0.1:9120/' });
  assert.deepEqual(browser.calls.update, []);
  listener(7, { status: 'complete' }, { url: 'http://127.0.0.1:9120/' });
  assert.equal(await moved, true);
  assert.deepEqual(browser.calls.update, [[7, { url: 'http://127.0.0.1:9120/#/chat-1' }]]);
  assert.equal(browser.listeners.updated.size, 0);
});

test('a launch tab that is closed or never loads stops waiting', async () => {
  const browser = fakeBrowser();
  const target = resolveWebappTarget(local);
  const closed = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1');
  [...browser.listeners.removed][0](7);
  assert.equal(await closed, false);
  assert.equal(await followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1', { timeoutMs: 5 }), false);
  assert.equal(await followTabToSession(browser.tabsApi, 7, target, target.url), false);
  assert.deepEqual(browser.calls.update, []);
});

test('a launch tab that finished loading before the wait began still moves to the chat', async () => {
  const browser = fakeBrowser();
  browser.tabsApi.get = async (id) => ({ id, status: 'complete', url: 'http://127.0.0.1:9120/' });
  const target = resolveWebappTarget(local);
  assert.equal(await followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1'), true);
  assert.deepEqual(browser.calls.update, [[7, { url: 'http://127.0.0.1:9120/#/chat-1' }]]);
  assert.equal(browser.listeners.updated.size, 0);
  assert.equal(browser.listeners.removed.size, 0);
});

test('a launch tab still on the hand-off page waits for Hermes Web to load', async () => {
  const browser = fakeBrowser();
  browser.tabsApi.get = async (id) => ({ id, status: 'complete', url: 'http://127.0.0.1:9120/webapp/launch' });
  const target = resolveWebappTarget(local);
  const moved = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(browser.calls.update, []);
  [...browser.listeners.updated][0](7, { status: 'complete' }, { url: 'http://127.0.0.1:9120/' });
  assert.equal(await moved, true);
  assert.deepEqual(browser.calls.update, [[7, { url: 'http://127.0.0.1:9120/#/chat-1' }]]);
});

test('a signed-in launch on the port the gateway names opens the chat on that port', async () => {
  const browser = fakeBrowser();
  const tickets = {
    windowTicket: async () => ({ ok: true, origin: 'http://127.0.0.1:9150', webappUrl: 'http://127.0.0.1:9150/', ticket: 'one-use' }),
    launchUrl: (webappUrl, ticket) => `${webappUrl}webapp/launch#ticket=${ticket}`,
  };
  const result = await openHermesWebapp({ settings: local, ...browser, tickets, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.equal(result.address, 'http://127.0.0.1:9150');
  const [listener] = browser.listeners.updated;
  listener(99, { status: 'complete' }, { url: 'http://127.0.0.1:9150/' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(browser.calls.update, [[99, { url: 'http://127.0.0.1:9150/#/chat-1' }]]);
});
