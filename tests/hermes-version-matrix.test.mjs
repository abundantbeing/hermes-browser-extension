import assert from 'node:assert/strict';
import test from 'node:test';

import { createControllerConnector } from '../extension/lib/controller-connector.mjs';
import {
  CONTROLLER_PLUGIN_STORE_PREFIX,
  CONTROLLER_UNSUPPORTED_GATEWAY,
} from '../extension/lib/controller-protocol.mjs';
import {
  COMPANION_STATES,
  companionSupportsBackgroundTasks,
  parseCompanionStatusPayload,
  probeCompanionPlugin,
} from '../extension/lib/companion-plugin-status.mjs';
import { normalizeBrowserRuntimeEvent } from '../extension/lib/runtime-events.mjs';
import { normalizeToolActivity } from '../extension/lib/common.mjs';
import { mergeToolCallActivity } from '../extension/lib/tool-call-group.mjs';

const BASE = 'http://127.0.0.1:8642';
const CORE_REGISTER = `${BASE}/v1/browser-control/register`;
const PLUGIN = '/api/plugins/hermes-browser-extension';
const PLUGIN_REGISTER = `${BASE}${PLUGIN}/control/register`;
const PLUGIN_WS_PATH = `${PLUGIN}/control/ws`;
const STATUS = `${BASE}${PLUGIN}/status`;
const LEGACY_STATUS = `${BASE}/api/plugins/hermes-browser-companion/status`;
const TOOLSETS = `${BASE}/v1/toolsets`;

const CONTEXT_TOOLS = [
  'browser_clear_context', 'browser_context_journal', 'browser_context_status', 'browser_control_status',
  'browser_event_log', 'browser_get_context', 'browser_text_utility',
];
const CONTROL_TOOLS = ['tab_create', 'tab_list', 'tab_click', 'tab_snapshot'];

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, async json() { return structuredClone(body); } };
}

function statusBody(version, tools = [...CONTEXT_TOOLS, ...CONTROL_TOOLS]) {
  return {
    object: 'hermes.browser_companion.status',
    plugin: 'hermes-browser-extension',
    version,
    profile: 'default',
    tools,
    hooks: ['post_tool_call', 'pre_llm_call', 'pre_tool_call'],
    routes: [`${PLUGIN}/status`, `${PLUGIN}/control/register`, PLUGIN_WS_PATH],
    live: false,
  };
}

function toolsets(rows) {
  return json(200, { object: 'list', data: rows });
}

const NOT_FOUND = json(404, { error: { message: 'Not found' } });
const TICKET = { ticket: 'ticket-fixture', ws_path: PLUGIN_WS_PATH, protocol_version: 1 };

const GATEWAYS = Object.freeze({
  'Hermes 0.22.5, built-in Hermes Control, no plugin': {
    [CORE_REGISTER]: json(201, { ticket: 'ticket-fixture', ws_path: '/v1/browser-control/ws', protocol_version: 1 }),
    [TOOLSETS]: toolsets([{ name: 'web', enabled: true, tools: ['web_search'] }]),
  },
  'Hermes 0.23.5, plugin 0.3.9 from before the status route': {
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: true, tools: CONTEXT_TOOLS }]),
  },
  'Hermes 1.0.6, plugin under its previous name': {
    [LEGACY_STATUS]: json(200, { object: 'hermes.browser_companion.status', plugin: 'hermes-browser-companion', version: '0.3.2' }),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-companion', enabled: true, tools: CONTEXT_TOOLS }]),
  },
  'Hermes 1.0.7, no plugin': {
    [TOOLSETS]: toolsets([{ name: 'web', enabled: true, tools: ['web_search'] }]),
  },
  'Hermes 1.0.7, catalog plugin 0.4.1': {
    [STATUS]: json(200, statusBody('0.4.1')),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: true, tools: [...CONTEXT_TOOLS, ...CONTROL_TOOLS] }]),
    [PLUGIN_REGISTER]: json(503, { error: { code: 'session_db_unavailable', message: 'Session database unavailable.' } }),
  },
  'Hermes 1.0.7, plugin 0.4.2 with its toolset off': {
    [STATUS]: json(200, statusBody('0.4.2')),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: false, tools: [...CONTEXT_TOOLS, ...CONTROL_TOOLS] }]),
    [PLUGIN_REGISTER]: json(201, TICKET),
  },
  'Hermes 1.0.8, no plugin': {
    [TOOLSETS]: toolsets([{ name: 'web', enabled: true, tools: ['web_search'] }]),
  },
  'Hermes 1.0.8, catalog plugin 0.4.1': {
    [STATUS]: json(200, statusBody('0.4.1')),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: true, tools: [...CONTEXT_TOOLS, ...CONTROL_TOOLS] }]),
    [PLUGIN_REGISTER]: json(503, { error: { code: 'session_db_unavailable', message: 'Session database unavailable.' } }),
  },
  'Hermes 1.0.8, plugin from this branch': {
    [STATUS]: json(200, statusBody('0.4.2')),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: true, tools: [...CONTEXT_TOOLS, ...CONTROL_TOOLS] }]),
    [PLUGIN_REGISTER]: json(201, TICKET),
  },
  'Hermes 1.1.1, no plugin': {
    [TOOLSETS]: toolsets([{ name: 'web', enabled: true, tools: ['web_search'] }]),
  },
  'Hermes 1.1.1, catalog plugin 0.4.1': {
    [STATUS]: json(200, statusBody('0.4.1')),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: true, tools: [...CONTEXT_TOOLS, ...CONTROL_TOOLS] }]),
    [PLUGIN_REGISTER]: json(503, { error: { code: 'session_db_unavailable', message: 'Session database unavailable.' } }),
  },
  'Hermes 1.1.1, plugin 0.5.0': {
    [STATUS]: json(200, statusBody('0.5.0')),
    [TOOLSETS]: toolsets([{ name: 'hermes-browser-extension', enabled: true, tools: [...CONTEXT_TOOLS, ...CONTROL_TOOLS] }]),
    [PLUGIN_REGISTER]: json(201, TICKET),
  },
});

function fakeGateway(routes) {
  const requests = [];
  return {
    requests,
    fetchImpl: async (url) => {
      requests.push(String(url));
      return routes[url] || NOT_FOUND;
    },
  };
}

class OpenSocket {
  static opened = [];

  constructor(url, protocols = []) {
    this.url = url;
    this.protocols = protocols;
    this.readyState = 0;
    this.listeners = new Map();
    OpenSocket.opened.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      for (const handler of this.listeners.get('open') || []) handler({});
    });
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }

  send() {}

  close() { this.readyState = 3; }
}

async function attachOutcome(routes) {
  OpenSocket.opened = [];
  const gateway = fakeGateway(routes);
  const connector = createControllerConnector({ fetchImpl: gateway.fetchImpl, WebSocketImpl: OpenSocket });
  try {
    await connector.connect({
      settings: { connectionTransport: 'local-api', gatewayUrl: BASE, apiKey: 'fixture-key' },
      identity: {
        controllerId: 'controller-fixture',
        browserProfileId: 'browser-profile-fixture',
        hermesSessionId: 'stored-session-fixture',
        capabilities: ['browser_snapshot'],
        product: { id: 'chromium', engine: 'chromium', label: 'Chromium browser' },
      },
      onFrame: () => undefined,
      onClose: () => undefined,
    });
    return { ok: true, socket: new URL(OpenSocket.opened.at(-1).url).pathname };
  } catch (error) {
    return { ok: false, code: error.code || '', message: error.message };
  }
}

async function companionOutcome(routes) {
  const gateway = fakeGateway(routes);
  const probe = await probeCompanionPlugin({ baseUrl: BASE, token: 'fixture-key', fetchImpl: gateway.fetchImpl, now: () => 1 });
  const status = routes[STATUS] ? parseCompanionStatusPayload(await routes[STATUS].json()) : null;
  return { state: probe.state, reasonCode: probe.reasonCode, background: companionSupportsBackgroundTasks(status) };
}

const EXPECTED = Object.freeze({
  'Hermes 0.22.5, built-in Hermes Control, no plugin': {
    attach: { ok: true, socket: '/v1/browser-control/ws' },
    companion: { state: COMPANION_STATES.notInstalled, reasonCode: 'companion-not-loaded', background: false },
  },
  'Hermes 0.23.5, plugin 0.3.9 from before the status route': {
    attach: { ok: false, code: CONTROLLER_UNSUPPORTED_GATEWAY },
    companion: { state: COMPANION_STATES.outdated, reasonCode: 'companion-no-route', background: false },
  },
  'Hermes 1.0.6, plugin under its previous name': {
    attach: { ok: false, code: CONTROLLER_UNSUPPORTED_GATEWAY },
    companion: { state: COMPANION_STATES.outdated, reasonCode: 'companion-renamed', background: false },
  },
  'Hermes 1.0.7, no plugin': {
    attach: { ok: false, code: CONTROLLER_UNSUPPORTED_GATEWAY },
    companion: { state: COMPANION_STATES.notInstalled, reasonCode: 'companion-not-loaded', background: false },
  },
  'Hermes 1.0.7, catalog plugin 0.4.1': {
    attach: { ok: false, storeRefused: true },
    companion: { state: COMPANION_STATES.ready, reasonCode: 'companion-ready', background: true },
  },
  'Hermes 1.0.7, plugin 0.4.2 with its toolset off': {
    attach: { ok: true, socket: PLUGIN_WS_PATH },
    companion: { state: COMPANION_STATES.disabled, reasonCode: 'companion-toolset-off', background: true },
  },
  'Hermes 1.0.8, no plugin': {
    attach: { ok: false, code: CONTROLLER_UNSUPPORTED_GATEWAY },
    companion: { state: COMPANION_STATES.notInstalled, reasonCode: 'companion-not-loaded', background: false },
  },
  'Hermes 1.0.8, catalog plugin 0.4.1': {
    attach: { ok: false, storeRefused: true },
    companion: { state: COMPANION_STATES.ready, reasonCode: 'companion-ready', background: true },
  },
  'Hermes 1.0.8, plugin from this branch': {
    attach: { ok: true, socket: PLUGIN_WS_PATH },
    companion: { state: COMPANION_STATES.ready, reasonCode: 'companion-ready', background: true },
  },
  'Hermes 1.1.1, no plugin': {
    attach: { ok: false, code: CONTROLLER_UNSUPPORTED_GATEWAY },
    companion: { state: COMPANION_STATES.notInstalled, reasonCode: 'companion-not-loaded', background: false },
  },
  'Hermes 1.1.1, catalog plugin 0.4.1': {
    attach: { ok: false, storeRefused: true },
    companion: { state: COMPANION_STATES.ready, reasonCode: 'companion-ready', background: true },
  },
  'Hermes 1.1.1, plugin 0.5.0': {
    attach: { ok: true, socket: PLUGIN_WS_PATH },
    companion: { state: COMPANION_STATES.ready, reasonCode: 'companion-ready', background: true },
  },
});

for (const [name, routes] of Object.entries(GATEWAYS)) {
  test(`${name}: Hermes Control attaches on the right route or says why it cannot`, async () => {
    const outcome = await attachOutcome(routes);
    const expected = EXPECTED[name].attach;
    assert.equal(outcome.ok, expected.ok, JSON.stringify(outcome));
    if (expected.socket) assert.equal(outcome.socket, expected.socket);
    if (expected.code) assert.equal(outcome.code, expected.code);
    if (expected.storeRefused) assert.ok(outcome.message.startsWith(CONTROLLER_PLUGIN_STORE_PREFIX), outcome.message);
  });

  test(`${name}: the plugin row in About & Diagnostics reads the gateway correctly`, async () => {
    assert.deepEqual(await companionOutcome(routes), EXPECTED[name].companion);
  });
}

function replayToolStream(events) {
  let calls = [];
  for (const [type, data] of events) {
    calls = mergeToolCallActivity(calls, normalizeToolActivity(normalizeBrowserRuntimeEvent({ type, data })));
  }
  return calls.map((call) => [call.preview, call.status]);
}

test('Hermes 1.0.8: parallel calls of one tool finish in any order and each result lands on its own row', () => {
  const calls = replayToolStream([
    ['tool.started', { tool_name: 'read_file', tool_call_id: 'call-a', preview: 'notes.txt' }],
    ['tool.started', { tool_name: 'read_file', tool_call_id: 'call-b', preview: 'plan.txt' }],
    ['tool.completed', { tool_name: 'read_file', tool_call_id: 'call-a', preview: '' }],
  ]);
  assert.deepEqual(calls, [['notes.txt', 'completed'], ['plan.txt', 'progress']]);
});

test('Hermes 1.0.8: the session stream closes each parallel call by its id even when the later call finishes first', () => {
  const started = (id, preview) => ['tool.started', {
    message_id: 'msg-fixture', tool_name: 'read_file', preview, args: { path: `/home/example/${preview}` },
    tool_call_id: id, session_id: 'session-fixture', run_id: 'run-fixture',
  }];
  const completed = (id) => ['tool.completed', {
    message_id: 'msg-fixture', tool_name: 'read_file', preview: null, args: null,
    tool_call_id: id, session_id: 'session-fixture', run_id: 'run-fixture',
  }];
  const stream = [started('call-a', 'notes.txt'), started('call-b', 'plan.txt'), completed('call-b')];
  assert.deepEqual(replayToolStream(stream), [['notes.txt', 'progress'], ['plan.txt', 'completed']]);
  assert.deepEqual(replayToolStream([...stream, completed('call-a')]), [['notes.txt', 'completed'], ['plan.txt', 'completed']]);
});

test('Hermes 1.0.7 and older: tool events without a call id still close every row by tool name', () => {
  const calls = replayToolStream([
    ['tool.started', { tool_name: 'read_file', preview: 'notes.txt' }],
    ['tool.started', { tool_name: 'read_file', preview: 'plan.txt' }],
    ['tool.completed', { tool_name: 'read_file', preview: '' }],
    ['tool.failed', { tool_name: 'read_file', preview: '' }],
  ]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(([, status]) => status).sort(), ['completed', 'failed']);
});
