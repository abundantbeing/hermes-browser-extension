import test, { mock } from 'node:test';
import { setImmediate } from 'node:timers';
import assert from 'node:assert/strict';
import {
  ACTIVE_TASK_TABS, BACKGROUND_BROWSER_ACTIONS, BACKGROUND_BROWSER_CONSENT, BACKGROUND_BROWSER_GRANT_OWNER,
  backgroundBrowserConsentIdentity, createBackgroundTaskBrowser,
} from '../extension/lib/background-task-browser.mjs';
import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { packSavedConnectionStorage, SAVED_CONNECTION_SECRETS_STORAGE_KEY } from '../extension/lib/saved-connections.mjs';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('revocation rejects an in-flight controller registration and ignores its commands', async () => {
  const settings = {
    connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key',
  };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const saved = { hermesBrowserSettings: settings, [BACKGROUND_BROWSER_CONSENT]: consent };
  const started = deferred();
  const handshake = deferred();
  let closed = false;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      tabs: {},
    },
    connector: {
      connect({ onFrame }) {
        started.resolve(onFrame);
        return handshake.promise;
      },
    },
  });

  const connecting = controller.sync();
  const onFrame = await started.promise;
  delete saved[BACKGROUND_BROWSER_CONSENT];
  const revoking = controller.settingsChanged({ [BACKGROUND_BROWSER_CONSENT]: { oldValue: consent } });
  let replies = 0;
  handshake.resolve({ close() { closed = true; }, send() { replies += 1; } });
  await Promise.all([connecting, revoking]);
  await onFrame({ method: 'browser.controller.command', params: {
    command_id: 'stale-command', background_session: 'session', action: 'browser_tabs',
  } });
  assert.equal(closed, true);
  assert.equal(replies, 0);
});

test('background tabs hide restricted metadata and lose control on debugger detach', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const started = deferred();
  const opened = { id: 21, windowId: 1, status: 'complete', url: 'https://example.test/' };
  const replies = new Map();
  let receive;
  let executions = 0;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({
        hermesBrowserSettings: settings, [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
      }) } },
      alarms: { create() {}, clear() {} },
      windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }) },
      tabs: {
        create: async () => opened, group: async () => 2, update: async () => opened, get: async () => opened,
        query: async () => [opened],
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime: {
      async execute(_frame, { signal }) {
        executions += 1;
        started.resolve();
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        throw signal.reason;
      },
    },
  });
  await controller.sync();
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'session', action, arguments: args,
    } });
    return reply.promise;
  }
  const publicUrl = opened.url;
  opened.url = 'https://example.test/?access_token=private';
  opened.title = 'Private sign-in';
  const created = await command('create', 'browser_tab_create', { url: publicUrl });
  assert.equal(created.ok, true);
  assert.equal(created.result.tab.title, 'Restricted page');
  assert.equal(Object.hasOwn(created.result.tab, 'url'), false);

  opened.url = publicUrl;
  opened.pendingUrl = 'chrome://settings/';
  const listed = await command('list', 'browser_tabs');
  assert.equal(listed.result.tabs[0].title, 'Restricted page');
  assert.equal(Object.hasOwn(listed.result.tabs[0], 'url'), false);
  delete opened.pendingUrl;
  opened.title = 'Public page';
  const ordinary = await command('list-public', 'browser_tabs');
  assert.equal(ordinary.result.tabs[0].title, 'Public page');
  assert.equal(ordinary.result.tabs[0].url, publicUrl);
  const active = command('snapshot', 'browser_snapshot', { tab_id: opened.id });
  await started.promise;
  controller.releaseTab(opened.id);
  assert.equal((await active).error.code, 'cancelled');
  assert.equal((await command('retry', 'browser_snapshot', { tab_id: opened.id })).error.code, 'lease_not_owned');
  assert.equal(executions, 1);
});

test('changing the API key disconnects background control until the new key is authorized', async () => {
  const settings = {
    connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', activeProfile: 'default', apiKey: 'key-a',
  };
  const saved = await packSavedConnectionStorage(settings);
  assert.equal(saved.hermesBrowserSettings.apiKey, '');
  const registrations = [];
  let closed = 0;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      tabs: {},
    },
    connector: {
      async connect({ settings }) {
        registrations.push(settings.apiKey);
        return { close() { closed += 1; } };
      },
    },
  });

  saved[BACKGROUND_BROWSER_CONSENT] = JSON.stringify([new URL(settings.gatewayUrl).href, settings.activeProfile]);
  await controller.sync();
  assert.deepEqual(registrations, [], 'legacy consent cannot authorize an unspecified key');
  saved[BACKGROUND_BROWSER_CONSENT] = await backgroundBrowserConsentIdentity(settings);
  assert.equal(saved[BACKGROUND_BROWSER_CONSENT].includes(settings.apiKey), false);
  await controller.sync();

  const updated = { ...settings, apiKey: 'key-b' };
  const previousSecrets = saved[SAVED_CONNECTION_SECRETS_STORAGE_KEY];
  Object.assign(saved, await packSavedConnectionStorage(updated, previousSecrets));
  assert.equal(saved.hermesBrowserSettings.apiKey, '');
  await controller.settingsChanged({
    [SAVED_CONNECTION_SECRETS_STORAGE_KEY]: {
      oldValue: previousSecrets, newValue: saved[SAVED_CONNECTION_SECRETS_STORAGE_KEY],
    },
  });
  assert.equal(closed, 1);
  assert.deepEqual(registrations, ['key-a']);

  saved[BACKGROUND_BROWSER_CONSENT] = await backgroundBrowserConsentIdentity(updated);
  await controller.settingsChanged({ [BACKGROUND_BROWSER_CONSENT]: {} });
  assert.deepEqual(registrations, ['key-a', 'key-b']);
});

test('unrelated settings save keeps background task tab leases when consent identity is unchanged', async () => {
  const settings = {
    connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', activeProfile: 'default',
    apiKey: 'stable-key', botModeDisplayDensity: 'comfortable',
  };
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
    [SAVED_CONNECTION_SECRETS_STORAGE_KEY]: { default: { apiKey: 'encrypted-stable-key' } },
  };
  const opened = { id: 42, windowId: 1, status: 'complete', url: 'https://example.test/task', title: 'Task' };
  const replies = new Map();
  let receive;
  let released = 0;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => structuredClone(saved) } },
      alarms: { create() {}, clear() {} },
      windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }) },
      tabs: {
        create: async () => opened, group: async () => 7, update: async () => opened, get: async () => opened,
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, heartbeat: async () => {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime: {
      async execute() {
        return { ok: true, result: { snapshot: true } };
      },
      releaseTab() {
        released += 1;
      },
    },
  });
  await controller.sync();
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'bg-session', action, arguments: args,
    } });
    return reply.promise;
  }
  const created = await command('open', 'browser_tab_create', { url: opened.url });
  assert.equal(created.ok, true);

  const updatedSettings = { ...settings, botModeDisplayDensity: 'compact' };
  saved.hermesBrowserSettings = updatedSettings;
  saved[SAVED_CONNECTION_SECRETS_STORAGE_KEY] = {
    default: { apiKey: 're-encrypted-stable-key' },
  };
  await controller.settingsChanged({
    hermesBrowserSettings: { oldValue: settings, newValue: updatedSettings },
    [SAVED_CONNECTION_SECRETS_STORAGE_KEY]: {
      oldValue: { default: { apiKey: 'encrypted-stable-key' } },
      newValue: saved[SAVED_CONNECTION_SECRETS_STORAGE_KEY],
    },
  });
  await controller.sync();
  const snapshot = await command('snapshot', 'browser_snapshot', { tab_id: opened.id });
  assert.equal(snapshot.ok, true);
  assert.equal(released, 0);
});

test('background consent identity change releases task tab leases', async () => {
  const settings = {
    connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', activeProfile: 'default', apiKey: 'key-one',
  };
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
  };
  const opened = { id: 11, windowId: 1, status: 'complete', url: 'https://example.test/', title: 'Task' };
  const replies = new Map();
  let receive;
  let released = 0;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => structuredClone(saved) } },
      alarms: { create() {}, clear() {} },
      windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }) },
      tabs: {
        create: async () => opened, group: async () => 4, update: async () => opened, get: async () => opened,
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime: {
      async execute() {
        return { ok: true, result: {} };
      },
      releaseTab() {
        released += 1;
      },
    },
  });
  await controller.sync();
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'bg-session', action, arguments: args,
    } });
    return reply.promise;
  }
  const created = await command('open', 'browser_tab_create', { url: opened.url });
  assert.equal(created.ok, true);

  const updated = { ...settings, apiKey: 'key-two' };
  saved.hermesBrowserSettings = updated;
  saved[BACKGROUND_BROWSER_CONSENT] = await backgroundBrowserConsentIdentity(updated);
  await controller.settingsChanged({ hermesBrowserSettings: { oldValue: settings, newValue: updated } });
  await controller.sync();
  const snapshot = await command('snapshot', 'browser_snapshot', { tab_id: opened.id });
  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.error.code, 'lease_not_owned');
  assert.equal(released, 1);
});

test('active task tabs are opt-in and do not change the background default', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const opened = { id: 21, windowId: 4, status: 'complete', url: 'https://example.test/', title: 'Example', active: false };
  const created = [];
  const focused = [];
  const replies = new Map();
  let receive;
  let capabilities;
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: consent,
  };
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      windows: {
        getLastFocused: async () => ({ id: 4, type: 'normal' }),
        get: async () => ({ id: 4, type: 'normal' }),
        update: async (id, patch) => { focused.push([id, patch]); },
      },
      tabs: {
        create: async (options) => { created.push(options); return opened; },
        query: async () => [],
        group: async () => 2,
        update: async (id, patch) => {
          created.push(['update', id, patch]);
          if (patch.active === true) opened.active = true;
          return { ...opened, ...patch };
        },
        get: async () => ({ ...opened }),
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ identity, onFrame }) {
        capabilities = identity.capabilities;
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime: {
      calls: [],
      async execute(frame, context) {
        this.calls.push({ action: frame.action, backgroundTask: context.backgroundTask === true, tabId: frame.tab_id });
        return { ok: true, result: { status: 'tab-activated' } };
      },
      releaseTab() {},
    },
  });
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'session', action, arguments: args,
    } });
    return reply.promise;
  }

  await controller.sync();
  assert.equal(capabilities.includes('browser_tab_activate'), false);
  const backgroundOpen = await command('bg-open', 'browser_tab_create', { url: opened.url });
  assert.equal(backgroundOpen.ok, true);
  assert.equal(created[0].active, false);
  const refused = await command('bg-activate', 'browser_tab_activate', { tab_id: opened.id });
  assert.equal(refused.error.code, 'background_action_unavailable');

  saved.hermesActiveTaskTabs = true;
  await controller.settingsChanged({ hermesActiveTaskTabs: { oldValue: undefined, newValue: true } });
  assert.equal(capabilities.includes('browser_tab_activate'), true);
  created.length = 0;
  focused.length = 0;
  const activeOpen = await command('active-open', 'browser_tab_create', { url: opened.url });
  assert.equal(activeOpen.ok, true);
  assert.equal(created[0].active, false, 'a new tab stays in the background until the switch is approved');
  focused.length = 0;
  created.length = 0;
  opened.active = false;
  const activated = await command('active-switch', 'browser_tab_activate', { tab_id: opened.id });
  assert.equal(activated.ok, true);
  assert.equal(activated.result.status, 'tab-activated');
  assert.equal(activated.result.tab.active, true);
  assert.deepEqual(
    created.filter((entry) => Array.isArray(entry) && entry[2]?.active === true).at(-1),
    ['update', opened.id, { active: true }],
  );
  assert.deepEqual(focused.at(-1), [4, { focused: true }]);
});


function approvalRuntime() {
  const approvals = createBrowserControlApprovalStore();
  return {
    approvals,
    calls: [],
    async execute(frame, context, settings) {
      this.calls.push({
        action: frame.action,
        backgroundTask: context.backgroundTask === true,
        tabId: frame.tab_id,
        commandId: frame.command_id,
        enabled: settings?.browserControlEnabled === true,
      });
      if (settings?.browserControlEnabled !== true) {
        return { ok: false, error: { code: 'action_disabled', message: 'Browser control is not enabled with the required permission.' } };
      }
      if (frame.action === 'browser_tab_activate' || (frame.action === 'browser_click' && Number.isFinite(Number(frame.arguments?.x)))) {
        const approval = {
          approvalId: `${frame.command_id}:${frame.action}`,
          approvalNonce: `${frame.command_id}:${frame.action}`,
          commandId: frame.command_id,
          controllerId: context.scope.controllerId,
          leaseId: context.scope.leaseId,
          leaseGeneration: context.scope.leaseGeneration,
          tabId: context.scope.tabId,
          frameId: 0,
          documentGeneration: context.currentDocumentGeneration?.() || context.scope.documentGeneration,
          action: frame.action,
          state: 'paused',
        };
        // Like the real executor: a background task asks on the card and announces the request.
        context.signal?.addEventListener?.('abort', () => approvals.cancelRequest(approval.approvalId, 'cancelled'), { once: true });
        const pendingRequest = approvals.request({ ...approval, reason: frame.action === 'browser_click' ? 'Click at these coordinates?' : 'Switch to this tab?' });
        if (context.backgroundTask === true) {
          this.announced = (this.announced || 0) + 1;
          context.onApprovalRequest?.(approval, pendingRequest);
        }
        const requested = await pendingRequest;
        if (!requested?.ok) {
          return { ok: false, error: { code: requested?.error || 'approval_cancelled', message: 'The approval request was cancelled.' } };
        }
        const consumed = approvals.consume(approval);
        if (!consumed.ok) return { ok: false, error: { code: 'approval_required', message: 'This action requires approval.' } };
        return { ok: true, result: { status: frame.action === 'browser_click' ? 'clicked' : 'tab-activated' } };
      }
      return { ok: true, result: { status: 'ok' } };
    },
    releaseTab() {},
  };
}

async function waitForPending(approvals, timeoutMs = 1000, { exceptId = '' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const request = approvals.pending().find((entry) => entry.approvalId !== exceptId);
    if (request) return request;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('timed out waiting for a pending approval');
}

function grantMessage(request) {
  return {
    type: 'HERMES_CONTROLLER_APPROVAL_GRANT',
    approvalId: request.approvalId,
    approvalNonce: request.approvalNonce,
    commandId: request.commandId,
    controllerId: request.controllerId,
    leaseId: request.leaseId,
    leaseGeneration: request.leaseGeneration,
    action: request.action,
    tabId: request.tabId,
    frameId: request.frameId ?? 0,
    documentGeneration: request.documentGeneration,
    state: request.state,
  };
}

test('active task tab switches are approved through the task controller, not a stubbed execute', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const opened = { id: 21, windowId: 4, status: 'complete', url: 'https://example.test/', title: 'Example', active: false };
  const created = [];
  const focused = [];
  const replies = new Map();
  let receive;
  const runtime = approvalRuntime();
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: consent,
    [ACTIVE_TASK_TABS]: true,
  };
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      windows: {
        getLastFocused: async () => ({ id: 4, type: 'normal' }),
        get: async () => ({ id: 4, type: 'normal' }),
        update: async (id, patch) => { focused.push([id, patch]); },
      },
      tabs: {
        create: async (options) => { created.push(options); return { ...opened }; },
        query: async () => [],
        group: async () => 2,
        update: async (id, patch) => {
          created.push(['update', id, patch]);
          if (patch.active === true) opened.active = true;
          return { ...opened, ...patch };
        },
        get: async () => ({ ...opened }),
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime,
  });
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'session', action, arguments: args,
    } });
    return reply.promise;
  }

  await controller.sync();
  const opening = command('active-open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals);
  assert.equal(request.action, 'browser_tab_activate');
  assert.equal(request.commandId, 'active-open:switch');
  assert.equal(runtime.announced, 1, 'the switch asks on the same card and window as other background requests');
  assert.equal(runtime.calls.at(-1).backgroundTask, true);
  assert.equal(
    await controller.decideBackgroundApproval({ ...grantMessage(request), controllerId: 'someone-else' }, true),
    null,
    'a grant for another controller is left alone',
  );
  const granted = await controller.decideBackgroundApproval(grantMessage(request), true);
  assert.equal(granted.ok, true);
  const createdTab = await opening;
  assert.equal(createdTab.ok, true);
  assert.equal(createdTab.result.tab.active, true);
  assert.equal(createdTab.result.focus_error, undefined);
  assert.deepEqual(focused.at(-1), [4, { focused: true }]);

  opened.active = false;
  focused.length = 0;
  const switching = command('active-switch', 'browser_tab_activate', { tab_id: opened.id });
  const switchRequest = await waitForPending(runtime.approvals);
  assert.equal(switchRequest.commandId, 'active-switch:switch');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(switchRequest), true)).ok, true);
  const activated = await switching;
  assert.equal(activated.ok, true);
  assert.equal(activated.result.status, 'tab-activated');
  assert.equal(activated.result.tab.active, true);
  assert.deepEqual(focused.at(-1), [4, { focused: true }]);
});

test('a denied focus approval still returns the created task tab', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const opened = { id: 21, windowId: 4, status: 'complete', url: 'https://example.test/', title: 'Example', active: false };
  const replies = new Map();
  let receive;
  const runtime = approvalRuntime();
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: consent,
    [ACTIVE_TASK_TABS]: true,
  };
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      windows: {
        getLastFocused: async () => ({ id: 4, type: 'normal' }),
        get: async () => ({ id: 4, type: 'normal' }),
        update: async () => {},
      },
      tabs: {
        create: async () => ({ ...opened }),
        query: async () => [],
        group: async () => 2,
        update: async (id, patch) => ({ ...opened, ...patch }),
        get: async () => ({ ...opened }),
        remove: async () => { throw new Error('the created tab must not be removed when focus is denied'); },
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime,
  });
  await controller.sync();
  const opening = (() => {
    const reply = deferred();
    replies.set('active-open', reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: 'active-open', background_session: 'session', action: 'browser_tab_create', arguments: { url: opened.url },
    } });
    return reply.promise;
  })();
  const request = await waitForPending(runtime.approvals);
  const rejected = await controller.decideBackgroundApproval(grantMessage(request), false);
  assert.equal(rejected.ok, true);
  const createdTab = await opening;
  assert.equal(createdTab.ok, true);
  assert.equal(createdTab.result.tab.id, opened.id);
  assert.equal(createdTab.result.focus_error.code, 'approval_denied');
  const listed = await (() => {
    const reply = deferred();
    replies.set('list', reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: 'list', background_session: 'session', action: 'browser_tabs', arguments: {},
    } });
    return reply.promise;
  })();
  assert.equal(listed.ok, true);
  assert.equal(listed.result.tabs[0].id, opened.id);
});

test('a background snapshot skips the focus lock and a second chat cannot share the grant', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const tabs = {
    a: { id: 21, windowId: 4, status: 'complete', url: 'https://a.test/', title: 'A', active: false },
    b: { id: 22, windowId: 4, status: 'complete', url: 'https://b.test/', title: 'B', active: false },
  };
  const replies = new Map();
  let receive;
  let running = 0;
  let maxRunning = 0;
  const gates = [];
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: consent,
  };
  let createdTabs = 0;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      windows: {
        getLastFocused: async () => ({ id: 4, type: 'normal' }),
        get: async () => ({ id: 4, type: 'normal' }),
      },
      tabs: {
        create: async () => {
          createdTabs += 1;
          return createdTabs === 1 ? { ...tabs.a } : { ...tabs.b };
        },
        query: async () => [],
        group: async () => 2,
        update: async (id, patch) => (id === tabs.b.id ? { ...tabs.b, ...patch } : { ...tabs.a, ...patch }),
        get: async (id) => (id === tabs.b.id ? { ...tabs.b } : { ...tabs.a }),
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime: {
      async execute() {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => { gates.push(resolve); });
        running -= 1;
        return { ok: true, result: { status: 'ok' } };
      },
      releaseTab() {},
    },
  });
  function command(id, action, args, session) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: session, action, arguments: args,
    } });
    return reply.promise;
  }
  await controller.sync();
  assert.equal((await command('open-a', 'browser_tab_create', { url: tabs.a.url }, 'session-a')).ok, true);
  assert.equal((await command('open-a2', 'browser_tab_create', { url: tabs.b.url }, 'session-a')).ok, true);
  const refused = await command('open-b', 'browser_tab_create', { url: tabs.b.url }, 'session-b');
  assert.equal(refused.error.code, 'grant_other_chat');
  const first = command('snap-a', 'browser_snapshot', { tab_id: tabs.a.id }, 'session-a');
  const deadline = Date.now() + 1000;
  while (maxRunning < 1 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(maxRunning, 1, 'a background snapshot does not wait on the focus lock');
  gates.forEach((release) => release());
  assert.equal((await first).ok, true);
});


test('an approved active-mode coordinate click can ask for the click itself', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const opened = { id: 21, windowId: 4, status: 'complete', url: 'https://example.test/', title: 'Example', active: true };
  const replies = new Map();
  let receive;
  const runtime = approvalRuntime();
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: consent,
    [ACTIVE_TASK_TABS]: true,
  };
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => ({ ...saved }) } },
      alarms: { create() {}, clear() {} },
      windows: {
        getLastFocused: async () => ({ id: 4, type: 'normal' }),
        get: async () => ({ id: 4, type: 'normal' }),
        update: async () => {},
      },
      tabs: {
        create: async () => ({ ...opened, active: false }),
        query: async () => [],
        group: async () => 2,
        update: async (id, patch) => ({ ...opened, ...patch }),
        get: async () => ({ ...opened }),
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime,
  });
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'session', action, arguments: args,
    } });
    return reply.promise;
  }
  await controller.sync();
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  assert.equal((await controller.decideBackgroundApproval(grantMessage(await waitForPending(runtime.approvals)), true)).ok, true);
  assert.equal((await opening).ok, true);

  const clicking = command('xy-click', 'browser_click', { x: 40, y: 80 });
  const switchRequest = await waitForPending(runtime.approvals);
  assert.equal(switchRequest.action, 'browser_tab_activate');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(switchRequest), true)).ok, true);
  const clickRequest = await waitForPending(runtime.approvals, 1000, { exceptId: switchRequest.approvalId });
  assert.equal(clickRequest.action, 'browser_click');
  assert.equal(clickRequest.commandId, 'xy-click');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(clickRequest), true)).ok, true);
  const clicked = await clicking;
  assert.equal(clicked.ok, true);
  assert.equal(clicked.result.status, 'clicked');
});

function activeTaskFixture() {
  const windowState = {};
  const opened = { id: 21, windowId: 4, status: 'complete', url: 'https://example.test/', title: 'Example', active: false };
  const replies = new Map();
  let receive;
  const runtime = approvalRuntime();
  const ready = (async () => {
    const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
    const saved = {
      hermesBrowserSettings: settings,
      [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
      [ACTIVE_TASK_TABS]: true,
    };
    const controller = createBackgroundTaskBrowser({
      browserApi: {
        storage: { local: { get: async () => ({ ...saved }) } },
        alarms: { create() {}, clear() {} },
        windows: {
          getLastFocused: async () => ({ id: 4, type: 'normal' }),
          get: async () => ({ id: 4, type: 'normal', ...windowState }),
          update: async () => {},
        },
        tabs: {
          create: async () => ({ ...opened }),
          query: async () => [],
          group: async () => 2,
          update: async (id, patch) => ({ ...opened, ...patch }),
          get: async () => {
            if (opened.gone) throw new Error('No tab with id');
            return { ...opened };
          },
          remove: async () => { opened.removed = true; },
        },
        tabGroups: { update: async () => {} },
      },
      connector: {
        async connect({ onFrame }) {
          receive = onFrame;
          return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
        },
      },
      runtime,
    });
    await controller.sync();
    return controller;
  })();
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'session', action, arguments: args,
    } });
    return reply.promise;
  }
  function navigate(url) {
    opened.url = url;
    return url;
  }
  return { opened, runtime, ready, command, navigate, windowState };
}

test('rejecting a task-tab switch after the tab navigated ends the request and frees the window', async () => {
  const { opened, runtime, ready, command, navigate } = activeTaskFixture();
  const controller = await ready;
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals);
  assert.equal(request.commandId, 'open:switch');
  // The page moves on while the card waits: the lease's document advances.
  controller.tabUpdated(opened.id, { status: 'loading', url: navigate('https://example.test/next') });
  const rejected = await controller.decideBackgroundApproval(grantMessage(request), false);
  assert.equal(rejected.ok, true, 'a refusal is never stale');
  assert.equal(runtime.approvals.pending().length, 0, 'the request is gone, not left until timeout');
  const created = await opening;
  assert.equal(created.ok, true);
  assert.equal(created.result.focus_error.code, 'stale_document');

  // The window lock was released: the next switch in the same window asks at once.
  const switching = command('switch-after-reject', 'browser_tab_activate', { tab_id: opened.id });
  const next = await waitForPending(runtime.approvals, 200);
  assert.equal(next.commandId, 'switch-after-reject:switch');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(next), false)).ok, true);
  assert.equal((await switching).ok, false);
});

test('approving a task-tab switch for a page that has gone ends the request instead of leaving it waiting', async () => {
  const { opened, runtime, ready, command, navigate } = activeTaskFixture();
  const controller = await ready;
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals);
  controller.tabUpdated(opened.id, { status: 'loading', url: navigate('https://example.test/elsewhere') });
  const granted = await controller.decideBackgroundApproval(grantMessage(request), true);
  assert.equal(granted.ok, false);
  assert.equal(granted.error, 'stale_document');
  assert.equal(runtime.approvals.pending().length, 0, 'a grant for an old page clears the card');
  const created = await opening;
  assert.equal(created.ok, true, 'the tab was still created');
  assert.equal(created.result.focus_error.code, 'stale_document');
  assert.equal(opened.active, false, 'the tab was not brought forward');
});

test('a reject that does not match the waiting request leaves it alone', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  const controller = await ready;
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals);
  const wrongNonce = await controller.decideBackgroundApproval({ ...grantMessage(request), approvalNonce: 'other' }, false);
  assert.equal(wrongNonce.ok, false);
  assert.equal(runtime.approvals.pending().length, 1, 'only the exact request can be refused');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(request), false)).ok, true);
  assert.equal((await opening).result.focus_error.code, 'approval_denied');
});

test('Stop during the wait after a task-tab switch keeps the screenshot from running', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  const controller = await ready;
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  assert.equal((await controller.decideBackgroundApproval(grantMessage(await waitForPending(runtime.approvals)), true)).ok, true);
  assert.equal((await opening).ok, true);

  const shot = command('shot', 'browser_screenshot', {});
  const switchRequest = await waitForPending(runtime.approvals);
  assert.equal(switchRequest.commandId, 'shot:switch');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(switchRequest), true)).ok, true);
  // The tab is forward and the command waits briefly for it to paint: Stop lands here.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(controller.stopCommands().cancelled, 1);
  const result = await shot;
  assert.equal(result.ok, false);
  assert.equal(runtime.calls.some((call) => call.action === 'browser_screenshot'), false, 'nothing is captured after Stop');
});

test('Stop ends a waiting task-tab request and every command queued behind it', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  const controller = await ready;
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  await waitForPending(runtime.approvals);
  const queued = command('queued', 'browser_tab_activate', { tab_id: opened.id });
  assert.equal(controller.stopCommands().cancelled, 2);
  assert.equal(runtime.approvals.pending().length, 0);
  const created = await opening;
  assert.equal(created.ok, true, 'the created tab is still reported');
  assert.ok(created.result.focus_error, 'but it was not brought forward');
  const after = await queued;
  assert.equal(after.ok, false);
  assert.equal(after.error.code, 'cancelled');
  assert.equal(runtime.calls.filter((call) => call.commandId === 'queued:switch').length, 0);
});

test('the task-tab switch asks while a slow page is still loading, and survives its navigation', async () => {
  const { opened, runtime, ready, command, navigate } = activeTaskFixture();
  const controller = await ready;
  opened.status = 'loading';
  const opening = command('slow-open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals, 3000);
  assert.equal(request.commandId, 'slow-open:switch');
  assert.equal(opened.status, 'loading', 'the card is up before the page finished loading');
  controller.tabUpdated(opened.id, { status: 'loading', url: navigate('https://example.test/landed') });
  opened.status = 'complete';
  const granted = await controller.decideBackgroundApproval(grantMessage(request), true);
  assert.equal(granted.ok, true, 'the first navigation of a new task tab does not void the request');
  const created = await opening;
  assert.equal(created.ok, true);
  assert.equal(created.result.focus_error, undefined);
  assert.equal(created.result.tab.url, 'https://example.test/landed');
});

test('a task-tab switch waits for the person longer than the page load takes', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  const controller = await ready;
  opened.status = 'loading';
  const opening = command('wait-open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals, 3000);
  opened.status = 'complete';
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(runtime.approvals.pending().length, 1, 'the card stays up after the load ends');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(request), true)).ok, true);
  assert.equal((await opening).result.focus_error, undefined);
});

test('Stop while the switch card waits during a page load leaves no leased tab behind', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  const controller = await ready;
  opened.status = 'loading';
  const opening = command('stop-open', 'browser_tab_create', { url: opened.url });
  await waitForPending(runtime.approvals, 3000);
  assert.equal(controller.stopCommands().cancelled, 1);
  const created = await opening;
  assert.equal(created.ok, false);
  assert.equal(runtime.approvals.pending().length, 0);
  const listed = await command('after-stop', 'browser_tabs', {});
  assert.deepEqual(listed.result?.tabs || [], [], 'a stopped create leaves no leased tab behind');
});

test('a task tab that is already in front is not asked about again, one that is not still is', async () => {
  const { opened, runtime, ready, command, windowState } = activeTaskFixture();
  const controller = await ready;
  const opening = command('open', 'browser_tab_create', { url: opened.url });
  assert.equal((await controller.decideBackgroundApproval(grantMessage(await waitForPending(runtime.approvals)), true)).ok, true);
  assert.equal((await opening).ok, true);

  opened.active = true;
  windowState.focused = true;
  for (const [id, action, args] of [
    ['front-shot', 'browser_screenshot', {}],
    ['front-hover', 'browser_hover', { x: 5, y: 6 }],
    ['front-activate', 'browser_tab_activate', { tab_id: opened.id }],
  ]) {
    const result = await command(id, action, args);
    assert.equal(result.ok, true, `${action} runs without a card while the tab is in front`);
    assert.equal(runtime.approvals.pending().length, 0);
    assert.equal(runtime.calls.some((call) => call.commandId === `${id}:switch`), false);
  }

  opened.active = false;
  const shot = command('away-shot', 'browser_screenshot', {});
  const request = await waitForPending(runtime.approvals);
  assert.equal(request.commandId, 'away-shot:switch', 'a tab the person moved away from asks again');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(request), false)).ok, true);
  assert.equal((await shot).ok, false);

  opened.active = true;
  windowState.focused = false;
  const unfocused = command('blurred-shot', 'browser_screenshot', {});
  const blurred = await waitForPending(runtime.approvals);
  assert.equal(blurred.commandId, 'blurred-shot:switch', 'an active tab in a window that is not in front still asks');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(blurred), false)).ok, true);
  await unfocused;

  windowState.focused = true;
  windowState.state = 'minimized';
  const minimized = command('min-shot', 'browser_screenshot', {});
  const hidden = await waitForPending(runtime.approvals);
  assert.equal(hidden.commandId, 'min-shot:switch');
  assert.equal((await controller.decideBackgroundApproval(grantMessage(hidden), false)).ok, true);
  await minimized;
});

test('the command budget leaves the full approval wait, and still ends before the plugin gives up', async (t) => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  await ready;
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const opening = command('budget-open', 'browser_tab_create', { url: opened.url });
  for (let i = 0; i < 20 && !runtime.approvals.pending().length; i += 1) await settle();
  assert.equal(runtime.approvals.pending().length, 1);
  mock.timers.tick(29_000);
  await settle();
  assert.equal(runtime.approvals.pending().length, 1, 'the card is still waiting after the old 28 s limit');
  mock.timers.tick(4_500);
  const created = await opening;
  assert.equal(created.ok, true);
  assert.equal(created.result.focus_error.code, 'cancelled', 'the command ends before the plugin\'s 35 s wait');
  assert.equal(runtime.approvals.pending().length, 0);
});

test('a second navigation while the switch card waits voids that card', async () => {
  const { opened, runtime, ready, command, navigate } = activeTaskFixture();
  const controller = await ready;
  opened.status = 'loading';
  const opening = command('renav-open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals, 3000);
  controller.tabUpdated(opened.id, { status: 'loading', url: navigate('https://example.test/first') });
  controller.tabUpdated(opened.id, { status: 'loading', url: navigate('https://example.test/replacement') });
  assert.equal(runtime.approvals.pending().length, 0, 'a later navigation ends the card instead of reusing it');
  const granted = await controller.decideBackgroundApproval(grantMessage(request), true);
  assert.equal(granted.ok, false);
  assert.equal(granted.error, 'stale_document');
  opened.status = 'complete';
  assert.equal((await opening).result.focus_error.code, 'stale_document');
  assert.equal(opened.active, false);
});

test('a task tab closed while its page loads never opens a switch card', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  await ready;
  opened.status = 'loading';
  const opening = command('closed-open', 'browser_tab_create', { url: opened.url });
  await new Promise((resolve) => setTimeout(resolve, 100));
  opened.gone = true;
  const created = await opening;
  assert.equal(created.ok, false);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.equal(runtime.approvals.pending().length, 0, 'no card for a tab that no longer exists');
  assert.equal(runtime.calls.some((call) => call.commandId === 'closed-open:switch'), false);
  assert.equal(opened.removed, true);
});

test('a task tab closed after the card is up ends the card and frees the window lock', async () => {
  const { opened, runtime, ready, command } = activeTaskFixture();
  await ready;
  opened.status = 'loading';
  const opening = command('late-open', 'browser_tab_create', { url: opened.url });
  await waitForPending(runtime.approvals, 3000);
  opened.gone = true;
  assert.equal((await opening).ok, false);
  assert.equal(runtime.approvals.pending().length, 0, 'the card is not left until timeout');
});

test('the first commit of a new task tab is accepted even when its event was missed, a later one is not', async () => {
  const { opened, runtime, ready, command, navigate } = activeTaskFixture();
  const controller = await ready;
  opened.status = 'loading';
  const opening = command('missed-open', 'browser_tab_create', { url: opened.url });
  const request = await waitForPending(runtime.approvals, 3000);
  navigate('https://example.test/committed');
  const granted = await controller.decideBackgroundApproval(grantMessage(request), true);
  assert.equal(granted.ok, true, 'the first navigation of the new tab is the page the card was for');
  opened.status = 'complete';
  assert.equal((await opening).result.focus_error, undefined);

  opened.active = false;
  opened.status = 'loading';
  const again = command('missed-switch', 'browser_tab_activate', { tab_id: opened.id });
  const second = await waitForPending(runtime.approvals, 3000);
  navigate('https://example.test/moved-on');
  const stale = await controller.decideBackgroundApproval(grantMessage(second), true);
  assert.equal(stale.ok, false);
  assert.equal(stale.error, 'stale_document');
  assert.equal((await again).ok, false);
});

test('background task browser closes owned and unowned tabs and lists other tabs', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
  };
  const liveTabs = new Map();
  const removedIds = [];
  const released = [];
  const addTab = (tab) => { liveTabs.set(tab.id, tab); return tab; };
  addTab({ id: 77, windowId: 1, status: 'complete', url: 'https://elsewhere.test/foreign', title: 'Foreign page' });
  addTab({ id: 88, windowId: 2, incognito: true, status: 'complete', url: 'https://secret.test/', title: 'Incognito page' });
  let nextTabId = 21;
  let nextGroupId = 0;
  let executions = 0;
  let capabilities;
  const replies = new Map();
  let receive;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => structuredClone(saved) } },
      alarms: { create() {}, clear() {} },
      windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }) },
      tabs: {
        get: async (id) => liveTabs.get(Number(id)) ?? null,
        query: async (queryInfo = {}) => {
          let list = [...liveTabs.values()];
          if (queryInfo.groupId !== undefined) list = list.filter((tab) => tab.groupId === queryInfo.groupId);
          return list;
        },
        create: async () => addTab({ id: nextTabId++, windowId: 1, status: 'complete', url: 'about:blank' }),
        group: async ({ tabIds, groupId }) => {
          const id = groupId ?? (nextGroupId += 1);
          for (const tabId of tabIds) {
            const member = liveTabs.get(Number(tabId));
            if (member) member.groupId = id;
          }
          return id;
        },
        update: async (id, changes) => Object.assign(liveTabs.get(Number(id)), changes),
        remove: async (id) => {
          if (!liveTabs.has(Number(id))) throw new Error(`No tab with id ${id}.`);
          liveTabs.delete(Number(id));
          removedIds.push(Number(id));
        },
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ identity, onFrame }) {
        capabilities = identity.capabilities;
        receive = onFrame;
        return {
          close() {}, heartbeat: async () => {}, send({ params }) { replies.get(params.command_id).resolve(params); },
        };
      },
    },
    runtime: {
      async execute() {
        executions += 1;
        return { ok: true, result: {} };
      },
      releaseTab(id) {
        released.push(Number(id));
      },
    },
  });
  await controller.sync();
  function command(id, action, args, session = 'bg-session') {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: session, action, arguments: args,
    } });
    return reply.promise;
  }
  assert.equal(capabilities.includes('browser_tab_close'), true);

  const opened = await command('open', 'browser_tab_create', { url: 'https://example.test/owned' });
  assert.equal(opened.ok, true);
  const ownedId = opened.result.tab.id;

  const listed = await command('list', 'browser_tabs');
  assert.deepEqual(listed.result.tabs.map((tab) => tab.id), [ownedId]);
  assert.deepEqual(listed.result.other_tabs.map((tab) => tab.id), [77]);
  assert.equal(listed.result.other_tabs.some((tab) => tab.id === ownedId), false);

  const closed = await command('close-owned', 'browser_tab_close', { tab_id: ownedId });
  assert.equal(closed.ok, true);
  assert.deepEqual(closed.result, { status: 'tab-closed', tab_id: ownedId });
  assert.deepEqual(removedIds, [ownedId]);
  assert.deepEqual(released, [ownedId], 'the closed tab is released through the runtime, like a session release');

  const relisted = await command('relist', 'browser_tabs');
  assert.deepEqual(relisted.result.tabs.map((tab) => tab.id), []);
  assert.deepEqual(relisted.result.other_tabs.map((tab) => tab.id), [77]);

  const snapshot = await command('snapshot-after-close', 'browser_snapshot', { tab_id: ownedId });
  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.error.code, 'lease_not_owned');
  assert.equal(executions, 0);

  const foreign = await command('close-foreign', 'browser_tab_close', { tab_id: 77 });
  assert.equal(foreign.ok, true);
  assert.deepEqual(foreign.result, { status: 'tab-closed', tab_id: 77 });
  assert.deepEqual(removedIds, [ownedId, 77]);
  assert.deepEqual(released, [ownedId, 77]);

  // Closing is not gated on active task tabs: it works in that mode too.
  saved[ACTIVE_TASK_TABS] = true;
  await controller.settingsChanged({ [ACTIVE_TASK_TABS]: { oldValue: undefined, newValue: true } });
  assert.equal(capabilities.includes('browser_tab_close'), true);
  addTab({ id: 99, windowId: 1, status: 'complete', url: 'https://another.test/popup', title: 'Popup page' });
  const activeMode = await command('close-active', 'browser_tab_close', { tab_id: 99 });
  assert.equal(activeMode.ok, true);
  assert.deepEqual(activeMode.result, { status: 'tab-closed', tab_id: 99 });

  const final = await command('final-list', 'browser_tabs');
  assert.deepEqual(final.result.other_tabs.map((tab) => tab.id), []);
});

test('background task close refuses unknown and incognito tabs without removing them', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
  };
  const liveTabs = new Map([
    [70, { id: 70, windowId: 1, status: 'complete', url: 'https://elsewhere.test/foreign', title: 'Foreign page' }],
    [88, { id: 88, windowId: 2, incognito: true, status: 'complete', url: 'https://secret.test/', title: 'Incognito page' }],
  ]);
  const removedIds = [];
  const replies = new Map();
  let receive;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => structuredClone(saved) } },
      alarms: { create() {}, clear() {} },
      tabs: {
        get: async (id) => liveTabs.get(Number(id)) ?? null,
        query: async () => [...liveTabs.values()],
        remove: async (id) => {
          removedIds.push(Number(id));
          liveTabs.delete(Number(id));
        },
      },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
  });
  await controller.sync();
  function command(id, action, args) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: 'bg-session', action, arguments: args,
    } });
    return reply.promise;
  }
  const unknown = await command('close-unknown', 'browser_tab_close', { tab_id: 999 });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'tab_not_found');

  const incognito = await command('close-incognito', 'browser_tab_close', { tab_id: 88 });
  assert.equal(incognito.ok, false);
  assert.equal(incognito.error.code, 'lease_not_owned');
  assert.equal(incognito.error.message, 'Incognito tabs cannot be closed.');

  const missing = await command('close-missing', 'browser_tab_close', {});
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'invalid_arguments');
  const zero = await command('close-zero', 'browser_tab_close', { tab_id: 0 });
  assert.equal(zero.ok, false);
  assert.equal(zero.error.code, 'invalid_arguments');

  assert.deepEqual(removedIds, [], 'a refused close never removes a tab');
  const listed = await command('list', 'browser_tabs');
  assert.deepEqual(listed.result.other_tabs.map((tab) => tab.id), [70]);
});

test('background task close aborts an in-flight page action leased by another session', async () => {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const consent = await backgroundBrowserConsentIdentity(settings);
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: consent,
    // The remembered grant owner, as a restarted service worker would restore it.
    [BACKGROUND_BROWSER_GRANT_OWNER]: { grant: consent, session: 'session-a' },
  };
  const liveTabs = new Map();
  const removedIds = [];
  const released = [];
  const addTab = (tab) => { liveTabs.set(tab.id, tab); return tab; };
  let nextGroupId = 0;
  const started = deferred();
  let executions = 0;
  const replies = new Map();
  let receive;
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => structuredClone(saved) } },
      alarms: { create() {}, clear() {} },
      windows: { getLastFocused: async () => ({ id: 1, type: 'normal' }) },
      tabs: {
        get: async (id) => liveTabs.get(Number(id)) ?? null,
        query: async () => [...liveTabs.values()],
        create: async () => addTab({ id: 31, windowId: 1, status: 'complete', url: 'about:blank' }),
        group: async ({ tabIds, groupId }) => {
          const id = groupId ?? (nextGroupId += 1);
          for (const tabId of tabIds) {
            const member = liveTabs.get(Number(tabId));
            if (member) member.groupId = id;
          }
          return id;
        },
        update: async (id, changes) => Object.assign(liveTabs.get(Number(id)), changes),
        remove: async (id) => {
          liveTabs.delete(Number(id));
          removedIds.push(Number(id));
        },
      },
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ onFrame }) {
        receive = onFrame;
        return { close() {}, heartbeat: async () => {}, send({ params }) { replies.get(params.command_id).resolve(params); } };
      },
    },
    runtime: {
      async execute(_params, { signal }) {
        executions += 1;
        started.resolve();
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        throw signal.reason;
      },
      releaseTab(id) {
        released.push(Number(id));
      },
    },
  });
  await controller.sync();
  function command(id, action, args, session) {
    const reply = deferred();
    replies.set(id, reply);
    receive({ method: 'browser.controller.command', params: {
      command_id: id, background_session: session, action, arguments: args,
    } });
    return reply.promise;
  }
  const opened = await command('open-a', 'browser_tab_create', { url: 'https://example.test/task' }, 'session-a');
  assert.equal(opened.ok, true);
  const leasedId = opened.result.tab.id;

  const snapshot = command('snapshot-a', 'browser_snapshot', { tab_id: leasedId }, 'session-a');
  await started.promise;
  // The persisted grant owner is cleared, so another chat can act while the old
  // one's page action is still in flight on its leased tab.
  const previousOwner = saved[BACKGROUND_BROWSER_GRANT_OWNER];
  delete saved[BACKGROUND_BROWSER_GRANT_OWNER];
  await controller.settingsChanged({ [BACKGROUND_BROWSER_GRANT_OWNER]: { oldValue: previousOwner, newValue: undefined } });

  const closed = await command('close-b', 'browser_tab_close', { tab_id: leasedId }, 'session-b');
  assert.equal(closed.ok, true);
  assert.deepEqual(closed.result, { status: 'tab-closed', tab_id: leasedId });
  assert.deepEqual(removedIds, [leasedId]);
  assert.deepEqual(released, [leasedId]);
  assert.equal((await snapshot).error.code, 'cancelled');
  assert.equal(executions, 1);

  // The lease is gone: session-a, its grant restored, can no longer act on the tab.
  saved[BACKGROUND_BROWSER_GRANT_OWNER] = { grant: consent, session: 'session-a' };
  await controller.sync();
  const retry = await command('retry-a', 'browser_snapshot', { tab_id: leasedId }, 'session-a');
  assert.equal(retry.error.code, 'lease_not_owned');
  assert.equal(executions, 1);
});

test('background browser capabilities advertise browser_tab_close', () => {
  assert.equal(BACKGROUND_BROWSER_ACTIONS.includes('browser_tab_close'), true);
});
