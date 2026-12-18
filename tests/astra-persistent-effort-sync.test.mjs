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
import { applyModelOptionPick } from '../extension/lib/session-runtime-pick.mjs';
import { sessionRuntimeFromSnapshot } from '../extension/lib/gateway-ws.mjs';
import { modelOptionsForModel, reasoningEffortMovesWithModel } from '../extension/lib/model-runtime-options.mjs';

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

function harness({ model, authority = null, lock = null } = {}) {
  const statuses = [];
  const c = vm.createContext({
    settings: {
      sessionId: 'A',
      activeProfile: 'p',
      connectionTransport: 'rest',
      gatewayUrl: 'http://example.test',
      model: model.id,
      reasoningEffort: 'persistent',
      thinkingEnabled: true,
      fastMode: false,
      sessionModelBindings: {},
      sessionModelOptionBindings: { A: persistentOptions },
      extensionPreferredModelOptions: persistentOptions,
    },
    availableModels: [atlas, orbit, comet],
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
    sessionRuntimeFromSnapshot,
    currentEffectiveModelBinding: () => null,
    currentSelectedModel: () => [atlas, orbit, comet].find((entry) => entry.id === c.settings.model) || null,
    authoritySessionConnection: (sessionId) => (authority && sessionId === 'A' ? { wsSessionId: 'A', client: authority.client } : null),
    isRemoteWsMode: () => false,
    isUnsavedBrowserDraftSession: () => false,
    sessionIsOwnedByAnotherApp: async () => false,
    requestSessionModelLock: async () => ({ model_options: lock ? lock() : null }),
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
  ].join('\n'), c);
  return { c, statuses };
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
