import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { cloudWebappLocator, readWebappMoveInPage, readWebappMoveViaTab } from '../extension/lib/dashboard-bridge.mjs';

function serialized() {
  const inPage = vm.runInNewContext(`(${readWebappMoveInPage.toString()})`, { URL, String, fetch: (...args) => globalThis.fetch(...args) });
  return async (...args) => structuredClone(await inPage(...args));
}

async function withFetch(reply, run) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init]);
    return reply(String(url));
  };
  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('the agent tab reads its own status first-party and takes the Hermes Web address once it serves', async () => {
  const { result, calls } = await withFetch(
    () => json({ version: '1.0.8', webapp_state: 'ready', webapp_url: 'https://web.agent.cloud.example' }),
    () => serialized()('https://agent.cloud.example/?x=1#frag'),
  );
  assert.deepEqual(result, { ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' });
  assert.equal(calls[0][0], 'https://agent.cloud.example/api/status');
  assert.equal(calls[0][1].credentials, 'include');
  assert.equal(calls[0][1].method, 'GET');
});

test('an address the status names before Hermes Web serves is not taken', async () => {
  for (const state of ['starting', 'down', 'not_available']) {
    const { result } = await withFetch(
      () => json({ webapp_state: state, webapp_url: 'https://web.agent.cloud.example' }),
      () => serialized()('https://agent.cloud.example'),
    );
    assert.deepEqual(result, { ok: true, state, webappUrl: '' }, state);
  }
  const { result } = await withFetch(() => json({ version: '1.0.8' }), () => serialized()('https://agent.cloud.example'));
  assert.deepEqual(result, { ok: true, state: '', webappUrl: '' });
});

test('a refused or failed status read says why', async () => {
  const refused = await withFetch(() => json({}, 401), () => serialized()('https://agent.cloud.example'));
  assert.deepEqual(refused.result, { ok: false, reason: 'status_http_401' });
  const failed = await withFetch(() => { throw new TypeError('offline'); }, () => serialized()('https://agent.cloud.example'));
  assert.equal(failed.result.ok, false);
  assert.equal(failed.result.reason, 'fetch_failed');
});

test('the status read runs in the remembered agent tab only', async () => {
  const injected = [];
  const scriptingApi = { executeScript: async (details) => { injected.push(details); return [{ result: { ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' } }]; } };
  const tab = { id: 7, url: 'https://agent.cloud.example/chat', status: 'complete' };
  const found = await readWebappMoveViaTab({ tabsApi: { get: async (id) => (id === 7 ? tab : undefined) }, scriptingApi, baseUrl: 'https://agent.cloud.example', tabId: 7 });
  assert.equal(found.webappUrl, 'https://web.agent.cloud.example');
  assert.deepEqual(injected[0].target, { tabId: 7 });
  assert.equal(injected[0].func, readWebappMoveInPage);
  const moved = await readWebappMoveViaTab({ tabsApi: { get: async () => ({ ...tab, url: 'https://other.example/' }) }, scriptingApi, baseUrl: 'https://agent.cloud.example', tabId: 7 });
  assert.deepEqual(moved, { ok: false, reason: 'no_dashboard_tab', origin: 'https://agent.cloud.example' });
  assert.equal(injected.length, 1);
});

test('only a Hermes Cloud connection gets a locator, and it answers an address only when Hermes Web serves', async () => {
  const scriptingApi = { executeScript: async () => [{ result: { ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' } }] };
  const tabsApi = { get: async () => ({ id: 7, url: 'https://agent.cloud.example/', status: 'complete' }) };
  for (const settings of [
    { connectionMode: 'local', gatewayUrl: 'http://127.0.0.1:8642' },
    { connectionMode: 'remote', gatewayUrl: 'https://hermes.example.com' },
    { connectionMode: 'cloud', gatewayUrl: '' },
  ]) {
    assert.equal(cloudWebappLocator({ settings, tabsApi, scriptingApi, tabId: 7 }), null, JSON.stringify(settings));
  }
  const locate = cloudWebappLocator({ settings: { connectionMode: 'cloud', gatewayUrl: 'https://agent.cloud.example' }, tabsApi, scriptingApi, tabId: 7 });
  assert.equal(await locate(), 'https://web.agent.cloud.example');
  const starting = cloudWebappLocator({
    settings: { connectionMode: 'cloud', gatewayUrl: 'https://agent.cloud.example' },
    tabsApi,
    scriptingApi: { executeScript: async () => [{ result: { ok: true, state: 'starting', webappUrl: '' } }] },
    tabId: 7,
  });
  assert.equal(await starting(), '');
});

test('a Hermes Cloud address saved with an upper-case scheme still gets a locator', async () => {
  const scriptingApi = { executeScript: async () => [{ result: { ok: true, state: 'ready', webappUrl: 'https://web.agent.cloud.example' } }] };
  const tabsApi = { get: async () => ({ id: 7, url: 'https://agent.cloud.example/', status: 'complete' }) };
  const locate = cloudWebappLocator({ settings: { connectionMode: 'cloud', gatewayUrl: 'HTTPS://agent.cloud.example' }, tabsApi, scriptingApi, tabId: 7 });
  assert.equal(typeof locate, 'function');
  assert.equal(await locate(), 'https://web.agent.cloud.example');
  assert.equal(cloudWebappLocator({ settings: { connectionMode: 'cloud', gatewayUrl: 'HTTP://localhost:8642' }, tabsApi, scriptingApi, tabId: 7 }), null);
});
