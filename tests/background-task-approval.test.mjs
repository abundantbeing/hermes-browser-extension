import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

import {
  BACKGROUND_BROWSER_CONSENT,
  backgroundBrowserConsentIdentity,
  createBackgroundTaskBrowser,
} from '../extension/lib/background-task-browser.mjs';
import {
  classifyBrowserControlAction,
  createBrowserControlApprovalStore,
} from '../extension/lib/browser-control-safety.mjs';
import { createBackgroundApprovalSurface } from '../extension/lib/background-approval-surface.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';
import {
  CONTROLLER_WORKER_MESSAGES,
  createControllerServiceWorker,
} from '../extension/lib/controller-service-worker.mjs';

const TRUSTED = Object.freeze({ url: 'chrome-extension://fixture/sidepanel.html' });

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function memoryStorage(initial = {}) {
  const data = structuredClone(initial);
  return {
    area: {
      async get(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((key) => Object.hasOwn(data, key)).map((key) => [key, structuredClone(data[key])]));
      },
      async set(values) { Object.assign(data, structuredClone(values)); },
    },
  };
}

function waitFor(fn, turns = 30) {
  return (async () => {
    for (let i = 0; i < turns; i += 1) {
      const value = fn();
      if (value) return value;
      await nextTurn();
    }
    return fn();
  })();
}

test('Drive Download and any other site use the same page-changing classifier, with no site branch', () => {
  const driveDownload = classifyBrowserControlAction({
    action: 'browser_click',
    currentUrl: 'https://drive.google.com/drive/u/0/home',
    target: { role: 'button', name: 'Download' },
  });
  assert.equal(driveDownload.risk, 'approval-required');
  assert.equal(driveDownload.reason, 'consequential-action');

  const exampleDownload = classifyBrowserControlAction({
    action: 'browser_click',
    currentUrl: 'https://example.test/files',
    target: { role: 'button', name: 'Download' },
  });
  assert.equal(exampleDownload.reason, 'consequential-action');

  const continuar = classifyBrowserControlAction({
    action: 'browser_click',
    currentUrl: 'https://example.test/files',
    target: { role: 'button', name: 'Continuar' },
  });
  assert.equal(continuar.reason, 'page-changing-action');
});

test('the approval store keeps translation keys so the existing card can use all 21 locales', async () => {
  const approvals = createBrowserControlApprovalStore();
  const pending = approvals.request({
    approvalId: 'a1',
    approvalNonce: 'n1',
    commandId: 'c1',
    controllerId: 'background-test',
    leaseId: 'lease',
    leaseGeneration: 1,
    action: 'browser_click',
    tabId: 7,
    frameId: 0,
    documentGeneration: 1,
    state: 'paused',
    reason: 'Click "Continue"? It may change the page.',
    reasonKey: 'browser_control.approval.click',
    reasonParams: { name: 'Continue' },
    stepNumber: 2,
    stepTotal: 3,
  });
  const [request] = approvals.pending();
  assert.equal(request.reasonKey, 'browser_control.approval.click');
  assert.deepEqual(request.reasonParams, { name: 'Continue' });
  assert.equal(request.stepNumber, 2);
  assert.equal(request.stepTotal, 3);
  approvals.cancelRequest('a1', 'approval_denied');
  assert.equal((await pending).error, 'approval_denied');
});

test('a background password field stays blocked without an approval card', async () => {
  const approvals = createBrowserControlApprovalStore();
  const refs = createBrowserControlRefStore();
  const scope = {
    controllerId: 'background-test', leaseOwnerId: 'background-test', leaseId: 'lease',
    leaseGeneration: 1, tabId: 7, frameId: 0, documentGeneration: 1,
  };
  refs.replace({ ...scope, nodes: [{ role: 'textbox', name: 'Password', inputType: 'password', backendDOMNodeId: 13 }] });
  let typed = 0;
  const executor = createBrowserControlExecutor({
    adapter: {
      contract: { enabled: true, actions: ['browser_type'] },
      inspect: async () => ({ currentUrl: 'https://example.test/login' }),
      execute: async () => { typed += 1; return { ok: true }; },
    },
    refs,
    approvals,
  });
  const result = await executor.execute({
    command_id: 'cmd-password', action: 'browser_type',
    arguments: { ref: '@e1', text: 'secret' },
    tab_id: 7, frame_id: 0, document_generation: 1,
  }, { scope, backgroundTask: true });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'sensitive_action_blocked');
  assert.equal(typed, 0);
  assert.equal(approvals.pending().length, 0);
});

async function backgroundHarness(snapshotNodes = [], url = 'https://example.test/files') {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const tabsById = new Map();
  let nextTabId = 21;
  const tabAt = (id, url = 'https://example.test/files') => {
    const tab = { id, windowId: 1, status: 'complete', url, title: 'Files', incognito: false };
    tabsById.set(id, tab);
    return tab;
  };
  const replies = new Map();
  let receive;
  let clicks = 0;
  const selections = [];
  const notifications = [];
  const windowsOpened = [];
  const windowsClosed = [];
  const badge = [];
  const approvals = createBrowserControlApprovalStore();
  const refs = createBrowserControlRefStore();
  const adapter = {
    contract: { enabled: true, actions: ['browser_click', 'browser_select', 'browser_snapshot'] },
    describeTarget: async ({ target }) => ({
      descriptor: JSON.stringify(Array(9).fill('PrivateDescriptor')),
      ...snapshotNodes.find(node => node.backendDOMNodeId === target.backendDOMNodeId),
    }),
    inspect: async () => ({ currentUrl: url }),
    inspectLocation: async () => 'verified',
    execute: async (action, args) => {
      if (action === 'browser_snapshot') return { nodes: snapshotNodes, url };
      if (action === 'browser_select') {
        selections.push(structuredClone(args.values));
        return { completed: true };
      }
      return { clicks: ++clicks };
    },
  };
  const executor = createBrowserControlExecutor({ adapter, refs, approvals });
  const runtime = {
    approvals,
    execute(frame, context, runSettings) {
      if (context?.scope && frame?.action === 'browser_click') {
        refs.replace({
          ...context.scope,
          nodes: [{ role: 'button', name: 'Continue', backendDOMNodeId: 12 }],
        });
      }
      return executor.execute(frame, context, runSettings);
    },
    releaseTab: async () => {},
  };
  const browser = createBackgroundTaskBrowser({
    browserApi: {
      runtime: {
        getURL: (path) => `chrome-extension://fixture/${path}`,
        // No side panel is open: nothing receives the runtime broadcast.
        sendMessage: (message) => { notifications.push(message); return Promise.reject(new Error('Receiving end does not exist.')); },
      },
      storage: { local: { get: async () => ({
        hermesBrowserSettings: settings, [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
      }) } },
      alarms: { create() {}, clear() {} },
      windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }), get: async () => ({ id: 1, type: 'normal' }) },
      tabs: {
        create: async () => { const id = nextTabId; nextTabId += 1; return { ...tabAt(id, 'about:blank') }; },
        group: async () => 2,
        update: async (id, patch = {}) => {
          const current = tabsById.get(id) || tabAt(id);
          const next = { ...current, ...patch, id, windowId: 1, status: 'complete', incognito: false };
          if (!next.url || next.url === 'about:blank') next.url = 'https://example.test/files';
          tabsById.set(id, next);
          return next;
        },
        get: async (id) => tabsById.get(id) || tabAt(id),
        query: async () => [...tabsById.values()],
        remove: async (id) => { tabsById.delete(id); },
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { send({ params }) { replies.get(params.command_id)?.resolve(params); } };
      },
    },
    runtime,
    product: { engine: 'chromium', id: 'chrome', label: 'Chrome' },
    approvalSurface: createBackgroundApprovalSurface({
      browserApi: {
        runtime: { getURL: (path) => `chrome-extension://fixture/${path}` },
        windows: {
          create: async (options) => { const id = 700 + windowsOpened.length; windowsOpened.push({ id, ...options }); return { id }; },
          remove: async (id) => { windowsClosed.push(id); },
        },
        action: { setBadgeText: async ({ text }) => { badge.push(text); } },
      },
      translate: (key) => key,
      visibleGraceMs: 0,
    }),
  });
  const worker = createControllerServiceWorker({
    storageArea: memoryStorage({
      hermesBrowserSettings: {
        connectionTransport: 'local-api',
        gatewayMode: 'local-api',
        gatewayUrl: 'http://127.0.0.1:8642',
        apiKey: 'fixture-key',
        sessionId: 'approval-session',
        browserControlEnabled: true,
        browserControlPaused: true,
      },
    }).area,
    connector: { async connect() { return { sent: [], async send() {}, async heartbeat() {}, close() {} }; } },
    product: { id: 'chrome', engine: 'chromium', label: 'Chrome' },
    randomUUID: (() => { const values = ['controller-manual', 'profile-manual']; return () => values.shift(); })(),
    extensionOrigin: 'chrome-extension://fixture',
    approvalStore: approvals,
    decideBackgroundApproval: (message, approved) => browser.decideBackgroundApproval(message, approved),
    stopBackgroundCommands: () => browser.stopCommands(),
    executeBrowserCommand: async () => ({ ok: true }),
  });
  await worker.boot();
  assert.equal(worker.status().paused, true, 'manual Control is paused');
  await browser.sync();

  function sessionCommand(sessionId, id, action, args, deadline_at) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: sessionId, action, arguments: args,
      ...(deadline_at === undefined ? {} : { deadline_at }),
    } });
    return reply.promise;
  }
  function cancel(id) {
    receive({ method: 'browser.controller.cancel', params: { command_id: id } });
  }
  return {
    approvals, worker, browser, notifications, windowsOpened, windowsClosed, badge, sessionCommand, cancel,
    clicks: () => clicks, selections,
  };
}

test('background RGZ21 shares the bounded wire deadline with the executor, not the approval wait', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const url = 'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1';
  const { sessionCommand, cancel, approvals, browser } = await backgroundHarness([
    { role: 'listbox', name: 'Улица', backendDOMNodeId: 47 },
  ], url);
  t.after(() => browser.stopCommands());
  const command = (...args) => sessionCommand('rgz', ...args);
  const tab_id = (await command('create', 'browser_tab_create', { url })).result.tab.id;
  assert.ok((await command('snapshot', 'browser_snapshot', { tab_id })).ok);
  const full = ['RGZ21:НОВИ САД', 'KO:НОВИ САД II', 'N:НОВИ САД', 'АВАЛСКА', 'АВИЈАТИЧАРСКА',
    'D:01.01.2026-31.10.2026', 'M:100-500', 'T:објекти', 'P:магацини', 'P:складишта'];
  const max = [...full, ...Array.from({ length: 10 }, (_, i) => `P:тип ${i}`)];
  const timers = t.mock.method(globalThis, 'setTimeout');
  for (const [id, values, wire, expected, queued = 0] of [
    ['full', full, 75_000, 75_000], ['cap', max, 95_000, 75_000], ['short', full, 12_000, 12_000],
    ['queued', full, 90_000, 75_000, 4_000], ['remaining', full, 54_000, 54_000],
    ['ordinary', ['Blue', 'Red'], 75_000, 33_000], ['missing', full, undefined, 33_000],
    ['single', full.toSpliced(5, 0, 'ТРЕЋА').slice(0, -1), 75_000, 33_000],
    ['one-street', full.toSpliced(4, 1).concat('P:тип'), 75_000, 33_000],
    ['invalid', full.with(6, 'M:500-100'), 75_000, 33_000], ['oversize', [...max, 'P:тип'], 75_000, 33_000],
  ]) {
    timers.mock.resetCalls();
    const result = command(id, 'browser_select', { tab_id, ref: '@e1', values }, wire && now + wire);
    now += queued; // The executor starts on the next turn, after the outer timer is armed.
    await waitFor(() => timers.mock.callCount() >= 2);
    const delays = () => timers.mock.calls.map(call => call.arguments[1]);
    assert.deepEqual(delays().slice(0, 2), [expected, wire ? expected - queued : 30_000], id);
    if (id === 'full') {
      assert.ok(await waitFor(() => approvals.pending().length));
      assert.ok(delays().includes(28_000));
    }
    cancel(id);
    await result;
  }
});

for (const mode of ['grant', 'reject', 'rename']) {
  test(`background multi-select: one count-only popup, ${mode}`, async (t) => {
    const approve = mode !== 'reject';
    const node = { role: 'listbox', name: 'Colors', backendDOMNodeId: 47 };
    const { browser, worker, approvals, notifications, windowsOpened, windowsClosed, sessionCommand, selections, clicks } =
      await backgroundHarness([node]);
    t.after(() => { browser.stopCommands(); });
    const command = (id, action, args) => sessionCommand('session-select', id, action, args);
    const created = await command('create', 'browser_tab_create', { url: 'https://example.test/files' });
    assert.equal(created.ok, true);
    const tab_id = created.result.tab.id;
    const snapshot = await command('snapshot', 'browser_snapshot', { tab_id });
    assert.equal(snapshot.ok, true);
    const values = ['PrivateCobalt', 'PrivateOchre'];
    const outcome = command('choose', 'browser_select', { tab_id, ref: '@e1', values: [...values] });
    await waitFor(() => windowsOpened.length);
    assert.equal(windowsOpened.length, 1);
    const approvalId = new URL(windowsOpened[0].url).searchParams.get('approval');
    const request = browser.backgroundApproval(approvalId);
    assert.equal(request.commandId, 'choose');
    assert.equal(request.action, 'browser_select');
    assert.match(request.reason, /2 options.*Colors/);
    assert.match(request.binding, /select:[a-f0-9]{32}/);
    if (mode === 'rename') node.descriptor = JSON.stringify(Array(9).fill('DifferentDescriptor'));
    assert.deepEqual(approvals.pending(), [request]);
    assert.deepEqual(selections, []);
    assert.equal(clicks(), 0);

    const type = approve ? CONTROLLER_WORKER_MESSAGES.approvalGrant : CONTROLLER_WORKER_MESSAGES.approvalReject;
    const decision = await worker.handleMessage({ type, ...request }, TRUSTED);
    assert.equal(decision.ok, true);
    const result = await outcome;
    assert.equal(result.ok, mode === 'grant');
    if (mode === 'rename') assert.equal(result.error.code, 'stale_ref');
    if (!approve) assert.equal(result.error.code, 'approval_denied');
    assert.equal(browser.backgroundApproval(approvalId), null);
    const replay = await worker.handleMessage({ type: CONTROLLER_WORKER_MESSAGES.approvalGrant, ...request }, TRUSTED);
    assert.equal(replay.ok, false);
    assert.deepEqual(selections, mode === 'grant' ? [values] : []);
    assert.equal(clicks(), 0);
    await waitFor(() => windowsClosed.length);
    assert.equal(windowsOpened.length, 1);
    assert.deepEqual(windowsClosed, [windowsOpened[0].id]);
    assert.doesNotMatch(JSON.stringify({ request, windowsOpened, notifications, decision, result, replay }), /PrivateCobalt|PrivateOchre|PrivateDescriptor|DifferentDescriptor/);
  });
}

test('a background click waits on the card, runs only after handleMessage grant, and stays blocked when rejected', async () => {
  const { approvals, worker, notifications, windowsOpened, windowsClosed, badge, sessionCommand, clicks: clickCount } = await backgroundHarness();
  const createdA = await sessionCommand('session-a', 'create-a', 'browser_tab_create', { url: 'https://example.test/files' });
  assert.equal(createdA.ok, true, 'tab_create on the background path still does not wait for approval');
  const createdB = await sessionCommand('session-b', 'create-b', 'browser_tab_create', { url: 'https://example.test/other' });
  assert.equal(createdB.error.code, 'grant_other_chat', 'the grant belongs to the chat that used it first');
  const tabA = createdA.result.tab.id;

  const firstClick = sessionCommand('session-a', 'click-continue', 'browser_click', { ref: '@e1', tab_id: tabA });
  await waitFor(() => approvals.pending().length >= 1);
  const [first] = approvals.pending();
  assert.match(first.controllerId, /^background-/);
  assert.equal(first.action, 'browser_click');
  assert.equal(first.reasonKey, 'browser_control.approval.click');
  assert.equal(clickCount(), 0);
  assert.equal(notifications.some((message) => message?.type === 'HERMES_BACKGROUND_APPROVAL_CHANGED'), true);

  const grant = await worker.handleMessage({
    type: CONTROLLER_WORKER_MESSAGES.approvalGrant,
    ...first,
  }, TRUSTED);
  assert.equal(grant.ok, true, 'grant must work while manual Control is paused');
  assert.equal((await firstClick).ok, true);
  assert.equal(clickCount(), 1);

  const createdA2 = await sessionCommand('session-a', 'create-a2', 'browser_tab_create', { url: 'https://example.test/other' });
  assert.equal(createdA2.ok, true);
  const secondClick = sessionCommand('session-a', 'click-later', 'browser_click', { ref: '@e1', tab_id: createdA2.result.tab.id });
  await waitFor(() => approvals.pending().some((item) => item.approvalId !== first.approvalId));
  const remaining = approvals.pending();
  assert.equal(remaining.length, 1, 'the next request asks on its own card');
  const queued = [first, remaining[0]];
  const stale = await worker.handleMessage({
    type: CONTROLLER_WORKER_MESSAGES.approvalGrant,
    ...remaining[0],
    approvalNonce: 'wrong-nonce',
  }, TRUSTED);
  assert.equal(stale.ok, false);
  const reject = await worker.handleMessage({
    type: CONTROLLER_WORKER_MESSAGES.approvalReject,
    ...remaining[0],
  }, TRUSTED);
  assert.equal(reject.ok, true);
  const denied = await secondClick;
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'approval_denied');
  assert.equal(clickCount(), 1);
  // With no side panel open, each request got its own focused approval window, closed once decided.
  assert.deepEqual(windowsOpened.map((item) => new URL(item.url).searchParams.get('approval')).sort(),
    queued.map((item) => item.approvalId).sort());
  assert.ok(windowsOpened.every((item) => item.focused === true && item.type === 'popup'));
  await waitFor(() => windowsClosed.length === 2);
  assert.deepEqual([...windowsClosed].sort(), windowsOpened.map((item) => item.id).sort());
  assert.equal(badge.at(-1), '', 'the toolbar signal clears when nothing is waiting');
});

test('the approval window reads its own request, and a cancelled command can no longer be approved through handleMessage', async () => {
  const { approvals, worker, browser, windowsOpened, windowsClosed, sessionCommand, cancel, clicks } = await backgroundHarness();
  const created = await sessionCommand('session-c', 'create-c', 'browser_tab_create', { url: 'https://example.test/files' });
  const tabId = created.result.tab.id;
  const click = sessionCommand('session-c', 'click-cancelled', 'browser_click', { ref: '@e1', tab_id: tabId });
  await waitFor(() => approvals.pending().length === 1);
  const [request] = approvals.pending();
  await waitFor(() => windowsOpened.length === 1);
  const approvalId = new URL(windowsOpened[0].url).searchParams.get('approval');
  assert.equal(approvalId, request.approvalId);
  assert.deepEqual(browser.backgroundApproval(approvalId), request, 'the window loads the same request the panel would show');
  assert.equal(browser.backgroundApproval('someone-else'), null);

  cancel('click-cancelled');
  const outcome = await click;
  assert.equal(outcome.ok, false);
  const late = await worker.handleMessage({ type: CONTROLLER_WORKER_MESSAGES.approvalGrant, ...request }, TRUSTED);
  assert.equal(late.ok, false, 'a cancelled command cannot be approved afterwards');
  assert.equal(clicks(), 0);
  assert.equal(approvals.pending().length, 0);
  await waitFor(() => windowsClosed.length === 1);
  assert.deepEqual(windowsClosed, [windowsOpened[0].id], 'the cancelled request closes its window');
});

test('Stop on the Control card ends a background click waiting on its approval', async () => {
  const { approvals, worker, sessionCommand, clicks: clickCount } = await backgroundHarness();
  const created = await sessionCommand('session-stop', 'create-stop', 'browser_tab_create', { url: 'https://example.test/files' });
  const click = sessionCommand('session-stop', 'click-stop', 'browser_click', { ref: '@e1', tab_id: created.result.tab.id });
  await waitFor(() => approvals.pending().length === 1);
  const queued = sessionCommand('session-stop', 'click-queued', 'browser_click', { ref: '@e1', tab_id: created.result.tab.id });
  const stopped = await worker.handleMessage({ type: CONTROLLER_WORKER_MESSAGES.stop }, TRUSTED);
  assert.equal(stopped.ok, true);
  assert.equal(stopped.backgroundCancelled, 2, 'the waiting click and the one queued behind it');
  assert.equal(approvals.pending().length, 0, 'the card has nothing left to show');
  const result = await click;
  assert.equal(result.ok, false);
  assert.equal((await queued).ok, false, 'a queued task command does not run after Stop');
  assert.equal(clickCount(), 0);
});

test('Pause on the Control card ends a background request too, without holding later task commands', async () => {
  const { approvals, worker, sessionCommand, clicks: clickCount } = await backgroundHarness();
  await worker.handleMessage({ type: CONTROLLER_WORKER_MESSAGES.resume }, TRUSTED);
  const created = await sessionCommand('session-pause', 'create-pause', 'browser_tab_create', { url: 'https://example.test/files' });
  const click = sessionCommand('session-pause', 'click-pause', 'browser_click', { ref: '@e1', tab_id: created.result.tab.id });
  await waitFor(() => approvals.pending().length === 1);
  await worker.handleMessage({ type: CONTROLLER_WORKER_MESSAGES.pause }, TRUSTED);
  assert.equal((await click).ok, false);
  assert.equal(approvals.pending().length, 0);
  assert.equal(clickCount(), 0);
  // A new task command still asks on the card: Pause holds attached tabs only.
  const next = sessionCommand('session-pause', 'click-next', 'browser_click', { ref: '@e1', tab_id: created.result.tab.id });
  await waitFor(() => approvals.pending().length === 1);
  const [request] = approvals.pending();
  assert.equal(request.commandId, 'click-next');
  assert.equal((await worker.handleMessage({ type: CONTROLLER_WORKER_MESSAGES.approvalReject, ...request }, TRUSTED)).ok, true);
  assert.equal((await next).ok, false);
});
