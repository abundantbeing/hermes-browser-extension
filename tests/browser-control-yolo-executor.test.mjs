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

function setup({ yoloMode } = {}) {
  const approvals = createBrowserControlApprovalStore({ now: () => 5_000 });
  const refs = createBrowserControlRefStore();
  refs.replace({ ...scope, nodes: NODES });
  const effects = [];
  const executor = createBrowserControlExecutor({
    adapter: {
      contract: { enabled: true, actions: ['browser_click', 'browser_type', 'browser_navigate', 'browser_press', 'browser_snapshot'] },
      inspect: async () => ({ currentUrl: 'https://example.test/start', hasUnsavedContent: false, focused: { role: 'textbox', name: 'Query' } }),
      execute: async (action) => {
        if (action === 'browser_snapshot') return { title: 'After', url: 'https://example.test/start', text: '', nodes: NODES };
        effects.push(action);
        return { completed: true };
      },
    },
    approvals,
    refs,
    now: () => 5_000,
    ...(yoloMode === undefined ? {} : { yoloMode }),
  });
  return { approvals, executor, effects };
}

async function settlesWithoutApproval(executor, approvals, command, context = { scope }) {
  let settled = false;
  const running = executor.execute(command, context).then((result) => { settled = true; return result; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { settled, running, pending: approvals.pending() };
}

test('YOLO mode on runs ordinary clicks, typing and navigation with no approval card', async () => {
  const { approvals, executor, effects } = setup({ yoloMode: true });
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
  const { approvals, executor, effects } = setup({ yoloMode: true });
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
  for (const yoloMode of [undefined, false, 'true', 1]) {
    const { approvals, executor, effects } = setup({ yoloMode });
    const command = frame('browser_click', { ref: '@e1', yolo_mode: true, yoloMode: true }, { yolo_mode: true, yoloMode: true });
    const context = { scope, yoloMode: true, settings: { yoloMode: true, hermesYoloMode: true }, hermesYoloMode: true };
    const { settled, running, pending } = await settlesWithoutApproval(executor, approvals, command, context);
    assert.equal(settled, false, JSON.stringify(yoloMode));
    assert.equal(pending.length, 1, JSON.stringify(yoloMode));
    approvals.cancelRequest(pending[0].approvalId, 'approval_denied');
    await running;
    assert.deepEqual(effects, []);
  }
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
