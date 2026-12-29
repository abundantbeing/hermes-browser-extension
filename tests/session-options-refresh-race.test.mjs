import assert from 'node:assert/strict';
import test from 'node:test';

import { createSessionOptions } from '../extension/lib/session-options-controller.mjs';

// The history sheet reads the lists, the person pins and archives, and only then does the older list arrive.
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function setup({ ok = true, answer = null } = {}) {
  const gate = deferred();
  const started = deferred();
  const sessions = [{ id: 's1' }, { id: 's2' }];
  const rows = { gateway: ['s1', 's2'], other: ['b1'] };
  let scope = 'gateway';
  const options = createSessionOptions({
    routes: () => [{
      id: 'rest',
      change: async () => {
        await answer;
        return ok ? { ok: true, id: 'rest' } : { ok: false, id: 'rest', reason: 'failed' };
      },
      remove: async () => ({ ok: true, id: 'rest' }),
    }],
    scope: () => scope,
    storageKey: () => `marks:${scope}`,
    readRows: async ({ archived }) => {
      const list = archived ? [] : rows[scope].map((id) => ({ id, pinned: false }));
      started.resolve();
      await gate.promise;
      return list;
    },
    patchSession: (id, change) => Object.assign(sessions.find((row) => row.id === id) || {}, change),
    dropSession: (id) => {
      const at = sessions.findIndex((row) => row.id === id);
      if (at >= 0) sessions.splice(at, 1);
    },
  });
  const view = () => ({
    listed: options.decorate(sessions).map((row) => `${row.id}${row.pinned ? ':pinned' : ''}`),
    archived: options.archived().sessions.map((row) => row.id),
  });
  return { options, sessions, view, release: gate.resolve, started: started.promise, switchTo: (next) => { scope = next; } };
}

test('a pin and an archive made while the list is being read survive the older list', async () => {
  const { options, sessions, view, release, started } = setup();
  const refreshing = options.refresh();
  await started;
  await options.change(sessions[0], { pinned: true });
  await options.change(sessions[1], { archived: true });
  release();
  await refreshing;
  assert.deepEqual(view(), { listed: ['s1:pinned'], archived: ['s2'] });
});

test('a change the gateway refused is not put back by the refresh', async () => {
  const { options, sessions, view, release, started } = setup({ ok: false });
  const refreshing = options.refresh();
  await started;
  await options.change(sessions[0], { pinned: true });
  release();
  await refreshing;
  assert.deepEqual(view().listed, ['s1', 's2']);
});

test('a pin still waiting for its answer when the read starts survives that read', async () => {
  const answer = deferred();
  const { options, sessions, view, release, started } = setup({ answer: answer.promise });
  const changing = options.change(sessions[0], { pinned: true });
  const refreshing = options.refresh();
  await started;
  release();
  await refreshing;
  answer.resolve();
  await changing;
  assert.deepEqual(view().listed, ['s1:pinned', 's2']);
});

test('a session deleted while the list is being read does not come back', async () => {
  const { options, sessions, view, release, started } = setup();
  const refreshing = options.refresh();
  await started;
  await options.remove(sessions[0]);
  release();
  await refreshing;
  assert.deepEqual(view().listed, ['s2']);
});

test('changes made in another scope are not replayed into this one', async () => {
  const { options, view, release, started, switchTo } = setup();
  const refreshing = options.refresh();
  await started;
  switchTo('other');
  await options.change({ id: 'b1' }, { archived: true });
  switchTo('gateway');
  options.decorate([]);
  release();
  await refreshing;
  assert.deepEqual(view().archived, []);
});
