import assert from 'node:assert/strict';
import test from 'node:test';

import { createControllerConnector } from '../extension/lib/controller-connector.mjs';
import { CONTROLLER_ROUTES, CONTROLLER_SOCKET_REFUSED_PREFIX } from '../extension/lib/controller-protocol.mjs';

const PLUGIN_REGISTER = 'http://127.0.0.1:8642/api/plugins/hermes-browser-extension/control/register';
const CORE_REGISTER = 'http://127.0.0.1:8642/v1/browser-control/register';
const ORIGIN = 'chrome-extension://fmnblbjednogkombopijobkkcgdfceii';

const IDENTITY = Object.freeze({
  controllerId: 'controller-fixture',
  browserProfileId: 'browser-profile-fixture',
  hermesSessionId: 'stored-session-fixture',
  capabilities: ['browser_click'],
  product: { id: 'chromium', engine: 'chromium', label: 'Chromium browser' },
});
const SETTINGS = Object.freeze({ connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'fixture-key' });

function socketClosingWith(code) {
  return class {
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.emit('close', { code, reason: '' }));
    }
    addEventListener(type, handler) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(handler);
    }
    emit(type, event) {
      for (const handler of this.listeners.get(type) || []) handler(event);
    }
    close() {}
    send() {}
  };
}

function fetchImpl(url) {
  const body = url === CORE_REGISTER
    ? { status: 404, json: { error: { message: 'Not found' } } }
    : { status: 201, json: { ticket: 'ticket-fixture', ws_path: CONTROLLER_ROUTES.plugin.socket, protocol_version: 1 } };
  return Promise.resolve({ ok: body.status < 300, status: body.status, json: async () => structuredClone(body.json) });
}

function connectWith(code, options = {}) {
  const connector = createControllerConnector({ fetchImpl, WebSocketImpl: socketClosingWith(code), ...options });
  return connector.connect({ settings: { ...SETTINGS }, identity: IDENTITY, onFrame: () => undefined, onClose: () => undefined });
}

test('a pre-open 1006 after a successful register keeps the close and offers the origin as a possible cause', async () => {
  await assert.rejects(connectWith(1006, { extensionOrigin: ORIGIN }), (error) => {
    assert.match(error.message, /closed before open \(code 1006\)/);
    assert.match(error.message, /possible cause/i);
    assert.ok(error.message.includes(ORIGIN));
    assert.match(error.message, /API_SERVER_CORS_ORIGINS/);
    assert.match(error.message, /restart/i);
    assert.doesNotMatch(error.message, /^Control socket refused/);
    assert.equal(error.cause?.message, 'Controller WebSocket closed before open (code 1006).');
    return true;
  });
});

test('a Firefox origin is kept, never replaced by a Chromium one', async () => {
  const origin = 'moz-extension://5b1c0f5e-3a35-4c3c-9d0b-5f6f3b1b9a11';
  await assert.rejects(connectWith(1006, { extensionOrigin: origin }), (error) => {
    assert.ok(error.message.includes(origin));
    assert.doesNotMatch(error.message, /chrome-extension/);
    return true;
  });
});

test('without a known origin the hint says so instead of guessing a browser', async () => {
  for (const extensionOrigin of ['', 'https://example.test', undefined]) {
    await assert.rejects(connectWith(1006, { extensionOrigin }), (error) => {
      assert.match(error.message, /add this extension's origin to API_SERVER_CORS_ORIGINS/i);
      assert.match(error.message, /possible cause/i);
      assert.doesNotMatch(error.message, /chrome-extension|moz-extension/);
      return true;
    });
  }
});

test('the refusal message starts with the prefix the panel recognizes', async () => {
  await assert.rejects(connectWith(1006, { extensionOrigin: ORIGIN }), (error) => error.message.startsWith(CONTROLLER_SOCKET_REFUSED_PREFIX));
});

test('a socket that closes with another code keeps its own message', async () => {
  await assert.rejects(connectWith(1008, { extensionOrigin: ORIGIN }), (error) => {
    assert.match(error.message, /closed before open \(code 1008\)/);
    assert.doesNotMatch(error.message, /API_SERVER_CORS_ORIGINS/);
    return true;
  });
});
