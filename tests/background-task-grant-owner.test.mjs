import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

async function harness(initial = () => ({}), { failConsentRemoval = () => false } = {}) {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const saved = { hermesBrowserSettings: settings, [BACKGROUND_BROWSER_CONSENT]: consent, ...initial(consent) };
  const tabsById = new Map();
  let nextTab = 40;
  const created = [];
  const released = [];
  let hold = null;
  const replies = new Map();
  let receive;
  const session = {};
  const browserApi = {
    storage: {
      local: {
        get: async () => ({ ...saved }),
        set: async (values) => { Object.assign(saved, values); },
        remove: async (keys) => {
          const list = [].concat(keys);
          if (list.includes(BACKGROUND_BROWSER_CONSENT) && failConsentRemoval()) throw new Error('storage write failed');
          for (const key of list) delete saved[key];
        },
      },
      session: {
        get: async (key) => (Object.hasOwn(session, key) ? { [key]: session[key] } : {}),
        set: async (values) => { Object.assign(session, values); },
        remove: async (key) => { delete session[key]; },
      },
    },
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
  function start() {
    return createBackgroundTaskBrowser({
      browserApi,
      connector: {
        async connect({ onFrame }) {
          receive = onFrame;
          connects += 1;
          return { send({ params }) { replies.get(params.command_id)?.resolve(params); }, close() {} };
        },
      },
      runtime: {
        execute: async () => ({ ok: true, result: { status: 'done' } }),
        releaseTab: async (id) => { released.push(id); if (hold) await hold; },
      },
    });
  }
  let connects = 0;
  let controller = start();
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
  async function restart() {
    controller = start();
    await controller.sync();
    return controller;
  }
  return {
    get controller() { return controller; },
    saved, consent, created, released, command, restart,
    get connects() { return connects; },
    holdRelease: (promise) => { hold = promise; },
    frame: (value) => receive(value),
  };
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

  await frame({ method: SESSION_ENDED, params: { background_session: 'chat-b' } });
  assert.ok(saved[BACKGROUND_BROWSER_CONSENT]);

  await frame({ method: SESSION_ENDED, params: { background_session: 'chat-a' } });
  assert.equal(saved[BACKGROUND_BROWSER_CONSENT], undefined, 'the grant is turned off');
  assert.equal(saved[BACKGROUND_BROWSER_GRANT_OWNER], undefined);
  assert.deepEqual(released, [opened.result.tab.id]);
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

test('a failed owner save refuses the chat, and a retry that saves lets it through', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const saved = { hermesBrowserSettings: settings, [BACKGROUND_BROWSER_CONSENT]: consent };
  let failSaves = true;
  const tabsById = new Map();
  let nextTab = 40;
  const created = [];
  const replies = new Map();
  let receive;
  const browserApi = {
    storage: { local: {
      get: async () => ({ ...saved }),
      set: async (values) => {
        if (failSaves && Object.hasOwn(values, BACKGROUND_BROWSER_GRANT_OWNER)) throw new Error('quota');
        Object.assign(saved, values);
      },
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
      update: async (id) => tabsById.get(id),
      get: async (id) => tabsById.get(id),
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
    runtime: { execute: async () => ({ ok: true, result: {} }), releaseTab: async () => {} },
  });
  await controller.sync();
  let sequence = 0;
  function command(session) {
    const id = `c-${sequence += 1}`;
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: session, action: 'browser_tab_create', arguments: { url: 'https://example.test/' },
    } });
    return reply.promise;
  }

  const failed = await command('chat-a');
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'grant_not_saved');
  assert.equal(created.length, 0, 'no tab opens before the owner is saved');
  assert.equal(saved[BACKGROUND_BROWSER_GRANT_OWNER], undefined);

  const other = await command('chat-b');
  assert.equal(other.error.code, 'grant_other_chat');

  failSaves = false;
  const retried = await command('chat-a');
  assert.equal(retried.ok, true);
  assert.deepEqual(saved[BACKGROUND_BROWSER_GRANT_OWNER], { grant: consent, session: 'chat-a' });
});

test('a command from the ended chat that arrives while its tabs are released is refused', async () => {
  const h = await harness();
  const { created, command, frame, released } = h;
  const opened = await command('chat-a', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(opened.ok, true);

  const gate = deferred();
  h.holdRelease(gate.promise);
  const ending = frame({ method: SESSION_ENDED, params: { background_session: 'chat-a' } });
  while (!released.length) await new Promise((resolve) => setTimeout(resolve, 1));
  const late = command('chat-a', 'browser_tab_create', { url: 'https://example.test/late' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  gate.resolve();
  await ending;
  const reply = await late;
  assert.equal(reply.ok, false);
  assert.equal(created.length, 1, 'the ended chat must not open another tab');
});

test('a chat-end cleanup never removes a grant turned on again while its tabs are released', async () => {
  const h = await harness();
  const opened = await h.command('chat-a', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(opened.ok, true);

  const gate = deferred();
  h.holdRelease(gate.promise);
  const ending = h.frame({ method: SESSION_ENDED, params: { background_session: 'chat-a' } });
  while (!h.released.length) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(h.saved[BACKGROUND_BROWSER_CONSENT], undefined, 'the ended grant is off before its tabs are released');

  h.saved[BACKGROUND_BROWSER_CONSENT] = h.consent;
  await h.controller.settingsChanged({ [BACKGROUND_BROWSER_CONSENT]: { oldValue: undefined, newValue: h.consent } });
  h.holdRelease(null);
  const next = await h.command('chat-b', 'browser_tab_create', { url: 'https://example.test/b' });
  assert.equal(next.ok, true, JSON.stringify(next));

  gate.resolve();
  await ending;
  assert.equal(h.saved[BACKGROUND_BROWSER_CONSENT], h.consent, 'the new grant stays on');
  assert.deepEqual(h.saved[BACKGROUND_BROWSER_GRANT_OWNER], { grant: h.consent, session: 'chat-b' });
});

test('turning Background task tabs off and on clears the old owner even when both reads see it on', async () => {
  const { controller, saved, consent, command } = await harness();
  const first = await command('chat-a', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(first.ok, true);

  delete saved[BACKGROUND_BROWSER_CONSENT];
  delete saved[BACKGROUND_BROWSER_GRANT_OWNER];
  const off = controller.settingsChanged({
    [BACKGROUND_BROWSER_CONSENT]: { oldValue: consent, newValue: undefined },
    [BACKGROUND_BROWSER_GRANT_OWNER]: { oldValue: { grant: consent, session: 'chat-a' }, newValue: undefined },
  });
  saved[BACKGROUND_BROWSER_CONSENT] = consent;
  const on = controller.settingsChanged({ [BACKGROUND_BROWSER_CONSENT]: { oldValue: undefined, newValue: consent } });
  await Promise.all([off, on]);

  const next = await command('chat-b', 'browser_tab_create', { url: 'https://example.test/b' });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(saved[BACKGROUND_BROWSER_GRANT_OWNER].session, 'chat-b');
});

test('a chat-end revocation that cannot be saved stays in force across a reconcile and a worker restart', async () => {
  let failing = true;
  const h = await harness(() => ({}), { failConsentRemoval: () => failing });
  const opened = await h.command('chat-a', 'browser_tab_create', { url: 'https://example.test/' });
  assert.equal(opened.ok, true);

  await h.frame({ method: SESSION_ENDED, params: { background_session: 'chat-a' } });
  assert.ok(h.saved[BACKGROUND_BROWSER_CONSENT], 'the failed write left the consent saved');
  assert.equal(h.saved[BACKGROUND_BROWSER_GRANT_OWNER].session, 'chat-a');

  const connected = h.connects;
  await h.controller.sync();
  await h.restart();
  assert.equal(h.connects, connected, 'neither a reconcile nor a restart reconnects the revoked grant');
  assert.equal(h.created.length, 1);

  failing = false;
  await h.controller.sync();
  assert.equal(h.saved[BACKGROUND_BROWSER_CONSENT], undefined, 'the retry turns the grant off');
  assert.equal(h.saved[BACKGROUND_BROWSER_GRANT_OWNER], undefined);
});

test('turning Background task tabs off removes the consent and its owner in one write', () => {
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const handler = panel.slice(panel.indexOf('function initBackgroundTaskBrowserSetting()'));
  const change = handler.slice(handler.indexOf("input.addEventListener('change'"), handler.indexOf('browserApi.storage.onChanged'));
  assert.match(change, /storage\.remove\(\[BACKGROUND_BROWSER_CONSENT, BACKGROUND_BROWSER_GRANT_OWNER\]\)/);
  assert.doesNotMatch(change, /storage\.remove\(BACKGROUND_BROWSER_CONSENT\)/);
});
