import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

import {
  DEFAULT_GATEWAY_CAPABILITIES,
  normalizeGatewayCapabilities,
} from '../extension/lib/capabilities.mjs';
import * as legacyFork from '../extension/lib/legacy-session-fork.mjs';
import {
  createAccountStore,
  createHermesAccount,
  dialWithAccountTicket,
} from '../extension/lib/hermes-account.mjs';
import {
  createWebappGatewayTickets,
  WEBAPP_TICKET_REASONS,
} from '../extension/lib/webapp-gateway-tickets.mjs';
import {
  createGatewayClient,
  gatewayWebSocketProtocols,
} from '../extension/lib/gateway-ws.mjs';
import { chooseOpenSessionTransport } from '../extension/lib/context-scope-transition.mjs';
import { sessionOwnedByAnotherApp } from '../extension/lib/common.mjs';
import { isSidePanelSessionId } from '../extension/lib/session-ownership.mjs';

const {
  foreignChatNoticeMode,
  gatewayRefusesForeignRestTurns,
  readOnlyForeignChatSource,
  shouldFallbackForeignOpenToRest,
} = legacyFork;

// Minimal RFC 6455 WebSocket upgrade server for deterministic local tests (zero external deps).
function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  if (payload.length < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, payload]);
}

function createWsDecoder(onText) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskBytes = masked ? 4 : 0;
      if (buf.length < offset + maskBytes + len) return;
      const data = Buffer.from(buf.subarray(offset + maskBytes, offset + maskBytes + len));
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i % 4];
      }
      buf = buf.subarray(offset + maskBytes + len);
      if (opcode === 0x01) onText(data.toString('utf8'));
    }
  };
}

function createMemoryStorage() {
  const data = {};
  return {
    async get(key) {
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    },
    async set(values) {
      Object.assign(data, structuredClone(values));
    },
    async remove(key) {
      delete data[key];
    },
  };
}

function createMockSharedGateway({
  apiKey = 'test-api-key',
  accessToken = 'test-access-token',
  refreshToken = 'test-refresh-token',
  ownerProfile = 'default',
  sessionHistoryCount = 200,
} = {}) {
  let activeAccessToken = accessToken;
  let activeRefreshToken = refreshToken;
  let ticketSeq = 0;
  let llmCalls = 0;
  const tickets = new Map(); // ticket -> { userId, provider, profile }
  const sockets = new Set();
  const restRequests = [];
  const sessions = new Map();
  const desktopHistory = Array.from({ length: sessionHistoryCount }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: i === 0 ? 'Initial Desktop message' : `History message ${i + 1}`,
  }));
  sessions.set('local-desktop-1', {
    id: 'local-desktop-1',
    source: 'local',
    profile: ownerProfile,
    model: 'configured-model',
    provider: 'openai-codex',
    title: 'Shared Desktop Chat',
    messages: desktopHistory,
    subscribers: new Set(),
  });

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  }

  function sendJson(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;
    const auth = String(req.headers.authorization || '');

    if (path === '/health' && req.method === 'GET') {
      return sendJson(res, 200, { status: 'ok', platform: 'hermes-agent', version: 'unknown' });
    }
    if (path === '/api/status' && req.method === 'GET') {
      return sendJson(res, 200, {
        version: 'unknown',
        gateway_running: true,
        auth_required: true,
        auth_providers: ['nous'],
        auth_flows: ['cookie', 'native_pkce'],
      });
    }
    if (path === '/v1/capabilities' && req.method === 'GET') {
      if (auth !== `Bearer ${apiKey}`) return sendJson(res, 401, { error: { code: 'gateway_auth_failed' } });
      return sendJson(res, 200, {
        object: 'hermes.api_server.capabilities',
        platform: 'hermes-agent',
        features: {
          session_resources: true,
          session_chat: true,
          session_chat_streaming: true,
          session_fork: true,
          run_unknown_resolution: true,
          run_cancel: true,
          run_if_busy: true,
        },
        endpoints: {
          health: { method: 'GET', path: '/health' },
          sessions: { method: 'GET', path: '/api/sessions' },
        },
      });
    }
    // Intentionally absent (e.g. packaged builds without the gateway socket-ticket route).
    if (path === '/api/browser-extension/webapp-socket-ticket' && req.method === 'POST') {
      restRequests.push({ method: 'POST', path });
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('404: Not Found');
    }
    if (path === '/api/auth/ws-ticket' && req.method === 'POST') {
      if (auth !== `Bearer ${activeAccessToken}`) {
        return sendJson(res, 401, { error: 'unauthenticated', reason: 'invalid_token' });
      }
      ticketSeq += 1;
      const ticket = `tkt_${ticketSeq}_${crypto.randomBytes(6).toString('hex')}`;
      tickets.set(ticket, { userId: 'owner-1', provider: 'nous', profile: ownerProfile });
      return sendJson(res, 200, { ticket, ttl_seconds: 30 });
    }
    if (path === '/auth/native/refresh' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      if (body.refresh_token !== activeRefreshToken) {
        return sendJson(res, 401, { error: 'session_expired' });
      }
      activeAccessToken = `rotated-at-${Date.now()}`;
      activeRefreshToken = `rotated-rt-${Date.now()}`;
      return sendJson(res, 200, {
        access_token: activeAccessToken,
        refresh_token: activeRefreshToken,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        provider: 'nous',
        user_id: 'owner-1',
      });
    }
    const streamMatch = path.match(/^\/api\/sessions\/([^/]+)\/chat\/stream$/);
    if (streamMatch && req.method === 'POST') {
      restRequests.push({ method: 'POST', path });
      const sid = decodeURIComponent(streamMatch[1]);
      const session = sessions.get(sid);
      if (session && session.source !== 'api_server' && session.source !== 'bot_room') {
        return sendJson(res, 409, { error: { code: 'permission_denied', message: 'permission_denied' } });
      }
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'not_found' });
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/api/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const protocols = String(req.headers['sec-websocket-protocol'] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const ticketProto = protocols.find((p) => p.startsWith('hermes-gateway-ticket.'));
    const ticket = ticketProto ? ticketProto.slice('hermes-gateway-ticket.'.length) : '';
    const grant = tickets.get(ticket);
    if (!grant || !protocols.includes('hermes-gateway-v1')) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    tickets.delete(ticket); // single-use

    const accept = crypto
      .createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      'Sec-WebSocket-Protocol: hermes-gateway-v1',
      '',
      '',
    ].join('\r\n'));

    sockets.add(socket);
    const sendFrame = (obj) => {
      if (!socket.destroyed) socket.write(encodeWsTextFrame(JSON.stringify(obj)));
    };
    const sendEvent = (type, payload, sessionId = '') => sendFrame({
      jsonrpc: '2.0',
      method: 'event',
      params: { type, ...(sessionId ? { session_id: sessionId } : {}), payload },
    });
    const respond = (id, result) => sendFrame({ jsonrpc: '2.0', id, result });
    const respondErr = (id, code, message, data = undefined) => sendFrame({
      jsonrpc: '2.0',
      id,
      error: { code, message, ...(data ? { data } : {}) },
    });

    sendEvent('gateway.ready', { session_authority: true, heartbeat: false });

    const decoder = createWsDecoder((raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      const { id, method, params = {} } = msg || {};
      if (method === 'client.capabilities') return respond(id, { ok: true });
      if (method === 'session.list') {
        if (params.profile && params.profile !== ownerProfile) {
          return respondErr(id, -32000, 'profile_mismatch', { reason: 'profile_mismatch' });
        }
        const list = [...sessions.values()].map((s) => ({
          id: s.id,
          session_id: s.id,
          source: s.source,
          profile: s.profile,
          model: s.model,
          provider: s.provider,
          title: s.title,
          message_count: s.messages.length,
        }));
        return respond(id, { sessions: list });
      }
      if (method === 'session.create') {
        if (params.profile && params.profile !== ownerProfile) {
          return respondErr(id, -32000, 'profile_mismatch', { reason: 'profile_mismatch' });
        }
        const newId = `gui-${sessions.size + 1}`;
        const row = {
          id: newId,
          source: params.source || 'gui',
          profile: params.profile || ownerProfile,
          model: params.model || 'configured-model',
          provider: params.provider || 'openai-codex',
          title: params.title || 'New Shared Chat',
          messages: [],
          subscribers: new Set([sendFrame]),
        };
        sessions.set(newId, row);
        return respond(id, {
          session_id: newId,
          stored_session_id: newId,
          profile: row.profile,
          info: { model: row.model, provider: row.provider, profile_name: row.profile },
          messages: [],
          subscription_id: `sub-${newId}`,
        });
      }
      if (method === 'session.resume') {
        const sid = String(params.session_id || '');
        const row = sessions.get(sid);
        if (!row) return respondErr(id, -32004, 'not_found', { reason: 'not_found' });
        if (params.profile && params.profile !== row.profile) {
          return respondErr(id, -32003, 'profile_mismatch', { reason: 'profile_mismatch' });
        }
        row.subscribers.add(sendFrame);
        return respond(id, {
          session_id: row.id,
          stored_session_id: row.id,
          profile: row.profile,
          info: { model: row.model, provider: row.provider, profile_name: row.profile },
          messages: params.omit_messages ? [] : row.messages,
          subscription_id: `sub-${row.id}`,
        });
      }
      if (method === 'session.detach') {
        const row = sessions.get(String(params.session_id || ''));
        row?.subscribers.delete(sendFrame);
        return respond(id, { ok: true });
      }
      if (method === 'prompt.submit') {
        const sid = String(params.session_id || '');
        const row = sessions.get(sid);
        if (!row) return respondErr(id, -32004, 'not_found', { reason: 'not_found' });
        const text = String(params.text || '');
        llmCalls += 1;
        row.messages.push({ role: 'user', content: text });
        const reply = `Shared reply to: ${text}`;
        row.messages.push({ role: 'assistant', content: reply });
        respond(id, { ok: true, session_id: row.id, submission_id: params.submission_id || `sub-${llmCalls}` });
        for (const notify of row.subscribers) {
          notify({ jsonrpc: '2.0', method: 'event', params: { type: 'message.start', session_id: row.id, payload: { session_id: row.id } } });
          notify({ jsonrpc: '2.0', method: 'event', params: { type: 'message.delta', session_id: row.id, payload: { session_id: row.id, delta: reply } } });
          notify({ jsonrpc: '2.0', method: 'event', params: { type: 'message.complete', session_id: row.id, payload: { session_id: row.id, content: reply } } });
        }
        return undefined;
      }
      return respondErr(id, -32601, 'method_not_found');
    });

    socket.on('data', decoder);
    socket.on('close', () => {
      sockets.delete(socket);
      for (const row of sessions.values()) row.subscribers.delete(sendFrame);
    });
  });

  return {
    server,
    async listen() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      return { baseUrl: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/api/ws` };
    },
    async close() {
      for (const sock of sockets) sock.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
    expireAuth() {
      activeAccessToken = 'expired';
      activeRefreshToken = 'expired';
    },
    disconnectAllSockets() {
      for (const sock of sockets) sock.destroy();
    },
    getLlmCalls: () => llmCalls,
    getRestRequests: () => [...restRequests],
    getSession: (id) => sessions.get(id),
  };
}

// --- Gap 1: Capability-based detection when /health reports version: "unknown" ---

test('capabilities marks apiSessionAuthority when /v1/capabilities advertises session-authority run features', () => {
  assert.equal(DEFAULT_GATEWAY_CAPABILITIES.apiSessionAuthority, false);
  const caps = normalizeGatewayCapabilities({
    object: 'hermes.api_server.capabilities',
    platform: 'hermes-agent',
    features: {
      run_unknown_resolution: true,
      run_cancel: false,
      run_if_busy: false,
    },
    endpoints: {},
  }, { healthOk: true, hasApiKey: true });
  assert.equal(caps.apiSessionAuthority, true);

  const legacy = normalizeGatewayCapabilities({
    object: 'hermes.api_server.capabilities',
    platform: 'hermes-agent',
    features: { session_chat: true },
    endpoints: {},
  }, { healthOk: true, hasApiKey: true });
  assert.equal(legacy.apiSessionAuthority, false);
});

test('gatewayRefusesForeignRestTurns detects session-authority gateways even when /health version is "unknown"', () => {
  assert.equal(gatewayRefusesForeignRestTurns({
    capabilities: { apiSessionAuthority: true, sessionAuthority: false },
    version: 'unknown',
    quirkUnsupported: false,
  }), true);
  assert.equal(gatewayRefusesForeignRestTurns({
    capabilities: { apiSessionAuthority: false, sessionAuthority: true },
    version: 'unknown',
    quirkUnsupported: false,
  }), true);
  assert.equal(gatewayRefusesForeignRestTurns({
    capabilities: { apiSessionAuthority: false, sessionAuthority: false },
    version: '0.23.4',
    quirkUnsupported: false,
  }), true);
  assert.equal(gatewayRefusesForeignRestTurns({
    capabilities: { apiSessionAuthority: false, sessionAuthority: false },
    version: 'unknown',
    quirkUnsupported: true,
  }), true);
  assert.equal(gatewayRefusesForeignRestTurns({
    capabilities: { apiSessionAuthority: false, sessionAuthority: false },
    version: 'unknown',
    quirkUnsupported: false,
  }), false);

  const source = readOnlyForeignChatSource(
    { id: 'local-desktop-1', source: 'local' },
    {
      transport: 'rest',
      gatewayRefuses: gatewayRefusesForeignRestTurns({
        capabilities: { apiSessionAuthority: true },
        version: 'unknown',
      }),
    },
  );
  assert.equal(source, 'local');
});

// --- Gap 2: Truthful read-only notice modes & actionable sign-in ---

test('foreignChatNoticeMode surfaces sign-in-available and session-expired truthfully', () => {
  assert.equal(foreignChatNoticeMode({
    accountOffer: { available: true, signedIn: false },
    accountNotice: '',
  }), 'sign-in-available');
  assert.equal(foreignChatNoticeMode({
    accountOffer: { available: true, signedIn: false },
    accountNotice: 'session-expired',
  }), 'session-expired');
  assert.equal(foreignChatNoticeMode({
    accountOffer: { available: false, signedIn: false },
    accountNotice: '',
  }), 'socket-unavailable');
  assert.equal(foreignChatNoticeMode({
    accountOffer: { available: true, signedIn: true },
    accountNotice: '',
  }), 'socket-unavailable');
});

test('sidepanel wires foreignChatSignInButton and updates notice on account changes', () => {
  const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /id="foreignChatSignInButton"[^>]*hidden/);
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  assert.match(panel, /foreignChatSignInButton:\s*\$\('#foreignChatSignInButton'\)/);
  assert.match(panel, /els\.foreignChatSignInButton\?\.addEventListener\('click'/);
  assert.match(panel, /gatewayRefusesForeignRestTurns\(/);
  assert.match(panel, /foreignChatNoticeMode\(/);
  assert.match(panel, /maybeUpgradeOpenForeignSessionToSocket\(/);
});

// --- Gap 3: Do not silently fall back to REST on explicit WS auth/profile refusals ---

test('shouldFallbackForeignOpenToRest refuses fallback on explicit auth/profile refusals', () => {
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('permission_denied'), { code: 'permission_denied' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('profile_mismatch'), { code: 'profile_mismatch' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('unauthorized'), { code: 'unauthorized' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('auth-failed'), { code: 'auth-failed' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(new Error('permission_denied')), false);
  assert.equal(shouldFallbackForeignOpenToRest(new Error('desktop-dashboard-not-found')), true);
  assert.equal(shouldFallbackForeignOpenToRest(new Error('WebSocket closed before gateway.ready and open')), true);
});

test('openHermesSession does not fall back to REST when the socket rejects with permission_denied or profile_mismatch', async () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function openHermesSession(');
  const openFn = source.slice(start, source.indexOf('\n}\n', start) + 2);

  for (const code of ['permission_denied', 'profile_mismatch']) {
    const calls = [];
    const statuses = [];
    const panel = {
      scopeRevision: { current: () => 1, isCurrent: () => true },
      chooseOpenSessionTransport,
      sessionOwnedByAnotherApp,
      isSidePanelSessionId,
      shouldFallbackForeignOpenToRest,
      isRemoteWsMode: () => false,
      isNamedHermesProfile: () => false,
      shouldUseBotDashboardTransport: () => false,
      shouldPreserveDashboardTransport: () => true,
      safeActiveProfile: () => 'default',
      sessionLineage: { resolve: (id) => id },
      readLegacyForks: async () => ({}),
      resolveLegacyFork: () => null,
      liveSessionRows: new Map(),
      liveSessionRosterScope: '',
      liveSessionScopeKey: () => 'scope',
      normalizeHermesSessions: ({ sessions }) => sessions,
      sessionFieldsFromRuntime: () => ({}),
      readSessionRuntimeViaSocket: async () => null,
      takeParkedSteer: () => '',
      ensureActiveDashboardWsConnection: async () => {
        calls.push('socket');
        return { client: { readyState: 1 }, baseUrl: 'http://127.0.0.1:9120' };
      },
      establishGatewaySession: async () => {
        calls.push('resume');
        throw Object.assign(new Error(code), { code });
      },
      loadSessionMessages: async (_id, { transport }) => {
        calls.push(['history', transport]);
        return true;
      },
      setStatus: (kind, title, detail) => statuses.push({ kind, title, detail }),
      settings: {},
      availableSessions: [],
      sessionLoadRequestId: 0,
      activeGroupGeneration: 0,
      activeConversationTransport: 'rest',
      activeDashboardWsConnection: null,
    };
    const inert = new Proxy(function inert() {}, {
      get: (_target, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : inert),
      set: () => true,
      apply: () => inert,
    });
    const scope = new Proxy(panel, {
      has: (target, key) => typeof key === 'string' && (key in target || !(key in globalThis)),
      get: (target, key) => (key in target ? Reflect.get(target, key) : key === Symbol.unscopables ? undefined : inert),
      set: (target, key, value) => Reflect.set(target, key, value),
    });
    const openHermesSession = vm.runInNewContext(`with (scope) { (${openFn}); }`, { scope });
    const opened = await openHermesSession({ id: 'local-desktop-1', source: 'local', title: 'Desktop session' });
    assert.equal(opened, false, `${code} must not silently fall back to REST`);
    assert.deepEqual(calls, ['socket', 'resume']);
    assert.equal(statuses[0]?.kind, 'error');
    assert.equal(panel.activeConversationTransport, 'rest', `${code} must restore previous REST transport`);
    assert.equal(panel.activeDashboardWsConnection, null, `${code} must not retain an uncommitted socket connection`);
    assert.equal(panel.activeSessionOpenRequestId, 0, `${code} must clear in-flight session open guard`);
  }
});

// --- Gap 4: Automatic upgrade of an open read-only Desktop session when WS connects ---

test('maybeUpgradeOpenForeignSessionToSocket upgrades the open Desktop session without duplicating or forking', async () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const regionStart = source.indexOf('let activeSessionOpenRequestId = 0;');
  assert.ok(regionStart > 0, 'maybeUpgradeOpenForeignSessionToSocket must exist');
  const start = source.indexOf('async function maybeUpgradeOpenForeignSessionToSocket(', regionStart);
  const region = source.slice(regionStart, source.indexOf('\n}\n', start) + 2);
  const upgraded = [];
  const context = {
    sending: false,
    activeConversationTransport: 'rest',
    settings: { sessionId: 'local-desktop-1' },
    availableSessions: [
      { id: 'local-desktop-1', source: 'local', title: 'Desktop session', transport: 'rest' },
      { id: 'api-1', source: 'api_server', title: 'API Chat' },
    ],
    readOnlyForeignChat: () => (context.settings.sessionId === 'local-desktop-1' && context.activeConversationTransport === 'rest' ? 'local' : ''),
    openHermesSession: async (session) => {
      upgraded.push({ id: session.id, transport: session.transport });
      context.activeConversationTransport = 'dashboard-ws';
      return true;
    },
  };
  vm.createContext(context);
  vm.runInContext(`${region}\nthis.upgrade = maybeUpgradeOpenForeignSessionToSocket;`, context);

  const client = { readyState: 1, readyPayload: { session_authority: true } };
  // Should skip while a turn is sending.
  context.sending = true;
  assert.equal(await context.upgrade({ client }), false);
  context.sending = false;
  // Should skip while another session navigation is in flight.
  vm.runInContext('activeSessionOpenRequestId = 7;', context);
  assert.equal(await context.upgrade({ client }), false);
  vm.runInContext('activeSessionOpenRequestId = 0;', context);
  // Should upgrade the exact same Desktop session and clear any cached transport: 'rest'.
  assert.equal(await context.upgrade({ client }), true);
  assert.deepEqual(upgraded, [{ id: 'local-desktop-1', transport: '' }]);
  // Should not re-upgrade once already on dashboard-ws or for the same client again.
  assert.equal(await context.upgrade({ client }), false);
  // Should skip non-foreign api_server sessions.
  context.activeConversationTransport = 'rest';
  context.settings.sessionId = 'api-1';
  assert.equal(await context.upgrade({ client: { readyState: 1, readyPayload: { session_authority: true } } }), false);
  assert.deepEqual(upgraded, [{ id: 'local-desktop-1', transport: '' }]);
});

// --- End-to-end deterministic local mock Gateway tests ---

test('end-to-end: 404 webapp-socket-ticket falls back to native_pkce ws-ticket, continues 200-msg Desktop chat, syncs Desktop, and supports Chrome-created shared chat', async () => {
  const gw = createMockSharedGateway({ sessionHistoryCount: 200 });
  const { baseUrl, wsUrl } = await gw.listen();
  const chromeClient = createGatewayClient({ WebSocketImpl: WebSocket, requestTimeoutMs: 5_000, readyTimeoutMs: 5_000 });
  const desktopClient = createGatewayClient({ WebSocketImpl: WebSocket, requestTimeoutMs: 5_000, readyTimeoutMs: 5_000 });

  try {
    // 1. Capability discovery reports session authority despite /health version: "unknown".
    const health = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(health.version, 'unknown');
    const rawCaps = await (await fetch(`${baseUrl}/v1/capabilities`, {
      headers: { Authorization: 'Bearer test-api-key' },
    })).json();
    const caps = normalizeGatewayCapabilities(rawCaps, { healthOk: true, hasApiKey: true });
    assert.equal(caps.apiSessionAuthority, true);
    assert.equal(gatewayRefusesForeignRestTurns({ capabilities: caps, version: health.version }), true);

    // 2. Missing /api/browser-extension/webapp-socket-ticket returns 404 -> ABSENT (never hangs or throws).
    const gatewayTickets = createWebappGatewayTickets({
      getConnection: () => ({ gatewayUrl: baseUrl, token: 'test-api-key', local: true }),
    });
    const absent = await gatewayTickets.socketTicket();
    assert.equal(absent.ok, false);
    assert.equal(absent.reason, WEBAPP_TICKET_REASONS.ABSENT);

    // 3. Authenticated owner obtains one-use ws-ticket via native_pkce contract.
    const store = createAccountStore({ storageArea: createMemoryStorage(), locks: { request: (_n, fn) => fn() } });
    await store.save({
      origin: baseUrl,
      connectionKey: `local-api|${baseUrl}`,
      accessToken: 'test-access-token',
      refreshToken: 'test-refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      provider: 'nous',
      userId: 'owner-1',
    });
    const account = createHermesAccount({ store });

    const desktopDial = await dialWithAccountTicket({
      connect: (ep, protos) => desktopClient.connect(ep, protos),
      mint: () => account.mintWsTicket(baseUrl),
      endpoint: wsUrl,
      protocolsFor: gatewayWebSocketProtocols,
    });
    assert.equal(desktopDial.ok, true);

    const chromeDial = await dialWithAccountTicket({
      connect: (ep, protos) => chromeClient.connect(ep, protos),
      mint: () => account.mintWsTicket(baseUrl),
      endpoint: wsUrl,
      protocolsFor: gatewayWebSocketProtocols,
    });
    assert.equal(chromeDial.ok, true);

    // 4. Unauthorized client (no/bad ticket) is rejected by /api/ws.
    const unauthClient = createGatewayClient({ WebSocketImpl: WebSocket, requestTimeoutMs: 2_000, readyTimeoutMs: 2_000 });
    await assert.rejects(() => unauthClient.connect(wsUrl, gatewayWebSocketProtocols('forged-ticket')));

    // 5. Foreign profile request is rejected with profile_mismatch.
    await assert.rejects(
      () => chromeClient.request('session.resume', { session_id: 'local-desktop-1', profile: 'foreign-profile' }),
      /profile_mismatch/,
    );

    // 6. Both Desktop and Chrome attach to the exact same 200-message source=local session.
    const desktopEvents = [];
    const desktopDone = new Promise((resolve) => {
      desktopClient.on('message.complete', (p) => {
        desktopEvents.push(p);
        resolve(p);
      });
    });
    const desktopResume = await desktopClient.request('session.resume', { session_id: 'local-desktop-1', profile: 'default' });
    assert.equal(desktopResume.messages.length, 200);

    const chromeResume = await chromeClient.request('session.resume', { session_id: 'local-desktop-1', profile: 'default' });
    assert.equal(chromeResume.stored_session_id, 'local-desktop-1');
    assert.equal(chromeResume.messages.length, 200);
    assert.equal(chromeResume.info.model, 'configured-model');

    // 7. Chrome continues the Desktop conversation: history intact, 1 model call, Desktop synced live.
    const chromeDone = new Promise((resolve) => chromeClient.on('message.complete', resolve));
    const submitReceipt = await chromeClient.request('prompt.submit', {
      session_id: chromeResume.session_id,
      text: 'Question about the article',
      submission_id: 'sub-1',
    });
    assert.equal(submitReceipt.ok, true);
    const [completed] = await Promise.all([chromeDone, desktopDone]);
    assert.equal(completed.payload.content, 'Shared reply to: Question about the article');
    assert.equal(gw.getLlmCalls(), 1);
    assert.equal(gw.getSession('local-desktop-1').messages.length, 202);
    assert.equal(gw.getSession('local-desktop-1').source, 'local');
    assert.equal(desktopEvents.length, 1);
    assert.equal(desktopEvents[0].payload.session_id, 'local-desktop-1');

    // No unsupported REST foreign-surface write was ever attempted.
    const restWrites = gw.getRestRequests().filter((r) => r.path.includes('/chat/stream'));
    assert.equal(restWrites.length, 0);

    // 8. Chrome-created session is visible and continuable by Desktop.
    const created = await chromeClient.request('session.create', { source: 'gui', profile: 'default', title: 'From Chrome' });
    assert.equal(created.stored_session_id, 'gui-2');
    const desktopList = await desktopClient.request('session.list', { profile: 'default' });
    assert.ok(desktopList.sessions.some((s) => s.id === 'gui-2'));
    const desktopOpenChrome = await desktopClient.request('session.resume', { session_id: 'gui-2', profile: 'default' });
    assert.equal(desktopOpenChrome.stored_session_id, 'gui-2');

    // 9. Gateway restart disconnect + expired auth return session-expired (never silent REST fallback).
    gw.disconnectAllSockets();
    gw.expireAuth();
    const expiredTicket = await account.mintWsTicket(baseUrl);
    assert.equal(expiredTicket.ok, false);
    assert.equal(expiredTicket.reason, 'session-expired');
    assert.equal(foreignChatNoticeMode({
      accountOffer: { available: true, signedIn: false },
      accountNotice: expiredTicket.reason,
    }), 'session-expired');
  } finally {
    chromeClient.close();
    desktopClient.close();
    await gw.close();
  }
});
