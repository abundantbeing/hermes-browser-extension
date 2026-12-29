import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const fn = (name) => {
  const found = panel.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0];
  assert.ok(found, `${name} must exist`);
  return found;
};

function settleContext(overrides = {}) {
  const calls = [];
  const ctx = vm.createContext({
    liveIdForRunSettle: () => '', activeDashboardWsConnection: null, promptController: { settleScope: () => {} },
    activeRunControl: { phase: 'terminal', writerLease: 'released', sessionId: 'atlas-1', scopeRevisionId: 1 },
    RUN_CONTROL_PHASES: { TERMINAL: 'terminal' }, activeAbortController: null, activeRunId: 'run-1',
    pendingSteerText: 'keep it under $500', sending: true, runControlGeneration: 4,
    localRunIsViewed: () => true, updateComposerBusyState: () => {}, renderContextWindow: () => {},
    recheckBuildIdentityAfterUpdateTurn: () => {}, queuedTurn: null,
    shouldAutoFlushQueuedTurn: () => { calls.push('flush-check'); return false; },
    flushQueuedTurnForSession: async () => {},
    refreshActiveSessionHistoryQuietly: async (generation, options) => { calls.push(['refresh', generation, options]); return true; },
    ...overrides,
  });
  vm.runInContext(fn('settleActiveRunTerminal'), ctx);
  return { ctx, calls };
}

test('a turn that took a steer reloads its history so the steer stays in the transcript', async () => {
  const { ctx, calls } = settleContext();
  await vm.runInContext('settleActiveRunTerminal()', ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['refresh', 4, { turnRan: true }], 'flush-check']);
  assert.equal(ctx.pendingSteerText, '');
});

test('a turn without a steer keeps the transcript it streamed', async () => {
  const { ctx, calls } = settleContext({ pendingSteerText: '' });
  await vm.runInContext('settleActiveRunTerminal()', ctx);
  assert.deepEqual(calls, ['flush-check']);
});

test('a steered turn in a new chat reloads even before the chat list knows the chat', async () => {
  const fetched = [];
  const ctx = vm.createContext({
    settings: { sessionId: 'atlas-new' }, sending: false, activeGroupProjection: null, availableSessions: [], messages: [{ role: 'user' }],
    runControlGeneration: 2, runControlGenerationMatches: (a, b) => a === b,
    isUnsavedBrowserDraftSession: () => true, usesDashboardWsChatTransport: () => false,
    fetchSessionMessagesQuietly: async (id) => { fetched.push(id); return { messages: [{ role: 'user', display_kind: 'steer' }] }; },
    commitFetchedSessionMessages: async () => true,
  });
  vm.runInContext(fn('refreshActiveSessionHistoryQuietly'), ctx);
  assert.equal(await vm.runInContext('refreshActiveSessionHistoryQuietly(2)', ctx), false);
  assert.equal(await vm.runInContext('refreshActiveSessionHistoryQuietly(2, { turnRan: true })', ctx), true);
  assert.deepEqual(fetched, ['atlas-new']);
});
