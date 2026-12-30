import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const start = source.indexOf('async function runPanelConnectionReadiness(');
const body = source.slice(start, source.indexOf('\n}\n', start) + 3);

function harness({ deferred, bind }) {
  const order = [];
  const context = vm.createContext({
    settings: {},
    initialStartupReadiness: () => ({}),
    renderStartupReadiness: () => undefined,
    normalizeConnectionMode: () => 'local',
    loadModels: async () => ({ ok: true, count: 1, deferred }),
    refreshModelCatalogInBackground: async () => { order.push('catalog'); },
    runCanonicalConnectionReadiness: async ({ operations }) => {
      await operations.loadModels();
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      order.push('session');
      return bind();
    },
    Promise,
    Boolean,
    String,
  });
  vm.runInContext(`${body}\nglobalThis.run = runPanelConnectionReadiness;`, context);
  return { order, run: context.run };
}

test('the full model list is asked for only after the session is open', async () => {
  const panel = harness({ deferred: true, bind: () => 'ready' });
  assert.equal(await panel.run(), 'ready');
  assert.deepEqual(panel.order, ['session', 'catalog']);
});

test('a session that fails to open still refreshes the model list and reports the failure', async () => {
  const panel = harness({ deferred: true, bind: () => { throw new Error('no session'); } });
  await assert.rejects(panel.run(), /no session/);
  assert.deepEqual(panel.order, ['session', 'catalog']);
});

test('a model list that is already complete is not asked for again', async () => {
  const panel = harness({ deferred: false, bind: () => 'ready' });
  await panel.run();
  assert.deepEqual(panel.order, ['session']);
});
