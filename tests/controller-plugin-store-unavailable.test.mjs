import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { createControllerConnector } from '../extension/lib/controller-connector.mjs';
import { browserControlView } from '../extension/lib/browser-control-ui.mjs';
import { CONTROLLER_PLUGIN_STORE_PREFIX } from '../extension/lib/controller-protocol.mjs';

const CORE_REGISTER = 'http://127.0.0.1:8642/v1/browser-control/register';
const PLUGIN_REGISTER = 'http://127.0.0.1:8642/api/plugins/hermes-browser-extension/control/register';

const IDENTITY = Object.freeze({
  controllerId: 'controller-fixture',
  browserProfileId: 'browser-profile-fixture',
  hermesSessionId: 'stored-session-fixture',
  capabilities: ['browser_click', 'browser_snapshot'],
  product: { id: 'chromium', engine: 'chromium', label: 'Chromium browser' },
});
const SETTINGS = Object.freeze({
  connectionTransport: 'local-api',
  gatewayUrl: 'http://127.0.0.1:8642',
  apiKey: 'fixture-key',
});

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, async json() { return structuredClone(body); } };
}

function connectAgainst(routes) {
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(url);
    return routes[url] || jsonResponse(404, { error: { message: 'Not found' } });
  };
  const connector = createControllerConnector({ fetchImpl, WebSocketImpl: class {} });
  const attempt = connector.connect({ settings: { ...SETTINGS }, identity: IDENTITY, onFrame: () => undefined, onClose: () => undefined });
  return { attempt, requests };
}

const STORE_REFUSAL = jsonResponse(503, { error: { code: 'session_db_unavailable', message: 'Session database unavailable.' } });

test('a plugin that cannot open the session store is named as a possible older copy, not a network fault', async () => {
  const { attempt, requests } = connectAgainst({ [PLUGIN_REGISTER]: STORE_REFUSAL });
  const error = await attempt.then(() => null, (failure) => failure);
  assert.ok(error, 'registration fails');
  assert.deepEqual(requests, [CORE_REGISTER, PLUGIN_REGISTER]);
  assert.ok(error.message.startsWith(CONTROLLER_PLUGIN_STORE_PREFIX), error.message);
  assert.match(error.message, /0\.4\.1/);
  assert.match(error.message, /hermes plugins list/);
});

test('the same 503 on Hermes core keeps the gateway message', async () => {
  const { attempt } = connectAgainst({ [CORE_REGISTER]: STORE_REFUSAL });
  const error = await attempt.then(() => null, (failure) => failure);
  assert.equal(error.message, 'Session database unavailable.');
});

test('the Control card shows the plugin store refusal as a translated detail that asks for attention', async () => {
  const { attempt } = connectAgainst({ [PLUGIN_REGISTER]: STORE_REFUSAL });
  const error = await attempt.then(() => null, (failure) => failure);
  const view = browserControlView({
    settings: { browserControlEnabled: true },
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: error.message } },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(view.state, 'reconnecting');
  assert.doesNotMatch(view.detail, /Could not reach the controller/);
  assert.match(view.detail, /session store/);
  assert.match(view.detail, /0\.4\.1/);
  assert.equal(view.attention, true);
  for (const locale of ['en', 'de', 'ja', 'ar', 'pt-BR', 'zh-TW']) {
    const source = readFileSync(new URL(`../extension/lib/locales/${locale}.mjs`, import.meta.url), 'utf8');
    assert.match(source, /"browser_control\.plugin_store_detail": "/, locale);
  }
  const english = readFileSync(new URL('../extension/lib/locales/en.mjs', import.meta.url), 'utf8');
  assert.ok(english.includes(JSON.stringify(view.detail)), 'the detail has a catalog entry');
});
