import assert from 'node:assert/strict';
import test from 'node:test';

import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';

// From what YOLO mode read on the page to the card it shows and the command it lets through.
const scope = Object.freeze({
  controllerId: 'controller-1', leaseOwnerId: 'controller-1', leaseId: 'lease-1', tabId: 7, frameId: 0, documentGeneration: 3,
});
const NODES = [
  { role: 'combobox', name: 'Action:', backendDOMNodeId: 51 },
  { role: 'button', name: 'Options', backendDOMNodeId: 52 },
];

function setup({ live, changed = false }) {
  const approvals = createBrowserControlApprovalStore({ now: () => 5_000 });
  const refs = createBrowserControlRefStore();
  refs.replace({ ...scope, nodes: NODES });
  const sent = [];
  const adapter = {
    contract: { enabled: true, actions: ['browser_click', 'browser_select'] },
    inspect: async () => ({ currentUrl: 'https://example.test/', hasUnsavedContent: false, focused: null }),
    describeTarget: async ({ target }) => ({ ...NODES.find((node) => node.backendDOMNodeId === target.backendDOMNodeId), ...live }),
    execute: async (action, args, context = {}) => {
      sent.push({ action, expectedOption: context.expectedOption });
      if (changed && typeof context.expectedOption === 'string') {
        throw Object.assign(new Error('changed'), { code: 'yolo_target_unverified' });
      }
      return { completed: true };
    },
  };
  const executor = createBrowserControlExecutor({ adapter, approvals, refs, now: () => 5_000, readYoloMode: async () => true });
  const start = async (action, args) => {
    let done = false;
    const running = executor.execute({
      command_id: `command-${action}`, action, arguments: args, tab_id: 7, frame_id: 0, document_generation: 3,
    }, { scope }).then((result) => { done = true; return result; });
    for (let turn = 0; turn < 30 && !done && !approvals.pending().length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    return { running, card: approvals.pending()[0] };
  };
  const refuse = async ({ running, card }) => {
    approvals.cancelRequest(card.approvalId, 'approval_denied');
    return running;
  };
  return { sent, start, refuse };
}

test('the option read from the page decides the card, whatever value was asked for', async () => {
  const { sent, start, refuse } = setup({ live: { choice: 'Delete selected users' } });
  const attempt = await start('browser_select', { ref: '@e1', value: '3' });
  assert.ok(attempt.card);
  await refuse(attempt);
  assert.deepEqual(sent, []);
});

test('a select let through carries the judged option to the write', async () => {
  const { sent, start } = setup({ live: { choice: 'Blue' } });
  const attempt = await start('browser_select', { ref: '@e1', value: '1' });
  assert.equal(attempt.card, undefined);
  assert.equal((await attempt.running).ok, true);
  assert.deepEqual(sent, [{ action: 'browser_select', expectedOption: 'Blue' }]);
});

test('an option that changed before the write brings the card back', async () => {
  const { start, refuse } = setup({ live: { choice: 'Blue' }, changed: true });
  const attempt = await start('browser_select', { ref: '@e1', value: '1' });
  for (let turn = 0; turn < 30 && !attempt.card; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(attempt.card, 'asks instead of choosing');
  assert.equal((await refuse(attempt)).ok, false);
});

test('the card names the words on screen when they are why it appeared', async () => {
  const { start, refuse } = setup({ live: { visibleText: 'Delete account' } });
  const attempt = await start('browser_click', { ref: '@e2' });
  assert.match(attempt.card.reason, /Delete account/);
  await refuse(attempt);

  const long = setup({ live: { visibleText: `${'Plan details and billing history. '.repeat(12)}Delete account` } });
  const far = await long.start('browser_click', { ref: '@e2' });
  assert.match(far.card.reason, /Delete account/, 'even at the end of a long text');
  await long.refuse(far);
});
