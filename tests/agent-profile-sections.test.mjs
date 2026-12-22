import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import english from '../extension/lib/locales/en.mjs';
import {
  AGENT_SETTING_FIELDS,
  AGENT_SETTING_GROUPS,
  AGENT_SETTING_KEYS,
  agentSettingHasHint,
  agentSettingLabel,
  pickAgentSettings,
} from '../extension/lib/agent-profile-editor.mjs';
import { HELPER_TASKS, helperOfKey } from '../extension/lib/agent-model-routes.mjs';
import { agentSettingOptionLabel, createAgentProfileSections } from '../extension/lib/agent-profile-sections.mjs';

const t = (key, values = {}) => {
  assert.ok(Object.hasOwn(english, key), `${key} has a text`);
  return english[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
};
const settle = async () => { for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };

const CONFIG = {
  display: { personality: '', show_reasoning: true },
  agent: { reasoning_effort: 'high', image_input_mode: 'auto', max_turns: 60, api_max_retries: 3 },
  timezone: '',
  tts: { provider: 'edge', edge: { voice: 'en-US-AriaNeural' }, openai: { voice: 'alloy' } },
  stt: { enabled: true, provider: 'local', local: { model: 'base' } },
  voice: { voice_chat_mode: 'auto', auto_tts: false },
  approvals: { mode: 'smart', timeout: 60, mcp_reload_confirm: true },
  command_allowlist: ['git status'],
  security: { redact_secrets: true, allow_private_urls: false },
  checkpoints: { enabled: false, max_snapshots: 50 },
  delegation: { provider: '', model: '', max_concurrent_children: 3 },
  browser: { use_real_profile: false },
};

function fakeSource(overrides = {}) {
  const log = [];
  let jobs = [{ id: 'job1', name: 'Morning notes', schedule: '0 8 * * *', nextRunAt: '2026-12-23T08:00:00Z', paused: false, done: false }];
  const source = {
    kind: 'socket',
    readOnly: false,
    can: { plugins: true, apps: true, schedules: true, addSchedule: true, messaging: true, providers: true, logins: true },
    readSettings: async (name, sections) => {
      log.push(['read', name, sections]);
      return { config: Object.fromEntries(sections.filter((key) => Object.hasOwn(CONFIG, key)).map((key) => [key, structuredClone(CONFIG[key])])), complete: true };
    },
    saveSettings: async (name, changes) => { log.push(['save', name, changes]); return { ok: true, failed: [] }; },
    modelOptions: async () => ({ providers: [
      { slug: 'stand-in', name: 'Stand-in', authenticated: true, models: ['small', 'large'] },
      { slug: 'other', name: 'Other', authenticated: false, models: ['one'] },
    ] }),
    plugins: async () => [{ id: 'notes', name: 'notes', detail: 'Keeps notes', enabled: true }],
    setPlugin: async (name, id, on) => { log.push(['plugin', name, id, on]); return true; },
    apps: async () => [],
    setApp: async () => true,
    schedules: async () => jobs,
    schedule: async (name, id, action) => {
      log.push(['schedule', id, action]);
      if (action === 'remove') jobs = [];
      if (action === 'pause') jobs = jobs.map((job) => ({ ...job, paused: true }));
      return true;
    },
    addSchedule: async (name, job) => { log.push(['add', job]); return job.when !== 'every banana'; },
    messaging: async () => ['telegram'],
    logins: async () => ['Example shop'],
    ...overrides,
  };
  return { source, log };
}

function panel(openSource) {
  const { document, window } = new JSDOM('<div id="settings"></div><div id="extras"></div>').window;
  globalThis.document = document;
  const dirty = [];
  const seen = [];
  const sections = createAgentProfileSections({
    doc: document,
    t,
    openSource,
    onChange: (section) => dirty.push(section),
    onSource: (source, reason) => seen.push([source?.kind || '', reason]),
  });
  const settings = document.getElementById('settings');
  const extras = document.getElementById('extras');
  sections.reset('scout', [settings, extras]);
  const open = async (host, id) => {
    const node = host.querySelector(`[data-section="${id}"]`);
    node.open = true;
    node.dispatchEvent(new window.Event('toggle'));
    await settle();
    return node;
  };
  const fire = (node, type) => node.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));
  return { document, window, sections, settings, extras, open, fire, dirty, seen };
}

test('every setting, option and section has its text', () => {
  for (const group of AGENT_SETTING_GROUPS) {
    t(`agent_profile.group_${group.id}`);
    t(`agent_profile.group_hint_${group.id}`);
  }
  for (const key of AGENT_SETTING_KEYS) {
    t(`agent_profile.setting.${agentSettingLabel(key)}`);
    if (agentSettingHasHint(key)) t(`agent_profile.setting_hint.${agentSettingLabel(key)}`);
    for (const option of AGENT_SETTING_FIELDS[key].options || []) assert.ok(agentSettingOptionLabel(key, option, t));
  }
});

test('no dropdown shows a raw value from the config file', () => {
  for (const key of AGENT_SETTING_KEYS) {
    const field = AGENT_SETTING_FIELDS[key];
    if (!['select', 'cards'].includes(field.kind) || key === 'approvals.mode') continue;
    for (const option of field.options) assert.match(agentSettingOptionLabel(key, option, t), /^(?:[A-Z]|xAI$)/, `${key} ${option}`);
  }
  assert.equal(agentSettingOptionLabel('terminal.backend', 'local', t), 'On the Hermes computer');
  assert.equal(agentSettingOptionLabel('terminal.backend', 'vercel_sandbox', t), 'Vercel Sandbox');
  assert.equal(agentSettingOptionLabel('tts.provider', 'edge', t), 'Microsoft Edge');
  assert.equal(agentSettingOptionLabel('memory.provider', 'team_notes', t), 'Team notes');
  assert.equal(agentSettingOptionLabel('display.personality', 'My Own Voice', t), 'My Own Voice');
});

test('More settings carries the pixel chevron and the approval cards share one area', async () => {
  const { source } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const safety = await view.open(view.settings, 'safety');
  const more = safety.querySelector('.agent-profile-extra');
  assert.equal(more.querySelector('summary').textContent, english['agent_profile.more_settings']);
  assert.ok(more.querySelector('summary svg.agent-profile-section-arrow'));
  assert.equal(safety.querySelectorAll('.agent-profile-cards-area > .agent-profile-cards > .agent-profile-choice').length, 3);
  const plain = [...view.settings.querySelectorAll('details > summary')].filter((summary) => !summary.querySelector('svg'));
  assert.deepEqual(plain, [], 'every fold uses the pixel chevron');
});

test('Settings opens as closed sections and reads a section only when it is opened', async () => {
  const { source, log } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const rows = [...view.settings.querySelectorAll('details.agent-profile-section')];
  assert.deepEqual(rows.map((row) => row.dataset.section), [
    'responses', 'memory', 'long_chats', 'voice', 'safety', 'schedules', 'browser', 'workspace', 'execution', 'subagents', 'messaging', 'providers',
  ]);
  assert.ok(rows.every((row) => !row.open));
  assert.deepEqual(log, []);
  const responses = await view.open(view.settings, 'responses');
  assert.deepEqual(log, [['read', 'scout', ['display', 'agent', 'timezone']]]);
  assert.equal(responses.querySelector('[data-setting-key="agent.reasoning_effort"] select').value, 'high');
  assert.equal(responses.querySelector('.agent-profile-more').open, false);
  assert.ok(responses.querySelector('.agent-profile-more [data-setting-key="timezone"]'));
});

test('a section the running Hermes does not have says so instead of showing defaults', async () => {
  const { source } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const memory = await view.open(view.settings, 'memory');
  assert.equal(memory.querySelector('[data-setting-key]'), null);
  assert.match(memory.textContent, /does not have these settings/);
});

test('approvals are picked from cards that say what each choice does', async () => {
  const { source, log } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const safety = await view.open(view.settings, 'safety');
  const cards = [...safety.querySelectorAll('[data-select-card]')];
  assert.deepEqual(cards.map((card) => card.dataset.selectCard), ['manual', 'smart', 'off']);
  assert.ok(cards.every((card) => card.querySelector('svg[data-icon]') && card.querySelector('small').textContent));
  assert.equal(cards[1].getAttribute('aria-checked'), 'true');
  cards[0].click();
  const allowed = safety.querySelector('[data-setting-key="command_allowlist"] textarea');
  assert.equal(allowed.value, 'git status');
  allowed.value = 'git status\nls';
  view.fire(allowed, 'input');
  assert.deepEqual((await view.sections.save()).problems, []);
  assert.deepEqual(log.at(-1), ['save', 'scout', [
    { key: 'approvals.mode', value: 'manual' },
    { key: 'command_allowlist', value: ['git status', 'ls'] },
  ]]);
  const calls = log.length;
  await view.sections.save();
  assert.equal(log.length, calls, 'a saved change is not sent twice');
});

test('voice shows only the fields of the picked provider', async () => {
  const { source } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const voice = await view.open(view.settings, 'voice');
  const shown = () => [...voice.querySelectorAll('[data-setting-key^="tts."]')].filter((row) => !row.hidden).map((row) => row.dataset.settingKey);
  assert.deepEqual(shown(), ['tts.provider', 'tts.edge.voice']);
  const provider = voice.querySelector('[data-setting-key="tts.provider"] select');
  provider.value = 'openai';
  view.fire(provider, 'change');
  assert.deepEqual(shown(), ['tts.provider', 'tts.openai.voice', 'tts.openai.model']);
});

test('a number outside its range is flagged and never saved', async () => {
  const { source, log } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const execution = await view.open(view.settings, 'execution');
  const turns = execution.querySelector('[data-setting-key="agent.max_turns"] input');
  turns.value = '-4';
  view.fire(turns, 'input');
  assert.equal(turns.getAttribute('aria-invalid'), 'true');
  assert.deepEqual(view.sections.invalidSettings(), ['agent.max_turns']);
  await view.sections.save();
  assert.equal(log.some(([kind]) => kind === 'save'), false);
  turns.value = '';
  view.fire(turns, 'input');
  assert.deepEqual(view.sections.invalidSettings(), []);
  await view.sections.save();
  assert.deepEqual(log.at(-1), ['save', 'scout', [{ key: 'agent.max_turns', value: null }]]);
});

test('a new subagent provider offers its own models', async () => {
  const { source } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const helpers = await view.open(view.settings, 'subagents');
  const [provider, model] = ['provider', 'model'].map((name) => helpers.querySelector(`[data-setting-key="delegation.${name}"] select`));
  assert.deepEqual([...provider.options].map((option) => option.textContent), ['Inherited', 'Stand-in', 'Other']);
  provider.value = 'stand-in';
  view.fire(provider, 'change');
  assert.deepEqual([...model.options].map((option) => option.value), ['', 'small', 'large', model.lastElementChild.value]);
  assert.equal(model.lastElementChild.textContent, 'Another model…');
});

test('an API key connection shows the settings and lets none of them change', async () => {
  const { source } = fakeSource({
    kind: 'companion',
    readOnly: true,
    can: { plugins: false, apps: false, schedules: false, addSchedule: false, messaging: false, providers: false, logins: false },
  });
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  assert.equal(view.settings.querySelector('[data-section="schedules"]'), null);
  const safety = await view.open(view.settings, 'safety');
  assert.ok([...safety.querySelectorAll('[data-select-card]')].every((card) => card.disabled));
  assert.equal(safety.querySelector('[data-setting-key="command_allowlist"] textarea').disabled, true);
  assert.ok([...safety.querySelectorAll('input, select, textarea')].every((control) => control.disabled));
});

test('plugins switch on Save, and switching back sends nothing', async () => {
  const { source, log } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderExtras(view.extras);
  const plugins = await view.open(view.extras, 'plugins');
  const toggle = plugins.querySelector('input[role="switch"]');
  toggle.click();
  toggle.click();
  await view.sections.save();
  assert.equal(log.some(([kind]) => kind === 'plugin'), false);
  toggle.click();
  assert.deepEqual((await view.sections.save()).problems, []);
  assert.deepEqual(log.at(-1), ['plugin', 'scout', 'notes', false]);
});

test('schedules pause, ask twice before deleting, and refuse a time Hermes does not know', async () => {
  const { source, log } = fakeSource();
  const view = panel(async () => source);
  await view.sections.renderSettings(view.settings);
  const schedules = await view.open(view.settings, 'schedules');
  assert.match(schedules.textContent, /Morning notes/);
  schedules.querySelector('.agent-profile-actions button').click();
  await settle();
  assert.deepEqual(log.at(-1), ['schedule', 'job1', 'pause']);
  assert.match(schedules.textContent, /Paused/);
  const remove = () => schedules.querySelector('.agent-profile-icon-button');
  remove().click();
  await settle();
  assert.notEqual(log.at(-1)[2], 'remove');
  assert.match(schedules.textContent, /Click delete again/);
  remove().click();
  await settle();
  assert.deepEqual(log.at(-1), ['schedule', 'job1', 'remove']);
  assert.match(schedules.textContent, /No schedules yet/);
  schedules.querySelector('.agent-profile-schedule-new button').click();
  const form = schedules.querySelector('form');
  view.fire(form, 'submit');
  assert.match(form.textContent, /Fill in the name/);
  form.querySelector('#agentScheduleName').value = 'Tidy';
  form.querySelector('#agentScheduleWhen').value = 'every banana';
  form.querySelector('#agentSchedulePrompt').value = 'Tidy up';
  view.fire(form, 'submit');
  await settle();
  assert.match(form.textContent, /did not accept/);
});

test('a refused connection names the reason and can be tried again', async () => {
  let answer = null;
  const { source } = fakeSource();
  const view = panel(async () => {
    if (!answer) throw Object.assign(new Error('no-plugin'), { reason: 'no-plugin' });
    return answer;
  });
  await view.sections.renderSettings(view.settings);
  assert.deepEqual(view.seen, [['', 'no-plugin']]);
  answer = source;
  view.settings.querySelector('button').click();
  await settle();
  assert.ok(view.settings.querySelector('[data-section="responses"]'));
  assert.deepEqual(view.seen.at(-1), ['socket', '']);
});

test('nothing outside the listed settings is kept from a config section', () => {
  const picked = pickAgentSettings({
    tts: { provider: 'openai', openai: { voice: 'alloy', api_key: 'stand-in-secret' } },
    delegation: { provider: 'x', api_key: 'stand-in-secret' },
    agent: { personalities: { captain: 'Talk like a captain' } },
  });
  assert.doesNotMatch(JSON.stringify(picked), /secret|api_key|Talk like/);
  assert.equal(picked.tts.openai.voice, 'alloy');
  assert.deepEqual(Object.keys(picked.agent.personalities), ['captain']);
});

test('the companion plugin answers exactly the listed settings', () => {
  const python = readFileSync(new URL('../companion-plugin/agent_routes.py', import.meta.url), 'utf8');
  const listed = new Set([...python.matchAll(/"([a-z0-9_.]+)"/g)].map(([, key]) => key));
  for (const key of AGENT_SETTING_KEYS) {
    if (!AGENT_SETTING_FIELDS[key].when && !helperOfKey(key)) assert.ok(listed.has(key), key);
  }
  const tasks = python.slice(python.indexOf('HELPER_TASKS = ('), python.indexOf('SETTINGS = ('));
  assert.deepEqual([...tasks.matchAll(/"([a-z_]+)"/g)].map(([, task]) => task), [...HELPER_TASKS]);
  assert.doesNotMatch(python, /api_key"|token"|secret"/);
});
