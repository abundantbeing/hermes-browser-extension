import assert from 'node:assert/strict';
import test from 'node:test';

import { createSessionOptions } from '../extension/lib/session-options-controller.mjs';

// The history sheet reads the lists, the person pins and archives, and only then does the older list arrive.
function setup({ ok = true } = {}) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const sessions = [{ id: 's1' }, { id: 's2' }];
  const options = createSessionOptions({
    routes: () => [{
      id: 'rest',
      change: async () => (ok ? { ok: true, id: 'rest' } : { ok: false, id: 'rest', reason: 'failed' }),
      remove: async () => ({ ok: true, id: 'rest' }),
    }],
    scope: () => 'gateway',
    storageKey: () => 'marks',
    readRows: async ({ archived }) => {
      await gate;
      return archived ? [] : [{ id: 's1', pinned: false }, { id: 's2', pinned: false }];
    },
    patchSession: (id, change) => Object.assign(sessions.find((row) => row.id === id) || {}, change),
  });
  const view = () => ({
    listed: options.decorate(sessions).map((row) => `${row.id}${row.pinned ? ':pinned' : ''}`),
    archived: options.archived().sessions.map((row) => row.id),
  });
  return { options, sessions, view, release };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a pin and an archive made while the list is being read survive the older list', async () => {
  const { options, sessions, view, release } = setup();
  const refreshing = options.refresh();
  await tick();
  await options.change(sessions[0], { pinned: true });
  await options.change(sessions[1], { archived: true });
  release();
  await refreshing;
  assert.deepEqual(view(), { listed: ['s1:pinned'], archived: ['s2'] });
});

test('a change the gateway refused is not put back by the refresh', async () => {
  const { options, sessions, view, release } = setup({ ok: false });
  const refreshing = options.refresh();
  await tick();
  await options.change(sessions[0], { pinned: true });
  release();
  await refreshing;
  assert.deepEqual(view().listed, ['s1', 's2']);
});
