import assert from 'node:assert/strict';
import test from 'node:test';

import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlRuntime } from '../extension/lib/browser-control-runtime.mjs';

const scope = Object.freeze({
  controllerId: 'controller-1',
  leaseOwnerId: 'controller-1',
  leaseId: 'lease-1',
  tabId: 7,
  frameId: 0,
  documentGeneration: 3,
});

const NODES = Object.freeze([
  { role: 'button', name: 'Search', backendDOMNodeId: 44 },
  { role: 'button', name: 'Submit order', backendDOMNodeId: 45 },
  { role: 'textbox', name: 'Query', backendDOMNodeId: 46 },
]);

function frame(action, args = {}, overrides = {}) {
  return {
    command_id: `command-${action}-${args.ref || ''}`,
    action,
    arguments: args,
    tab_id: scope.tabId,
    frame_id: scope.frameId,
    document_generation: scope.documentGeneration,
    ...overrides,
  };
}

function setup({ readYoloMode, live = null, describe = true, covered = false } = {}) {
  const approvals = createBrowserControlApprovalStore({ now: () => 5_000 });
  const refs = createBrowserControlRefStore();
  refs.replace({ ...scope, nodes: NODES });
  const effects = [];
  const described = [];
  const contexts = [];
  const liveNodes = new Map(NODES.map((node) => [node.backendDOMNodeId, { role: node.role, name: node.name }]));
  for (const [id, node] of Object.entries(live || {})) liveNodes.set(Number(id), node);
  const adapter = {
    contract: { enabled: true, actions: ['browser_batch', 'browser_click', 'browser_type', 'browser_navigate', 'browser_press', 'browser_snapshot'] },
    inspect: async () => ({ currentUrl: 'https://example.test/start', hasUnsavedContent: false, focused: { role: 'textbox', name: 'Query' } }),
    execute: async (action, _args, context = {}) => {
      if (action !== 'browser_snapshot') contexts.push({ action, exactTarget: context.exactTarget === true });
      if (covered && context.exactTarget === true) {
        throw Object.assign(new Error('covered'), { code: 'yolo_target_unverified' });
      }
      if (action === 'browser_snapshot') return { title: 'After', url: 'https://example.test/start', text: '', nodes: NODES };
      effects.push(action);
      return { completed: true };
    },
  };
  if (describe) {
    adapter.describeTarget = async ({ target }) => {
      described.push(target?.backendDOMNodeId);
      return liveNodes.get(Number(target?.backendDOMNodeId)) || null;
    };
  }
  const executor = createBrowserControlExecutor({
    adapter,
    approvals,
    refs,
    now: () => 5_000,
    ...(readYoloMode === undefined ? {} : { readYoloMode }),
  });
  return { approvals, executor, effects, described, contexts };
}

const on = async () => true;

async function settlesWithoutApproval(executor, approvals, command, context = { scope }) {
  let settled = false;
  const running = executor.execute(command, context).then((result) => { settled = true; return result; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { settled, running, pending: approvals.pending() };
}

test('YOLO mode on runs ordinary clicks, typing and navigation with no approval card', async () => {
  const { approvals, executor, effects } = setup({ readYoloMode: on });
  for (const command of [
    frame('browser_click', { ref: '@e1' }),
    frame('browser_type', { ref: '@e3', text: 'ordinary words' }),
    frame('browser_navigate', { url: 'https://example.test/next' }),
  ]) {
    const { settled, running, pending } = await settlesWithoutApproval(executor, approvals, command);
    assert.deepEqual(pending, [], command.action);
    const result = await running;
    assert.equal(settled || result.ok, true, command.action);
    assert.equal(result.ok, true, `${command.action}: ${JSON.stringify(result.error)}`);
  }
  assert.deepEqual(effects, ['browser_click', 'browser_type', 'browser_navigate']);
});

test('YOLO mode on still asks before a submit button, the Enter key, or a click it cannot name', async () => {
  const { approvals, executor, effects } = setup({ readYoloMode: on });
  for (const command of [
    frame('browser_click', { ref: '@e2' }),
    frame('browser_press', { key: 'Enter' }),
    frame('browser_click', { x: 10, y: 10 }),
  ]) {
    const { settled, running, pending } = await settlesWithoutApproval(executor, approvals, command);
    assert.equal(settled, false, command.action);
    assert.equal(pending.length, 1, command.action);
    approvals.cancelRequest(pending[0].approvalId, 'approval_denied');
    assert.equal((await running).ok, false, command.action);
  }
  assert.deepEqual(effects, []);
});

test('YOLO mode is only what the extension passes in: the command and its context cannot turn it on', async () => {
  for (const readYoloMode of [undefined, true, async () => 'true', async () => 1, async () => { throw new Error('gone'); }]) {
    const { approvals, executor, effects } = setup({ readYoloMode });
    const command = frame('browser_click', { ref: '@e1', yolo_mode: true, yoloMode: true }, { yolo_mode: true, yoloMode: true });
    const context = { scope, yoloMode: true, settings: { yoloMode: true, hermesYoloMode: true }, hermesYoloMode: true };
    const { settled, running, pending } = await settlesWithoutApproval(executor, approvals, command, context);
    assert.equal(settled, false, String(readYoloMode));
    assert.equal(pending.length, 1, String(readYoloMode));
    approvals.cancelRequest(pending[0].approvalId, 'approval_denied');
    await running;
    assert.deepEqual(effects, []);
  }
});

test('YOLO mode reads the control again before it skips the card, and asks when that read is missing or changed', async () => {
  const renamed = setup({ readYoloMode: on, live: { 44: { role: 'button', name: 'Submit order' } } });
  let attempt = await settlesWithoutApproval(renamed.executor, renamed.approvals, frame('browser_click', { ref: '@e1' }));
  assert.equal(attempt.pending.length, 1, 'a Search button that now reads Submit order asks');
  assert.deepEqual(renamed.described, [44]);
  renamed.approvals.cancelRequest(attempt.pending[0].approvalId, 'approval_denied');
  await attempt.running;

  const gone = setup({ readYoloMode: on, live: { 44: null } });
  attempt = await settlesWithoutApproval(gone.executor, gone.approvals, frame('browser_click', { ref: '@e1' }));
  assert.equal(attempt.pending.length, 1, 'a control that cannot be read again asks');
  gone.approvals.cancelRequest(attempt.pending[0].approvalId, 'approval_denied');
  await attempt.running;

  const blind = setup({ readYoloMode: on, describe: false });
  attempt = await settlesWithoutApproval(blind.executor, blind.approvals, frame('browser_click', { ref: '@e1' }));
  assert.equal(attempt.pending.length, 1, 'an adapter that cannot read controls keeps asking for them');
  blind.approvals.cancelRequest(attempt.pending[0].approvalId, 'approval_denied');
  await attempt.running;
  const navigation = await settlesWithoutApproval(blind.executor, blind.approvals, frame('browser_navigate', { url: 'https://example.test/next' }));
  assert.deepEqual(navigation.pending, [], 'a navigation has no control to read');
  assert.equal((await navigation.running).ok, true);
  assert.deepEqual(blind.effects, ['browser_navigate']);
});

test('a step run without a card asks the adapter to press only the checked control', async () => {
  const { approvals, executor, contexts } = setup({ readYoloMode: on });
  for (const command of [frame('browser_click', { ref: '@e1' }), frame('browser_navigate', { url: 'https://example.test/next' })]) {
    const { running } = await settlesWithoutApproval(executor, approvals, command);
    assert.equal((await running).ok, true);
  }
  assert.deepEqual(contexts, [{ action: 'browser_click', exactTarget: true }, { action: 'browser_navigate', exactTarget: true }]);

  const asked = setup();
  const attempt = await settlesWithoutApproval(asked.executor, asked.approvals, frame('browser_click', { ref: '@e1' }));
  asked.approvals.grant(attempt.pending[0]);
  assert.equal((await attempt.running).ok, true);
  assert.deepEqual(asked.contexts, [{ action: 'browser_click', exactTarget: false }], 'an approved step keeps today\'s click');
});

test('a covered control falls back to the Approve once card instead of clicking what covers it', async () => {
  const { approvals, executor, effects, contexts } = setup({ readYoloMode: on, covered: true });
  const attempt = await settlesWithoutApproval(executor, approvals, frame('browser_click', { ref: '@e1' }));
  for (let turn = 0; turn < 20 && !approvals.pending().length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(approvals.pending().length, 1, 'the card comes back');
  assert.deepEqual(effects, []);
  assert.deepEqual(contexts, [{ action: 'browser_click', exactTarget: true }]);
  approvals.cancelRequest(approvals.pending()[0].approvalId, 'approval_denied');
  assert.equal((await attempt.running).ok, false);
  assert.deepEqual(effects, []);
});

test('turning YOLO mode off between batch steps brings the card back for the next step', async () => {
  const answers = [true, false];
  const reads = [];
  const { approvals, executor, effects } = setup({
    readYoloMode: async () => { const answer = answers.shift() ?? false; reads.push(answer); return answer; },
  });
  const running = executor.execute(frame('browser_batch', {
    actions: [{ action: 'browser_click', ref: '@e1' }, { action: 'browser_click', ref: '@e1' }],
  }), { scope });
  for (let turn = 0; turn < 20 && !approvals.pending().length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(effects, ['browser_click'], 'the first step ran with no card');
  assert.equal(approvals.pending().length, 1, 'the second step waits for Approve once');
  assert.deepEqual(reads, [true, false]);
  approvals.cancelRequest(approvals.pending()[0].approvalId, 'approval_denied');
  await running;
  assert.deepEqual(effects, ['browser_click']);
});

function chromiumApi() {
  return {
    debugger: {
      attach: async () => {},
      detach: async () => {},
      getTargets: async () => [],
      sendCommand: async (_target, method) => {
        if (method === 'Runtime.evaluate') return { result: { value: { currentUrl: 'https://example.test/start', hasUnsavedContent: false } } };
        if (method === 'Accessibility.getFullAXTree') return { nodes: [] };
        return {};
      },
      onDetach: { addListener() {}, removeListener() {} },
    },
    scripting: { executeScript: async () => [] },
    tabs: {
      query: async () => [],
      get: async (tabId) => ({ id: tabId, status: 'complete', title: 'Fixture', url: 'https://example.test/start' }),
      update: async () => ({}),
    },
  };
}

async function runtimeNavigateWaits(readYoloMode) {
  const runtime = createBrowserControlRuntime({
    browserApi: chromiumApi(),
    product: { id: 'chrome', engine: 'chromium', label: 'Google Chrome' },
    ...(readYoloMode ? { readYoloMode } : {}),
  });
  const running = runtime.execute(
    { ...frame('browser_navigate', { url: 'https://example.test/next', yolo_mode: true }), yolo_mode: true },
    { scope: { ...scope, leaseGeneration: 1 }, yoloMode: true, settings: { yoloMode: true } },
    { browserControlEnabled: true, yoloMode: true },
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  const waiting = runtime.approvals.pending().length;
  runtime.approvals.clear();
  await running;
  runtime.dispose();
  return waiting;
}

test('the runtime reads YOLO mode from its own extension reader, never from the frame, context or settings', async () => {
  assert.equal(await runtimeNavigateWaits(), 1);
  assert.equal(await runtimeNavigateWaits(async () => false), 1);
  assert.equal(await runtimeNavigateWaits(async () => 'true'), 1);
  assert.equal(await runtimeNavigateWaits(async () => { throw new Error('storage unavailable'); }), 1);
  assert.equal(await runtimeNavigateWaits(async () => true), 0);
});

function coveredChromiumApi() {
  const mouse = [];
  const api = chromiumApi();
  api.debugger.sendCommand = async (_target, method, params = {}) => {
    if (method === 'Runtime.evaluate') return { result: { value: { currentUrl: 'https://example.test/start', hasUnsavedContent: false } } };
    if (method === 'Accessibility.getFullAXTree') {
      return { nodes: [{ nodeId: '1', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: 'Search' }, ignored: false }] };
    }
    if (method === 'Accessibility.getPartialAXTree') {
      return { nodes: [{ nodeId: '1', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: 'Search' }, ignored: false }] };
    }
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN' } } };
    if (method === 'DOM.getBoxModel') return { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } };
    if (method === 'DOM.getNodeForLocation') return { backendNodeId: 99 };
    if (method === 'DOM.describeNode') return { node: { nodeName: 'BUTTON' } };
    if (method === 'DOM.resolveNode') return { object: { objectId: `object-${params.backendNodeId}` } };
    if (method === 'Runtime.callFunctionOn') return { result: { value: false } };
    if (method === 'Input.dispatchMouseEvent') mouse.push(params.type);
    return {};
  };
  return { api, mouse };
}

test('through the real runtime, a Pay button covering a Search control gets the card, not a click', async () => {
  const { api, mouse } = coveredChromiumApi();
  const runtime = createBrowserControlRuntime({
    browserApi: api,
    product: { id: 'chrome', engine: 'chromium', label: 'Google Chrome' },
    readYoloMode: async () => true,
  });
  const runScope = { ...scope, leaseGeneration: 1 };
  const settings = { browserControlEnabled: true };
  const snapshot = await runtime.execute(frame('browser_snapshot'), { scope: runScope }, settings);
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  const ref = snapshot.result?.nodes?.[0]?.ref || '@e1';
  const running = runtime.execute({ ...frame('browser_click', { ref }), document_generation: snapshot.result?.document_generation ?? scope.documentGeneration }, { scope: runScope }, settings);
  for (let turn = 0; turn < 50 && !runtime.approvals.pending().length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(runtime.approvals.pending().length, 1, 'the click waits for Approve once');
  assert.equal(mouse.includes('mousePressed'), false);
  runtime.approvals.clear();
  await running;
  runtime.dispose();
  assert.equal(mouse.includes('mousePressed'), false);
});
