import assert from 'node:assert/strict';
import test from 'node:test';

import { createSettingsSaveHarness } from './helpers/settings-save-harness.mjs';

const CHAT = 'hermes-browser-extension-20261221101500-ab12cd';

async function panel({ settings, tabs = [], scripting = null, dashboardTab = null } = {}) {
  const h = await createSettingsSaveHarness({ settings: { sessionId: CHAT, ...settings } });
  const calls = { create: [], update: [], fetch: [], scripts: [], toasts: [] };
  const store = {};
  h.scope.browserApi = {
    tabs: {
      query: async () => tabs,
      get: async (id) => (dashboardTab && dashboardTab.id === id ? dashboardTab : undefined),
      create: async (info) => { calls.create.push(info); return { id: 50 }; },
      update: async (id, info) => { calls.update.push([id, info]); },
    },
    windows: { update: async () => {} },
    permissions: { request: async () => true },
    storage: {
      local: {
        get: async (key) => ({ [key]: store[key] }),
        set: async (patch) => { Object.assign(store, patch); },
      },
    },
    ...(scripting ? { scripting: { executeScript: async (details) => { calls.scripts.push(details); return [{ result: scripting(details) }]; } } } : {}),
  };
  h.scope.showOperationToast = (toast) => calls.toasts.push(toast);
  h.scope.webappDialog = null;
  h.scope.webappOpening = false;
  h.scope.availableSessions = [{ id: CHAT, title: 'Reading list' }];
  h.scope.messages = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }];
  const previous = { document: globalThis.document, fetch: globalThis.fetch };
  globalThis.document = h.document;
  globalThis.fetch = async (url) => { calls.fetch.push(String(url)); return { status: 200, type: 'basic' }; };
  const dialog = h.document.getElementById('webappDialog');
  return {
    h, calls, dialog,
    open: () => h.fn('openHermesWeb')(),
    visibleReasons: () => [...dialog.querySelectorAll('[data-webapp-reason]')].filter((node) => !node.hidden).map((node) => node.dataset.webappReason),
    close() {
      globalThis.document = previous.document;
      globalThis.fetch = previous.fetch;
      h.close();
    },
  };
}

const GATEWAYS = [
  {
    name: 'a local gateway',
    settings: { connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:8642' },
    url: `http://127.0.0.1:9120/#/${CHAT}`,
  },
  {
    name: 'a named profile on a local gateway',
    settings: { connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:8642', activeProfile: 'atlas' },
    url: `http://127.0.0.1:9120/?profile=atlas#/${CHAT}?profile=atlas`,
  },
  {
    name: 'a VPS over an SSH tunnel that also forwards 9120',
    settings: { connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:18642' },
    url: `http://127.0.0.1:9120/#/${CHAT}`,
  },
  {
    name: 'a VPS over an SSH tunnel on another local port',
    settings: { connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:18642', hermesWebAddress: 'http://127.0.0.1:19120' },
    url: `http://127.0.0.1:19120/#/${CHAT}`,
  },
  {
    name: 'an HTTPS reverse proxy that serves Hermes Web under a path',
    settings: { connectionMode: 'remote', gatewayUrl: 'https://hermes.example.com', hermesWebAddress: 'https://hermes.example.com/web', activeProfile: 'atlas' },
    url: `https://hermes.example.com/web/?profile=atlas#/${CHAT}?profile=atlas`,
  },
  {
    name: 'Tailscale with tailscale serve',
    settings: { connectionMode: 'remote', gatewayUrl: 'https://box.tail1234.ts.net', hermesWebAddress: 'https://box.tail1234.ts.net:9120' },
    url: `https://box.tail1234.ts.net:9120/#/${CHAT}`,
  },
  {
    name: 'Tailscale on the tailnet address',
    settings: { connectionMode: 'remote', gatewayUrl: 'http://100.101.102.103:8642', hermesWebAddress: 'http://100.101.102.103:9120' },
    url: `http://100.101.102.103:9120/#/${CHAT}`,
  },
];

for (const gateway of GATEWAYS) {
  test(`${gateway.name}: the button opens Hermes Web on the chat in the panel`, async () => {
    const p = await panel({ settings: gateway.settings });
    try {
      await p.open();
      assert.deepEqual(p.calls.create, [{ url: gateway.url, active: true }]);
      assert.equal(p.dialog.hidden, true);
    } finally {
      p.close();
    }
  });

  test(`${gateway.name}: an open Hermes Web tab is moved to the chat in the panel`, async () => {
    const home = new URL(gateway.url);
    home.hash = '/';
    const p = await panel({ settings: gateway.settings, tabs: [{ id: 8, windowId: 2, url: home.href, active: true }] });
    try {
      await p.open();
      assert.deepEqual(p.calls.update, [[8, { active: true }], [8, { url: gateway.url }]]);
      assert.deepEqual(p.calls.create, []);
    } finally {
      p.close();
    }
  });
}

const CLOUD = { connectionMode: 'cloud', gatewayUrl: 'https://agent.cloud.example' };
const CLOUD_TAB = { id: 7, url: 'https://agent.cloud.example/chat', status: 'complete' };

test('Hermes Cloud: the button asks the signed-in agent tab where its Hermes Web is and opens the chat there', async () => {
  const p = await panel({
    settings: CLOUD,
    dashboardTab: CLOUD_TAB,
    scripting: () => ({ ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' }),
  });
  try {
    await p.open();
    assert.equal(p.calls.scripts.length, 1);
    assert.deepEqual(p.calls.scripts[0].target, { tabId: 7 });
    assert.deepEqual(p.calls.scripts[0].args, ['https://agent.cloud.example']);
    assert.deepEqual(p.calls.create, [{ url: `https://web.agent.cloud.example/#/${CHAT}`, active: true }]);
    assert.equal(p.dialog.hidden, true);
  } finally {
    p.close();
  }
});

test('Hermes Cloud: a named profile keeps its profile in the chat link', async () => {
  const p = await panel({
    settings: { ...CLOUD, activeProfile: 'atlas' },
    dashboardTab: CLOUD_TAB,
    scripting: () => ({ ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' }),
  });
  try {
    await p.open();
    assert.deepEqual(p.calls.create, [{ url: `https://web.agent.cloud.example/?profile=atlas#/${CHAT}?profile=atlas`, active: true }]);
  } finally {
    p.close();
  }
});

test('Hermes Cloud: while its Hermes Web is not serving yet, the panel asks for the address as before', async () => {
  for (const state of ['starting', 'down', 'not_available', '']) {
    const p = await panel({ settings: CLOUD, dashboardTab: CLOUD_TAB, scripting: () => ({ ok: true, state, webappUrl: '' }) });
    try {
      await p.open();
      assert.deepEqual(p.calls.create, [], state);
      assert.deepEqual(p.visibleReasons(), ['needs-address'], state);
    } finally {
      p.close();
    }
  }
});

test('Hermes Cloud: a typed Hermes Web address wins and the agent tab is not asked', async () => {
  const p = await panel({
    settings: { ...CLOUD, hermesWebAddress: 'https://mine.example.com' },
    dashboardTab: CLOUD_TAB,
    scripting: () => ({ ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' }),
  });
  try {
    await p.open();
    assert.deepEqual(p.calls.scripts, []);
    assert.deepEqual(p.calls.create, [{ url: `https://mine.example.com/#/${CHAT}`, active: true }]);
  } finally {
    p.close();
  }
});

test('a remote gateway is never asked for its Hermes Web through a tab', async () => {
  const p = await panel({
    settings: { connectionMode: 'remote', gatewayUrl: 'https://hermes.example.com' },
    dashboardTab: { id: 7, url: 'https://hermes.example.com/', status: 'complete' },
    scripting: () => ({ ok: true, state: 'ready', webappUrl: 'https://elsewhere.example' }),
  });
  try {
    await p.open();
    assert.deepEqual(p.calls.scripts, []);
    assert.deepEqual(p.calls.create, []);
    assert.deepEqual(p.visibleReasons(), ['needs-address']);
  } finally {
    p.close();
  }
});

test('Hermes Cloud: an address the agent tab names off the Cloud site or over plain http is not opened', async () => {
  for (const webappUrl of ['http://web.agent.cloud.example', 'https://elsewhere.example', 'https://cloud.example.evil.test', 'http://127.0.0.1:9120']) {
    const p = await panel({ settings: CLOUD, dashboardTab: CLOUD_TAB, scripting: () => ({ ok: true, state: 'ready', webappUrl }) });
    try {
      await p.open();
      assert.equal(p.calls.scripts.length, 1, webappUrl);
      assert.deepEqual(p.calls.create, [], webappUrl);
      assert.deepEqual(p.calls.update, [], webappUrl);
      assert.deepEqual(p.visibleReasons(), ['needs-address'], webappUrl);
    } finally {
      p.close();
    }
  }
});

test('Hermes Cloud: a sibling address on the same Cloud site opens', async () => {
  const p = await panel({
    settings: { connectionMode: 'cloud', gatewayUrl: 'https://atlas.agents.cloud.example' },
    dashboardTab: { id: 7, url: 'https://atlas.agents.cloud.example/chat', status: 'complete' },
    scripting: () => ({ ok: true, state: 'ready', webappUrl: 'https://atlas--app.agents.cloud.example' }),
  });
  try {
    await p.open();
    assert.deepEqual(p.calls.create, [{ url: `https://atlas--app.agents.cloud.example/#/${CHAT}`, active: true }]);
  } finally {
    p.close();
  }
});
