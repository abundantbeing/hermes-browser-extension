import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKGROUND_BROWSER_CONSENT, BACKGROUND_BROWSER_GRANT_OWNER, backgroundBrowserConsentIdentity,
  createBackgroundTaskBrowser,
} from '../extension/lib/background-task-browser.mjs';

const SESSION_ENDED = 'browser.controller.session_ended';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function harness(initial = () => ({})) {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const saved = { hermesBrowserSettings: settings, [BACKGROUND_BROWSER_CONSENT]: consent, ...initial(consent) };
  const tabsById = new Map();
  let nextTab = 40;
  const created = [];
  const released = [];
  const replies = new Map();
  let receive;
  const browserApi = {
    storage: { local: {
      get: async () => ({ ...saved }),
      set: async (values) => { Object.assign(saved, values); },
      remove: async (keys) => { for (const key of [].concat(keys)) delete saved[key]; },
    } },
    alarms: { create() {}, clear() {} },
    windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }), get: async () => ({ id: 1, type: 'normal' }) },
    tabs: {
      async create() {
        const tab = { id: nextTab += 1, windowId: 1, status: 'complete', url: 'about:blank' };
        tabsById.set(tab.id, tab);
        created.push(tab.id);
        return tab;
      },
      group: async () => 7,
      query: async () => [],
      async update(id, change) {
        const tab = tabsById.get(id);
        if (change.url) tab.url = change.url;
        return tab;
      },
      async get(id) {
        if (!tabsById.has(id)) throw new Error('no tab');
        return tabsById.get(id);
      },
      remove: async (id) => { tabsById.delete(id); },
    },
    tabGroups: { update: async () => {} },
  };
  const controller = createBackgroundTaskBrowser({
    browserApi,
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { send({ params }) { replies.get(params.command_id)?.resolve(params); }, close() {} };
      },
    },
    runtime: {
      execute: async () => ({ ok: true, result: { status: 'done' } }),
      releaseTab: async (id) => { released.push(id); },
    },
  });
  await controller.sync();
  let sequence = 0;
  function command(session, action, args = {}) {
    const id = `command-${sequence += 1}`;
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: session, action, arguments: args,
    } });
    return reply.promise;
  }
  return { controller, saved, consent, created, released, command, frame: (value) => receive(value) };
}

test('the background tab grant belongs to the first chat that uses it; another chat is refused', async () => {
  const { saved, consent, created, command } = await harness();

  const first = await command('chat-a', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(first.ok, true);
  assert.deepEqual(saved[BACKGROUND_BROWSER_GRANT_OWNER], { grant: consent, session: 'chat-a' });

  const other = await command('chat-b', 'browser_tab_create', { url: 'https://example.test/other' });
  assert.equal(other.ok, false);
  assert.equal(other.error.code, 'grant_other_chat');
  assert.equal(created.length, 1, 'the refused chat must not open a tab');

  const listing = await command('chat-b', 'browser_tabs');
  assert.equal(listing.error.code, 'grant_other_chat');

  const again = await command('chat-a', 'browser_snapshot', { tab_id: first.result.tab.id });
  assert.equal(again.ok, true);
});

test('ending the chat that holds the grant revokes it and releases its tabs', async () => {
  const { controller, saved, released, command, frame } = await harness();
  const opened = await command('chat-a', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(opened.ok, true);

  // Another chat ending is not the grant holder ending.
  await frame({ method: SESSION_ENDED, params: { background_session: 'chat-b' } });
  assert.ok(saved[BACKGROUND_BROWSER_CONSENT]);

  await frame({ method: SESSION_ENDED, params: { background_session: 'chat-a' } });
  assert.equal(saved[BACKGROUND_BROWSER_CONSENT], undefined, 'the grant is turned off');
  assert.equal(saved[BACKGROUND_BROWSER_GRANT_OWNER], undefined);
  assert.deepEqual(released, [opened.result.tab.id]);
  // The ended chat's leases are gone, so nothing more reaches its tab.
  const after = await command('chat-a', 'browser_snapshot', { tab_id: opened.result.tab.id });
  assert.equal(after.ok, false);
  void controller;
});

test('an owner saved for an earlier grant does not bind the new grant', async () => {
  const { saved, command } = await harness(() => ({
    [BACKGROUND_BROWSER_GRANT_OWNER]: { grant: 'an-older-grant', session: 'chat-a' },
  }));
  const reply = await command('chat-b', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(reply.ok, true);
  assert.equal(saved[BACKGROUND_BROWSER_GRANT_OWNER].session, 'chat-b');
});

test('the owner of the current grant survives a service worker restart', async () => {
  const { saved, command } = await harness((consent) => ({
    [BACKGROUND_BROWSER_GRANT_OWNER]: { grant: consent, session: 'chat-a' },
  }));
  const reply = await command('chat-b', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(reply.error.code, 'grant_other_chat');
  assert.equal(saved[BACKGROUND_BROWSER_GRANT_OWNER].session, 'chat-a');
});
