import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { assistChatTurnOverride, assistEffortRequest, buildAssistModelRouteRequest } from '../extension/lib/assist-model-contract.mjs';
import { cachedAssistCatalog } from '../extension/lib/inline-assist-models.mjs';
import { MODEL_CATALOG_CACHE_STORAGE_KEY, modelCatalogCacheKey } from '../extension/lib/model-discovery.mjs';
import { MODEL_REASONING_EFFORTS, reasoningEffortForModel, reasoningEffortOptions } from '../extension/lib/model-runtime-options.mjs';

const CAPABLE = { sessionChat: true, sessionModelLock: true };
const ledger = Object.freeze({ id: 'ledger', rawModelId: 'ledger', provider: 'atlas-cloud', reasoningEfforts: ['low', 'high'] });
const astra = Object.freeze({ id: 'astra', rawModelId: 'astra', provider: 'atlas-cloud', persistentReasoning: true });
const assistOn = (model, effort) => ({
  inlineAssistModel: model.id,
  inlineAssistRawModel: model.rawModelId,
  inlineAssistProvider: model.provider,
  inlineAssistReasoningEffort: effort,
});

test('an Assist model that declares only some levels never receives a level it lacks', () => {
  for (const [picked, sent] of [['ultra', 'high'], ['max', 'high'], ['minimal', 'low'], ['medium', 'low'], ['high', 'high']]) {
    const { request } = buildAssistModelRouteRequest(assistOn(ledger, picked), CAPABLE, [ledger, astra]);
    assert.equal(request.model, 'ledger', picked);
    assert.equal(request.reasoning_effort, sent, picked);
    assert.equal(request.model_options.reasoning_effort, sent, picked);
    assert.deepEqual(request.model_options.reasoning, { enabled: true, effort: sent }, picked);
  }
});

test('Persistent reaches Hermes only on an Assist model that offers it', () => {
  assert.equal(buildAssistModelRouteRequest(assistOn(astra, 'persistent'), CAPABLE, [ledger, astra]).request.reasoning_effort, 'persistent');
  assert.equal(buildAssistModelRouteRequest(assistOn(ledger, 'persistent'), CAPABLE, [ledger, astra]).request.reasoning_effort, 'high');
});

test('an Assist turn in a chat clamps to the Assist model too', () => {
  const override = assistChatTurnOverride(assistOn(ledger, 'ultra'), CAPABLE, [ledger]);
  assert.equal(override.model, 'ledger');
  assert.equal(override.reasoning_effort, 'high');
});

test('without the Assist model in the catalog, or with no Assist model, the pick is sent as chosen', () => {
  assert.equal(buildAssistModelRouteRequest(assistOn(ledger, 'ultra'), CAPABLE, []).request.reasoning_effort, 'ultra');
  assert.equal(buildAssistModelRouteRequest({ inlineAssistReasoningEffort: 'ultra' }, CAPABLE, [ledger]).request.reasoning_effort, 'ultra');
  assert.equal(assistEffortRequest({ inlineAssistReasoningEffort: 'ultra' }).reasoning_effort, 'ultra');
  assert.equal(assistEffortRequest({ inlineAssistReasoningEffort: 'ultra', inlineAssistThinkingEnabled: false }, ledger).reasoning_effort, 'none');
});

test('the background reads the Assist model levels from the cached catalog of this connection', async () => {
  const settings = { gatewayMode: 'local-api', gatewayUrl: 'http://127.0.0.1:8642', activeProfile: 'atlas', ...assistOn(ledger, 'ultra') };
  const cache = { [modelCatalogCacheKey({ gatewayMode: settings.gatewayMode, gatewayUrl: settings.gatewayUrl, profile: 'atlas' })]: { savedAt: 1, models: [ledger] } };
  assert.deepEqual(cachedAssistCatalog(cache, settings).map((model) => model.reasoningEfforts), [['low', 'high']]);
  const background = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  const start = background.indexOf('async function readCachedAssistCatalog');
  assert.ok(start >= 0);
  const source = background.slice(start, background.indexOf('\n}\n', start) + 2);
  const read = vm.runInNewContext(`(${source})`, {
    MODEL_CATALOG_CACHE_STORAGE_KEY,
    cachedAssistCatalog,
    browserApi: { storage: { local: { get: async (key) => ({ [key]: cache }) } } },
  });
  const models = await read(settings);
  assert.equal(buildAssistModelRouteRequest(settings, CAPABLE, models).request.reasoning_effort, 'high');
  const broken = vm.runInNewContext(`(${source})`, {
    MODEL_CATALOG_CACHE_STORAGE_KEY,
    cachedAssistCatalog,
    browserApi: { storage: { local: { get: async () => { throw new Error('gone'); } } } },
  });
  assert.equal((await broken(settings)).length, 0);
});

const panelSource = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function fn(name) {
  const lines = panelSource.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}\\(`).test(line));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end++;
  return lines.slice(start, end + 1).join('\n');
}

function assistMenu(settings, models) {
  const { document } = new JSDOM('<!doctype html><body><div id="list"></div></body>').window;
  const controls = [];
  const context = vm.createContext({
    document,
    settings,
    availableModels: models,
    modelSelectionTarget: 'assist',
    els: { modelOptionsList: document.getElementById('list'), modelMenu: { hidden: false } },
    MODEL_EFFORTS: MODEL_REASONING_EFFORTS,
    reasoningEffortForModel,
    reasoningEffortOptions,
    assistModelFromCatalog: (args) => args.models.find((model) => model.id === args.settings.inlineAssistModel) || null,
    normalizeReasoningEffort: (value) => String(value || 'medium'),
    normalizeFastMode: Boolean,
    currentSelectedModel: () => ({ id: 'chat-model' }),
    currentRoomMemberRuntimeOptions: () => null,
    syncNewLookModelRowToggles: () => {},
    translateUiText: (text) => text,
    t: (key) => key,
    escapeHtml: (text) => String(text),
    browserApi: { storage: {} },
    createEffortControl: (options) => {
      controls.push(options);
      return document.createElement('div');
    },
  });
  vm.runInContext([fn('inlineAssistRuntimeOptions'), fn('modelEffortRowsHtml'), fn('renderModelRuntimeOptions')].join('\n'), context);
  return { context, controls, list: document.getElementById('list') };
}

test('the Assist options menu lists only the Assist model levels and shows the clamped pick', () => {
  const menu = assistMenu(assistOn(ledger, 'ultra'), [ledger, astra]);
  menu.context.renderModelRuntimeOptions();
  const control = menu.controls.at(-1);
  assert.deepEqual(control.options.map((option) => option.value), ['low', 'high']);
  assert.equal(control.value, 'high');
  assert.deepEqual([...menu.list.querySelectorAll('[data-effort]')].map((row) => row.dataset.effort), ['low', 'high']);
  assert.equal(menu.list.querySelector('.model-effort-option.selected')?.dataset.effort, 'high');
});

test('the Assist options menu offers Persistent on an Assist model that has it', () => {
  const menu = assistMenu(assistOn(astra, 'persistent'), [ledger, astra]);
  menu.context.renderModelRuntimeOptions();
  assert.equal(menu.controls.at(-1).options.at(-1).value, 'persistent');
  assert.equal(menu.controls.at(-1).value, 'persistent');
});

test('choosing another Assist model redraws the options for that model', async () => {
  let redraws = 0;
  const context = vm.createContext({
    settings: assistOn(astra, 'persistent'),
    els: { modelMenu: { hidden: false }, modelMenuButton: { setAttribute() {} }, inlineAssistModelButton: { setAttribute() {} } },
    isModelRuntimeSelectable: () => true,
    renderInlineAssistModelOptions: () => {},
    renderModelRuntimeOptions: () => { redraws += 1; },
    setPackedBrowserSettings: async () => {},
  });
  vm.runInContext(fn('applyAssistSelectedModel'), context);
  await context.applyAssistSelectedModel(ledger);
  assert.equal(context.settings.inlineAssistModel, 'ledger');
  assert.equal(redraws, 1);
});
