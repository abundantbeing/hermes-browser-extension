import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SESSION_MARKS_LIMIT,
  applySessionFlags,
  archivedSessionRows,
  changeSessionFlags,
  createApiSessionRoute,
  createDashboardSessionRoute,
  createSocketSessionRoute,
  createTabSessionRoute,
  deleteSession,
  markSession,
  normalizeSessionMarks,
  sessionExportFilename,
  sessionExportPayload,
  sessionFailureKey,
  sessionFlagChange,
} from '../extension/lib/session-options.mjs';
import { sessionMutationFence, sessionRequestInPage, runSessionRequestViaTab } from '../extension/lib/dashboard-bridge.mjs';

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const httpError = (status, detail) => Object.assign(new Error(`dashboard-${status}`), { status, detail });

function authoritySocket({ refusals = [], running = false } = {}) {
  const calls = [];
  return {
    calls,
    readyState: 1,
    readyPayload: { session_authority: true },
    async request(method, params) {
      calls.push([method, params]);
      if (method === 'session.resume') return { session_id: params.session_id, subscription_id: 'sub-1', revision: 7 + calls.length, execution_generation: 2, execution_state: running ? 'running' : 'idle' };
      if (method === 'session.mutate' && refusals.length) throw Object.assign(new Error('refused'), { data: { reason: refusals.shift() } });
      return { ok: true };
    },
  };
}

test('an API key connection saves pin, unread and archive with one PATCH and deletes with DELETE', async () => {
  const calls = [];
  const route = createApiSessionRoute({ request: async (path, options) => { calls.push([path, options.method, options.body]); return json(200, { ok: true }); } });
  assert.equal((await changeSessionFlags([route], 's 1', { pinned: true })).ok, true);
  assert.equal((await changeSessionFlags([route], 's 1', { archived: true })).ok, true);
  assert.equal((await deleteSession([route], 's 1')).ok, true);
  assert.deepEqual(calls, [
    ['/api/sessions/s%201', 'PATCH', '{"pinned":true}'],
    ['/api/sessions/s%201', 'PATCH', '{"archived":true,"pinned":false}'],
    ['/api/sessions/s%201', 'DELETE', undefined],
  ]);
  assert.deepEqual(sessionFlagChange({ unread: false, hidden: true, title: ' New ' }), { unread: false, title: 'New' });
  assert.equal((await changeSessionFlags([route], 's 1', { hidden: true })).ok, false, 'nothing else can be changed through here');
});

test('the local dashboard gets every change fenced by a fresh revision, and one retry when it moved', async () => {
  const calls = [];
  let revision = 3;
  const route = createDashboardSessionRoute({
    fence: (snapshot) => sessionMutationFence(snapshot, 'req'),
    profile: () => 'scout',
    request: async (path, options) => {
      if (path.includes('mutation-snapshot')) { revision += 1; return { runtime_revision: revision, runtime_generation: 1 }; }
      calls.push([path, options.method, options.body]);
      if (calls.length === 1) throw httpError(409, '{"detail":{"reason":"revision_conflict"}}');
      return { ok: true };
    },
  });
  assert.equal((await changeSessionFlags([route], 's1', { unread: true })).ok, true);
  assert.deepEqual(calls.map(([, , body]) => body), [
    { unread: true, profile: 'scout', request_id: 'req', expected_revision: 4, expected_generation: 1 },
    { unread: true, profile: 'scout', request_id: 'req', expected_revision: 5, expected_generation: 1 },
  ]);
  assert.equal((await deleteSession([route], 's1')).ok, true);
  assert.deepEqual(calls.at(-1), ['/api/sessions/s1?profile=scout&request_id=req&expected_revision=6&expected_generation=1', 'DELETE', undefined]);
});

test('a session socket changes the stored session through session.mutate and lets go of it afterwards', async () => {
  const socket = authoritySocket({ refusals: ['revision_conflict'] });
  const route = createSocketSessionRoute({ client: () => socket, newRequestId: () => 'req' });
  assert.equal((await changeSessionFlags([route], 's1', { pinned: true })).ok, true);
  assert.deepEqual(socket.calls.map(([method]) => method), ['session.resume', 'session.mutate', 'session.detach', 'session.resume', 'session.mutate', 'session.detach']);
  assert.deepEqual(socket.calls[4][1], { session_id: 's1', request_id: 'req', expected_revision: 11, expected_generation: 2, operation: 'sidebar', payload: { pinned: true } });
  const busy = authoritySocket({ running: true });
  const refused = await deleteSession([createSocketSessionRoute({ client: () => busy })], 's1');
  assert.equal(refused.ok, false);
  assert.equal(sessionFailureKey(refused.failures), 'history.running');
  assert.equal(busy.calls.some(([method]) => method === 'session.mutate'), false, 'a running session is never deleted');
});

test('an older dashboard socket archives and deletes, and says it cannot do the rest', async () => {
  const calls = [];
  const client = { readyState: 1, readyPayload: {}, request: async (method, params) => { calls.push([method, params]); return {}; } };
  const route = createSocketSessionRoute({ client: () => client, profile: () => 'scout' });
  assert.equal((await changeSessionFlags([route], 's1', { archived: true })).ok, true);
  assert.equal((await deleteSession([route], 's1')).ok, true);
  assert.deepEqual(calls, [
    ['session.archive', { session_id: 's1', profile: 'scout', archived: true }],
    ['session.delete', { session_id: 's1', profile: 'scout' }],
  ]);
  const pin = await changeSessionFlags([route], 's1', { pinned: true });
  assert.equal(sessionFailureKey(pin.failures), 'history.unsupported');
});

test('a busy session stops the search for another way, any other refusal tries the next route', async () => {
  const tried = [];
  const route = (id, result) => ({ id, change: async () => { tried.push(id); return result; }, remove: async () => { tried.push(id); return result; } });
  const busy = createApiSessionRoute({ request: async () => json(409, { error: { code: 'session_active_turn' } }) });
  const stopped = await deleteSession([busy, route('second', { ok: true })], 's1');
  assert.equal(stopped.ok, false);
  assert.deepEqual(tried, []);
  const next = await changeSessionFlags([route('first', { ok: false, reason: 'missing' }), route('second', { ok: true })], 's1', { pinned: true });
  assert.equal(next.ok, true);
  assert.deepEqual(tried, ['first', 'second']);
});

test('a session counts as deleted only when every route says it is gone', async () => {
  const gone = createApiSessionRoute({ request: async () => json(404, { error: { code: 'session_not_found' } }) });
  const offline = createDashboardSessionRoute({ request: async () => { throw httpError(0, 'offline'); } });
  assert.deepEqual([(await deleteSession([gone], 's1')).ok, (await deleteSession([gone, offline], 's1')).ok, (await deleteSession([], 's1')).ok], [true, false, false]);
});

test('a hosted dashboard is changed inside its own signed-in tab, with or without a page token', async () => {
  for (const token of ['tok', '']) {
    const requests = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      requests.push([options.method, String(url), options.headers, options.body ? JSON.parse(options.body) : null]);
      if (String(url) === 'https://hermes.example/base') return { ok: true, status: 200, text: async () => (token ? `window.__HERMES_SESSION_TOKEN__="${token}"` : '<html></html>') };
      if (String(url).includes('mutation-snapshot')) return json(200, { runtime_revision: 9, runtime_generation: 4 });
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    };
    try {
      const result = await sessionRequestInPage({ baseUrl: 'https://hermes.example/base/', action: 'change', sessionId: 's/1', flags: { archived: true }, profile: 'scout' });
      assert.deepEqual(result, { ok: true, payload: { ok: true } });
      const [method, url, headers, body] = requests.at(-1);
      assert.equal(method, 'PATCH');
      assert.equal(url, 'https://hermes.example/base/api/sessions/s%2F1?profile=scout');
      assert.equal(headers['X-Hermes-Session-Token'], token || undefined);
      assert.deepEqual({ ...body, request_id: typeof body.request_id }, { archived: true, profile: 'scout', request_id: 'string', expected_revision: 9, expected_generation: 4 });
      await sessionRequestInPage({ baseUrl: 'https://hermes.example/base', action: 'list', query: { archived: 'only', limit: 5 } });
      assert.equal(requests.at(-1)[1], 'https://hermes.example/base/api/sessions?archived=only&limit=5');
    } finally {
      globalThis.fetch = realFetch;
    }
  }
  const missing = await runSessionRequestViaTab({ tabsApi: { query: async () => [] }, scriptingApi: { executeScript: async () => [] }, baseUrl: 'https://hermes.example', action: 'delete', sessionId: 's1' });
  const viaTab = await deleteSession([createTabSessionRoute({ run: async () => missing })], 's1');
  assert.equal(sessionFailureKey(viaTab.failures), 'history.sign_in_tab');
});

test('what Hermes cannot list is remembered here: unread, archived and pinned, within a limit', () => {
  let marks = markSession({}, { id: 'a', title: 'Plan' }, { unread: true }, 5);
  marks = markSession(marks, { id: 'b', title: 'Books', source: 'desktop', messageCount: 4, lastActive: 90 }, { archived: true, pinned: false }, 6);
  const [a, b, c] = applySessionFlags([{ id: 'a', pinned: null, unread: null }, { id: 'b', pinned: true, unread: false }, { id: 'c' }], { marks });
  assert.deepEqual([a.unread, a.pinned, b.unread, b.pinned, c.unread, c.pinned], [true, false, false, true, false, false]);
  const [reported] = applySessionFlags([{ id: 'a' }], { marks, flags: new Map([['a', { unread: false }]]) });
  assert.equal(reported.unread, false, 'what Hermes reports wins');
  assert.deepEqual(archivedSessionRows({ marks }), { partial: true, sessions: [{ id: 'b', title: 'Books', source: 'desktop', messageCount: 4, lastActive: 90, archived: true }] });
  assert.deepEqual(archivedSessionRows({ rows: [], marks }), { sessions: [], partial: false });
  assert.deepEqual(markSession(marks, { id: 'b' }, { deleted: true }).archived, {});
  assert.deepEqual(normalizeSessionMarks('junk'), { unread: {}, pinned: {}, archived: {} });
  for (let index = 0; index < SESSION_MARKS_LIMIT + 20; index += 1) marks = markSession(marks, { id: `n${index}` }, { unread: true }, 100 + index);
  assert.equal(Object.keys(marks.unread).length, SESSION_MARKS_LIMIT);
  assert.equal(Object.hasOwn(marks.unread, 'a'), false, 'the oldest goes first');
});

test('an export is the same JSON Hermes Desktop writes, under a file name every system accepts', () => {
  const payload = sessionExportPayload({ sessionId: 's1', title: 'Plan', session: { id: 's1' }, messages: [{ role: 'user', content: 'Hi' }], now: new Date(0) });
  assert.deepEqual(payload, { exported_at: '1970-01-01T00:00:00.000Z', session_id: 's1', title: 'Plan', session: { id: 's1' }, message_count: 1, messages: [{ role: 'user', content: 'Hi' }] });
  assert.equal(sessionExportFilename('hermes-20261221-abcdef12', 'Q4: plan / "budget"?'), 'q4-plan-budget-abcdef12.json');
  assert.equal(sessionExportFilename('x', '../..'), 'session-x.json');
  assert.equal(sessionExportFilename('abcdefghij', '予算の計画'), '予算の計画-cdefghij.json');
});
