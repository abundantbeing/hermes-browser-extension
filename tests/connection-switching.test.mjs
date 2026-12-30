import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addSavedConnection,
  findSavedConnectionDuplicate,
  hydrateSavedConnectionSecrets,
  packSavedConnectionStorage,
  rememberSavedConnection,
  SAVED_CONNECTION_SECRETS_STORAGE_KEY,
  savedConnectionSummary,
  selectSavedConnection,
  suggestedConnectionName,
} from '../extension/lib/saved-connections.mjs';
import { connectionFromDraft, newConnectionDraft } from '../extension/lib/add-connection.mjs';
import {
  findCloudAgentTab,
  findOpenCloudAgentTab,
  resolveCloudAgentTabForConnect,
} from '../extension/lib/cloud-agent-tab.mjs';
import { findDashboardTab } from '../extension/lib/dashboard-bridge.mjs';
import { createAccountStore, AccountSession } from '../extension/lib/hermes-account.mjs';
import { createRevisionGate } from '../extension/lib/context-scope-transition.mjs';
import { createSettingsSaveHarness } from './helpers/settings-save-harness.mjs';

const local = {
  connectionSchemaVersion: 1,
  connectionMode: 'local',
  connectionTransport: 'local-api',
  gatewayMode: 'local-api',
  gatewayUrl: 'http://127.0.0.1:8642',
  apiKey: 'local-test-token',
  tokenSource: 'pairing',
};

const cloudA = 'https://zomi.agents.nousresearch.com';
const cloudB = 'https://atlas.agents.nousresearch.com';

test('a Cloud connection made from the Add draft keeps the agent origin it was added for', () => {
  const draft = newConnectionDraft({ type: 'cloud', cloudOrigin: cloudA });
  const connection = connectionFromDraft(draft);
  assert.equal(connection.gatewayUrl, cloudA);
  assert.equal(connection.trustedDashboardOrigin, '');
  assert.equal(connection.trustedDashboardTabId, null);
});

test('a Cloud card shows which Cloud agent it is', () => {
  const labels = { local: 'Local gateway', cloud: 'Hermes Cloud', remote: 'Remote gateway' };
  assert.equal(
    savedConnectionSummary({ connectionMode: 'cloud', gatewayUrl: cloudA }, labels),
    'Hermes Cloud · zomi.agents.nousresearch.com',
  );
  assert.equal(savedConnectionSummary({ connectionMode: 'cloud' }, labels), 'Hermes Cloud');
});

test('new connections get a name from their host or agent, never Connection 2', () => {
  assert.equal(suggestedConnectionName({ connectionMode: 'cloud', gatewayUrl: cloudA }), 'zomi');
  assert.equal(suggestedConnectionName({ connectionMode: 'remote', gatewayUrl: 'https://box.example.test:9443/' }), 'box.example.test');
  assert.equal(suggestedConnectionName({ connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:8642' }), '');
  assert.equal(suggestedConnectionName({ connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:18642' }), '127.0.0.1:18642');
});

test('the same Hermes saved twice is found before it is added again', () => {
  const withCloud = addSavedConnection(rememberSavedConnection(local), 'Zomi', 'zomi', connectionFromDraft(newConnectionDraft({ type: 'cloud', cloudOrigin: cloudA })));
  assert.equal(findSavedConnectionDuplicate(withCloud, connectionFromDraft(newConnectionDraft({ type: 'cloud', cloudOrigin: cloudA })))?.id, 'zomi');
  assert.equal(findSavedConnectionDuplicate(withCloud, connectionFromDraft(newConnectionDraft({ type: 'cloud', cloudOrigin: cloudB }))), null);
  assert.equal(findSavedConnectionDuplicate(withCloud, { ...local })?.id, 'default');
});

test('local, remote, Cloud A, Cloud B and local switch in any order without mixing origins, tabs or keys', () => {
  let state = rememberSavedConnection({ ...local, trustedDashboardOrigin: 'http://127.0.0.1:9119', trustedDashboardTabId: 5 });
  state = addSavedConnection(state, 'Box', 'box', {
    connectionSchemaVersion: 1, connectionMode: 'remote', connectionTransport: 'remote-api',
    gatewayMode: 'remote-api', gatewayUrl: 'https://box.example.test', apiKey: 'box-key', tokenSource: 'manual',
  });
  state = addSavedConnection(state, 'Zomi', 'zomi', {
    ...connectionFromDraft(newConnectionDraft({ type: 'cloud', cloudOrigin: cloudA })),
    trustedDashboardOrigin: cloudA,
    trustedDashboardTabId: 11,
  });
  state = addSavedConnection(state, 'Atlas', 'atlas', {
    ...connectionFromDraft(newConnectionDraft({ type: 'cloud', cloudOrigin: cloudB })),
    trustedDashboardOrigin: cloudB,
    trustedDashboardTabId: 12,
  });
  const atlas = selectSavedConnection(state, 'atlas');
  assert.equal(atlas.connectionMode, 'cloud');
  assert.equal(atlas.gatewayUrl, cloudB);
  assert.equal(atlas.trustedDashboardOrigin, cloudB);
  assert.equal(atlas.trustedDashboardTabId, 12);
  const box = selectSavedConnection(atlas, 'box');
  assert.equal(box.connectionMode, 'remote');
  assert.equal(box.gatewayUrl, 'https://box.example.test');
  assert.equal(box.apiKey, 'box-key');
  assert.equal(box.trustedDashboardOrigin, '');
  assert.equal(box.trustedDashboardTabId, null);
  const zomi = selectSavedConnection(box, 'zomi');
  assert.equal(zomi.gatewayUrl, cloudA);
  assert.equal(zomi.trustedDashboardOrigin, cloudA);
  assert.equal(zomi.trustedDashboardTabId, 11);
  const home = selectSavedConnection(zomi, 'default');
  assert.equal(home.connectionMode, 'local');
  assert.equal(home.gatewayUrl, local.gatewayUrl);
  assert.equal(home.apiKey, local.apiKey);
  assert.equal(home.trustedDashboardOrigin, 'http://127.0.0.1:9119');
  assert.equal(home.trustedDashboardTabId, 5);
  assert.equal(selectSavedConnection(home, 'box').apiKey, 'box-key');
  assert.equal(selectSavedConnection(home, 'zomi').trustedDashboardOrigin, cloudA);
  assert.equal(selectSavedConnection(home, 'atlas').trustedDashboardOrigin, cloudB);
});

test('packing and hydrating a Cloud connection keeps the local connection key and origin intact', async () => {
  const state = addSavedConnection(
    rememberSavedConnection(local),
    'Zomi',
    'zomi',
    { ...connectionFromDraft(newConnectionDraft({ type: 'cloud', cloudOrigin: cloudA })), trustedDashboardOrigin: cloudA },
  );
  const packed = await packSavedConnectionStorage(state);
  const hydrated = await hydrateSavedConnectionSecrets(packed.hermesBrowserSettings, packed[SAVED_CONNECTION_SECRETS_STORAGE_KEY]);
  const home = hydrated.savedConnections.find((entry) => entry.id === 'default');
  assert.equal(home.connection.apiKey, local.apiKey);
  assert.equal(home.connection.gatewayUrl, local.gatewayUrl);
  const zomi = hydrated.savedConnections.find((entry) => entry.id === 'zomi');
  assert.equal(zomi.connection.gatewayUrl, cloudA);
  assert.equal(zomi.connection.trustedDashboardOrigin, cloudA);
});

test('a saved Cloud entry finds its own agent tab by origin even when another agent tab is active', async () => {
  const tab = (id, host, active = false, status = 'complete') => ({ id, active, status, url: `https://${host}.agents.nousresearch.com/` });
  const tabsApi = { query: async () => [tab(4, 'zomi'), tab(5, 'atlas', true)] };
  assert.equal((await findCloudAgentTab({ tabsApi, origin: cloudA })).tabId, 4);
  const loadingTabsApi = { query: async () => [tab(4, 'zomi', false, 'loading')] };
  assert.equal((await findOpenCloudAgentTab({ tabsApi: loadingTabsApi, origin: cloudA })).origin, cloudA);
  const resolved = await resolveCloudAgentTabForConnect({
    tabsApi,
    settings: { connectionMode: 'cloud', gatewayUrl: cloudA, trustedDashboardOrigin: cloudA, trustedDashboardTabId: 99 },
  });
  assert.equal(resolved.tab.tabId, 4);
});

test('a saved Cloud entry waits for its own loading agent tab and opens its own origin when none is open', async () => {
  const tab = (id, host, active = false, status = 'complete') => ({ id, active, status, url: `https://${host}.agents.nousresearch.com/` });
  const loading = await resolveCloudAgentTabForConnect({
    tabsApi: { query: async () => [tab(2, 'zomi', false, 'loading')] },
    settings: { connectionMode: 'cloud', gatewayUrl: cloudA, trustedDashboardOrigin: cloudA },
  });
  assert.equal(loading.tab, null);
  assert.equal(loading.pending.tabId, 2);
  assert.equal(loading.savedOrigin, cloudA);
  const none = await resolveCloudAgentTabForConnect({
    tabsApi: { query: async () => [tab(5, 'atlas', true)] },
    settings: { connectionMode: 'cloud', gatewayUrl: cloudA, trustedDashboardOrigin: cloudA },
  });
  assert.equal(none.tab, null);
  assert.equal(none.pending, null);
  assert.equal(none.savedOrigin, cloudA, 'another agent tab is never chosen for a saved Cloud entry');
});

test('a remembered dashboard tab that is gone falls back to an open tab of the same exact origin only', async () => {
  const tabsApi = {
    get: async () => { throw new Error('gone'); },
    query: async () => [
      { id: 8, url: 'https://host.ts.net/dashboard', status: 'complete', discarded: false },
      { id: 9, url: 'https://other.example/dashboard', status: 'complete', discarded: false },
    ],
  };
  const found = await findDashboardTab(tabsApi, 'https://host.ts.net', 7);
  assert.equal(found?.id, 8);
  const wrongOnly = await findDashboardTab({
    get: async () => { throw new Error('gone'); },
    query: async () => [{ id: 9, url: 'https://other.example/dashboard', status: 'complete', discarded: false }],
  }, 'https://host.ts.net', 7);
  assert.equal(wrongOnly, null);
});

test('changing one connection identity clears only that connection sign-in, not the other saved connections', async () => {
  const data = {};
  const storageArea = {
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(values) { Object.assign(data, structuredClone(values)); },
    async remove(key) { delete data[key]; },
  };
  const store = createAccountStore({ storageArea });
  const localKey = 'local-api|http://127.0.0.1:8642';
  const cloudKey = `remote-dashboard|${cloudA}`;
  await store.save(new AccountSession({ origin: 'http://127.0.0.1:9120', connectionKey: localKey, accessToken: 'a1', refreshToken: 'r1', expiresAt: 9_999_999_999, provider: 'nous', userId: 'same-user' }));
  await store.save(new AccountSession({ origin: cloudA, connectionKey: cloudKey, accessToken: 'a2', refreshToken: 'r2', expiresAt: 9_999_999_999, provider: 'nous', userId: 'same-user' }));
  const dropped = await store.clearConnection(localKey);
  assert.deepEqual(dropped, ['http://127.0.0.1:9120']);
  assert.ok(await store.get(cloudA));
  assert.equal(await store.get('http://127.0.0.1:9120'), null);
});

test('adding a second connection with a blank name names it from the host and refuses a duplicate', async () => {
  const h = await createSettingsSaveHarness({ settings: rememberSavedConnection(local) });
  try {
    Object.assign(h.scope, {
      savedConnectionBusy: false, sending: false, savedConnectionReloading: false,
      scopeRevision: createRevisionGate(), restoringComposerDraft: false, composerDraftSaveTimer: 0, attachments: [],
      renderSavedConnections: () => {}, showOperationToast: () => {}, stopConnectionProbeLoop: () => {},
      persistCurrentComposerDraft: () => {},
      window: { location: { reload: () => {} } },
    });
    const connection = {
      connectionSchemaVersion: 1, connectionMode: 'remote', connectionTransport: 'remote-api',
      gatewayMode: 'remote-api', gatewayUrl: 'https://box.example.test', apiKey: 'k', tokenSource: 'manual',
    };
    assert.equal(await h.fn('updateSavedConnection')('add', { name: '', connection }), true);
    const stored = h.store.hermesBrowserSettings;
    const added = stored.savedConnections.find((entry) => entry.id === stored.activeSavedConnectionId);
    assert.equal(added.name, 'box.example.test');
    const before = JSON.stringify(stored.savedConnections);
    assert.equal(await h.fn('updateSavedConnection')('add', { name: 'Again', connection: { ...connection } }), false);
    assert.equal(JSON.stringify(h.store.hermesBrowserSettings.savedConnections), before);
  } finally { h.close(); }
});

test('Cloud connect trusts only an already trusted exact origin or an explicit confirmation', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function connectTicketTransport(');
  const end = source.indexOf('\n// Connect to Hermes must use the gateway URL', start);
  const body = source.slice(start, end);
  assert.match(body, /resolveCloudAgentTabForConnect\(\{ tabsApi: browserApi\.tabs, settings: targetSettings \}\)/);
  assert.match(body, /if \(!isTrustedDashboardOrigin\(selected\.origin, settings\.trustedDashboardOrigin\)\)/);
  assert.doesNotMatch(body, /reusingTrustedTab/);
  assert.match(body, /watchCloudAgentTabReady\(\{/);
  assert.match(body, /connect\.cloud_opened/);
});
