// A REST turn's own usage is what that turn spent, not how full the session is, so the meter asks Hermes
// again once a REST turn ends: over a session socket Hermes answers session.stats with the session's real
// occupancy. Socket turns already re-measure on message.complete and are not asked twice. The panel's REAL
// applyTurnRuntimePayload is sliced from extension/sidepanel.js and run in a VM.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const start = source.indexOf('function applyTurnRuntimePayload(');
const end = source.indexOf('async function requestDashboardOriginTrust(', start);
assert.ok(start >= 0 && end > start, 'sidepanel.js still defines applyTurnRuntimePayload');
const code = source.slice(start, end);

function panel({ transport = 'rest', sessionId = 'atlas-chat' } = {}) {
  const refreshes = [];
  const timers = [];
  const snapshots = [];
  const context = vm.createContext({
    settings: { sessionId },
    captureDelegationRuntimePayload: () => {},
    applyPendingModelRuntimeAck: () => {},
    noteLiveReplyModel: () => {},
    applySessionRuntimeSnapshot: (input) => snapshots.push(input),
    usesDashboardWsChatTransport: () => transport === 'dashboard-ws',
    durableContextSessionId: (id) => String(id || '').trim(),
    refreshSessionContextTelemetry: (options) => { refreshes.push({ ...options }); return true; },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    String,
  });
  vm.runInContext(code, context);
  const fire = () => { for (const timer of timers.splice(0)) timer.fn(); };
  return { context, refreshes, timers, snapshots, fire, apply: (payload) => context.applyTurnRuntimePayload(payload) };
}

const restCompleted = {
  session_id: 'atlas-chat',
  status: 'completed',
  usage: { input_tokens: 12_335, output_tokens: 158, total_tokens: 12_493 },
  runtime: { provider: '', model: '', route_source: 'global' },
};

test('a finished REST turn asks Hermes for the session context again', () => {
  const p = panel();
  p.apply(restCompleted);
  assert.equal(p.snapshots.length, 1, 'the turn runtime is still applied');
  p.fire();
  assert.deepEqual(p.refreshes, [{ force: true }]);
});

test('a failed or stopped REST turn re-measures too: its prompt may still have reached the model', () => {
  for (const status of ['failed', 'cancelled']) {
    const p = panel();
    p.apply({ ...restCompleted, status });
    p.fire();
    assert.deepEqual(p.refreshes, [{ force: true }], status);
  }
});

test('a turn on the session socket is re-measured by its message.complete, not asked twice', () => {
  const p = panel({ transport: 'dashboard-ws' });
  p.apply({ ...restCompleted, status: 'completed' });
  p.fire();
  assert.deepEqual(p.refreshes, []);
});

test('a REST turn for a chat no longer on screen does not re-measure the chat that is', () => {
  const p = panel({ sessionId: 'quill-chat' });
  p.apply(restCompleted);
  p.fire();
  assert.deepEqual(p.refreshes, []);
});

test('a runtime update that is not the end of a turn asks nothing', () => {
  const p = panel();
  p.apply({ session_id: 'atlas-chat', runtime: { model: 'atlas-model' } });
  p.fire();
  assert.deepEqual(p.refreshes, []);
});
