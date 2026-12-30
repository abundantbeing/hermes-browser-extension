import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractProfileFromPath,
  hasProfileApiKey,
  normalizeProfileApiKeys,
  resolveProfileApiKey,
  resolveRequestApiKey,
  setProfileApiKey,
} from '../extension/lib/profile-credentials.mjs';
import { createHermesClient } from '../extension/lib/hermes-client.mjs';
import {
  hydrateSavedConnectionSecrets,
  packSavedConnectionStorage,
  selectSavedConnection,
} from '../extension/lib/saved-connections.mjs';
import { DEFAULT_SETTINGS } from '../extension/lib/common.mjs';

test('normalizeProfileApiKeys trims values, drops blanks, and blocks prototype keys', () => {
  const input = JSON.parse('{"alpha":"  key-alpha  ","beta":"","__proto__":"evil","constructor":"evil","prototype":"evil"}');
  const normalized = normalizeProfileApiKeys(input);
  assert.deepEqual(normalized, { alpha: 'key-alpha' });
  assert.equal(Object.prototype.hasOwnProperty.call(normalized, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized, 'prototype'), false);
});

test('extractProfileFromPath parses /p/<profile>/... paths and ignores unscoped paths', () => {
  assert.equal(extractProfileFromPath('/p/researcher/v1/toolsets'), 'researcher');
  assert.equal(extractProfileFromPath('/p/my%20bot/api/sessions?limit=10'), 'my bot');
  assert.equal(extractProfileFromPath('/api/plugins/hermes-browser-extension/profiles'), '');
  assert.equal(extractProfileFromPath('/v1/models'), '');
});

test('resolveProfileApiKey and resolveRequestApiKey use per-profile key and fall back to listener key', () => {
  const settings = {
    apiKey: 'listener-key',
    activeProfile: 'alpha',
    profileApiKeys: {
      alpha: 'alpha-key',
      beta: 'beta-key',
    },
  };
  assert.equal(resolveProfileApiKey(settings, 'alpha'), 'alpha-key');
  assert.equal(resolveProfileApiKey(settings, 'gamma'), 'listener-key');
  assert.equal(resolveProfileApiKey(settings, ''), 'listener-key');

  assert.equal(resolveRequestApiKey(settings, '/p/beta/v1/toolsets'), 'beta-key');
  assert.equal(resolveRequestApiKey(settings, '/p/gamma/v1/toolsets'), 'listener-key');
  assert.equal(resolveRequestApiKey(settings, '/api/sessions'), 'alpha-key');
  assert.equal(resolveRequestApiKey({ ...settings, activeProfile: '' }, '/api/plugins/hermes-browser-extension/profiles'), 'listener-key');
});

test('setProfileApiKey and hasProfileApiKey update and clear per-profile keys', () => {
  const base = { apiKey: 'listener-key', profileApiKeys: { alpha: 'alpha-key' } };
  assert.equal(hasProfileApiKey(base, 'alpha'), true);
  assert.equal(hasProfileApiKey(base, 'beta'), false);

  const withBeta = { ...base, profileApiKeys: setProfileApiKey(base, 'beta', '  beta-key  ') };
  assert.equal(hasProfileApiKey(withBeta, 'beta'), true);
  assert.equal(resolveProfileApiKey(withBeta, 'beta'), 'beta-key');

  const clearedAlpha = { ...withBeta, profileApiKeys: setProfileApiKey(withBeta, 'alpha', '') };
  assert.equal(hasProfileApiKey(clearedAlpha, 'alpha'), false);
  assert.equal(resolveProfileApiKey(clearedAlpha, 'alpha'), 'listener-key');
});

test('createHermesClient sends per-profile key for /p/<profile>/ routes and listener key for unscoped routes', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  let connection = {
    gatewayUrl: 'http://127.0.0.1:8642',
    apiKey: 'listener-key',
    activeProfile: '',
    profileApiKeys: { alpha: 'alpha-key', beta: 'beta-key' },
  };
  const client = createHermesClient({ fetchImpl, getConnection: () => connection });

  await client.fetch('/api/plugins/hermes-browser-extension/profiles');
  await client.fetch('/p/alpha/v1/toolsets');
  await client.fetch('/p/gamma/v1/toolsets');

  connection = { ...connection, activeProfile: 'beta' };
  await client.fetch('/api/sessions');

  assert.deepEqual(calls, [
    { url: 'http://127.0.0.1:8642/api/plugins/hermes-browser-extension/profiles', auth: 'Bearer listener-key' },
    { url: 'http://127.0.0.1:8642/p/alpha/v1/toolsets', auth: 'Bearer alpha-key' },
    { url: 'http://127.0.0.1:8642/p/gamma/v1/toolsets', auth: 'Bearer listener-key' },
    { url: 'http://127.0.0.1:8642/p/beta/api/sessions', auth: 'Bearer beta-key' },
  ]);
});

test('packSavedConnectionStorage and hydrateSavedConnectionSecrets encrypt and isolate profileApiKeys per connection', async () => {
  const initial = {
    ...DEFAULT_SETTINGS,
    activeSavedConnectionId: 'default',
    apiKey: 'listener-1',
    profileApiKeys: { alpha: 'alpha-1' },
    savedConnections: [
      { id: 'default', name: 'Gateway 1', connection: { gatewayUrl: 'http://127.0.0.1:8642' } },
      { id: 'second', name: 'Gateway 2', connection: { gatewayUrl: 'http://127.0.0.1:8643', apiKey: 'listener-2', profileApiKeys: { beta: 'beta-2' } } },
    ],
  };

  const packed = await packSavedConnectionStorage(initial, {});
  assert.equal(packed.hermesBrowserSettings.profileApiKeys, null);
  assert.equal(packed.hermesBrowserSettings.savedConnections[0].connection.profileApiKeys, null);
  assert.equal(packed.hermesBrowserSettings.savedConnections[1].connection.profileApiKeys, null);

  const hydrated = await hydrateSavedConnectionSecrets(
    packed.hermesBrowserSettings,
    packed.hermesBrowserSavedConnectionSecrets,
  );
  assert.deepEqual(hydrated.profileApiKeys, { alpha: 'alpha-1' });

  const switched = selectSavedConnection(hydrated, 'second');
  assert.equal(switched.apiKey, 'listener-2');
  assert.deepEqual(switched.profileApiKeys, { beta: 'beta-2' });
});

test('packSavedConnectionStorage clears profileApiKeys on Hermes Cloud connections', async () => {
  const cloudSettings = {
    ...DEFAULT_SETTINGS,
    activeSavedConnectionId: 'cloud-1',
    connectionMode: 'cloud',
    apiKey: '',
    profileApiKeys: { alpha: 'stale-alpha-key' },
    savedConnections: [
      { id: 'cloud-1', name: 'Hermes Cloud', connection: { connectionMode: 'cloud', gatewayUrl: 'https://cloud.example.com' } },
    ],
  };

  const packed = await packSavedConnectionStorage(cloudSettings, {});
  const hydrated = await hydrateSavedConnectionSecrets(
    packed.hermesBrowserSettings,
    packed.hermesBrowserSavedConnectionSecrets,
  );
  assert.deepEqual(hydrated.profileApiKeys, {});
  assert.equal(resolveRequestApiKey(hydrated, '/p/alpha/v1/toolsets'), '');
});

test('createHermesClient scopes /api/plugins/hermes-browser-extension/profiles to activeProfile when set', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const client = createHermesClient({
    fetchImpl,
    getConnection: () => ({
      gatewayUrl: 'http://127.0.0.1:8642',
      apiKey: 'listener-key',
      activeProfile: 'beta',
      profileApiKeys: { alpha: 'alpha-key', beta: 'beta-key' },
    }),
  });

  await client.fetch('/api/plugins/hermes-browser-extension/profiles');
  assert.deepEqual(calls, [
    { url: 'http://127.0.0.1:8642/p/beta/api/plugins/hermes-browser-extension/profiles', auth: 'Bearer beta-key' },
  ]);
});
