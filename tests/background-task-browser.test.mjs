import test, { mock } from 'node:test';
import { setImmediate } from 'node:timers';
import assert from 'node:assert/strict';
import {
  ACTIVE_TASK_TABS, BACKGROUND_BROWSER_ACTIONS, BACKGROUND_BROWSER_CONSENT, BACKGROUND_BROWSER_GRANT_OWNER,
  BACKGROUND_SESSION_ENDED_METHOD, backgroundBrowserConsentIdentity, createBackgroundTaskBrowser,
} from '../extension/lib/background-task-browser.mjs';
import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';
import { packSavedConnectionStorage, SAVED_CONNECTION_SECRETS_STORAGE_KEY } from '../extension/lib/saved-connections.mjs';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function outcome(reply) {
  return { ok: reply.ok, ...(reply.ok ? { result: reply.result } : { error: reply.error }) };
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


function approvalRuntime({ act = null } = {}) {
  const approvals = createBrowserControlApprovalStore();
  return {
    approvals,
    calls: [],
    released: [],
    async execute(frame, context, settings) {
      this.calls.push({
        action: frame.action,
        backgroundTask: context.backgroundTask === true,
        tabId: frame.tab_id,
        commandId: frame.command_id,
        ownedTabIds: context.ownedTabIds,
        leasedTabIds: context.leasedTabIds,
        enabled: settings?.browserControlEnabled === true,
      });
      if (settings?.browserControlEnabled !== true) {
        return { ok: false, error: { code: 'action_disabled', message: 'Browser control is not enabled with the required permission.' } };
      }
      if (frame.action === 'browser_tab_activate' || frame.action === 'browser_tab_close'
        || (frame.action === 'browser_click' && Number.isFinite(Number(frame.arguments?.x)))) {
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
        const pendingRequest = approvals.request({
          ...approval,
          reason: frame.action === 'browser_tab_close' ? 'Close this tab?'
            : (frame.action === 'browser_click' ? 'Click at these coordinates?' : 'Switch to this tab?'),
        });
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
        const status = { browser_tab_close: 'tab-closed', browser_click: 'clicked', browser_tab_activate: 'tab-activated' }[frame.action];
        if (frame.action === 'browser_tab_close') {
          try {
            await this.remove?.(Number(frame.arguments.tab_id));
          } catch (error) {
            return { ok: false, error: { code: 'command_error', message: String(error?.message || error) } };
          }
        }
        return { ok: true, result: { status } };
      }
      if (act) return act(frame, context, settings);
      return { ok: true, result: { status: 'ok' } };
    },
    releaseTab(id) {
      this.released.push(Number(id));
    },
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

async function closeFixture({ runtime: customRuntime = null } = {}) {
  const settings = { connectionTransport: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' };
  const saved = {
    hermesBrowserSettings: settings,
    [BACKGROUND_BROWSER_CONSENT]: await backgroundBrowserConsentIdentity(settings),
  };
  const liveTabs = new Map();
  const removedIds = [];
  const lookups = [];
  const updates = [];
  const windowUpdates = [];
  const shown = [];
  const replies = new Map();
  let nextTabId = 21;
  let nextGroupId = 0;
  let receive;
  let capabilities;
  const addTab = (tab) => { liveTabs.set(tab.id, tab); return tab; };
  const tabs = {
    get: async (id) => {
      lookups.push(Number(id));
      return liveTabs.get(Number(id)) ?? null;
    },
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
    update: async (id, changes) => {
      updates.push([Number(id), changes]);
      return Object.assign(liveTabs.get(Number(id)), changes);
    },
    remove: async (id) => {
      if (!liveTabs.has(Number(id))) throw new Error(`No tab with id ${id}.`);
      liveTabs.delete(Number(id));
      removedIds.push(Number(id));
    },
  };
  const runtime = customRuntime || approvalRuntime();
  runtime.remove = (id) => tabs.remove(id);
  const controller = createBackgroundTaskBrowser({
    browserApi: {
      storage: { local: { get: async () => structuredClone(saved) } },
      alarms: { create() {}, clear() {} },
      windows: {
        getLastFocused: async () => ({ id: 1, type: 'normal' }),
        update: async (id, patch) => { windowUpdates.push([Number(id), patch]); },
      },
      tabs,
      tabGroups: { update: async () => {} },
    },
    connector: {
      async connect({ identity, onFrame }) {
        capabilities = identity.capabilities;
        receive = onFrame;
        return {
          close() {}, heartbeat: async () => {},
          send({ params }) { replies.get(params.command_id).resolve(params); },
        };
      },
    },
    runtime,
    approvalSurface: { show(approval) { shown.push(approval); } },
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
  function endSession(session) {
    receive({ method: BACKGROUND_SESSION_ENDED_METHOD, params: { background_session: session } });
  }
  return {
    controller, runtime, tabs, liveTabs, addTab, removedIds, lookups, updates, windowUpdates, shown, saved, command, endSession,
    get capabilities() { return capabilities; },
  };
}

function foreignTab(id, extra = {}) {
  return { id, windowId: 1, status: 'complete', url: `https://elsewhere.test/page-${id}`, title: `Page ${id}`, ...extra };
}

test('background task browser closes its own tabs without asking and lists only the tabs opened from them', async () => {
  const fx = await closeFixture();
  const { runtime, command } = fx;
  fx.addTab(foreignTab(77));
  fx.addTab(foreignTab(78, { openerTabId: 77 }));
  fx.addTab(foreignTab(88, { windowId: 2, incognito: true, url: 'https://secret.test/', title: 'Incognito page' }));
  const opened = await command('open', 'browser_tab_create', { url: 'https://example.test/owned' });
  assert.equal(opened.ok, true);
  const ownedId = opened.result.tab.id;
  fx.addTab(foreignTab(90, { openerTabId: ownedId, url: 'https://login.test/oauth', title: 'Sign in' }));
  fx.addTab(foreignTab(91, { openerTabId: 90, url: 'https://login.test/oauth/done', title: 'Signed in' }));

  const listed = await command('list', 'browser_tabs');
  assert.deepEqual(listed.result.tabs.map((tab) => tab.id), [ownedId]);
  assert.deepEqual(listed.result.other_tabs.map((tab) => tab.id), [90, 91], 'a popup of a task tab, and a popup of that popup, are listed');
  assert.equal(listed.result.other_tabs.some((tab) => [77, 78, 88].includes(tab.id)), false, 'an unrelated tab, a popup of it, and an incognito tab are not');

  const closed = await command('close-owned', 'browser_tab_close', { tab_id: ownedId });
  assert.deepEqual(outcome(closed), { ok: true, result: { status: 'tab-closed', tab_id: ownedId } });
  assert.deepEqual(fx.removedIds, [ownedId]);
  assert.deepEqual(runtime.released, [ownedId], 'the closed tab is released through the runtime, like a session release');
  assert.equal(runtime.calls.length, 0, 'a tab of this session is closed without asking');

  const relisted = await command('relist', 'browser_tabs');
  assert.deepEqual(relisted.result.tabs, []);
  assert.deepEqual(relisted.result.other_tabs, [], 'a popup stays listed only while the task tab that opened it is open');
  assert.equal(fx.liveTabs.has(90), true, 'closing a task tab leaves the tabs it opened alone');

  const snapshot = await command('snapshot-after-close', 'browser_snapshot', { tab_id: ownedId });
  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.error.code, 'lease_not_owned');
  assert.equal(runtime.calls.length, 0);
});

test('other tabs are redacted like owned tabs, and another chat\'s task tab is never listed', async () => {
  const fx = await closeFixture();
  const otherId = (await fx.command('open-b', 'browser_tab_create', { url: 'https://example.test/other' }, 'session-b')).result.tab.id;
  await fx.controller.settingsChanged({ [BACKGROUND_BROWSER_GRANT_OWNER]: { oldValue: 'session-b', newValue: undefined } });
  const mine = (await fx.command('open-a', 'browser_tab_create', { url: 'https://example.test/mine' }, 'session-a')).result.tab.id;
  fx.liveTabs.get(otherId).openerTabId = mine;
  fx.addTab(foreignTab(40, { openerTabId: mine, url: 'chrome://settings/', title: 'Settings' }));
  fx.addTab(foreignTab(41, { openerTabId: mine, url: 'https://login.test/callback?access_token=private', title: 'Private sign-in' }));
  fx.addTab(foreignTab(42, { openerTabId: mine, url: 'https://plain.test/page', title: 'api_key=abcdefghijklmnopqrstuvwx note' }));
  fx.addTab(foreignTab(43, { openerTabId: 41, url: 'https://plain.test/next' }));
  const listed = await fx.command('list', 'browser_tabs', {}, 'session-a');
  assert.deepEqual(listed.result.tabs.map((tab) => tab.id), [mine]);
  assert.deepEqual(listed.result.other_tabs.map((tab) => tab.id), [40, 41, 42, 43], 'a chain runs through a restricted popup, which is redacted like an owned tab');
  const [settings, credential, titled, next] = listed.result.other_tabs;
  assert.equal(settings.title, 'Restricted page');
  assert.equal(Object.hasOwn(settings, 'url'), false);
  assert.equal(credential.title, 'Restricted page');
  assert.equal(Object.hasOwn(credential, 'url'), false);
  assert.equal(titled.title, 'api_key=[REDACTED_SECRET] note');
  assert.equal(titled.url, 'https://plain.test/page');
  assert.equal(next.title, 'Page 43');
  assert.equal(next.url, 'https://plain.test/next');
  assert.equal(listed.result.other_tabs.some((tab) => tab.id === otherId), false, 'another chat\'s task tab is left out even where a task tab of this chat opened it');
  fx.endSession('session-b');
  await new Promise((resolve) => setImmediate(resolve));
  const afterEnd = await fx.command('list-after-end', 'browser_tabs', {}, 'session-a');
  assert.equal(afterEnd.result.other_tabs.some((tab) => tab.id === otherId), true, 'once that chat ends and its lease is gone, the same tab is listed like any tab a task tab opened');
});

test('closing a tab the session does not own asks the person first, and a refusal leaves everything as it was', async () => {
  const fx = await closeFixture();
  const foreign = fx.addTab(foreignTab(77, { windowId: 3 }));
  const closing = fx.command('close-foreign', 'browser_tab_close', { tab_id: 77 });
  const request = await waitForPending(fx.runtime.approvals);
  assert.equal(request.action, 'browser_tab_close');
  assert.equal(request.tabId, 77);
  assert.equal(request.commandId, 'close-foreign');
  assert.equal(fx.shown.length, 1, 'the close asks on the card and the approval window, like a tab switch');
  const call = fx.runtime.calls.at(-1);
  assert.equal(call.backgroundTask, true);
  assert.equal(call.ownedTabIds.length, 0, 'the tab is not claimed as this controller\'s own');
  assert.equal(call.leasedTabIds.length, 0);
  assert.equal(fx.liveTabs.get(77), foreign, 'nothing is closed while the person decides');

  assert.equal((await fx.controller.decideBackgroundApproval(grantMessage(request), false)).ok, true);
  assert.deepEqual(outcome(await closing), {
    ok: false, error: { code: 'approval_denied', message: 'The approval request was cancelled.' },
  });
  assert.equal(fx.liveTabs.get(77), foreign, 'the tab stays open');
  assert.deepEqual(fx.removedIds, []);
  assert.deepEqual(fx.runtime.released, []);
  assert.equal(fx.updates.some(([, changes]) => changes.active === true), false, 'no tab is brought forward');
  assert.deepEqual(fx.windowUpdates, []);
  assert.equal(fx.runtime.approvals.pending().length, 0, 'the card is gone');
  assert.deepEqual((await fx.command('list', 'browser_tabs')).result.tabs, []);
  assert.equal((await fx.command('open-after', 'browser_tab_create', { url: 'https://example.test/after' })).ok, true, 'the session works on as before');
});

test('an approved close of a tab the session does not own closes it without bringing it forward', async () => {
  const fx = await closeFixture();
  fx.addTab(foreignTab(77, { windowId: 3 }));
  const closing = fx.command('close-foreign', 'browser_tab_close', { tab_id: 77 });
  const request = await waitForPending(fx.runtime.approvals);
  assert.equal((await fx.controller.decideBackgroundApproval(grantMessage(request), true)).ok, true);
  assert.deepEqual(outcome(await closing), { ok: true, result: { status: 'tab-closed', tab_id: 77 } });
  assert.equal(fx.liveTabs.has(77), false);
  assert.deepEqual(fx.removedIds, [77]);
  assert.deepEqual(fx.runtime.released, [77]);
  assert.equal(fx.updates.some(([, changes]) => changes.active === true), false, 'no tab is brought forward');
  assert.deepEqual(fx.windowUpdates, []);
  assert.equal(fx.runtime.approvals.pending().length, 0);
});

test('an unowned close runs through the real executor: asked on the card, bound to that tab, then removed', async () => {
  const approvals = createBrowserControlApprovalStore();
  const runtime = {
    approvals,
    released: [],
    releaseTab(id) { this.released.push(Number(id)); },
  };
  const fx = await closeFixture({ runtime });
  const executor = createBrowserControlExecutor({
    adapter: {
      contract: { enabled: true, id: 'test-adapter', actions: ['browser_tab_close'], gaps: [] },
      inspect: async ({ tabId }) => {
        const tab = fx.liveTabs.get(Number(tabId));
        return { title: tab?.title || '', currentUrl: tab?.url || '' };
      },
      execute: async (action, args, context) => {
        assert.equal(action, 'browser_tab_close');
        assert.equal(context.ownedTabIds.includes(args.tab_id), true, 'the executor names the tab it was asked about');
        await fx.tabs.remove(args.tab_id);
        return { status: 'tab-closed' };
      },
    },
    approvals,
    refs: createBrowserControlRefStore(),
  });
  runtime.execute = (frame, context) => executor.execute(frame, context);
  fx.addTab(foreignTab(77));
  const closing = fx.command('close-foreign', 'browser_tab_close', { tab_id: 77 });
  const request = await waitForPending(approvals);
  assert.equal(request.action, 'browser_tab_close');
  assert.equal(request.tabId, 77);
  assert.equal(request.commandId, 'close-foreign');
  assert.equal(request.leaseGeneration, 1);
  assert.equal(request.leaseId.length > 0, true);
  assert.equal(request.reason, 'Close the tab "Page 77"?', 'the card names the tab, read from the tab itself');
  assert.equal(fx.shown.length, 1, 'the request is announced for the card and the approval window');
  assert.equal(fx.liveTabs.has(77), true, 'nothing is closed before the person answers');
  assert.equal((await fx.controller.decideBackgroundApproval(grantMessage(request), true)).ok, true);
  assert.deepEqual(outcome(await closing), { ok: true, result: { status: 'tab-closed', tab_id: 77 } });
  assert.equal(fx.liveTabs.has(77), false);
  assert.deepEqual(fx.removedIds, [77]);
  assert.deepEqual(runtime.released, [77]);
  assert.deepEqual(fx.updates, [], 'no tab is activated');
  assert.deepEqual(fx.windowUpdates, [], 'and no window is focused');
});

test('closing a task tab another session holds asks first; approved, it ends that session\'s work on the tab', async () => {
  const started = deferred();
  let executions = 0;
  const runtime = approvalRuntime({
    act: async (_frame, { signal }) => {
      executions += 1;
      started.resolve();
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      throw signal.reason;
    },
  });
  const fx = await closeFixture({ runtime });
  const opened = await fx.command('open-a', 'browser_tab_create', { url: 'https://example.test/task' }, 'session-a');
  assert.equal(opened.ok, true);
  const leasedId = opened.result.tab.id;
  const snapshot = fx.command('snapshot-a', 'browser_snapshot', { tab_id: leasedId }, 'session-a');
  await started.promise;
  await fx.controller.settingsChanged({ [BACKGROUND_BROWSER_GRANT_OWNER]: { oldValue: 'session-a', newValue: undefined } });

  const closing = fx.command('close-b', 'browser_tab_close', { tab_id: leasedId }, 'session-b');
  const request = await waitForPending(runtime.approvals);
  assert.equal(request.action, 'browser_tab_close');
  assert.equal(request.tabId, leasedId);
  assert.deepEqual(fx.removedIds, [], 'another session\'s task tab is not closed before the person answers');
  assert.equal((await fx.controller.decideBackgroundApproval(grantMessage(request), true)).ok, true);
  assert.deepEqual(outcome(await closing), { ok: true, result: { status: 'tab-closed', tab_id: leasedId } });
  assert.deepEqual(fx.removedIds, [leasedId]);
  assert.deepEqual(runtime.released, [leasedId]);
  assert.equal((await snapshot).error.code, 'cancelled', 'the page action the other session had on the tab is aborted');
  assert.equal(executions, 1);

  await fx.controller.settingsChanged({ [BACKGROUND_BROWSER_GRANT_OWNER]: { oldValue: 'session-b', newValue: undefined } });
  fx.lookups.length = 0;
  assert.equal((await fx.command('open-a2', 'browser_tab_create', { url: 'https://example.test/again' }, 'session-a')).ok, true);
  assert.equal(fx.lookups.includes(leasedId), false, 'the closed tab is no session\'s last tab either');
  const retry = await fx.command('retry-a', 'browser_snapshot', { tab_id: leasedId }, 'session-a');
  assert.equal(retry.error.code, 'lease_not_owned', 'its lease is gone, so the first session can no longer act on it');
  assert.equal(executions, 1);
});

test('Stop during a close approval ends the request and closes nothing', async () => {
  const fx = await closeFixture();
  fx.addTab(foreignTab(77));
  const closing = fx.command('close-foreign', 'browser_tab_close', { tab_id: 77 });
  await waitForPending(fx.runtime.approvals);
  assert.equal(fx.controller.stopCommands().cancelled, 1);
  assert.equal(fx.runtime.approvals.pending().length, 0);
  const stopped = await closing;
  assert.equal(stopped.ok, false);
  assert.equal(stopped.error.code, 'cancelled');
  assert.equal(fx.liveTabs.has(77), true);
  assert.deepEqual(fx.removedIds, []);
  assert.deepEqual(fx.runtime.released, []);
});

test('an approval to close a tab that has since navigated is stale and closes nothing', async () => {
  const fx = await closeFixture();
  fx.addTab(foreignTab(77));
  const closing = fx.command('close-moved', 'browser_tab_close', { tab_id: 77 });
  const request = await waitForPending(fx.runtime.approvals);
  fx.liveTabs.get(77).url = 'https://elsewhere.test/moved-on';
  const stale = await fx.controller.decideBackgroundApproval(grantMessage(request), true);
  assert.equal(stale.ok, false);
  assert.equal(stale.error, 'stale_document');
  assert.equal(fx.runtime.approvals.pending().length, 0, 'a grant for a page that moved on clears the card');
  assert.equal((await closing).error.code, 'stale_document');
  assert.equal(fx.liveTabs.has(77), true);
  assert.deepEqual(fx.removedIds, []);
});

test('background task close refuses unknown and incognito tabs without removing them', async () => {
  const fx = await closeFixture();
  fx.addTab(foreignTab(70));
  fx.addTab(foreignTab(88, { windowId: 2, incognito: true, url: 'https://secret.test/', title: 'Incognito page' }));
  const unknown = await fx.command('close-unknown', 'browser_tab_close', { tab_id: 999 });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'tab_not_found');
  const incognito = await fx.command('close-incognito', 'browser_tab_close', { tab_id: 88 });
  assert.equal(incognito.ok, false);
  assert.equal(incognito.error.code, 'tab_incognito');
  assert.equal(incognito.error.message, 'Incognito tabs cannot be closed.');
  for (const [id, args] of [['close-missing', {}], ['close-zero', { tab_id: 0 }]]) {
    const refused = await fx.command(id, 'browser_tab_close', args);
    assert.equal(refused.error.code, 'invalid_arguments');
  }
  assert.deepEqual(fx.removedIds, [], 'a refused close never removes a tab');
  assert.equal(fx.runtime.calls.length, 0, 'and never reaches the runtime');
  assert.equal(fx.runtime.approvals.pending().length, 0, 'and asks no one');
  const listed = await fx.command('list', 'browser_tabs');
  assert.deepEqual(listed.result.other_tabs, [], 'an unrelated tab is not listed, and never an incognito one');
  assert.equal(fx.liveTabs.size, 2);
});

test('a task tab close whose debugger release fails is reported without the browser error', async () => {
  const fx = await closeFixture();
  const ownedId = (await fx.command('open', 'browser_tab_create', { url: 'https://example.test/owned' })).result.tab.id;
  fx.runtime.releaseTab = async () => { throw new Error('detach failed: debugger busy'); };
  const failed = await fx.command('close-release-fails', 'browser_tab_close', { tab_id: ownedId });
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'tab_close_failed');
  assert.equal(failed.error.message, 'The tab could not be closed.');
  assert.equal(JSON.stringify(failed).includes('debugger busy'), false, 'the browser error is not passed on');
  assert.equal(fx.liveTabs.has(ownedId), true, 'the tab is not removed after a failed release');
  assert.equal(fx.runtime.approvals.pending().length, 0, 'no one is asked');
});

test('a task tab the person closed first still reports closed; another remove failure is reported without the browser error', async () => {
  const fx = await closeFixture();
  const first = (await fx.command('open-1', 'browser_tab_create', { url: 'https://example.test/one' })).result.tab.id;
  fx.tabs.remove = async (id) => {
    fx.liveTabs.delete(id);
    throw new Error(`No tab with id ${id}.`);
  };
  const raced = await fx.command('close-raced', 'browser_tab_close', { tab_id: first });
  assert.deepEqual(outcome(raced), { ok: true, result: { status: 'tab-closed', tab_id: first } });
  assert.deepEqual(fx.runtime.released, [first]);

  const second = (await fx.command('open-2', 'browser_tab_create', { url: 'https://example.test/two' })).result.tab.id;
  fx.tabs.remove = async () => { throw new Error('The browser refused to close the tab: profile lock.'); };
  const stuck = await fx.command('close-stuck', 'browser_tab_close', { tab_id: second });
  assert.equal(stuck.ok, false);
  assert.equal(stuck.error.code, 'tab_close_failed');
  assert.equal(stuck.error.message, 'The tab could not be closed.');
  assert.equal(JSON.stringify(stuck).includes('profile lock'), false, 'the browser error is not passed on');
  assert.equal(fx.liveTabs.has(second), true);
});

test('an approved close that finds the tab gone reports closed; one Chrome refuses is reported without the browser error', async () => {
  const fx = await closeFixture();
  fx.addTab(foreignTab(77));
  fx.tabs.remove = async (id) => {
    fx.liveTabs.delete(id);
    throw new Error(`No tab with id ${id}.`);
  };
  const raced = fx.command('close-raced', 'browser_tab_close', { tab_id: 77 });
  const request = await waitForPending(fx.runtime.approvals);
  assert.equal((await fx.controller.decideBackgroundApproval(grantMessage(request), true)).ok, true);
  assert.deepEqual(outcome(await raced), { ok: true, result: { status: 'tab-closed', tab_id: 77 } });
  assert.deepEqual(fx.runtime.released, [77]);

  fx.addTab(foreignTab(78));
  fx.tabs.remove = async () => { throw new Error('The browser refused to close the tab: profile lock.'); };
  const stuck = fx.command('close-stuck', 'browser_tab_close', { tab_id: 78 });
  const refused = await waitForPending(fx.runtime.approvals);
  assert.equal((await fx.controller.decideBackgroundApproval(grantMessage(refused), true)).ok, true);
  const refusedClose = await stuck;
  assert.equal(refusedClose.ok, false);
  assert.equal(refusedClose.error.code, 'tab_close_failed');
  assert.equal(refusedClose.error.message, 'The tab could not be closed.');
  assert.equal(JSON.stringify(refusedClose).includes('profile lock'), false, 'the browser error is not passed on');
  assert.equal(fx.liveTabs.has(78), true);
});

test('background browser capabilities advertise browser_tab_close in both background modes', async () => {
  assert.equal(BACKGROUND_BROWSER_ACTIONS.includes('browser_tab_close'), true);
  const fx = await closeFixture();
  assert.equal(fx.capabilities.includes('browser_tab_close'), true);
  fx.saved[ACTIVE_TASK_TABS] = true;
  await fx.controller.settingsChanged({ [ACTIVE_TASK_TABS]: { oldValue: undefined, newValue: true } });
  assert.equal(fx.capabilities.includes('browser_tab_close'), true);
});
