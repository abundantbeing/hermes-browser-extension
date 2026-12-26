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

// Minimal RFC 6455 WebSocket upgrade helpers for deterministic local tests (zero external deps).
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeWsTextFrame(text, { masked = false } = {}) {
  const payload = Buffer.from(text, 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, (masked ? 0x80 : 0) | payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = (masked ? 0x80 : 0) | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = (masked ? 0x80 : 0) | 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  if (!masked) return Buffer.concat([header, payload]);
  const mask = crypto.randomBytes(4);
  const maskedPayload = Buffer.allocUnsafe(payload.length);
  for (let i = 0; i < payload.length; i += 1) maskedPayload[i] = payload[i] ^ mask[i % 4];
  return Buffer.concat([header, mask, maskedPayload]);
}

function createWsDecoder(onText, onClose) {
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
      else if (opcode === 0x08) onClose?.();
    }
  };
}

// Node 20 does not expose globalThis.WebSocket by default; this minimal client
// keeps the real HTTP upgrade + RFC 6455 test runnable without extra dependencies.
class NodeHttpWebSocket {
  constructor(url, protocols) {
    this.url = url;
    this.readyState = 0;
    this.protocol = '';
    this._listeners = new Map();
    this._socket = null;
    this._req = null;
    this._closed = false;

    const target = new URL(url);
    const key = crypto.randomBytes(16).toString('base64');
    const expectedAccept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
    const protocolList = Array.isArray(protocols) ? protocols.filter(Boolean) : (protocols ? [protocols] : []);
    const headers = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': key,
      ...(protocolList.length ? { 'Sec-WebSocket-Protocol': protocolList.join(', ') } : {}),
    };

    const req = http.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'wss:' ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers,
    });
    this._req = req;

    req.on('upgrade', (res, socket, head) => {
      if (this._closed) {
        socket.destroy();
        return;
      }
      if (res.headers['sec-websocket-accept'] !== expectedAccept) {
        socket.destroy();
        this._failAndClose(1006, 'Invalid Sec-WebSocket-Accept');
        return;
      }
      this._socket = socket;
      this.protocol = String(res.headers['sec-websocket-protocol'] || '');
      this.readyState = 1;
      const decoder = createWsDecoder(
        (text) => this._emit('message', { data: text }),
        () => this.close(),
      );
      socket.on('data', decoder);
      socket.on('error', () => {
        this._emit('error', {});
        this._finishClose(1006, '');
      });
      socket.on('close', () => {
        this._finishClose(1006, '');
      });
      this._emit('open', {});
      if (head?.length) decoder(head);
    });

    req.on('response', (res) => {
      res.resume();
      this._failAndClose(1006, `HTTP ${res.statusCode || 0}`);
    });

    req.on('error', () => {
      this._failAndClose(1006, '');
    });

    req.end();
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  send(data) {
    if (this.readyState !== 1 || !this._socket) throw new Error('WebSocket is not open');
    this._socket.write(encodeWsTextFrame(String(data), { masked: true }));
  }

  close(code = 1000, reason = '') {
    if (this._closed) return;
    this.readyState = 2;
    const req = this._req;
    const socket = this._socket;
    this._req = null;
    this._socket = null;
    if (socket) {
      try { socket.destroy(); } catch { /* already closed */ }
    } else if (req) {
      try { req.destroy(); } catch { /* already closed */ }
    }
    queueMicrotask(() => this._finishClose(code, reason));
  }

  _emit(type, event) {
    for (const fn of this._listeners.get(type) || []) fn(event);
  }

  _failAndClose(code, reason) {
    this._emit('error', {});
    this._finishClose(code, reason);
  }

  _finishClose(code, reason) {
    if (this._closed) return;
    this._closed = true;
    this.readyState = 3;
    this._emit('close', { code, reason });
  }
}

const TestWebSocket = typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : NodeHttpWebSocket;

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
      server.closeAllConnections?.();
      if (!server.listening) return;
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

test('shouldFallbackForeignOpenToRest preserves profile refusals and gates auth refusals by session and read-only mode', () => {
  const desktop = { id: 'local-desktop-1', source: 'local' };
  const apiChat = { id: 'api-1', source: 'api_server' };
  const jsonRpcProfileMismatch = Object.assign(new Error('profile mismatch'), { code: -32003, data: { reason: 'profile_mismatch' } });
  const jsonRpcPermDenied = Object.assign(new Error('denied'), { code: -32003, data: { reason: 'permission_denied' } });

  // profile_mismatch is always refused, including JSON-RPC error.data.reason and read-only mode.
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('profile_mismatch'), { code: 'profile_mismatch' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(jsonRpcProfileMismatch, { session: desktop, readOnlyFallback: true }), false);
  assert.equal(shouldFallbackForeignOpenToRest(jsonRpcProfileMismatch, { session: apiChat, readOnlyFallback: true }), false);

  // Without read-only fallback, explicit auth/permission refusals do not silently fall back to writable REST.
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('permission_denied'), { code: 'permission_denied' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('unauthorized'), { code: 'unauthorized' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('auth-failed'), { code: 'auth-failed' })), false);
  assert.equal(shouldFallbackForeignOpenToRest(new Error('permission_denied')), false);
  assert.equal(shouldFallbackForeignOpenToRest(jsonRpcPermDenied, { session: desktop, readOnlyFallback: false }), false);

  // With read-only fallback enabled on a foreign chat, REST read-only view stays reachable.
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('permission_denied'), { code: 'permission_denied' }), { session: desktop, readOnlyFallback: true }), true);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('unauthorized'), { code: 'unauthorized' }), { session: desktop, readOnlyFallback: true }), true);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('auth-failed'), { code: 'auth-failed' }), { session: desktop, readOnlyFallback: true }), true);
  assert.equal(shouldFallbackForeignOpenToRest(jsonRpcPermDenied, { session: desktop, readOnlyFallback: true }), true);

  // Non-foreign api_server / bot_room chats keep REST fallback on auth refusal.
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('unauthorized'), { code: 'unauthorized' }), { session: apiChat, readOnlyFallback: false }), true);
  assert.equal(shouldFallbackForeignOpenToRest(Object.assign(new Error('auth-failed'), { code: 'auth-failed' }), { session: { id: 'room-1', source: 'bot_room' }, readOnlyFallback: false }), true);

  // Transport disconnects remain eligible for fallback.
  assert.equal(shouldFallbackForeignOpenToRest(new Error('desktop-dashboard-not-found')), true);
  assert.equal(shouldFallbackForeignOpenToRest(new Error('WebSocket closed before gateway.ready and open')), true);
});

test('openHermesSession preserves read-only view on foreign auth refusal while rejecting profile_mismatch and writable fallback', async () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function openHermesSession(');
  const openFn = source.slice(start, source.indexOf('\n}\n', start) + 2);

  async function runOpenCase({ error, apiSessionAuthority, session = { id: 'local-desktop-1', source: 'local', title: 'Desktop session' } }) {
    const calls = [];
    const statuses = [];
    const panel = {
      scopeRevision: { current: () => 1, isCurrent: () => true },
      chooseOpenSessionTransport,
      sessionOwnedByAnotherApp,
      isSidePanelSessionId,
      shouldFallbackForeignOpenToRest,
      gatewayRefusesForeignRestTurns,
      readOnlyForeignChatSource,
      gatewayCapabilities: { apiSessionAuthority, sessionAuthority: false },
      connectedHermesVersion: () => 'unknown',
      gatewayQuirks: { isUnsupported: () => false },
      GATEWAY_QUIRK: { FOREIGN_CHAT_REST_TURN: 'foreign-chat-rest-turn' },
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
        throw error;
      },
      loadSessionMessages: async (_id, { transport }) => {
        calls.push(['history', transport]);
        return true;
      },
      setStatus: (kind, title, detail) => statuses.push({ kind, title, detail }),
      setPackedBrowserSettings: async () => {},
      saveSessionBindingForActiveScope: async () => {},
      activateCurrentDelegationSession: async () => {},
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
    const openHermesSession = vm.runInNewContext(`with (scope) { (${openFn}); }`, { scope, console });
    const opened = await openHermesSession(session);
    const readOnlySource = readOnlyForeignChatSource(
      panel.availableSessions.find((s) => s.id === panel.settings.sessionId),
      {
        transport: panel.activeConversationTransport,
        gatewayRefuses: gatewayRefusesForeignRestTurns({ capabilities: panel.gatewayCapabilities, version: 'unknown' }),
      },
    );
    return { opened, calls, statuses, panel, readOnlySource };
  }

  // On a session-authority gateway, permission_denied and unauthorized open read-only with sign-in offered.
  for (const code of ['permission_denied', 'unauthorized']) {
    const res = await runOpenCase({
      error: Object.assign(new Error(code), { code }),
      apiSessionAuthority: true,
    });
    assert.equal(res.opened, true, `${code} on authority gateway must keep read-only REST view`);
    assert.deepEqual(res.calls, ['socket', 'resume', ['history', 'rest']]);
    assert.equal(res.panel.activeConversationTransport, 'rest');
    assert.equal(res.panel.activeDashboardWsConnection, null);
    assert.equal(res.readOnlySource, 'local');
    assert.equal(foreignChatNoticeMode({
      accountOffer: { available: true, signedIn: false },
      accountNotice: '',
    }), 'sign-in-available');
    assert.equal(res.panel.activeSessionOpenRequestId, 0);
  }

  // Without session-authority (writable REST), permission_denied must still refuse hard.
  const writableRefused = await runOpenCase({
    error: Object.assign(new Error('permission_denied'), { code: 'permission_denied' }),
    apiSessionAuthority: false,
  });
  assert.equal(writableRefused.opened, false);
  assert.deepEqual(writableRefused.calls, ['socket', 'resume']);
  assert.equal(writableRefused.statuses[0]?.kind, 'error');
  assert.equal(writableRefused.panel.activeSessionOpenRequestId, 0);

  // profile_mismatch (including JSON-RPC error.data.reason) must always refuse hard.
  for (const err of [
    Object.assign(new Error('profile_mismatch'), { code: 'profile_mismatch' }),
    Object.assign(new Error('profile mismatch'), { code: -32003, data: { reason: 'profile_mismatch' } }),
  ]) {
    const res = await runOpenCase({ error: err, apiSessionAuthority: true });
    assert.equal(res.opened, false, 'profile_mismatch must never fall back to REST');
    assert.deepEqual(res.calls, ['socket', 'resume']);
    assert.equal(res.statuses[0]?.kind, 'error');
    assert.equal(res.panel.activeConversationTransport, 'rest');
    assert.equal(res.panel.activeDashboardWsConnection, null);
    assert.equal(res.panel.activeSessionOpenRequestId, 0);
  }
});

// --- Gap 4: Automatic upgrade of an open read-only Desktop session when WS connects ---

test('maybeUpgradeOpenForeignSessionToSocket upgrades the open Desktop session without duplicating or forking', async () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const regionStart = source.indexOf('let activeSessionOpenRequestId = 0;');
  assert.ok(regionStart > 0, 'maybeUpgradeOpenForeignSessionToSocket must exist');
  const regionEnd = source.indexOf('\n// Opens that socket in the background', regionStart);
  assert.ok(regionEnd > regionStart, 'upgrade region boundary must exist');
  const region = source.slice(regionStart, regionEnd);
  const upgraded = [];
  const client = { readyState: 1, readyPayload: { session_authority: true } };
  const context = {
    sending: false,
    activeConversationTransport: 'rest',
    profileWsConnection: { client },
    settings: { sessionId: 'local-desktop-1' },
    availableSessions: [
      { id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: 'default', transport: 'rest' },
      { id: 'api-1', source: 'api_server', title: 'API Chat', profile: 'default' },
    ],
    safeActiveProfile: () => 'default',
    readOnlyForeignChat: () => (context.settings.sessionId === 'local-desktop-1' && context.activeConversationTransport === 'rest' ? 'local' : ''),
    openHermesSession: async (session) => {
      upgraded.push({ id: session.id, transport: session.transport });
      context.activeConversationTransport = 'dashboard-ws';
      return true;
    },
  };
  vm.createContext(context);
  vm.runInContext(`${region}\nthis.upgrade = maybeUpgradeOpenForeignSessionToSocket;`, context);

  // Should skip while a turn is sending.
  context.sending = true;
  assert.equal(await context.upgrade(context.profileWsConnection), false);
  context.sending = false;
  // Should skip while another session navigation is in flight.
  vm.runInContext('activeSessionOpenRequestId = 7;', context);
  assert.equal(await context.upgrade(context.profileWsConnection), false);
  vm.runInContext('activeSessionOpenRequestId = 0;', context);
  // Should upgrade the exact same Desktop session and clear any cached transport: 'rest'.
  assert.equal(await context.upgrade(context.profileWsConnection), true);
  assert.deepEqual(upgraded, [{ id: 'local-desktop-1', transport: '' }]);
  // Should not re-upgrade once already on dashboard-ws or for the same client again.
  assert.equal(await context.upgrade(context.profileWsConnection), false);
  // Should skip non-foreign api_server sessions.
  context.activeConversationTransport = 'rest';
  context.settings.sessionId = 'api-1';
  const otherConn = { client: { readyState: 1, readyPayload: { session_authority: true } } };
  context.profileWsConnection = otherConn;
  assert.equal(await context.upgrade(otherConn), false);
  assert.deepEqual(upgraded, [{ id: 'local-desktop-1', transport: '' }]);
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 10) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

function createOpenUpgradeHarness({
  activeProfile = 'default',
  sessionProfile = 'default',
  initialSocketFailOnce = true,
  onReadRuntime = async () => null,
} = {}) {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const regionStart = source.indexOf('let activeSessionOpenRequestId = 0;');
  const regionEnd = source.indexOf('\n// Opens that socket in the background', regionStart);
  const openStart = source.indexOf('async function openHermesSession(');
  const openFn = source.slice(openStart, source.indexOf('\n}\n', openStart) + 2);
  const region = source.slice(regionStart, regionEnd);

  let socketFailRemaining = initialSocketFailOnce ? 1 : 0;
  let currentProfile = activeProfile;
  const establishCalls = [];
  const loadCalls = [];
  const statusCalls = [];

  const readyConnection = {
    client: { readyState: 1, readyPayload: { session_authority: true } },
    baseUrl: 'http://127.0.0.1:9120',
  };

  const panel = {
    scopeRevision: { current: () => 1, isCurrent: () => true },
    chooseOpenSessionTransport,
    sessionOwnedByAnotherApp,
    isSidePanelSessionId,
    shouldFallbackForeignOpenToRest,
    readOnlyForeignChatSource,
    gatewayRefusesForeignRestTurns,
    isRemoteWsMode: () => false,
    isNamedHermesProfile: () => false,
    shouldUseBotDashboardTransport: () => false,
    shouldPreserveDashboardTransport: () => true,
    safeActiveProfile: () => currentProfile,
    sessionLineage: { resolve: (id) => id },
    readLegacyForks: async () => ({}),
    resolveLegacyFork: () => null,
    liveSessionRows: new Map(),
    liveSessionRosterScope: '',
    liveSessionScopeKey: () => 'scope',
    normalizeHermesSessions: ({ sessions }) => sessions,
    sessionFieldsFromRuntime: () => ({}),
    readSessionRuntimeViaSocket: async (_socket, sessionId) => onReadRuntime(sessionId),
    takeParkedSteer: () => '',
    sending: false,
    sessionLoadRequestId: 0,
    activeGroupGeneration: 0,
    activeConversationTransport: 'rest',
    activeDashboardWsConnection: null,
    profileWsConnection: null,
    settings: { sessionId: '', sessionTitle: '' },
    availableSessions: [
      { id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: sessionProfile },
      { id: 'api-1', source: 'api_server', title: 'API Chat', profile: 'default' },
    ],
    readOnlyForeignChat() {
      const id = String(panel.settings.sessionId || '').trim();
      if (!id) return '';
      return readOnlyForeignChatSource(
        panel.availableSessions.find((session) => session.id === id),
        { transport: panel.activeConversationTransport, gatewayRefuses: true },
      );
    },
    ensureActiveDashboardWsConnection: async () => {
      if (!panel.profileWsConnection) throw new Error('desktop-dashboard-not-found');
      return panel.profileWsConnection;
    },
    establishGatewaySession: async ({ storedSessionId, profile }) => {
      establishCalls.push({ storedSessionId, profile });
      if (socketFailRemaining > 0) {
        socketFailRemaining -= 1;
        throw new Error('WebSocket closed before gateway.ready and open');
      }
      return { liveId: `live-${storedSessionId}`, storedId: storedSessionId, profile, runtime: null };
    },
    loadSessionMessages: async (id, options) => {
      loadCalls.push({ id, transport: options.transport });
      return true;
    },
    setStatus: (kind, title, detail) => statusCalls.push({ kind, title, detail }),
    setPackedBrowserSettings: async () => {},
    saveSessionBindingForActiveScope: async () => {},
    activateCurrentDelegationSession: async () => {},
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

  const api = vm.runInNewContext(
    `with (scope) {
      ${region}
      ${openFn}
      ({ openHermesSession, maybeUpgradeOpenForeignSessionToSocket });
    }`,
    { scope, queueMicrotask, console, Promise },
  );

  return {
    panel,
    api,
    readyConnection,
    establishCalls,
    loadCalls,
    statusCalls,
    setActiveProfile(next) { currentProfile = next; },
  };
}

test('deferred socket upgrade retries once an opening Desktop session settles on REST', async () => {
  const runtimeStarted = createDeferred();
  const runtimeGate = createDeferred();
  const h = createOpenUpgradeHarness({
    initialSocketFailOnce: true,
    onReadRuntime: async (sessionId) => {
      if (sessionId === 'local-desktop-1') {
        runtimeStarted.resolve();
        return runtimeGate.promise;
      }
      return null;
    },
  });

  // Start opening the Desktop session; initial WS connect fails and falls back to REST.
  h.panel.profileWsConnection = h.readyConnection;
  const opening = h.api.openHermesSession({ id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: 'default' });
  await runtimeStarted.promise;

  // While navigation is still in flight (activeSessionOpenRequestId !== 0), the socket reports ready.
  const immediateUpgrade = await h.api.maybeUpgradeOpenForeignSessionToSocket(h.readyConnection);
  assert.equal(immediateUpgrade, false, 'upgrade must defer while openHermesSession is in flight');

  // Once navigation settles on REST, the deferred upgrade must retry and move the same session to dashboard-ws.
  runtimeGate.resolve(null);
  assert.equal(await opening, true);
  await flushMicrotasks(40);

  assert.equal(h.panel.settings.sessionId, 'local-desktop-1');
  assert.equal(h.panel.activeConversationTransport, 'dashboard-ws');
  assert.equal(h.establishCalls.length, 2, 'must retry establishGatewaySession after REST settlement');
  assert.deepEqual(h.establishCalls[1], { storedSessionId: 'local-desktop-1', profile: 'default' });
});

test('switching away cancels a deferred socket upgrade without reopening or mutating the previous chat', async () => {
  const runtimeStarted = createDeferred();
  const runtimeGate = createDeferred();
  const h = createOpenUpgradeHarness({
    initialSocketFailOnce: true,
    onReadRuntime: async (sessionId) => {
      if (sessionId === 'local-desktop-1') {
        runtimeStarted.resolve();
        return runtimeGate.promise;
      }
      return null;
    },
  });

  h.panel.profileWsConnection = h.readyConnection;
  const openingDesktop = h.api.openHermesSession({ id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: 'default' });
  await runtimeStarted.promise;

  // Defer upgrade while Desktop session is opening.
  assert.equal(await h.api.maybeUpgradeOpenForeignSessionToSocket(h.readyConnection), false);

  // User switches away to an API chat before the Desktop open finishes.
  const openedApi = await h.api.openHermesSession({ id: 'api-1', source: 'api_server', title: 'API Chat', profile: 'default' });
  assert.equal(openedApi, true);
  await flushMicrotasks(40);

  // Release the stale Desktop read afterward.
  runtimeGate.resolve(null);
  assert.equal(await openingDesktop, false);
  await flushMicrotasks(40);

  assert.equal(h.panel.settings.sessionId, 'api-1');
  assert.equal(h.panel.activeConversationTransport, 'rest');
  assert.equal(h.establishCalls.length, 1, 'must not retry establishGatewaySession for the abandoned Desktop session');
});

test('deferred socket upgrade respects profile and active-connection guards at retry time', async () => {
  const firstStarted = createDeferred();
  const firstGate = createDeferred();
  const h = createOpenUpgradeHarness({
    activeProfile: 'default',
    sessionProfile: 'default',
    initialSocketFailOnce: true,
    onReadRuntime: async (sessionId) => {
      if (sessionId === 'local-desktop-1') {
        firstStarted.resolve();
        return firstGate.promise;
      }
      return null;
    },
  });

  h.panel.profileWsConnection = h.readyConnection;
  const opening = h.api.openHermesSession({ id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: 'default' });
  await firstStarted.promise;
  assert.equal(await h.api.maybeUpgradeOpenForeignSessionToSocket(h.readyConnection), false);

  // Switch active profile before the deferred upgrade runs.
  h.setActiveProfile('work');
  firstGate.resolve(null);
  assert.equal(await opening, true);
  await flushMicrotasks(40);
  assert.equal(h.panel.activeConversationTransport, 'rest', 'profile mismatch must block deferred upgrade');
  assert.equal(h.establishCalls.length, 1);

  // Clearing profileWsConnection (sign-out) before settlement also blocks the retry.
  const secondStarted = createDeferred();
  const secondGate = createDeferred();
  const h2 = createOpenUpgradeHarness({
    initialSocketFailOnce: true,
    onReadRuntime: async (sessionId) => {
      if (sessionId === 'local-desktop-1') {
        secondStarted.resolve();
        return secondGate.promise;
      }
      return null;
    },
  });
  h2.panel.profileWsConnection = h2.readyConnection;
  const opening2 = h2.api.openHermesSession({ id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: 'default' });
  await secondStarted.promise;
  assert.equal(await h2.api.maybeUpgradeOpenForeignSessionToSocket(h2.readyConnection), false);
  h2.panel.profileWsConnection = null;
  secondGate.resolve(null);
  assert.equal(await opening2, true);
  await flushMicrotasks(40);
  assert.equal(h2.panel.activeConversationTransport, 'rest', 'cleared connection must block deferred upgrade');
  assert.equal(h2.establishCalls.length, 1);
});

test('deferred socket upgrade handles background and viewed active turns and keeps failed upgrades quiet', async () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const regionStart = source.indexOf('let activeSessionOpenRequestId = 0;');
  const regionEnd = source.indexOf('\n// Opens that socket in the background', regionStart);
  const openStart = source.indexOf('async function openHermesSession(');
  const openFn = source.slice(openStart, source.indexOf('\n}\n', openStart) + 2);
  const settleStart = source.indexOf('async function settleActiveRunTerminal()');
  const settleFn = source.slice(settleStart, source.indexOf('\n}\n', settleStart) + 2);
  const region = source.slice(regionStart, regionEnd);

  function createTurnHarness({ blocksNavigation = false, upgradeError = null, sending = true, onEstablish = null } = {}) {
    const establishCalls = [];
    const statusCalls = [];
    const readyConnection = {
      client: { readyState: 1, readyPayload: { session_authority: true } },
      baseUrl: 'http://127.0.0.1:9120',
    };
    const panel = {
      scopeRevision: { current: () => 1, isCurrent: () => true },
      chooseOpenSessionTransport,
      sessionOwnedByAnotherApp,
      isSidePanelSessionId,
      shouldFallbackForeignOpenToRest,
      readOnlyForeignChatSource,
      gatewayRefusesForeignRestTurns,
      gatewayCapabilities: { apiSessionAuthority: true, sessionAuthority: false },
      connectedHermesVersion: () => 'unknown',
      gatewayQuirks: { isUnsupported: () => false },
      GATEWAY_QUIRK: { FOREIGN_CHAT_REST_TURN: 'foreign-chat-rest-turn' },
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
      sending,
      localTurnBlocksNavigation: () => panel.sending && blocksNavigation,
      RUN_CONTROL_PHASES: { TERMINAL: 'terminal' },
      activeRunControl: { phase: 'terminal', writerLease: 'released', sessionId: 'local-desktop-1', scopeRevisionId: 1 },
      liveIdForRunSettle: () => '',
      shouldAutoFlushQueuedTurn: () => false,
      sessionLoadRequestId: 0,
      activeGroupGeneration: 0,
      activeConversationTransport: 'rest',
      activeDashboardWsConnection: null,
      profileWsConnection: readyConnection,
      settings: { sessionId: 'local-desktop-1', sessionTitle: 'Desktop session' },
      availableSessions: [
        { id: 'local-desktop-1', source: 'local', title: 'Desktop session', profile: 'default' },
      ],
      readOnlyForeignChat() {
        const id = String(panel.settings.sessionId || '').trim();
        return readOnlyForeignChatSource(
          panel.availableSessions.find((s) => s.id === id),
          { transport: panel.activeConversationTransport, gatewayRefuses: true },
        );
      },
      ensureActiveDashboardWsConnection: async () => panel.profileWsConnection,
      establishGatewaySession: async ({ storedSessionId, profile }) => {
        establishCalls.push({ storedSessionId, profile });
        if (onEstablish) await onEstablish(storedSessionId);
        if (upgradeError) throw upgradeError;
        return { liveId: `live-${storedSessionId}`, storedId: storedSessionId, profile, runtime: null };
      },
      loadSessionMessages: async () => true,
      setStatus: (kind, title, detail) => statusCalls.push({ kind, title, detail }),
      setPackedBrowserSettings: async () => {},
      saveSessionBindingForActiveScope: async () => {},
      activateCurrentDelegationSession: async () => {},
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
    const api = vm.runInNewContext(
      `with (scope) {
        ${region}
        ${openFn}
        ${settleFn}
        ({ maybeUpgradeOpenForeignSessionToSocket, settleActiveRunTerminal });
      }`,
      { scope, console, Promise },
    );
    return { panel, api, readyConnection, establishCalls, statusCalls };
  }

  // Case 1: Background REST turn (sending=true, even when localTurnBlocksNavigation=false)
  // must defer the upgrade so REST reconciliation stays intact, then retry on settleActiveRunTerminal().
  const bg = createTurnHarness({ blocksNavigation: false, sending: true });
  assert.equal(await bg.api.maybeUpgradeOpenForeignSessionToSocket(bg.readyConnection), false);
  assert.equal(bg.panel.activeConversationTransport, 'rest');
  assert.equal(bg.establishCalls.length, 0);
  await bg.api.settleActiveRunTerminal();
  await flushMicrotasks(40);
  assert.equal(bg.panel.activeConversationTransport, 'dashboard-ws');
  assert.equal(bg.establishCalls.length, 1);

  // Case 2: Viewed turn blocking navigation also defers and retries on settleActiveRunTerminal().
  const viewed = createTurnHarness({ blocksNavigation: true, sending: true });
  assert.equal(await viewed.api.maybeUpgradeOpenForeignSessionToSocket(viewed.readyConnection), false);
  assert.equal(viewed.panel.activeConversationTransport, 'rest');
  assert.equal(viewed.establishCalls.length, 0);
  await viewed.api.settleActiveRunTerminal();
  await flushMicrotasks(40);
  assert.equal(viewed.panel.activeConversationTransport, 'dashboard-ws');
  assert.equal(viewed.establishCalls.length, 1);

  // Case 3: During an automatic background upgrade, REST/read-only state stays active until
  // establishGatewaySession() binds the target Desktop session.
  const resumeStarted = createDeferred();
  const resumeGate = createDeferred();
  const binding = createTurnHarness({
    sending: false,
    onEstablish: async () => {
      resumeStarted.resolve();
      return resumeGate.promise;
    },
  });
  const upgrading = binding.api.maybeUpgradeOpenForeignSessionToSocket(binding.readyConnection);
  await resumeStarted.promise;
  assert.equal(binding.panel.activeConversationTransport, 'rest', 'must stay on REST while session.resume is in flight');
  assert.equal(binding.panel.readOnlyForeignChat(), 'local', 'read-only submission guard must stay active until bound');
  resumeGate.resolve();
  assert.equal(await upgrading, true);
  assert.equal(binding.panel.activeConversationTransport, 'dashboard-ws');
  assert.equal(binding.panel.readOnlyForeignChat(), '');
  assert.equal(binding.readyConnection.wsStoredSessionId, 'local-desktop-1');

  // Case 4: Background upgrade refused with permission_denied stays read-only on REST without error status.
  const quiet = createTurnHarness({
    sending: false,
    upgradeError: Object.assign(new Error('permission_denied'), { code: 'permission_denied' }),
  });
  assert.equal(await quiet.api.maybeUpgradeOpenForeignSessionToSocket(quiet.readyConnection), false);
  assert.equal(quiet.panel.activeConversationTransport, 'rest');
  assert.equal(quiet.panel.activeDashboardWsConnection, null);
  assert.equal(quiet.statusCalls.length, 0, 'background upgrade refusal must not show unrequested error status');
});

// --- End-to-end deterministic local mock Gateway tests ---

async function runSharedGatewayScenario({ WebSocketImpl }) {
  const gw = createMockSharedGateway({ sessionHistoryCount: 200 });
  let chromeClient = null;
  let desktopClient = null;
  let unauthClient = null;

  try {
    const { baseUrl, wsUrl } = await gw.listen();
    chromeClient = createGatewayClient({ WebSocketImpl, requestTimeoutMs: 5_000, readyTimeoutMs: 5_000 });
    desktopClient = createGatewayClient({ WebSocketImpl, requestTimeoutMs: 5_000, readyTimeoutMs: 5_000 });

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
    unauthClient = createGatewayClient({ WebSocketImpl, requestTimeoutMs: 2_000, readyTimeoutMs: 2_000 });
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
    unauthClient?.close();
    chromeClient?.close();
    desktopClient?.close();
    await gw.close();
  }
}

test('end-to-end: 404 webapp-socket-ticket falls back to native_pkce ws-ticket, continues 200-msg Desktop chat, syncs Desktop, and supports Chrome-created shared chat', async () => {
  await runSharedGatewayScenario({ WebSocketImpl: TestWebSocket });
});

test('NodeHttpWebSocket works end-to-end and closes the mock gateway listener on setup failure', async () => {
  await runSharedGatewayScenario({ WebSocketImpl: NodeHttpWebSocket });

  const gw = createMockSharedGateway({ sessionHistoryCount: 1 });
  let client = null;
  await assert.rejects(async () => {
    try {
      await gw.listen();
      assert.equal(gw.server.listening, true);
      client = createGatewayClient({ WebSocketImpl: NodeHttpWebSocket });
      throw new Error('simulated setup failure');
    } finally {
      client?.close();
      await gw.close();
    }
  }, /simulated setup failure/);
  assert.equal(gw.server.listening, false);
});
