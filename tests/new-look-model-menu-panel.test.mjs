import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setImmediate } from 'node:timers';
import { JSDOM, VirtualConsole } from 'jsdom';
import { MODEL_EFFORTS, groupModelsForMenu, isModelRuntimeSelectable, modelDisplayName, modelRuntimeStatus, normalizeFastMode, normalizeReasoningEffort } from '../extension/lib/common.mjs';
import { createEffortControl } from '../extension/lib/effort-control.mjs';
import { reasoningEffortForModel, reasoningEffortOptions } from '../extension/lib/model-runtime-options.mjs';
import { friendlyModelName } from '../extension/lib/model-friendly-name.mjs';
import * as menuList from '../extension/lib/model-menu-list.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/lib/new-look-model-menu.css', import.meta.url), 'utf8');

function fn(name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}\\(`).test(line));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end++;
  return lines.slice(start, end + 1).join('\n');
}

const FUNCTIONS = [
  'renderModelMenu', 'newLookModelRowToggles', 'syncNewLookModelRowToggles', 'setModelMenuCursor', 'renderNewLookModelMenu',
  'pickNewLookModel', 'toggleFavoriteModelFromMenu', 'closeNewLookModelMenu', 'handleNewLookModelMenuKeydown', 'handleNewLookModelMenuClick',
  'modelEffortRowsHtml', 'renderModelRuntimeOptions',
];

const catalog = [
  { id: 'openai-codex::gpt-5.5', rawModelId: 'gpt-5.5', provider: 'openai-codex', providerLabel: 'OpenAI Codex', contextTokens: 272000, reasoning: true },
  { id: 'openai-codex::gpt-6.3-astra', rawModelId: 'gpt-6.3-astra', provider: 'openai-codex', providerLabel: 'OpenAI Codex', contextTokens: 272000, reasoning: true, persistentReasoning: true },
  { id: 'anthropic::claude-opus-5.6', rawModelId: 'claude-opus-5.6', provider: 'anthropic', providerLabel: 'Anthropic', contextTokens: 1000000, reasoning: true },
  { id: 'local::ledger-7b', rawModelId: 'ledger-7b', provider: 'local', providerLabel: 'Local', contextTokens: 131072, reasoning: true, reasoningEfforts: ['none', 'low', 'medium', 'high'] },
];

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    local: { async get(key) { return typeof key === 'string' ? { [key]: data[key] } : { ...data }; }, async set(patch) { Object.assign(data, patch); } },
    onChanged: { addListener() {} },
  };
}

function panel({ look = 'new', model = 'openai-codex::gpt-5.5', effort = 'high', favorites = [] } = {}) {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''), { virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
  const { document } = dom.window;
  document.documentElement.dataset.panelStyle = look;
  const $ = (selector) => document.querySelector(selector);
  const storage = memoryStorage();
  const picked = [];
  const runtime = [];
  const context = vm.createContext({
    document,
    CSS: dom.window.CSS,
    els: {
      modelMenu: $('#modelMenu'), modelMenuButton: $('#modelMenuButton'), modelSearchInput: $('#modelSearchInput'),
      modelProviderList: $('#modelProviderList'), modelMenuList: $('#modelMenuList'), modelOptionsList: $('#modelOptionsList'),
      inlineAssistModelButton: null,
    },
    browserApi: { storage },
    settings: { model, reasoningEffort: effort, thinkingEnabled: true, fastMode: false, sessionId: 'session-a' },
    availableModels: catalog,
    favoriteModels: favorites,
    modelMenuPicks: [],
    modelMenuCursor: -1,
    modelSelectionTarget: 'chat',
    selectedModelProvider: '',
    roomModelPickTarget: null,
    currentPanelStyle: look,
    MODEL_EFFORTS,
    groupModelsForMenu,
    isModelRuntimeSelectable,
    modelDisplayName,
    modelRuntimeStatus,
    normalizeFastMode,
    normalizeReasoningEffort,
    reasoningEffortForModel,
    reasoningEffortOptions,
    createEffortControl: (options) => createEffortControl({ documentRef: document, ...options }),
    friendlyModelName,
    ...menuList,
    modelProviderLabel: (item) => String(item.providerLabel || item.provider || 'Models'),
    formatTokens: (tokens) => `${Math.round(tokens / 1000)}k tokens`,
    translateUiText: (text) => text,
    t: (key, values = {}) => (key === 'model_menu.favorite_add' ? `Add ${values.model} to favorites` : key === 'model_menu.favorite_remove' ? `Remove ${values.model} from favorites` : key),
    escapeHtml: (text) => String(text),
    historyConnectionName: () => 'Home',
    pixelUiIcon: (doc, name) => Object.assign(doc.createElement('i'), { className: `icon-${name}` }),
    inlineAssistRuntimeOptions: () => ({ thinkingEnabled: true, reasoningEffort: 'low', fastMode: false }),
    currentRoomMemberRuntimeOptions: () => null,
    currentSelectedModel: () => catalog.find((item) => item.id === context.settings.model),
    requestSelectedModelWithContextConfirm: (item) => picked.push(item.id),
    applyAssistSelectedModel: async () => {},
    setRoomMemberModel: async () => {},
    setModelRuntimeOption: (key, value) => { runtime.push([key, value]); context.settings[key] = value; vm.runInContext('renderModelRuntimeOptions()', context); },
    setPackedBrowserSettings: async () => {},
    setRoomMemberRuntimeOption: async () => {},
    closeFloatingPanels: () => { $('#modelMenu').hidden = true; },
  });
  vm.runInContext(FUNCTIONS.map(fn).join('\n'), context);
  context.els.modelOptionsList.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-toggle]');
    if (toggle?.dataset.toggle === 'thinking') context.setModelRuntimeOption('thinkingEnabled', context.settings.thinkingEnabled === false);
    if (toggle?.dataset.toggle === 'fast') context.setModelRuntimeOption('fastMode', !context.settings.fastMode);
  });
  context.els.modelMenuList.addEventListener('click', (event) => vm.runInContext('handleNewLookModelMenuClick', context)(event));
  context.els.modelMenu.addEventListener('keydown', (event) => vm.runInContext('handleNewLookModelMenuKeydown', context)(event));
  const open = () => {
    context.els.modelMenu.hidden = false;
    vm.runInContext('renderModelMenu(""); renderModelRuntimeOptions()', context);
  };
  return { dom, document, context, storage, picked, runtime, open, $ };
}

const key = (ctx, target, name) => target.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));

test('the new look lists every model with its logo and no provider boxes, while Classic keeps its provider boxes', () => {
  const fresh = panel({ look: 'new', favorites: ['anthropic::claude-opus-5.6'] });
  fresh.open();
  assert.equal(fresh.$('#modelProviderList').children.length, 0);
  const rows = [...fresh.document.querySelectorAll('#modelMenuList .model-row')];
  assert.deepEqual(rows.map((row) => row.dataset.modelId), ['anthropic::claude-opus-5.6', ...catalog.map((item) => item.id)]);
  assert.ok(rows.every((row) => row.querySelector('.model-row-logo svg[data-model-logo]')));
  assert.equal(fresh.$('#modelMenuList .model-menu-section').dataset.section, 'favorites');
  assert.equal(fresh.$('#modelMenuCount').hidden, false);
  assert.match(fresh.$('#modelMenuCount').textContent, /^Home · /);
  fresh.dom.window.close();

  const classic = panel({ look: 'classic', favorites: ['anthropic::claude-opus-5.6'] });
  classic.open();
  assert.deepEqual([...classic.document.querySelectorAll('.model-provider-option')].map((button) => button.dataset.provider), ['OpenAI Codex', 'Anthropic', 'Local']);
  assert.equal(classic.document.querySelector('.model-row'), null);
  assert.equal(classic.document.querySelector('.model-row-star'), null);
  assert.deepEqual([...classic.document.querySelectorAll('#modelMenuList .model-option')].map((button) => button.dataset.modelId), ['openai-codex::gpt-5.5', 'openai-codex::gpt-6.3-astra']);
  assert.equal(classic.$('#modelMenuCount').hidden, true);
  classic.dom.window.close();
});

test('a star click saves the favorite, moves it to the top and keeps focus on the star', async () => {
  const ctx = panel();
  ctx.open();
  const star = [...ctx.document.querySelectorAll('.model-row-star')].find((button) => button.dataset.favoriteModel === 'local::ledger-7b');
  assert.equal(star.getAttribute('aria-label'), 'Add Ledger 7B to favorites');
  star.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ctx.storage.data[menuList.FAVORITE_MODELS_STORAGE_KEY], ['local::ledger-7b']);
  const first = ctx.document.querySelector('#modelMenuList .model-row');
  assert.equal(first.dataset.modelId, 'local::ledger-7b');
  assert.equal(ctx.document.activeElement.dataset.favoriteModel, 'local::ledger-7b');
  assert.equal(ctx.document.activeElement.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(ctx.picked, []);
  ctx.dom.window.close();
});

test('typing filters across providers, arrows move the active row, Enter picks it and Escape closes and returns focus', () => {
  const ctx = panel();
  ctx.open();
  const input = ctx.$('#modelSearchInput');
  input.value = 'gpt';
  vm.runInContext('renderModelMenu(els.modelSearchInput.value)', ctx.context);
  const ids = [...ctx.document.querySelectorAll('#modelMenuList .model-row')].map((row) => row.dataset.modelId);
  assert.deepEqual(ids, ['openai-codex::gpt-5.5', 'openai-codex::gpt-6.3-astra']);
  assert.equal(input.getAttribute('aria-activedescendant'), ctx.document.querySelector('.model-row-pick').id);
  key(ctx, input, 'ArrowDown');
  assert.ok(ctx.document.querySelectorAll('.model-row')[1].hasAttribute('data-active'));
  key(ctx, input, 'Enter');
  assert.deepEqual(ctx.picked, ['openai-codex::gpt-6.3-astra']);
  input.focus();
  key(ctx, input, 'Escape');
  assert.equal(ctx.$('#modelMenu').hidden, true);
  assert.equal(ctx.document.activeElement, ctx.$('#modelMenuButton'));
  ctx.dom.window.close();
});

test('the Thinking and Fast chips on the chosen model drive the same settings as before and show their state', () => {
  const ctx = panel();
  ctx.open();
  const chip = (name) => ctx.document.querySelector(`.model-row[data-selected] [data-row-toggle="${name}"]`);
  assert.equal(chip('thinking').getAttribute('aria-pressed'), 'true');
  assert.equal(chip('fast').getAttribute('aria-pressed'), 'false');
  chip('fast').click();
  assert.deepEqual(ctx.runtime, [['fastMode', true]]);
  assert.equal(chip('fast').getAttribute('aria-pressed'), 'true');
  chip('thinking').click();
  assert.deepEqual(ctx.runtime.at(-1), ['thinkingEnabled', false]);
  assert.equal(chip('thinking').getAttribute('aria-pressed'), 'false');
  assert.equal(ctx.document.querySelectorAll('.model-row [data-row-toggle]').length, 2);
  ctx.dom.window.close();
});

test('the effort slider under the new list still offers each model only its own levels, with Persistent only on GPT 6.3 Astra', () => {
  const levels = (model, effort) => {
    const ctx = panel({ model, effort });
    ctx.open();
    const range = ctx.$('#modelOptionsList .effort-control-range');
    const root = ctx.$('#modelOptionsList .effort-control');
    const out = { max: range.max, value: root.dataset.effortValue, rows: [...ctx.document.querySelectorAll('#modelOptionsList [data-effort]')].map((row) => row.dataset.effort) };
    ctx.dom.window.close();
    return out;
  };
  const ledger = levels('local::ledger-7b', 'max');
  assert.deepEqual(ledger.rows, ['low', 'medium', 'high']);
  assert.equal(ledger.max, '2');
  assert.equal(ledger.value, 'high');
  const gpt = levels('openai-codex::gpt-5.5', 'ultra');
  assert.equal(gpt.rows.includes('persistent'), false);
  assert.equal(gpt.max, '6');
  const astra = levels('openai-codex::gpt-6.3-astra', 'persistent');
  assert.equal(astra.rows.at(-1), 'persistent');
  assert.equal(astra.max, '7');
  assert.equal(astra.value, 'persistent');
});

test('the new-look rules stay scoped: Classic hides the search glyph, Esc hint, model count and chip logo', () => {
  assert.match(css, /^\.model-search \{ display: contents; \}/m);
  assert.match(css, /^\.model-search-glyph,\n\.model-search-esc,\n\.model-menu-count,\n\.composer-model-logo \{ display: none; \}/m);
  const unscoped = css.split('\n').filter((line) => /^[.#a-z]/i.test(line) && !line.startsWith('html[data-panel-style="new"]'));
  assert.deepEqual(unscoped, ['.model-search { display: contents; }', '.model-search-glyph,', '.model-search-esc,', '.model-menu-count,', '.composer-model-logo { display: none; }']);
  assert.match(html, /<link rel="stylesheet" href="lib\/new-look-model-menu.css" \/>/);
});
