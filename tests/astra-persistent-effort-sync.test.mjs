import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';
import {
  DEFAULT_SETTINGS,
  buildHermesModelOptions,
  modelOptionsRuntimeAckState,
  normalizeFastMode,
  normalizeReasoningEffort,
  resolveBrowserEffectiveModelOptions,
  updateBrowserModelOptionScope,
} from '../extension/lib/common.mjs';
import { applyModelOptionPick, reasoningLevel } from '../extension/lib/session-runtime-pick.mjs';
import { WS_METHODS, sessionRuntimeFromSnapshot } from '../extension/lib/gateway-ws.mjs';
import { modelOptionsForModel, reasoningEffortForModel, reasoningEffortMovesWithModel } from '../extension/lib/model-runtime-options.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
function fn(name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}\\(`).test(line));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end++;
  return lines.slice(start, end + 1).join('\n');
}

const atlas = Object.freeze({ id: 'atlas', provider: 'relay', persistentReasoning: true });
const orbit = Object.freeze({ id: 'orbit', provider: 'relay' });
const comet = Object.freeze({ id: 'comet', provider: 'relay' });
const ledger = Object.freeze({ id: 'ledger', provider: 'relay', reasoningEfforts: ['none', 'low', 'medium', 'high'] });
const persistentOptions = Object.freeze({ thinkingEnabled: true, reasoningEffort: 'persistent', fastMode: false, serviceTier: null });

function authorityBackend(reasoning = 'persistent') {
  const backend = { reasoning, fast: false, sent: [] };
  backend.client = {
    request: async (method, params) => {
      if (method === 'session.resume') return { info: { reasoning_effort: backend.reasoning, fast: backend.fast } };
      backend.sent.push(`${params.key}:${params.value}`);
      if (params.key === 'reasoning') backend.reasoning = params.value;
      else backend.fast = params.value === 'fast';
      return {};
    },
  };
  return backend;
}

function harness({ model, authority = null, lock = null, dashboardWs = null, effort = 'persistent' } = {}) {
  const savedOptions = { ...persistentOptions, reasoningEffort: effort };
  const statuses = [];
  const apiCalls = [];
  const c = vm.createContext({
    settings: {
      sessionId: 'A',
      activeProfile: 'p',
      connectionTransport: 'rest',
      gatewayUrl: 'http://example.test',
      model: model.id,
      reasoningEffort: effort,
      thinkingEnabled: true,
      fastMode: false,
      sessionModelBindings: {},
      sessionModelOptionBindings: { A: savedOptions },
      extensionPreferredModelOptions: savedOptions,
    },
    availableModels: [atlas, orbit, comet, ledger],
    availableSessions: [],
    DEFAULT_SETTINGS,
    modelSelectionVersion: 0,
    modelOptionSelectionVersion: 0,
    modelOptionWriteQueues: new Map(),
    sessionLoadRequestId: 1,
    scopeRevision: { current: () => 1, isCurrent: (n) => n === 1 },
    selectedModelProvider: '',
    sessionRoutesAvailable: null,
    pendingModelRuntimeAck: null,
    gatewayCapabilities: { sessionModelLock: true },
    els: { modelMenu: { hidden: false }, modelMenuButton: { setAttribute() {} }, modelSearchInput: { focus() {} } },
    normalizeFastMode,
    normalizeReasoningEffort,
    resolveBrowserEffectiveModelOptions,
    updateBrowserModelOptionScope,
    modelOptionsRuntimeAckState,
    modelOptionsForModel,
    reasoningEffortMovesWithModel,
    applyModelOptionPick,
    reasoningLevel,
    sessionRuntimeFromSnapshot,
    buildHermesModelOptions,
    WS_METHODS,
    usesDashboardWsChatTransport: () => Boolean(dashboardWs),
    ensureActiveDashboardWsConnection: async () => dashboardWs,
    ensureRemoteWsSession: async () => 'live-A',
    apiFetch: async (url, init) => {
      apiCalls.push({ url, init });
      return { ok: true, status: 200 };
    },
    readJsonResponse: async () => ({}),
    encodeSessionId: (id) => id,
    currentModelProviderSlug: () => 'relay',
    currentModelRequestId: () => c.settings.model,
    currentEffectiveModelBinding: () => null,
    currentSelectedModel: () => [atlas, orbit, comet, ledger].find((entry) => entry.id === c.settings.model) || null,
    authoritySessionConnection: (sessionId) => (authority && sessionId === 'A' ? { wsSessionId: 'A', client: authority.client } : null),
    isRemoteWsMode: () => false,
    isUnsavedBrowserDraftSession: () => false,
    sessionIsOwnedByAnotherApp: async () => false,
    fetchAcknowledgedSessionModelOptions: async () => null,
    keepDraftModelPickPending: () => false,
    rollBackModelOptionPick: async () => ({ state: 'failed' }),
    syncSessionModelLock: async () => ({ state: 'confirmed' }),
    modelRuntimeStatus: () => ({ detail: '' }),
    modelProviderLabel: () => 'relay',
    modelDisplayName: (entry) => entry?.id || '',
    modelBindingFromModel: (entry) => ({ modelId: entry.id, rawModelId: entry.id, provider: entry.provider, contextTokens: 0 }),
    updateBrowserModelScope: ({ selectedModel }) => ({ extensionPreferredModel: selectedModel, sessionModelBindings: { A: selectedModel } }),
    renderModelMenu: () => {},
    renderModelOptions: () => {},
    renderModelRuntimeOptions: () => {},
    updateModelButtonMeta: () => {},
    updateDockFloatingAnchor: () => {},
    setPackedBrowserSettings: async () => {},
    persistModelRuntimeOptions: async () => {},
    trackInstantSave: (_area, promise) => Promise.resolve(promise),
    setStatus: (tone, title, detail) => statuses.push({ tone, title, detail }),
  });
  vm.runInContext([
    fn('setModelRuntimeOption'),
    fn('resyncModelOptionsAfterModelSwitch'),
    fn('syncSessionModelOptions'),
    fn('applySelectedModel'),
    fn('resyncDashboardWsReasoning'),
    fn('requestSessionModelLock'),
    fn('modelLockPickIdentity'),
    fn('currentModelOptionsPayload'),
  ].join('\n'), c);
  if (lock) c.requestSessionModelLock = async () => ({ model_options: lock() });
  return { c, statuses, apiCalls };
}

test('Persistent, then a model without it, then Fast: the session authority gets Ultra and confirms it', async () => {
  const authority = authorityBackend('persistent');
  const { c, statuses } = harness({ model: orbit, authority });
  c.setModelRuntimeOption('fastMode', true);
  await delay(20);
  assert.deepEqual(authority.sent, ['reasoning:ultra', 'fast:fast']);
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
  assert.equal(c.settings.reasoningEffort, 'persistent');
});

test('Persistent, then a model without it, then Fast: the REST lock acknowledgement is not called a mismatch', async () => {
  let harnessRef = null;
  const lock = () => buildHermesModelOptions(harnessRef.c.settings, harnessRef.c.currentSelectedModel());
  harnessRef = harness({ model: orbit, lock });
  const { c, statuses } = harnessRef;
  c.setModelRuntimeOption('fastMode', true);
  await delay(20);
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
  assert.ok(statuses.every((status) => status.title !== 'Hermes model options mismatch'));
});

test('a model switch on a session authority moves a saved Persistent effort to Ultra', async () => {
  const authority = authorityBackend('persistent');
  const { c, statuses } = harness({ model: atlas, authority });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.equal(c.settings.model, 'orbit');
  assert.deepEqual(authority.sent, ['reasoning:ultra', 'fast:normal']);
  assert.equal(authority.reasoning, 'ultra');
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
});

test('switching back to a model that offers Persistent sends Persistent again', async () => {
  const authority = authorityBackend('ultra');
  const { c, statuses } = harness({ model: orbit, authority });
  c.applySelectedModel('atlas');
  await delay(20);
  assert.equal(authority.reasoning, 'persistent');
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
});

test('a switch between two models without Persistent writes no options', async () => {
  const authority = authorityBackend('ultra');
  const { c } = harness({ model: orbit, authority });
  c.applySelectedModel('comet');
  await delay(20);
  assert.deepEqual(authority.sent, []);
});

test('a model switch the gateway refuses leaves the options alone', async () => {
  const authority = authorityBackend('persistent');
  const { c } = harness({ model: atlas, authority });
  c.syncSessionModelLock = async () => ({ state: 'failed' });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.deepEqual(authority.sent, []);
});

function legacyDashboardWs(reasoning = 'persistent', { keeps = true } = {}) {
  const socket = { reasoning, sent: [] };
  socket.client = {
    request: async (method, params) => {
      if (method === 'config.get') return { value: socket.reasoning, display: 'show' };
      socket.sent.push({ method, ...params });
      if (method === 'config.set' && params.key === 'reasoning' && keeps) socket.reasoning = params.value;
      return {};
    },
  };
  return socket;
}

test('a model switch on a dashboard socket without session authority moves a saved Persistent effort to Ultra', async () => {
  const dashboardWs = legacyDashboardWs('persistent');
  const { c, statuses } = harness({ model: atlas, dashboardWs });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.deepEqual(dashboardWs.sent, [{ method: 'config.set', session_id: 'live-A', key: 'reasoning', value: 'ultra' }]);
  assert.equal(dashboardWs.reasoning, 'ultra');
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
});

test('on a dashboard socket without session authority, switching back to Atlas sends Persistent again', async () => {
  const dashboardWs = legacyDashboardWs('ultra');
  const { c } = harness({ model: orbit, dashboardWs });
  c.applySelectedModel('atlas');
  await delay(20);
  assert.equal(dashboardWs.reasoning, 'persistent');
});

test('on a dashboard socket without session authority, a refused switch sends no reasoning', async () => {
  const dashboardWs = legacyDashboardWs('persistent');
  const { c } = harness({ model: atlas, dashboardWs });
  c.syncSessionModelLock = async () => ({ state: 'failed' });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.deepEqual(dashboardWs.sent, []);
});

test('the REST model lock for a model without Persistent asks for Ultra', async () => {
  const { c, apiCalls } = harness({ model: atlas });
  c.settings.model = 'orbit';
  await c.requestSessionModelLock(c.currentSelectedModel(), { sessionId: 'A' });
  const lock = apiCalls.find((call) => call.url === '/api/sessions/A/model');
  assert.ok(lock, 'the lock was posted');
  const body = JSON.parse(lock.init.body);
  assert.equal(body.model, 'orbit');
  assert.equal(body.model_options.reasoning_effort, 'ultra');
  assert.deepEqual(body.model_options.reasoning, { enabled: true, effort: 'ultra' });
});

test('the REST model lock for Atlas keeps Persistent', async () => {
  const { c, apiCalls } = harness({ model: atlas });
  await c.requestSessionModelLock(c.currentSelectedModel(), { sessionId: 'A' });
  const body = JSON.parse(apiCalls.find((call) => call.url === '/api/sessions/A/model').init.body);
  assert.equal(body.model_options.reasoning_effort, 'persistent');
});

test('on a dashboard socket without session authority, a write the session did not keep stays pending', async () => {
  const dashboardWs = legacyDashboardWs('persistent', { keeps: false });
  const { c, statuses } = harness({ model: atlas, dashboardWs });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.equal(dashboardWs.sent.length, 1);
  assert.equal(statuses.at(-1).title, 'Hermes model options pending');
});

test('on a dashboard socket without session authority, a profile change while the write runs drops its result', async () => {
  const dashboardWs = legacyDashboardWs('persistent');
  const { c, statuses } = harness({ model: atlas, dashboardWs });
  const request = dashboardWs.client.request;
  const methods = [];
  dashboardWs.client.request = async (method, params) => {
    methods.push(method);
    const result = await request(method, params);
    if (method === 'config.set') c.settings.activeProfile = 'other';
    return result;
  };
  c.applySelectedModel('orbit');
  await delay(20);
  assert.deepEqual(methods, ['config.set']);
  assert.deepEqual(statuses, []);
});

test('on a dashboard socket without session authority, the same switch with the profile unchanged reads back and confirms', async () => {
  const dashboardWs = legacyDashboardWs('persistent');
  const { c, statuses } = harness({ model: atlas, dashboardWs });
  const request = dashboardWs.client.request;
  const methods = [];
  dashboardWs.client.request = async (method, params) => {
    methods.push(method);
    return request(method, params);
  };
  c.applySelectedModel('orbit');
  await delay(20);
  assert.deepEqual(methods, ['config.set', 'config.get']);
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
});

test('a model switch the gateway leaves pending still moves a saved Persistent effort', async () => {
  const dashboardWs = legacyDashboardWs('persistent');
  const { c } = harness({ model: atlas, dashboardWs });
  c.syncSessionModelLock = async () => ({ state: 'pending' });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.equal(dashboardWs.reasoning, 'ultra');
});

test('Max, then a model whose top level is High: the session authority gets High, the shown level', async () => {
  const authority = authorityBackend('max');
  const { c, statuses } = harness({ model: orbit, authority, effort: 'max' });
  c.applySelectedModel('ledger');
  await delay(20);
  assert.deepEqual(authority.sent, ['reasoning:high', 'fast:normal']);
  assert.equal(authority.reasoning, reasoningEffortForModel(c.settings.reasoningEffort, c.currentSelectedModel()));
  assert.equal(c.settings.reasoningEffort, 'max');
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
});

test('back on a model with Max, the session authority gets Max again', async () => {
  const authority = authorityBackend('high');
  const { c } = harness({ model: ledger, authority, effort: 'max' });
  c.applySelectedModel('orbit');
  await delay(20);
  assert.equal(authority.reasoning, 'max');
});

test('Minimal, then a model without it: the dashboard socket gets the model floor and reads it back', async () => {
  const dashboardWs = legacyDashboardWs('minimal');
  const { c, statuses } = harness({ model: orbit, dashboardWs, effort: 'minimal' });
  c.applySelectedModel('ledger');
  await delay(20);
  assert.deepEqual(dashboardWs.sent, [{ method: 'config.set', session_id: 'live-A', key: 'reasoning', value: 'low' }]);
  assert.equal(dashboardWs.reasoning, reasoningEffortForModel('minimal', ledger));
  assert.equal(statuses.at(-1).title, 'Hermes model options confirmed');
});

test('the REST model lock for a declared model asks for the level its picker shows', async () => {
  const { c, apiCalls } = harness({ model: orbit, effort: 'ultra' });
  c.settings.model = 'ledger';
  await c.requestSessionModelLock(c.currentSelectedModel(), { sessionId: 'A' });
  const body = JSON.parse(apiCalls.find((call) => call.url === '/api/sessions/A/model').init.body);
  assert.equal(body.model_options.reasoning_effort, 'high');
  assert.deepEqual(body.model_options.reasoning, { enabled: true, effort: reasoningEffortForModel('ultra', ledger) });
});

test('a switch between two models that both send the pick unchanged writes no options', async () => {
  const authority = authorityBackend('high');
  const { c } = harness({ model: orbit, authority, effort: 'high' });
  c.applySelectedModel('ledger');
  await delay(20);
  assert.deepEqual(authority.sent, []);
});
