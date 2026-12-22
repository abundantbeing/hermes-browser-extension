// When a session moves to another model, the window Hermes last reported belongs to the old model. Hermes
// itself forgets it: right after a switch session.stats answers no window (context_length null) and the
// breakdown no context_max, until the next turn runs on the new model. The meter must not keep showing the
// old model's window as measured meanwhile. Fixtures are session.stats / session.context_breakdown answers
// from a Hermes 1.0.8 session authority before a switch, right after it and after the next turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

import * as store from '../extension/lib/session-context-store.mjs';
import { buildContextUsageView } from '../extension/lib/context-usage-view.mjs';
import * as common from '../extension/lib/common.mjs';

const statsBefore = {
  input_tokens: 11_938, output_tokens: 146, prompt_tokens: 11_938, last_prompt_tokens: 11_938, context_tokens: 12_084,
  context_length: 128_000, config_context_length: 128_000, context_source: 'provider_usage', compression_count: 0, model: 'atlas-small', provider: 'custom',
};
const statsAfterSwitch = {
  input_tokens: 0, output_tokens: 0, prompt_tokens: 0, last_prompt_tokens: 0, context_tokens: 0,
  context_length: null, config_context_length: null, context_source: null, compression_count: 0, model: '', provider: '',
};
const breakdownAfterSwitch = {
  categories: [{ id: 'system_prompt', label: 'System prompt', tokens: 2_818 }, { id: 'conversation', label: 'Conversation', tokens: 9_266 }],
  estimated_total: 12_380, context_max: 0, context_percent: 0, context_used: 12_084, context_estimated: false, context_source: 'provider_usage', model: '',
};
const statsAfterTurn = {
  input_tokens: 12_103, output_tokens: 146, prompt_tokens: 12_103, last_prompt_tokens: 12_103, context_tokens: 12_249,
  context_length: 400_000, config_context_length: 400_000, context_source: 'provider_usage', compression_count: 0, model: 'atlas-large', provider: 'custom',
};

const ID = 'local-atlas-session';
const view = (s, localLimit) => buildContextUsageView({ entry: store.sessionContextEntry(s, ID), local: { usedTokens: 0, limitTokens: localLimit }, translate: (text) => text });
const record = (s, kind, payload, at) => (kind === 'usage' ? store.recordContextUsage : store.recordContextBreakdown)(s, ID, payload, at).store;

test('forgetting a session window keeps the measured tokens and drops only the old window', () => {
  let s = record(store.emptySessionContextStore(), 'usage', statsBefore, 1);
  assert.equal(view(s, 400_000).limitTokens, 128_000);
  s = store.forgetContextWindow(s, ID, 2);
  const entry = store.sessionContextEntry(s, ID);
  assert.equal(entry.usage.usedTokens, 12_084);
  assert.equal(entry.usage.limitTokens, null);
  assert.equal(entry.usage.percent, null);
  const shown = view(s, 400_000);
  assert.equal(shown.usedTokens, 12_084, 'the transcript did not change, so the measured size stays');
  assert.equal(shown.limitTokens, 400_000, 'the window is the new model one the panel knows');
  assert.equal(shown.percent, 3);
});

test('Hermes answers with no window right after the switch, and that does not bring the old window back', () => {
  let s = record(store.emptySessionContextStore(), 'usage', statsBefore, 1);
  s = store.forgetContextWindow(s, ID, 2);
  s = record(s, 'usage', statsAfterSwitch, 3);
  s = record(s, 'breakdown', breakdownAfterSwitch, 4);
  const shown = view(s, 400_000);
  assert.equal(shown.limitTokens, 400_000);
  assert.equal(shown.usedTokens, 12_084);
  s = record(s, 'usage', statsAfterTurn, 5);
  const after = view(s, 0);
  assert.equal(after.limitTokens, 400_000, 'the next turn reports the new model window');
  assert.equal(after.usedTokens, 12_249);
});

test('forgetting a window for a session with no readings, or with no id, leaves the store as it was', () => {
  const empty = store.emptySessionContextStore();
  assert.equal(store.forgetContextWindow(empty, ID), empty);
  const s = record(empty, 'usage', statsBefore, 1);
  assert.equal(store.forgetContextWindow(s, ''), s);
});

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const between = (from, to) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `could not slice ${from}`);
  return source.slice(start, end);
};
const snapshotCode = between('function numericTokenField(', 'function syncActiveSessionRuntimeFromList(');

function panel({ model = 'atlas-small' } = {}) {
  let renders = 0;
  const context = vm.createContext({
    ...store,
    contextAccountingSnapshot: common.contextAccountingSnapshot,
    sessionContextStore: record(store.emptySessionContextStore(), 'usage', statsBefore, 1),
    settings: { sessionId: ID, modelContextTokens: 128_000 },
    activeSessionRuntime: { sessionId: ID, model, provider: 'custom', contextTokens: 128_000, usedTokens: 0, sessionSpendTokens: 0, inputTokens: 0, outputTokens: 0 },
    durableContextSessionId: (id) => String(id || '').trim(),
    scheduleSessionContextPersist: () => {},
    renderContextWindow: () => { renders += 1; },
    Number,
    String,
    Math,
  });
  vm.runInContext(snapshotCode, context);
  return { context, entry: () => store.sessionContextEntry(context.sessionContextStore, ID), renders: () => renders };
}

test('a confirmed switch to another model forgets the old window reported for that session', () => {
  const p = panel();
  p.context.applySessionRuntimeSnapshot({ sessionId: ID, runtime: { model: 'atlas-large', provider: 'custom', context_length: 400_000 }, source: 'Session model switch' });
  assert.equal(p.entry().usage.limitTokens, null);
  assert.equal(p.entry().usage.usedTokens, 12_084);
  assert.equal(p.context.activeSessionRuntime.contextTokens, 400_000);
  assert.ok(p.renders() >= 1);
});

test('a runtime that names the same model, or none, keeps the window Hermes reported', () => {
  for (const runtime of [{ model: 'atlas-small', provider: 'custom' }, { model: 'ATLAS-SMALL' }, {}]) {
    const p = panel();
    p.context.applySessionRuntimeSnapshot({ sessionId: ID, runtime, source: 'Hermes turn' });
    assert.equal(p.entry().usage.limitTokens, 128_000, JSON.stringify(runtime));
  }
});

test('the first model a freshly opened session learns is not a switch', () => {
  const p = panel({ model: '' });
  p.context.applySessionRuntimeSnapshot({ sessionId: ID, runtime: { model: 'atlas-small', provider: 'custom' }, source: 'Hermes session' });
  assert.equal(p.entry().usage.limitTokens, 128_000);
});

test('a switch made right after opening a session, before any turn, still drops the window measured on the old model', () => {
  const p = panel({ model: '' });
  p.context.applySessionRuntimeSnapshot({ sessionId: ID, runtime: { model: 'atlas-large', provider: 'custom', context_length: 400_000 }, source: 'Session model switch' });
  assert.equal(p.entry().usage.limitTokens, null);
  assert.equal(p.entry().usage.usedTokens, 12_084);
});
