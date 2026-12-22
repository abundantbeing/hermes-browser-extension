import assert from 'node:assert/strict';
import test from 'node:test';

import { createSessionOptions } from '../extension/lib/session-options-controller.mjs';

function setup({ answer = { ok: true }, rows = null, archivedRows = null, session = undefined, stored = {} } = {}) {
  const state = { scope: 'home', current: '', sessions: [{ id: 'a', title: 'Plan', lastActive: 10 }, { id: 'b', title: 'Books', lastActive: 5 }], stored: { ...stored }, sent: [], changes: 0 };
  const route = { id: 'route', change: async (id, flags) => { state.sent.push([id, flags]); return answer; }, remove: async (id) => { state.sent.push([id, 'delete']); return answer; } };
  const options = createSessionOptions({
    routes: () => [route],
    scope: () => state.scope,
    storageKey: () => `marks:${state.scope}`,
    storage: { get: async (key) => ({ [key]: state.stored[key] }), set: async (values) => Object.assign(state.stored, values) },
    readRows: async ({ archived }) => (archived ? archivedRows : rows),
    readSession: async () => session,
    patchSession: (id, change) => { state.sessions = state.sessions.map((item) => (item.id === id ? { ...item, ...change } : item)); },
    dropSession: (id) => { state.sessions = state.sessions.filter((item) => item.id !== id); },
    currentSessionId: () => state.current,
    onChange: () => { state.changes += 1; },
    now: () => 1_000_000_000_000_0,
  });
  return { state, options, list: () => options.decorate(state.sessions) };
}

test('a change shows at once, and goes back when Hermes refuses it', async () => {
  const good = setup();
  const saving = good.options.change(good.state.sessions[0], { pinned: true });
  await good.options.ready();
  await Promise.resolve();
  assert.equal(good.list()[0].pinned, true);
  assert.equal((await saving).ok, true);
  assert.equal(good.list()[0].pinned, true);
  const bad = setup({ answer: { ok: false, reason: 'failed' } });
  assert.equal((await bad.options.change(bad.state.sessions[0], { archived: true })).ok, false);
  assert.deepEqual(bad.list().map((item) => [item.id, item.pinned, item.unread]), [['a', false, false], ['b', false, false]]);
  assert.deepEqual(bad.options.archived().sessions, []);
});

test('an archived session leaves the list, waits in the archive and can come back', async () => {
  const { state, options, list } = setup();
  await options.change(state.sessions[0], { archived: true });
  assert.deepEqual(list().map((item) => item.id), ['b']);
  const [archived] = options.archived().sessions;
  assert.deepEqual([archived.id, archived.title, options.archived().partial], ['a', 'Plan', true]);
  await options.change(archived, { archived: false });
  assert.deepEqual(list().map((item) => item.id), ['a', 'b']);
  assert.deepEqual(options.archived().sessions, []);
  assert.deepEqual(state.sent, [['a', { pinned: false, archived: true }], ['a', { archived: false }]]);
});

test('the archive Hermes lists replaces the remembered one, and a mark Hermes contradicts goes away', async () => {
  const listed = setup({ rows: [{ id: 'a', pinned: true, unread: true, lastActive: 99 }], archivedRows: [{ id: 'z', title: 'Old' }] });
  await listed.options.refresh();
  assert.deepEqual([listed.options.archived().partial, listed.options.archived().sessions.map((item) => item.id)], [false, ['z']]);
  assert.deepEqual(listed.list().map((item) => [item.id, item.pinned, item.unread]), [['a', true, true], ['b', false, false]]);
  const stored = { 'marks:home': { archived: { a: { title: 'Plan', at: 1 } } } };
  const restored = setup({ stored, session: { id: 'a', archived: false } });
  await restored.options.refresh();
  assert.deepEqual(restored.options.archived().sessions, []);
  const unknown = setup({ stored, session: undefined });
  await unknown.options.refresh();
  assert.equal(unknown.options.archived().sessions.length, 1, 'no answer is not a reason to forget it');
});

test('opening a session marks it read, and new replies in the open one never count as unread', async () => {
  const { state, options, list } = setup({ rows: [{ id: 'a', unread: true, lastActive: 99 }, { id: 'b', unread: true, lastActive: 99 }] });
  state.current = 'b';
  await options.refresh();
  assert.deepEqual(list().map((item) => item.unread), [true, false]);
  assert.deepEqual(state.sent, [['b', { unread: false }]]);
  await options.opened(state.sessions[0]);
  assert.deepEqual(state.sent.at(-1), ['a', { unread: false }]);
  state.current = 'a';
  await options.change(state.sessions[0], { unread: true });
  assert.equal(list()[0].unread, true, 'marking the open session unread yourself holds');
});

test('a deleted session leaves every list, and marks never cross to another connection', async () => {
  const { state, options, list } = setup();
  await options.change(state.sessions[1], { unread: true });
  await options.remove(state.sessions[0]);
  assert.deepEqual(list().map((item) => item.id), ['b']);
  state.scope = 'work';
  assert.equal(list()[0].unread, true, 'the row itself still says so until the list reloads');
  state.sessions = [{ id: 'b', title: 'Same id elsewhere' }];
  await options.ready();
  assert.equal(list()[0].unread, false);
  state.scope = 'home';
  await options.ready();
  list();
  await options.ready();
  assert.equal(list()[0].unread, true);
});
