import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONNECT_PLACES,
  CONNECT_STEPS,
  LOCAL_API_ORIGIN,
  LOCAL_WEB_ORIGIN,
  addressesForPlace,
  connectAddressProblem,
  connectAddresses,
  connectStep,
  connectionForStep,
  findHermes,
  isPrivateHost,
} from '../extension/lib/connect-route.mjs';

function hermesAt({ api = [], gated = [], open = [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    const target = new URL(url);
    if (target.pathname.endsWith('/health') && api.includes(target.origin)) {
      return { ok: true, json: async () => ({ status: 'ok', platform: 'hermes-agent' }), text: async () => '{"status":"ok"}' };
    }
    if (target.pathname.endsWith('/api/status') && (gated.includes(target.origin) || open.includes(target.origin))) {
      const payload = { auth_required: gated.includes(target.origin), auth_flows: ['cookie', 'native_pkce'], auth_providers: ['nous'] };
      return { ok: true, json: async () => payload, text: async () => JSON.stringify(payload) };
    }
    throw new TypeError('Failed to fetch');
  };
  return { fetchImpl, calls };
}

test('a Tailscale name is tried over https first and then on the Hermes ports', () => {
  assert.deepEqual(connectAddresses('hermes-box.tail1234.ts.net'), [
    'https://hermes-box.tail1234.ts.net',
    'https://hermes-box.tail1234.ts.net:9120',
    'http://hermes-box.tail1234.ts.net:8642',
    'http://hermes-box.tail1234.ts.net:9120',
  ]);
});

test('a private address without a port finds the Hermes ports by itself', () => {
  assert.deepEqual(connectAddresses('100.101.102.103').slice(0, 2), ['http://100.101.102.103:8642', 'http://100.101.102.103:9120']);
  assert.deepEqual(connectAddresses('192.168.1.50').slice(0, 2), ['http://192.168.1.50:8642', 'http://192.168.1.50:9120']);
});

test('a public host is only ever tried over https', () => {
  for (const typed of ['hermes.example.com', 'hermes.example.com:8443', '203.0.113.9', 'https://hermes.example.com']) {
    const addresses = connectAddresses(typed);
    assert.ok(addresses.length, typed);
    assert.ok(addresses.every((address) => address.startsWith('https://')), typed);
  }
  assert.deepEqual(connectAddresses('http://hermes.example.com'), []);
  assert.equal(connectAddressProblem('http://hermes.example.com'), 'https-required');
});

test('a full address is used as typed, with its path', () => {
  assert.deepEqual(connectAddresses('https://hermes.example.com:8443/agent/'), ['https://hermes.example.com:8443/agent']);
});

test('an address that is empty, malformed or carries a password is refused', () => {
  assert.equal(connectAddressProblem(''), 'required');
  assert.equal(connectAddressProblem('ftp://hermes.example.com'), 'invalid');
  assert.equal(connectAddressProblem('https://me:secret@hermes.example.com'), 'invalid');
  assert.equal(connectAddressProblem('hermes.example.com'), '');
});

test('private hosts are told apart from public ones', () => {
  for (const host of ['10.0.0.4', '172.20.0.2', '192.168.0.9', '100.64.0.1', 'nas', 'nas.local', 'box.tail1.ts.net']) assert.equal(isPrivateHost(host), true, host);
  for (const host of ['172.32.0.1', '100.128.0.1', '8.8.8.8', 'example.com']) assert.equal(isPrivateHost(host), false, host);
});

test('looking for Hermes never sends a credential', async () => {
  const { fetchImpl, calls } = hermesAt({ api: [LOCAL_API_ORIGIN] });
  await findHermes(addressesForPlace(CONNECT_PLACES.LOCAL), { fetchImpl });
  assert.ok(calls.length);
  for (const { options } of calls) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(Object.keys(options.headers || {}).some((name) => /authorization|token/i.test(name)), false);
  }
});

test('this computer offers sign-in when Hermes Web is on, with no key', async () => {
  const { fetchImpl } = hermesAt({ api: [LOCAL_API_ORIGIN], gated: [LOCAL_WEB_ORIGIN] });
  const found = await findHermes(addressesForPlace(CONNECT_PLACES.LOCAL), { fetchImpl });
  const step = connectStep({ place: CONNECT_PLACES.LOCAL, found });
  assert.equal(step, CONNECT_STEPS.SIGN_IN);
  assert.deepEqual(found.providers, ['nous']);
  const connection = connectionForStep({ place: CONNECT_PLACES.LOCAL, step, found });
  assert.equal(connection.connectionTransport, 'local-api');
  assert.equal(connection.gatewayUrl, LOCAL_API_ORIGIN);
  assert.equal(connection.apiKey, '');
});

test('a gateway without sign-in asks for its key, and nothing answering is said plainly', async () => {
  const api = await findHermes([LOCAL_API_ORIGIN], hermesAt({ api: [LOCAL_API_ORIGIN] }));
  assert.equal(connectStep({ found: api }), CONNECT_STEPS.KEY);
  assert.equal(connectStep({ found: api, hasKey: true }), CONNECT_STEPS.CONNECT);
  const open = await findHermes([LOCAL_WEB_ORIGIN], hermesAt({ open: [LOCAL_WEB_ORIGIN] }));
  assert.equal(connectStep({ found: open }), CONNECT_STEPS.WEB, 'Hermes Web without a gate uses the tab it signed in');
  assert.equal(connectStep({ place: CONNECT_PLACES.REMOTE, address: 'nas', found: open }), CONNECT_STEPS.NOT_FOUND);
  assert.equal(connectStep({ found: await findHermes([LOCAL_API_ORIGIN], hermesAt()) }), CONNECT_STEPS.NOT_FOUND);
});

test('a remote sign-in connects through the dashboard and a remote key through the API', async () => {
  const web = 'https://hermes-box.tail1234.ts.net:9120';
  const api = 'https://hermes-box.tail1234.ts.net';
  const found = await findHermes(connectAddresses('hermes-box.tail1234.ts.net'), hermesAt({ api: [api], gated: [web] }));
  const signIn = connectionForStep({ place: CONNECT_PLACES.REMOTE, step: CONNECT_STEPS.SIGN_IN, found, apiKey: 'qa-stand-in-value' });
  assert.equal(signIn.connectionTransport, 'remote-dashboard');
  assert.equal(signIn.gatewayUrl, web);
  assert.equal(signIn.apiKey, '');
  const keyed = connectionForStep({ place: CONNECT_PLACES.REMOTE, step: CONNECT_STEPS.CONNECT, found, apiKey: ' qa-stand-in-value ' });
  assert.equal(keyed.connectionTransport, 'remote-api');
  assert.equal(keyed.gatewayUrl, api);
  assert.equal(keyed.apiKey, 'qa-stand-in-value');
});

test('another computer waits for an address and Hermes Cloud needs none', () => {
  assert.equal(connectStep({ place: CONNECT_PLACES.REMOTE }), CONNECT_STEPS.ADDRESS);
  assert.equal(connectStep({ place: CONNECT_PLACES.CLOUD }), CONNECT_STEPS.CLOUD);
  assert.deepEqual(addressesForPlace(CONNECT_PLACES.CLOUD), []);
});

test('a tunnel on its own port never offers the sign-in of the Hermes on this computer', () => {
  assert.deepEqual(addressesForPlace(CONNECT_PLACES.LOCAL, 'http://127.0.0.1:18642', LOCAL_WEB_ORIGIN), ['http://127.0.0.1:18642']);
  assert.deepEqual(addressesForPlace(CONNECT_PLACES.LOCAL, 'http://127.0.0.1:18642', 'http://127.0.0.1:19120'), ['http://127.0.0.1:18642', 'http://127.0.0.1:19120']);
  assert.deepEqual(addressesForPlace(CONNECT_PLACES.LOCAL, LOCAL_API_ORIGIN), [LOCAL_API_ORIGIN, LOCAL_WEB_ORIGIN]);
});

test('signing in never moves the panel to another Hermes when its own API is not answering', async () => {
  const web = 'http://127.0.0.1:19120';
  for (const answers of [hermesAt({ open: [web] }), hermesAt({ gated: [web] })]) {
    const found = await findHermes(addressesForPlace(CONNECT_PLACES.LOCAL, 'http://127.0.0.1:18642', web), answers);
    const step = connectStep({ place: CONNECT_PLACES.LOCAL, found });
    assert.equal(connectionForStep({ place: CONNECT_PLACES.LOCAL, step, found, current: 'http://127.0.0.1:18642' }).gatewayUrl, 'http://127.0.0.1:18642');
    assert.equal(connectionForStep({ place: CONNECT_PLACES.LOCAL, step, found, current: 'https://remote.example.com' }).gatewayUrl, LOCAL_API_ORIGIN);
  }
});
