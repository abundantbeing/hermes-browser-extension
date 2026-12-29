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

function capturingRejections() {
  const seen = [];
  const onRejection = (reason) => seen.push(reason);
  process.on('unhandledRejection', onRejection);
  return {
    seen,
    async settle() {
      await new Promise((resolve) => setTimeout(resolve, 20));
      process.off('unhandledRejection', onRejection);
      return seen;
    },
  };
}

test('a tab update that throws at once ends the wait cleanly instead of rejecting', async () => {
  const browser = fakeBrowser();
  browser.tabsApi.update = () => { throw new Error('No tab with id: 7.'); };
  const target = resolveWebappTarget(local);
  const moved = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1');
  [...browser.listeners.updated][0](7, { status: 'complete' }, { url: 'http://127.0.0.1:9120/' });
  assert.equal(await moved, false);
  assert.equal(browser.listeners.updated.size, 0);
  assert.equal(browser.listeners.removed.size, 0);
});

test('a tab read that throws at once still leaves the wait to the load event', async () => {
  const browser = fakeBrowser();
  browser.tabsApi.get = () => { throw new Error('No tab with id: 7.'); };
  const target = resolveWebappTarget(local);
  const moved = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  [...browser.listeners.updated][0](7, { status: 'complete' }, { url: 'http://127.0.0.1:9120/' });
  assert.equal(await moved, true);
  assert.deepEqual(browser.calls.update, [[7, { url: 'http://127.0.0.1:9120/#/chat-1' }]]);
});

test('a signed-in launch whose tab cannot be moved leaves no unhandled rejection behind', async () => {
  const rejections = capturingRejections();
  const browser = fakeBrowser();
  browser.tabsApi.get = async (id) => ({ id, status: 'complete', url: 'http://127.0.0.1:9120/' });
  browser.tabsApi.update = () => { throw new Error('No tab with id: 99.'); };
  const tickets = {
    windowTicket: async () => ({ ok: true, origin: 'http://127.0.0.1:9120', webappUrl: 'http://127.0.0.1:9120/', ticket: 'one-use' }),
    launchUrl: (webappUrl, ticket) => `${webappUrl}webapp/launch#ticket=${ticket}`,
  };
  const result = await openHermesWebapp({ settings: local, ...browser, tickets, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.deepEqual(await rejections.settle(), []);
  assert.equal(browser.listeners.updated.size, 0);
});

test('an open tab that cannot be moved is still the one brought forward, and says so', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/#/other' }] });
  browser.tabsApi.update = (id, info) => {
    if (info.url) throw new Error('No tab with id: 4.');
    browser.calls.update.push([id, info]);
    return Promise.resolve({ id });
  };
  const result = await openHermesWebapp({ settings: local, ...browser, sessionId: 'chat-1' });
  assert.equal(result.status, 'focused');
  assert.equal(result.chat, 'not-moved');
  assert.deepEqual(browser.calls.create, [], 'no second Hermes Web tab');
});

test('an open tab whose move never settles is reported as not moved once the short wait runs out', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/#/other' }] });
  browser.tabsApi.update = (id, info) => {
    browser.calls.update.push([id, info]);
    return info.url ? new Promise(() => {}) : Promise.resolve({ id });
  };
  const started = Date.now();
  const result = await openHermesWebapp({ settings: local, ...browser, sessionId: 'chat-1', chatMoveTimeoutMs: 20 });
  assert.deepEqual(result, { status: 'focused', tabId: 4, address: 'http://127.0.0.1:9120', chat: 'not-moved' });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(browser.calls.update, [[4, { active: true }], [4, { url: 'http://127.0.0.1:9120/#/chat-1' }]]);
});

test('a move that settles before the wait runs out is reported as moved', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/#/other' }] });
  browser.tabsApi.update = (id, info) => {
    browser.calls.update.push([id, info]);
    return new Promise((resolve) => setTimeout(() => resolve({ id }), 5));
  };
  const result = await openHermesWebapp({ settings: local, ...browser, sessionId: 'chat-1', chatMoveTimeoutMs: 500 });
  assert.equal(result.chat, 'moved');
});

test('an open tab already on the chat is left alone, however its address is spelled', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/?theme=dark&profile=work#/chat:1/?profile=work' }] });
  const result = await openHermesWebapp({ settings: { ...local, activeProfile: 'work' }, ...browser, sessionId: 'chat:1' });
  assert.equal(result.status, 'focused');
  assert.equal(result.chat, 'shown');
  assert.equal('chatUrl' in result, false);
  assert.deepEqual(browser.calls.update, [[4, { active: true }]]);
});

test('an open tab on another chat reports the chat it was moved to', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/?profile=work#/other?profile=work' }] });
  const result = await openHermesWebapp({ settings: { ...local, activeProfile: 'work' }, ...browser, sessionId: 'chat-1' });
  assert.deepEqual(result, { status: 'focused', tabId: 4, address: 'http://127.0.0.1:9120', chat: 'moved' });
  assert.deepEqual(browser.calls.update, [[4, { active: true }], [4, { url: 'http://127.0.0.1:9120/?profile=work#/chat-1?profile=work' }]]);
});

test('an open tab still on the sign-in hand-off page moves to the chat once Hermes Web loads', async () => {
  const browser = fakeBrowser({ tabs: [{ id: 4, url: 'http://127.0.0.1:9120/webapp/launch#ticket=used' }] });
  const result = await openHermesWebapp({ settings: local, ...browser, sessionId: 'chat-1' });
  assert.equal(result.status, 'focused');
  assert.equal(result.chat, 'following');
  assert.deepEqual(browser.calls.update, [[4, { active: true }]]);
  [...browser.listeners.updated][0](4, { status: 'complete' }, { url: 'http://127.0.0.1:9120/' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(browser.calls.update.at(-1), [4, { url: 'http://127.0.0.1:9120/#/chat-1' }]);
});

test('a tab that finishes loading on another site is never moved', async () => {
  const browser = fakeBrowser();
  const target = resolveWebappTarget(local);
  const moved = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1', { timeoutMs: 30 });
  const [listener] = browser.listeners.updated;
  listener(7, { status: 'complete' }, { url: 'https://elsewhere.example.com/' });
  listener(7, { status: 'complete' }, { url: 'http://127.0.0.1:9121/' });
  assert.equal(await moved, false);
  assert.deepEqual(browser.calls.update, []);
});

test('after the wait runs out no listener is left on the browser', async () => {
  const browser = fakeBrowser();
  const target = resolveWebappTarget(local);
  const moved = followTabToSession(browser.tabsApi, 7, target, 'http://127.0.0.1:9120/#/chat-1', { timeoutMs: 5 });
  assert.equal(browser.listeners.updated.size, 1);
  assert.equal(browser.listeners.removed.size, 1);
  assert.equal(await moved, false);
  assert.equal(browser.listeners.updated.size, 0);
  assert.equal(browser.listeners.removed.size, 0);
});

test('a held sign-in opens a signed-in tab that moves to the chat under its profile', async () => {
  const browser = fakeBrowser();
  const credentials = {
    enabled: async () => true,
    held: async () => true,
    capture: async () => ({ ok: false, reason: 'none' }),
    mintWindowTicket: async () => ({ ok: true, ticket: 'one-use' }),
    launchUrl: (target, ticket, { profile }) => `${target.baseUrl}/webapp/launch#ticket=${ticket}&query=profile%3D${profile}`,
  };
  const result = await openHermesWebapp({ settings: { ...local, activeProfile: 'work' }, ...browser, credentials, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.equal(result.signedIn, true);
  assert.deepEqual(browser.calls.create, [{ url: 'http://127.0.0.1:9120/webapp/launch#ticket=one-use&query=profile%3Dwork', active: true }]);
  [...browser.listeners.updated][0](99, { status: 'complete' }, { url: 'http://127.0.0.1:9120/?profile=work' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(browser.calls.update, [[99, { url: 'http://127.0.0.1:9120/?profile=work#/chat-1?profile=work' }]]);
});

test('a gateway launch under a profile opens the chat under that profile', async () => {
  const browser = fakeBrowser();
  const tickets = {
    windowTicket: async ({ profile }) => ({ ok: true, origin: 'http://127.0.0.1:9120', webappUrl: 'http://127.0.0.1:9120/', ticket: `for-${profile}` }),
    launchUrl: (webappUrl, ticket) => `${webappUrl}webapp/launch#ticket=${ticket}`,
  };
  const result = await openHermesWebapp({ settings: { ...local, activeProfile: 'work' }, ...browser, tickets, sessionId: 'chat-1' });
  assert.equal(result.via, 'gateway');
  [...browser.listeners.updated][0](99, { status: 'complete' }, { url: 'http://127.0.0.1:9120/?profile=work' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(browser.calls.update, [[99, { url: 'http://127.0.0.1:9120/?profile=work#/chat-1?profile=work' }]]);
});

test('a Webapp address set in Settings opens the chat there, under its path', async () => {
  const browser = fakeBrowser();
  const result = await openHermesWebapp({ settings: { ...local, hermesWebAddress: 'http://127.0.0.1:9300/hermes' }, ...browser, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.deepEqual(browser.calls.create, [{ url: 'http://127.0.0.1:9300/hermes/#/chat-1', active: true }]);
});

test('a set address is kept even when the gateway names another Webapp, and the chat opens on it', async () => {
  const browser = fakeBrowser();
  const tickets = {
    windowTicket: async () => ({ ok: true, origin: 'http://127.0.0.1:9150', webappUrl: 'http://127.0.0.1:9150/', ticket: 'one-use' }),
    launchUrl: (webappUrl, ticket) => `${webappUrl}webapp/launch#ticket=${ticket}`,
  };
  const result = await openHermesWebapp({ settings: { ...local, hermesWebAddress: 'http://127.0.0.1:9120' }, ...browser, tickets, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.deepEqual(browser.calls.create, [{ url: 'http://127.0.0.1:9120/#/chat-1', active: true }]);
});

test('a remote Webapp behind its account sign-in opens straight on the chat', async () => {
  const browser = fakeBrowser();
  const tickets = { windowTicket: async () => { throw new Error('not used for a remote Webapp'); }, launchUrl: () => '' };
  const settings = { connectionMode: 'remote', gatewayUrl: 'https://hermes.example.com', hermesWebAddress: 'https://web.example.com', activeProfile: 'work' };
  const result = await openHermesWebapp({ settings, ...browser, tickets, sessionId: 'chat-1' });
  assert.equal(result.status, 'opened');
  assert.equal(result.hint, 'account');
  assert.deepEqual(browser.calls.create, [{ url: 'https://web.example.com/?profile=work#/chat-1?profile=work', active: true }]);
  assert.equal(browser.listeners.updated.size, 0, 'nothing pulls the tab away from the account sign-in');
});
