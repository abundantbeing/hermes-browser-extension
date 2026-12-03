import assert from 'node:assert/strict';
import test from 'node:test';

import { createControllerConnector } from '../extension/lib/controller-connector.mjs';
import { CONTROLLER_ROUTES } from '../extension/lib/controller-protocol.mjs';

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

test('a socket the gateway refuses after a successful register names the origin to list', async () => {
  await assert.rejects(connectWith(1006, { extensionOrigin: ORIGIN }), (error) => {
    assert.match(error.message, new RegExp(ORIGIN));
    assert.match(error.message, /API_SERVER_CORS_ORIGINS/);
    assert.match(error.message, /restart/i);
    assert.ok(error.message.length <= 130, `fits the panel's 140 character detail: ${error.message.length}`);
    return true;
  });
});

test('without a known origin the hint names the placeholder form', async () => {
  await assert.rejects(connectWith(1006, { extensionOrigin: '' }), /chrome-extension:\/\/<extension-id>/);
});

test('a socket that closes with another code keeps its own message', async () => {
  await assert.rejects(connectWith(1008, { extensionOrigin: ORIGIN }), (error) => {
    assert.match(error.message, /closed before open \(code 1008\)/);
    assert.doesNotMatch(error.message, /API_SERVER_CORS_ORIGINS/);
    return true;
  });
});
