import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { WS_METHODS } from '../extension/lib/gateway-ws.mjs';
import { agentSettingTab, applyProfileModel, profileModelChange } from '../extension/lib/agent-profile-editor.mjs';
import { agentSettingName, agentSourceNote, createAgentProfileSections } from '../extension/lib/agent-profile-sections.mjs';
import { createSocketAgentSource } from '../extension/lib/agent-profile-source.mjs';
import { faceMeta } from '../extension/lib/agent-face.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function gateway({ confirmModel = false, failSetting = '' } = {}) {
  const calls = [];
  const profile = {
    name: 'ledger',
    description: 'Keeps the books',
    ui_meta: { 'hermes-bots': { title: 'Ledger' } },
    ui_meta_revisions: { 'hermes-bots': 2 },
  };
  let soul = 'You are Ledger.';
  let model = { default: 'openai/gpt-5.5', provider: 'openrouter' };
  let confirmed = !confirmModel;
  const sections = {
    display: { personality: 'concise', show_reasoning: true },
    memory: { memory_enabled: true, user_profile_enabled: true, provider: '' },
    agent: { max_turns: 60, personalities: {} },
    terminal: { cwd: '/home/example/ledger', backend: 'local' },
  };
  const answers = {
    [WS_METHODS.profilesCreate]: () => ({ ok: true, name: 'ledger' }),
    [WS_METHODS.profilesList]: () => ({ profiles: [structuredClone(profile)] }),
    [WS_METHODS.profilesDescribe]: () => ({ name: 'ledger', soul, model, skills: [], toolsets: [], mcp_servers: [] }),
    [WS_METHODS.profilesConfigure]: (params) => {
      if (params.model) {
        if (!confirmed && !params.confirm_expensive_model) {
          return { ok: false, applied: {}, confirm_required: true, confirm_message: 'This model is billed per request.' };
        }
        confirmed = true;
        model = { default: params.model, provider: params.provider };
        return { ok: true, applied: { model: true } };
      }
      profile.description = params.description;
      profile.ui_meta = params.ui_meta;
      if (typeof params.soul === 'string') soul = params.soul;
      return { ok: true, applied: { ui_meta: true, soul: typeof params.soul === 'string' } };
    },
    'cli.exec': ({ argv }) => {
      if (argv[3] === 'get') {
        const section = sections[argv[4]];
        return section ? { blocked: false, code: 0, output: JSON.stringify(section) } : { blocked: false, code: 1, output: '' };
      }
      return { blocked: false, code: argv.includes(failSetting) ? 1 : 0, output: '' };
    },
  };
  const request = async (method, params) => {
    calls.push([method, structuredClone(params)]);
    const answer = answers[method];
    if (!answer) throw new Error(`unexpected ${method}`);
    return answer(params);
  };
  return { calls, request, profile: () => profile };
}

const STATE = [
  'let botSheetSaving = false;',
  "let botSheetMode = 'edit';",
  "let botSheetProfileName = 'ledger';",
  "let botSheetModelOriginal = { provider: '', model: '' };",
  'let botSheetModelConfirm = false;',
  'const botSheetDirty = new Set();',
  'let botSheetProfileDescribe = null;',
  'let botSheetAvatarChoice = null;',
  'const botSheetSkillsDisabled = new Set();',
  'const botSheetEnabledToolsets = new Set();',
  'const botSheetEnabledMcpServers = new Set();',
  'let botSheetClassicColor = null;',
].join('\n');

const FUNCTIONS = [
  'writeBotProfileToServer', 'saveBotProfileSheet', 'saveBotSheetModelAndSettings', 'botSheetModelDraft',
  'botSheetCapabilityEdits', 'loadBotProfileDescribe', 'markBotSheetDirty', 'applyAgentProfileSource',
  'setAgentProfileFieldsReadOnly',
];

function harness(server, openSource = async () => createSocketAgentSource(server.request)) {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const { document } = dom.window;
  const sheet = document.getElementById('botModeSheet');
  sheet.hidden = false;
  const log = { warnings: [], statuses: [], closed: 0, tabs: [], pets: [] };
  const select = (id, value) => {
    const node = document.getElementById(id);
    node.replaceChildren();
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    node.append(option);
    node.value = value;
  };
  const t = (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key);
  const agentProfileSections = createAgentProfileSections({
    doc: document,
    t,
    openSource,
    onChange: (section) => context.api.markBotSheetDirty(section),
    onSource: (source, reason) => context.api.applyAgentProfileSource(source, reason),
  });
  agentProfileSections.reset('ledger');
  const settle = async () => { for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
  const settingInput = async (section, key) => {
    const host = document.getElementById('agentProfileSettings');
    await agentProfileSections.renderSettings(host);
    const node = host.querySelector(`[data-section="${section}"]`);
    node.open = true;
    node.dispatchEvent(new dom.window.Event('toggle'));
    await settle();
    return node.querySelector(`[data-setting-key="${key}"] :is(input, select, textarea)`);
  };
  const fire = (node, type) => node.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  const context = vm.createContext({
    document,
    agentProfileSections,
    agentSettingName,
    agentSettingTab,
    agentSourceNote,
    structuredClone,
    els: {
      botModeSheet: sheet,
      botModeSheetTitleInput: document.getElementById('botModeSheetTitleInput'),
      botModeSheetDescriptionInput: document.getElementById('botModeSheetDescriptionInput'),
      botModeSheetNameInput: document.getElementById('botModeSheetNameInput'),
    },
    WS_METHODS,
    faceMeta,
    applyProfileModel,
    profileModelChange,
    ensureActiveDashboardWsConnection: async () => ({ client: { request: server.request } }),
    botSheetRosterRow: (name) => (name === 'ledger' ? { profileName: 'ledger', displayName: 'Ledger' } : null),
    botSheetEntryForSave: (profileName, title) => ({ profileName, title }),
    writeBotProfileOverride: async () => {},
    botSheetPetReady: async () => true,
    keepBotSheetPet: async (...args) => { log.pets.push(args); },
    keepPetInThisBrowser: async () => false,
    botSheetTextUnchanged: () => false,
    closeBotModeSheet: () => { log.closed += 1; sheet.hidden = true; },
    setStatus: (tone, title) => log.statuses.push([tone, title]),
    loadProfiles: async () => {},
    renderBotChatIntro: () => {},
    showBotModeSheetWarning: (text) => log.warnings.push(text),
    clearBotModeSheetWarning: () => {},
    switchBotModeSheetTab: (tab) => log.tabs.push(tab),
    refreshBotModeSheetDirtyState: () => {},
    fillBotCreateModelSelects: ({ provider = '', model = '' }) => { select('botModeSheetProvider', provider); select('botModeSheetModel', model); },
    applyBotSheetCapabilities: (described) => { context.setDescribe(described); },
    translateUiText: (text) => text,
    t,
  });
  vm.runInContext(`${STATE}\n${FUNCTIONS.map(functionSource).join('\n')}
this.setDescribe = (value) => { botSheetProfileDescribe = value; };
this.state = () => ({ botSheetDirty, botSheetModelOriginal, botSheetModelConfirm, botSheetMode });
this.setMode = (mode, name) => { botSheetMode = mode; botSheetProfileName = name; };
this.api = { ${FUNCTIONS.join(', ')} };`, context);
  return { document, context, api: context.api, log, select, settingInput, fire };
}

test('Edit profile loads the profile, its model and its settings through the v1.0.8 routes', async () => {
  const server = gateway();
  const { api, context, document, settingInput } = harness(server);
  assert.equal(await api.loadBotProfileDescribe('ledger'), true);
  assert.deepEqual(server.calls.map(([method]) => method), ['profiles.describe']);
  assert.equal((await settingInput('responses', 'display.personality')).value, 'concise');
  assert.equal((await settingInput('workspace', 'terminal.cwd')).value, '/home/example/ledger');
  assert.equal((await settingInput('execution', 'agent.max_turns')).value, '60');
  assert.deepEqual(server.calls[1][1], { argv: ['--profile', 'ledger', 'config', 'get', 'display', '--json'] });
  assert.equal(document.getElementById('botModeSheetSoulInput').value, 'You are Ledger.');
  assert.equal(document.getElementById('botModeSheetProvider').value, 'openrouter');
  assert.equal(document.getElementById('botModeSheetModel').value, 'openai/gpt-5.5');
  const { botSheetModelOriginal } = context.state();
  assert.equal(JSON.stringify(botSheetModelOriginal), JSON.stringify({ provider: 'openrouter', model: 'openai/gpt-5.5' }));
});

test('Save writes the profile once, then only the model and the settings that changed', async () => {
  const server = gateway();
  const { api, context, document, log, select, settingInput, fire } = harness(server);
  await api.loadBotProfileDescribe('ledger');
  const reasoning = await settingInput('responses', 'display.show_reasoning');
  const turns = await settingInput('execution', 'agent.max_turns');
  server.calls.length = 0;
  document.getElementById('botModeSheetTitleInput').value = 'Ledger';
  document.getElementById('botModeSheetDescriptionInput').value = 'Keeps the books tidy';
  document.getElementById('botModeSheetSoulInput').value = 'You are Ledger. Be brief.';
  select('botModeSheetProvider', 'anthropic');
  select('botModeSheetModel', 'claude-sonnet-5');
  context.state().botSheetDirty.add('soul').add('model');
  reasoning.click();
  turns.value = '';
  fire(turns, 'input');
  await api.saveBotProfileSheet();
  assert.deepEqual(log.warnings, []);
  assert.equal(log.closed, 1);
  const configure = server.calls.find(([method, params]) => method === 'profiles.configure' && params.ui_meta)[1];
  assert.deepEqual(configure, {
    name: 'ledger',
    description: 'Keeps the books tidy',
    ui_meta: { 'hermes-bots': { title: 'Ledger' } },
    ui_meta_expected_revisions: { 'hermes-bots': 2 },
    soul: 'You are Ledger. Be brief.',
  });
  assert.ok(!('disabled_skills' in configure) && !('enabled_toolsets' in configure), 'untouched capability lists stay off the wire');
  assert.deepEqual(server.calls.filter(([method, params]) => method === 'profiles.configure' && params.model).map(([, params]) => params), [
    { name: 'ledger', model: 'claude-sonnet-5', provider: 'anthropic' },
  ]);
  assert.deepEqual(server.calls.filter(([method]) => method === 'cli.exec').map(([, params]) => params.argv), [
    ['--profile', 'ledger', 'config', 'set', 'display.show_reasoning', 'false'],
    ['--profile', 'ledger', 'config', 'unset', 'agent.max_turns'],
  ]);
});

test('an expensive model asks once, and the second Save confirms it', async () => {
  const server = gateway({ confirmModel: true });
  const { api, context, document, log, select } = harness(server);
  await api.loadBotProfileDescribe('ledger');
  document.getElementById('botModeSheetTitleInput').value = 'Ledger';
  document.getElementById('botModeSheetDescriptionInput').value = 'Keeps the books';
  select('botModeSheetModel', 'openai/gpt-6.3-astra');
  context.state().botSheetDirty.add('model');
  await api.saveBotProfileSheet();
  assert.equal(log.closed, 0);
  assert.match(log.warnings.at(-1), /billed per request/);
  assert.equal(log.tabs.at(-1), 'model');
  assert.equal(context.state().botSheetModelConfirm, true);
  await api.saveBotProfileSheet();
  assert.equal(log.closed, 1);
  const models = server.calls.filter(([method, params]) => method === 'profiles.configure' && params.model).map(([, params]) => params);
  assert.equal(models.length, 2);
  assert.equal(models[1].confirm_expensive_model, true);
});

test('a setting Hermes refuses is named and the pop-up stays open', async () => {
  const server = gateway({ failSetting: 'terminal.cwd' });
  const { api, document, log, settingInput, fire } = harness(server);
  await api.loadBotProfileDescribe('ledger');
  const folder = await settingInput('workspace', 'terminal.cwd');
  document.getElementById('botModeSheetTitleInput').value = 'Ledger';
  document.getElementById('botModeSheetDescriptionInput').value = 'Keeps the books';
  folder.value = '/home/example/elsewhere';
  fire(folder, 'input');
  await api.saveBotProfileSheet();
  assert.equal(log.closed, 0);
  assert.match(log.warnings.at(-1), /agent_profile\.partly_saved .*agent_profile\.setting\.terminal\.cwd/);
});

test('a number Hermes cannot use stops Save and names the setting', async () => {
  const server = gateway();
  const { api, document, log, settingInput, fire } = harness(server);
  await api.loadBotProfileDescribe('ledger');
  const turns = await settingInput('execution', 'agent.max_turns');
  document.getElementById('botModeSheetTitleInput').value = 'Ledger';
  turns.value = '0';
  fire(turns, 'input');
  server.calls.length = 0;
  await api.saveBotProfileSheet();
  assert.deepEqual(server.calls, []);
  assert.match(log.warnings.at(-1), /agent_profile\.invalid_settings .*agent_profile\.setting\.agent\.max_turns/);
  assert.equal(log.tabs.at(-1), 'settings');
});

test('a connection that cannot share the agent says what to connect or update', async () => {
  const { api, document } = harness(gateway(), async () => { throw Object.assign(new Error('no-plugin'), { reason: 'no-plugin' }); });
  assert.equal(await api.loadBotProfileDescribe('ledger'), false);
  const note = document.getElementById('agentProfileSourceNote');
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, 'agent_profile.note_no_plugin');
  assert.equal(document.getElementById('botModeSheet').dataset.source, 'none');
});

test('an API key connection fills the pop-up and keeps every field look-only', async () => {
  const server = gateway();
  const { api, document } = harness(server, async () => ({
    kind: 'companion',
    readOnly: true,
    can: {},
    snapshot: { description: 'Reads the books', soul: 'You are Ledger.', model: { provider: 'openrouter', default: 'openai/gpt-5.5' }, config: {} },
  }));
  assert.equal(await api.loadBotProfileDescribe('ledger'), true);
  assert.deepEqual(server.calls, []);
  assert.equal(document.getElementById('agentProfileSourceNote').textContent, 'agent_profile.note_api_key');
  assert.equal(document.getElementById('botModeSheetDescriptionInput').value, 'Reads the books');
  assert.equal(document.getElementById('botModeSheetSoulInput').value, 'You are Ledger.');
  assert.equal(document.getElementById('botModeSheetModel').value, 'openai/gpt-5.5');
  for (const id of ['botModeSheetDescriptionInput', 'botModeSheetSoulInput', 'botModeSheetProvider', 'botModeSheetModel']) {
    assert.equal(document.getElementById(id).disabled, true, id);
  }
  assert.equal(document.getElementById('agentProfileTabCapabilities').hidden, true);
});

test('New agent creates through profiles.create with the clone, skills, keys and model choices', async () => {
  const server = gateway();
  const { api, context, document, select } = harness(server);
  context.setMode('create', '');
  document.getElementById('botModeSheetNameInput').value = 'ledger';
  document.getElementById('botModeSheetTitleInput').value = 'Ledger';
  document.getElementById('botModeSheetDescriptionInput').value = 'Keeps the books';
  const clone = document.getElementById('botModeSheetCloneFrom');
  const option = document.createElement('option');
  option.value = 'scout';
  clone.append(option);
  clone.value = 'scout';
  document.getElementById('botModeSheetNoSkills').checked = true;
  document.getElementById('botModeSheetShareKeys').checked = true;
  select('botModeSheetProvider', 'openrouter');
  select('botModeSheetModel', 'openai/gpt-5.5');
  server.profile().description = 'Keeps the books';
  await api.saveBotProfileSheet();
  assert.deepEqual(server.calls[0], ['profiles.create', {
    name: 'ledger',
    description: 'Keeps the books',
    clone_from: 'scout',
    clone_all: false,
    no_skills: false,
    share_auth: true,
    provider: 'openrouter',
    model: 'openai/gpt-5.5',
  }]);
  assert.ok(server.calls.some(([method, params]) => method === 'profiles.configure' && params.ui_meta?.['hermes-bots']?.title === 'Ledger'));
});

test('a fresh agent can skip the bundled skills and keep its own keys', async () => {
  const server = gateway();
  const { api, context, document } = harness(server);
  context.setMode('create', '');
  document.getElementById('botModeSheetNameInput').value = 'ledger';
  document.getElementById('botModeSheetTitleInput').value = 'Ledger';
  document.getElementById('botModeSheetDescriptionInput').value = 'Keeps the books';
  document.getElementById('botModeSheetNoSkills').checked = true;
  document.getElementById('botModeSheetShareKeys').checked = false;
  server.profile().description = 'Keeps the books';
  await api.saveBotProfileSheet();
  const [method, params] = server.calls[0];
  assert.equal(method, 'profiles.create');
  assert.equal(params.clone_from, '');
  assert.equal(params.no_skills, true);
  assert.equal(params.share_auth, false);
  assert.ok(!('mirror_credentials' in params));
});

test('the skills, tools and servers lists say how many are on and why a list is empty', () => {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const { document } = dom.window;
  const dirty = [];
  const context = vm.createContext({
    document,
    t: (key, vars) => (vars ? `${vars.on} of ${vars.total}` : key),
    markBotSheetDirty: (part) => dirty.push(part),
    refreshBotModeSheetDirtyState: () => {},
  });
  vm.runInContext(`let botSheetProfileDescribe = null;
const botSheetSkillsDisabled = new Set(['cook']);
const botSheetEnabledToolsets = new Set(['web']);
const botSheetEnabledMcpServers = new Set();
${['fillAgentProfileList', 'renderBotModeSheetSkills', 'renderBotModeSheetTools', 'renderBotModeSheetMcp'].map(functionSource).join('\n')}
this.show = (value) => { botSheetProfileDescribe = value; renderBotModeSheetSkills(); renderBotModeSheetTools(); renderBotModeSheetMcp(); };
this.off = () => [...botSheetSkillsDisabled];`, context);
  const text = (id) => document.getElementById(id).textContent.trim();

  context.show(null);
  assert.equal(text('botModeSheetSkillsList'), 'agent_profile.settings_loading');
  context.show({ skills: [{ name: 'cook' }, { name: 'draw' }], toolsets: [{ name: 'web', label: 'Web' }, { name: 'files' }], mcp_servers: [] });
  assert.equal(text('botModeSheetSkillsCount'), '1 of 2');
  assert.equal(text('botModeSheetToolsCount'), '1 of 2');
  assert.equal(text('botModeSheetMcpCount'), '');
  assert.equal(text('botModeSheetMcpList'), 'agent_profile.mcp_none');
  const cook = document.querySelector('#botModeSheetSkillsList input');
  cook.checked = true;
  cook.dispatchEvent(new dom.window.Event('change'));
  assert.equal(text('botModeSheetSkillsCount'), '2 of 2');
  assert.deepEqual([...context.off()], []);
  assert.deepEqual(dirty, ['skills']);
  document.getElementById('botModeSheetToolsSearch').value = 'nothing';
  context.show({ toolsets: [{ name: 'web' }] });
  assert.equal(text('botModeSheetToolsList'), 'agent_profile.list_no_match');
  assert.equal(text('botModeSheetToolsCount'), '1 of 1');
  assert.equal(text('botModeSheetSkillsList'), 'agent_profile.list_unavailable');
});

test('the pop-up says Create for a new agent and Save changes for an existing one', () => {
  const open = functionSource('openBotProfileSheet');
  assert.match(open, /const saveKey = mode === 'create' \? 'ui\.create' : 'bot_mode\.save_profile';\s*els\.botModeSheetSaveButton\.dataset\.i18n = saveKey;\s*els\.botModeSheetSaveButton\.textContent = t\(saveKey\);/);
});
