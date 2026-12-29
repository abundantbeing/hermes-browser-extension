import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import english from '../extension/lib/locales/en.mjs';
import {
  agentSettingArgv,
  agentSettingChanges,
  agentSettingShown,
  agentSettingTab,
  agentSettingValid,
  agentSettingValues,
  loadAgentSettings,
  pickAgentSettings,
  saveAgentSettings,
} from '../extension/lib/agent-profile-editor.mjs';
import { createModelPicker } from '../extension/lib/agent-model-picker.mjs';
import { HELPER_TASKS, helperHasOwnRoute, mixNameValid, readRouteList } from '../extension/lib/agent-model-routes.mjs';
import { createAgentProfileSections } from '../extension/lib/agent-profile-sections.mjs';

const t = (key, values = {}) => {
  assert.ok(Object.hasOwn(english, key), `${key} has a text`);
  return english[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
};
const settle = async () => { for (let turn = 0; turn < 16; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const KEYED = { provider: 'other', model: 'one', base_url: 'https://models.example/v1', api_key: 'abcd...wxyz' };
const START = {
  fallback_providers: [{ provider: 'stand-in', model: 'small' }, { provider: 'other', model: 'one', base_url: 'http://127.0.0.1:9000/v1', api_mode: 'chat_completions' }],
  auxiliary: {
    ...Object.fromEntries(HELPER_TASKS.map((task) => [task, { provider: 'auto', model: '', base_url: '', api_key: '', timeout: 30, reasoning_effort: '' }])),
    mcp: { ...KEYED, reasoning_effort: '' },
  },
  moa: { default_preset: 'duo', active_preset: '', presets: { duo: {
    enabled: true, fanout: 'user_turn',
    reference_models: [{ provider: 'stand-in', model: 'small', enabled: true }],
    aggregator: { provider: 'other', model: 'one' },
  } } },
  delegation: { provider: '', model: '' },
};

function hermes(config = START) {
  const store = structuredClone(config);
  const writes = [];
  const request = async (method, { argv }) => {
    const [, , , action, key, value] = argv;
    if (action === 'get') return Object.hasOwn(store, key) ? { code: 0, output: JSON.stringify(store[key]) } : { code: 1, output: 'not set' };
    writes.push(argv.slice(3));
    const parts = key.split('.');
    const leaf = parts.pop();
    let node = store;
    for (const part of parts) node = node[part] ||= {};
    if (action === 'unset') delete node[leaf];
    else node[leaf] = /^[[{]/.test(value) ? JSON.parse(value) : value;
    return { code: 0, output: '' };
  };
  return { store, writes, request };
}

function panel(server, { readOnly = false } = {}) {
  const { document, Event } = new JSDOM('<div id="models"></div>').window;
  const host = document.getElementById('models');
  const source = {
    kind: readOnly ? 'companion' : 'socket',
    readOnly,
    can: {},
    readSettings: (name, sections) => loadAgentSettings(server.request, name, { sections }),
    saveSettings: (name, changes) => saveAgentSettings(server.request, name, changes),
    modelOptions: async () => ({ providers: [
      { slug: 'stand-in', name: 'Stand-in', models: ['small', 'large'] },
      { slug: 'other', name: 'Other', models: ['one'] },
    ] }),
  };
  const sections = createAgentProfileSections({ doc: document, t, openSource: async () => source });
  sections.reset('scout', [host]);
  const fire = (node, type) => node.dispatchEvent(new Event(type, { bubbles: true }));
  const pick = (select, value) => { select.value = value; fire(select, 'change'); };
  const type = (input, value) => { input.value = value; fire(input, 'input'); };
  const open = async (id) => {
    await sections.renderModels(host);
    const group = host.querySelector(`[data-section="${id}"]`);
    group.open = true;
    fire(group, 'toggle');
    await settle();
    return group;
  };
  return { document, host, sections, pick, type, open };
}

test('backup models can be added, ordered and removed, and keep a plain address', async () => {
  const server = hermes();
  const view = panel(server);
  const group = await view.open('fallback');
  const rows = () => [...group.querySelectorAll('.agent-profile-route')];
  assert.equal(rows().length, 2);
  assert.equal(rows()[0].querySelector('[data-route-action="arrow-up"]').disabled, true);
  rows()[1].querySelector('[data-route-action="arrow-up"]').click();
  assert.equal(view.document.activeElement.dataset.routeAction, 'arrow-down');
  assert.deepEqual(rows().map((row) => row.querySelectorAll('select')[1].value), ['one', 'small']);
  group.querySelector('.agent-profile-route-add').click();
  assert.deepEqual(view.sections.invalidSettings(), []);
  const [provider, model] = rows()[2].querySelectorAll('select');
  view.pick(provider, 'stand-in');
  assert.deepEqual(view.sections.invalidSettings(), ['fallback_providers']);
  view.pick(model, model.lastElementChild.value);
  const typed = rows()[2].querySelector('.agent-profile-custom-model');
  assert.equal(typed.hidden, false);
  view.type(typed, ' my/own model ');
  assert.equal(model.value, 'my/ownmodel');
  assert.deepEqual(view.sections.invalidSettings(), []);
  assert.deepEqual((await view.sections.save()).problems, []);
  assert.deepEqual(server.store.fallback_providers, [START.fallback_providers[1], START.fallback_providers[0], { provider: 'stand-in', model: 'my/ownmodel' }]);
  rows()[0].querySelector('[data-route-action="trash"]').click();
  assert.deepEqual((await view.sections.save()).problems, []);
  assert.equal(server.store.fallback_providers.length, 2);
});

test('a new provider on a backup model leaves the old address behind', async () => {
  const server = hermes();
  const view = panel(server);
  const group = await view.open('fallback');
  const [provider, model] = group.querySelectorAll('.agent-profile-route')[1].querySelectorAll('select');
  view.pick(provider, 'stand-in');
  view.pick(model, 'large');
  await view.sections.save();
  assert.deepEqual(server.store.fallback_providers[1], { provider: 'stand-in', model: 'large' });
});

test('a list or helper with its own key is shown, locked and never written', async () => {
  const server = hermes({ ...START, fallback_providers: [KEYED] });
  const view = panel(server);
  const fallback = await view.open('fallback');
  const helpers = await view.open('helpers');
  assert.ok([...fallback.querySelectorAll('select')].every((select) => select.disabled));
  assert.equal(fallback.querySelector('button'), null);
  const mcp = helpers.querySelector('[data-helper="mcp"]');
  assert.ok([...mcp.querySelectorAll('select')].every((select) => select.disabled));
  assert.match(mcp.textContent, /only change it in Hermes/);
  assert.ok([...helpers.querySelectorAll('[data-helper="vision"] select')].every((select) => !select.disabled));
  assert.doesNotMatch(view.host.innerHTML, /abcd|wxyz|models\.example/);
  const picked = JSON.stringify(pickAgentSettings({ fallback_providers: [KEYED], auxiliary: { mcp: KEYED } }));
  assert.doesNotMatch(picked, /abcd|wxyz|api_key/);
  const saved = await saveAgentSettings(server.request, 'scout', [
    { key: 'auxiliary.mcp.provider', value: 'stand-in' },
    { key: 'fallback_providers', value: [], before: [{ provider: 'other', model: 'one' }] },
  ]);
  assert.deepEqual(saved.failed, ['auxiliary.mcp.provider', 'fallback_providers']);
  assert.deepEqual(server.writes, []);
});

test('a list that changed in Hermes in the meantime is not overwritten', async () => {
  const server = hermes();
  const view = panel(server);
  const group = await view.open('fallback');
  group.querySelector('[data-route-action="trash"]').click();
  server.store.fallback_providers.push({ provider: 'other', model: 'late' });
  assert.deepEqual((await view.sections.save()).problems, ['Backup models']);
  assert.equal(server.store.fallback_providers.length, 3);
});

test('a helper model picks a provider first, then its model, and goes back to the main model', async () => {
  const server = hermes();
  const view = panel(server);
  const group = await view.open('helpers');
  assert.equal(group.querySelectorAll('.agent-profile-helper').length, HELPER_TASKS.length);
  const vision = group.querySelector('[data-helper="vision"]');
  const row = (leaf) => vision.querySelector(`[data-setting-key="auxiliary.vision.${leaf}"]`);
  assert.equal(vision.querySelector('summary small').textContent, 'Main model');
  assert.equal(row('model').hidden, true);
  view.pick(row('provider').querySelector('select'), 'stand-in');
  assert.equal(row('model').hidden, false);
  view.pick(row('model').querySelector('select'), 'large');
  assert.equal(vision.querySelector('summary small').textContent, 'Stand-in · large');
  assert.deepEqual((await view.sections.save()).problems, []);
  assert.deepEqual(server.writes, [['set', 'auxiliary.vision.provider', 'stand-in'], ['set', 'auxiliary.vision.model', 'large']]);
  view.pick(row('provider').querySelector('select'), 'auto');
  await view.sections.save();
  assert.equal(server.store.auxiliary.vision.provider, 'auto');
  assert.equal(server.store.auxiliary.vision.model, '');
});

test('a model mix can be made, needs both parts, and becomes the default', async () => {
  const server = hermes();
  const view = panel(server);
  const group = await view.open('mixes');
  assert.equal(group.querySelector('.agent-profile-mix-remove'), null);
  const name = group.querySelector('#agentMixName');
  name.value = 'two words';
  name.nextElementSibling.click();
  assert.equal(name.getAttribute('aria-invalid'), 'true');
  name.value = 'trio';
  name.nextElementSibling.click();
  assert.deepEqual(view.sections.invalidSettings(), ['moa.presets']);
  const mix = group.querySelector('[data-mix="trio"]');
  assert.equal(mix.open, true);
  mix.querySelector('.agent-profile-route-add').click();
  const [provider, model] = mix.querySelectorAll('.agent-profile-route select');
  view.pick(provider, 'stand-in');
  view.pick(model, 'small');
  view.pick(mix.querySelector('#agentMix_trio_provider'), 'other');
  view.pick(mix.querySelector('#agentMix_trio_model'), 'one');
  view.pick(group.querySelector('[data-setting-key="moa.default_preset"] select'), 'trio');
  assert.deepEqual(view.sections.invalidSettings(), []);
  assert.deepEqual((await view.sections.save()).problems, []);
  assert.deepEqual(server.store.moa.presets.duo, START.moa.presets.duo);
  assert.deepEqual(server.store.moa.presets.trio, { enabled: true, reference_models: [{ provider: 'stand-in', model: 'small' }], aggregator: { provider: 'other', model: 'one' } });
  assert.equal(server.store.moa.default_preset, 'trio');
  group.querySelector('[data-mix="trio"] .agent-profile-mix-remove').click();
  await view.sections.save();
  assert.deepEqual(Object.keys(server.store.moa.presets), ['duo']);
  assert.equal(server.store.moa.default_preset, 'duo');
});

test('an API key connection shows the models and lets none of them change', async () => {
  const view = panel(hermes(), { readOnly: true });
  for (const id of ['fallback', 'helpers', 'mixes']) {
    const group = await view.open(id);
    assert.ok([...group.querySelectorAll('select, input:not([hidden])')].every((node) => node.disabled), id);
    assert.equal(group.querySelector('.agent-profile-route-add, [data-route-action], #agentMixName'), null);
  }
});

test('a Hermes without these settings says so', async () => {
  const group = await panel(hermes({ delegation: {} })).open('fallback');
  assert.match(group.textContent, /settings/);
  assert.equal(group.querySelector('select'), null);
});

test('a sandbox image follows the place commands run and an empty one goes back to Hermes', () => {
  const docker = { 'terminal.backend': 'docker' };
  assert.equal(agentSettingShown('terminal.docker_image', docker), true);
  assert.equal(agentSettingShown('terminal.modal_image', docker), false);
  const before = agentSettingValues({ terminal: { backend: 'docker', docker_image: 'python:3.13' } });
  const [change] = agentSettingChanges(before, { ...before, 'terminal.docker_image': '' });
  assert.deepEqual(agentSettingArgv('scout', change), ['--profile', 'scout', 'config', 'unset', 'terminal.docker_image']);
  const [other] = agentSettingChanges(before, { ...before, 'terminal.docker_image': 'node:24' });
  assert.deepEqual(agentSettingArgv('scout', other), ['--profile', 'scout', 'config', 'set', 'terminal.docker_image', 'node:24']);
});

test('only plain parts of an entry travel with it', () => {
  assert.equal(readRouteList([{ provider: 'a', model: 'b', base_url: 'https://user:pass@x.example' }]).safe, false);
  assert.equal(readRouteList([{ provider: 'a', model: 'b', base_url: 'https://x.example/v1?key=1' }]).safe, false);
  assert.equal(readRouteList([{ provider: 'a', model: 'b', headers: { any: 'thing' } }]).safe, false);
  assert.equal(readRouteList([{ provider: 'a', model: 'b', key_env: 'MY_KEY', api_key: '' }]).safe, true);
  assert.deepEqual(readRouteList(['a/b/c']), { value: [{ provider: 'a', model: 'b/c' }], safe: true });
  assert.equal(helperHasOwnRoute({ provider: 'auto', api_key: '', base_url: '' }), false);
  assert.equal(agentSettingValid('fallback_providers', [{ provider: 'a', model: '' }]), false);
  assert.equal(agentSettingTab('fallback_providers'), 'model');
  assert.equal(agentSettingTab('voice.auto_tts'), 'settings');
  assert.equal(mixNameValid('a.b'), false);
});

test('the Model tab keeps a typed model as its value', () => {
  const { document, Event } = new JSDOM('<label><select id="m"></select></label>').window;
  const select = document.getElementById('m');
  const seen = [];
  const picker = createModelPicker({ select, t, onChange: (value) => seen.push(value) });
  select.after(picker.input);
  picker.fill({ models: ['small'], value: 'small', emptyLabel: 'Pick' });
  select.value = select.lastElementChild.value;
  select.dispatchEvent(new Event('change'));
  assert.equal(select.value, '');
  picker.input.value = 'vendor/new';
  picker.input.dispatchEvent(new Event('input'));
  assert.equal(select.value, 'vendor/new');
  select.value = 'small';
  select.dispatchEvent(new Event('change'));
  assert.equal(picker.input.hidden, true);
  assert.deepEqual(seen, ['', 'vendor/new', 'small']);
  const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  assert.match(js, /createModelPicker\(\{ select: modelSelect/);
});
