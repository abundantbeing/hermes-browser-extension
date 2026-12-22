import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { MODEL_LOGO_KEYS, modelLogoKey, modelLogoMarkup } from '../extension/lib/model-logos.mjs';
import {
  FAVORITE_MODELS_STORAGE_KEY,
  loadFavoriteModels,
  modelMenuSections,
  moveModelMenuCursor,
  normalizeFavoriteModels,
  renderModelMenuSections,
  saveFavoriteModels,
  toggleFavoriteModel,
} from '../extension/lib/model-menu-list.mjs';

const models = Object.freeze([
  { id: 'openai-codex::gpt-5.5', rawModelId: 'gpt-5.5', provider: 'openai-codex', providerLabel: 'OpenAI Codex', reasoning: true },
  { id: 'openai-codex::gpt-6.3-astra', rawModelId: 'gpt-6.3-astra', provider: 'openai-codex', providerLabel: 'OpenAI Codex', reasoning: true },
  { id: 'anthropic::claude-opus-5.6', rawModelId: 'claude-opus-5.6', provider: 'anthropic', providerLabel: 'Anthropic', reasoning: true },
  { id: 'anthropic::claude-sonnet-5', rawModelId: 'claude-sonnet-5', provider: 'anthropic', providerLabel: 'Anthropic' },
  { id: 'nous::hermes-4-405b', rawModelId: 'hermes-4-405b', provider: 'nous', providerLabel: 'Nous Portal' },
  { id: 'gemini::gemini-3-pro', rawModelId: 'gemini-3-pro', provider: 'gemini', providerLabel: 'Google Gemini' },
  { id: 'openrouter::anthropic/claude-opus-5.6', rawModelId: 'anthropic/claude-opus-5.6', provider: 'openrouter', providerLabel: 'OpenRouter' },
  { id: 'openrouter::openrouter/auto', rawModelId: 'openrouter/auto', provider: 'openrouter', providerLabel: 'OpenRouter' },
  { id: 'local::ledger-7b', rawModelId: 'ledger-7b', provider: 'local', providerLabel: 'Local' },
]);
const shortName = (model) => ({
  'gpt-5.5': 'GPT 5.5',
  'gpt-6.3-astra': 'GPT 6.3 Astra',
  'claude-opus-5.6': 'Opus 5.6',
  'anthropic/claude-opus-5.6': 'Opus 5.6',
  'claude-sonnet-5': 'Sonnet 5',
}[model.rawModelId] || model.rawModelId);

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { data, async get(key) { return { [key]: data[key] }; }, async set(patch) { Object.assign(data, patch); } };
}

test('every model gets its maker\'s logo, a duplicate from a router keeps the maker\'s logo, and an unknown model gets the neutral mark', () => {
  const keys = Object.fromEntries(models.map((model) => [model.id, modelLogoKey(model)]));
  assert.deepEqual(keys, {
    'openai-codex::gpt-5.5': 'openai',
    'openai-codex::gpt-6.3-astra': 'openai',
    'anthropic::claude-opus-5.6': 'claude',
    'anthropic::claude-sonnet-5': 'claude',
    'nous::hermes-4-405b': 'nous',
    'gemini::gemini-3-pro': 'gemini',
    'openrouter::anthropic/claude-opus-5.6': 'claude',
    'openrouter::openrouter/auto': 'openrouter',
    'local::ledger-7b': 'generic',
  });
  assert.equal(modelLogoKey({ id: 'custom::mystery', provider: 'anthropic' }), 'anthropic');
  for (const key of MODEL_LOGO_KEYS) {
    assert.match(modelLogoMarkup(key), new RegExp(`data-model-logo="${key}"[^>]*><path d="M`), key);
  }
  const fallback = modelLogoMarkup('generic');
  assert.match(fallback, /data-model-logo="generic"/);
  assert.match(fallback, /data-icon="cpu"/);
  assert.equal(modelLogoMarkup('not-a-brand'), fallback);
});

test('search runs across every provider, matches short names, ids and providers, and lists favorites first', () => {
  const [section] = modelMenuSections({ models, favorites: ['openrouter::anthropic/claude-opus-5.6'], query: 'opus', displayName: shortName });
  assert.equal(section.kind, 'results');
  assert.equal(section.count, 2);
  assert.deepEqual(section.rows.map((row) => row.model.id), ['openrouter::anthropic/claude-opus-5.6', 'anthropic::claude-opus-5.6']);
  assert.ok(section.rows.every((row) => row.showProvider));
  const narrowed = modelMenuSections({ models, query: 'opus anthropic', displayName: shortName })[0];
  assert.deepEqual(narrowed.rows.map((row) => row.model.id), ['anthropic::claude-opus-5.6', 'openrouter::anthropic/claude-opus-5.6']);
  assert.deepEqual(modelMenuSections({ models, query: 'GPT 6.3', displayName: shortName })[0].rows.map((row) => row.model.id), ['openai-codex::gpt-6.3-astra']);
  assert.deepEqual(modelMenuSections({ models, query: 'nous portal', displayName: shortName })[0].rows.map((row) => row.model.id), ['nous::hermes-4-405b']);
  assert.equal(modelMenuSections({ models, query: 'no such model', displayName: shortName })[0].count, 0);
});

test('with no search, favorites come first in the order they were starred, then each provider with all its models', () => {
  const sections = modelMenuSections({ models, favorites: ['nous::hermes-4-405b', 'gone::model', 'anthropic::claude-opus-5.6'], displayName: shortName });
  assert.equal(sections[0].kind, 'favorites');
  assert.deepEqual(sections[0].rows.map((row) => row.model.id), ['nous::hermes-4-405b', 'anthropic::claude-opus-5.6']);
  assert.deepEqual(sections.slice(1).map((section) => section.label), ['OpenAI Codex', 'Anthropic', 'Nous Portal', 'Google Gemini', 'OpenRouter', 'Local']);
  assert.ok(sections.slice(1).every((section) => section.rows.every((row) => !row.showProvider)));
  assert.equal(modelMenuSections({ models, favorites: [] })[0].kind, 'provider');
});

test('starring adds a model to the front, starring again removes it, and the list survives a round trip through storage', async () => {
  let favorites = toggleFavoriteModel([], 'anthropic::claude-opus-5.6');
  favorites = toggleFavoriteModel(favorites, 'nous::hermes-4-405b');
  assert.deepEqual(favorites, ['nous::hermes-4-405b', 'anthropic::claude-opus-5.6']);
  assert.deepEqual(toggleFavoriteModel(favorites, 'nous::hermes-4-405b'), ['anthropic::claude-opus-5.6']);
  assert.deepEqual(normalizeFavoriteModels(['a', 'a', '', 7, ' b ']), ['a', 'b']);
  const storage = memoryStorage();
  await saveFavoriteModels(storage, favorites);
  assert.deepEqual(storage.data[FAVORITE_MODELS_STORAGE_KEY], favorites);
  assert.deepEqual(await loadFavoriteModels(storage), favorites);
  assert.deepEqual(await loadFavoriteModels(memoryStorage({ [FAVORITE_MODELS_STORAGE_KEY]: 'broken' })), []);
  assert.deepEqual(await loadFavoriteModels({ async get() { throw new Error('locked'); } }), []);
});

test('rows show the logo, the short name, the provider only where it is needed, a Thinks tag, and a translated star button', () => {
  const dom = new JSDOM('<!doctype html><div id="list"></div>', { virtualConsole: new VirtualConsole() });
  const { document } = dom.window;
  const container = document.getElementById('list');
  const translate = (key, values = {}) => ({
    'model_menu.favorites': 'Favoriten',
    'model_menu.results': `${values.count} Ergebnisse`,
    'model_menu.result': `${values.count} Ergebnis`,
    'model_menu.thinks': 'Denkt',
    'model_menu.favorite_add': `${values.model} zu Favoriten hinzufügen`,
    'model_menu.favorite_remove': `${values.model} aus Favoriten entfernen`,
  }[key] || key);
  const favorites = ['anthropic::claude-opus-5.6'];
  const picks = renderModelMenuSections({
    doc: document,
    container,
    sections: modelMenuSections({ models, favorites, displayName: shortName }),
    selectedId: 'openai-codex::gpt-5.5',
    favorites,
    translate,
    displayName: shortName,
    contextText: () => '272k',
    selectedExtras: () => Object.assign(document.createElement('span'), { className: 'extras' }),
  });
  assert.equal(container.getAttribute('role'), 'listbox');
  assert.equal(container.querySelector('.model-menu-section').textContent, 'Favoriten');
  const favoriteRow = container.querySelector('.model-row');
  assert.equal(favoriteRow.querySelector('.model-option-name').textContent, 'Opus 5.6');
  assert.equal(favoriteRow.querySelector('.model-row-sub').textContent, 'Anthropic · 272k');
  assert.equal(favoriteRow.querySelector('[data-model-logo]').dataset.modelLogo, 'claude');
  assert.equal(favoriteRow.querySelector('.model-row-tag').textContent, 'Denkt');
  const star = favoriteRow.querySelector('.model-row-star');
  assert.equal(star.getAttribute('aria-pressed'), 'true');
  assert.equal(star.getAttribute('aria-label'), 'Opus 5.6 aus Favoriten entfernen');
  assert.equal(star.dataset.tip, star.getAttribute('aria-label'));
  assert.equal(star.querySelector('svg').dataset.icon, 'star-filled');
  const providerRows = [...container.querySelectorAll('.model-row')].filter((row) => row.dataset.modelId === 'anthropic::claude-opus-5.6');
  assert.equal(providerRows.length, 2);
  assert.equal(providerRows[1].querySelector('.model-row-sub').textContent, '272k');
  const selected = container.querySelector('.model-row[data-selected]');
  assert.equal(selected.dataset.modelId, 'openai-codex::gpt-5.5');
  assert.equal(selected.querySelector('.model-row-pick').getAttribute('aria-selected'), 'true');
  assert.ok(selected.querySelector('.extras'));
  assert.ok(selected.querySelector('.model-row-check [data-icon="check"]'));
  assert.equal(selected.querySelector('.model-row-tag'), null);
  const plain = container.querySelector('.model-row[data-model-id="local::ledger-7b"] .model-row-star');
  assert.equal(plain.getAttribute('aria-pressed'), 'false');
  assert.equal(plain.getAttribute('aria-label'), 'ledger-7b zu Favoriten hinzufügen');
  assert.equal(plain.querySelector('svg').dataset.icon, 'star');
  assert.equal(picks.length, models.length + favorites.length);
  assert.deepEqual(new Set(picks.map((pick) => pick.id)).size, picks.length);
  renderModelMenuSections({ doc: document, container, sections: modelMenuSections({ models, query: 'zzz' }), translate, emptyText: 'Keine Modelle' });
  assert.equal(container.querySelector('.model-menu-section'), null);
  assert.equal(container.querySelector('.model-menu-empty').textContent, 'Keine Modelle');
  dom.window.close();
});

test('arrow keys, Home and End move through the rows and skip a row that cannot be picked', () => {
  const picks = [{ disabled: false }, { disabled: true }, { disabled: false }, { disabled: false }];
  assert.equal(moveModelMenuCursor(picks, -1, 'ArrowDown'), 0);
  assert.equal(moveModelMenuCursor(picks, 0, 'ArrowDown'), 2);
  assert.equal(moveModelMenuCursor(picks, 3, 'ArrowDown'), 3);
  assert.equal(moveModelMenuCursor(picks, 2, 'ArrowUp'), 0);
  assert.equal(moveModelMenuCursor(picks, 0, 'ArrowUp'), 0);
  assert.equal(moveModelMenuCursor(picks, -1, 'ArrowUp'), 3);
  assert.equal(moveModelMenuCursor(picks, 2, 'Home'), 0);
  assert.equal(moveModelMenuCursor(picks, 0, 'End'), 3);
  assert.equal(moveModelMenuCursor([], 0, 'ArrowDown'), -1);
});
