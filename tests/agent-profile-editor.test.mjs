import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AGENT_SETTING_GROUPS,
  AGENT_SETTING_KEYS,
  AGENT_SETTING_SECTIONS,
  agentNumberValid,
  agentSettingArgv,
  agentSettingChanges,
  agentSettingChoices,
  agentSettingValues,
  applyProfileModel,
  loadAgentSettings,
  normalizeSettingValue,
  profileManageArgv,
  profileModelChange,
  runProfileManage,
  saveAgentSettings,
} from '../extension/lib/agent-profile-editor.mjs';

function recorder(answers = {}) {
  const calls = [];
  const request = async (method, params) => {
    calls.push([method, params]);
    const answer = answers[method];
    return typeof answer === 'function' ? answer(params) : answer;
  };
  return { calls, request };
}

test('the settings cover every group of the desktop agent page', () => {
  assert.deepEqual(AGENT_SETTING_GROUPS.map((group) => group.id), [
    'fallback', 'helpers', 'mixes', 'responses', 'memory', 'long_chats', 'voice', 'safety', 'browser', 'workspace', 'execution', 'subagents',
  ]);
  for (const key of [
    'approvals.mode', 'command_allowlist', 'checkpoints.enabled', 'browser.use_real_profile', 'delegation.model',
    'terminal.timeout', 'agent.reasoning_effort', 'voice.instructions', 'tts.openai.voice', 'compression.threshold',
    'fallback_providers', 'auxiliary.vision.model', 'moa.presets', 'terminal.docker_image', 'terminal.modal_image',
    'model.context_length', 'agent.service_tier', 'voice.gemini_live.turn_detection', 'tts.xai.speed', 'terminal.env_passthrough',
  ]) assert.ok(AGENT_SETTING_KEYS.includes(key), key);
  assert.equal(new Set(AGENT_SETTING_KEYS).size, AGENT_SETTING_KEYS.length);
});

test('a list, a share and an approval mode keep their shape', () => {
  assert.deepEqual(normalizeSettingValue('command_allowlist', ' git status \n\nls'), ['git status', 'ls']);
  assert.equal(normalizeSettingValue('compression.threshold', '0.5'), 0.5);
  assert.equal(normalizeSettingValue('compression.threshold', '1.5'), null);
  assert.equal(normalizeSettingValue('approvals.mode', false), 'off');
  assert.equal(agentNumberValid('agent.max_turns', '0'), false);
  assert.equal(agentNumberValid('agent.max_turns', ''), true);
  assert.equal(agentSettingArgv('scout', { key: 'command_allowlist', value: ['git status'] }).at(-1), '["git status"]');
});

test('clearing a limit that was never saved counts as saved', async () => {
  const { request } = recorder({ 'cli.exec': { blocked: false, code: 1, output: 'Config key not set: agent.max_turns' } });
  assert.deepEqual((await saveAgentSettings(request, 'scout', [{ key: 'agent.max_turns', value: null }])).failed, []);
  assert.deepEqual((await saveAgentSettings(request, 'scout', [{ key: 'agent.max_turns', value: 5 }])).failed, ['agent.max_turns']);
});

test('a raw profile config reads with the Hermes defaults for keys it never saved', () => {
  const values = agentSettingValues({ display: { show_reasoning: false }, agent: { max_turns: 40 }, terminal: { cwd: '/home/example/work' } });
  assert.equal(values['display.show_reasoning'], false);
  assert.equal(values['agent.max_turns'], 40);
  assert.equal(values['terminal.cwd'], '/home/example/work');
  assert.equal(values['memory.memory_enabled'], true);
  assert.equal(values['tts.provider'], 'edge');
  assert.equal(values['code_execution.mode'], 'project');
  assert.equal(values['display.personality'], '');
});

test('choices keep a saved value and add custom personalities', () => {
  const config = { agent: { personalities: { atlas: 'Calm' } }, tts: { provider: 'custom-voice' } };
  assert.ok(agentSettingChoices('display.personality', config).includes('atlas'));
  assert.ok(agentSettingChoices('display.personality', config).includes('pirate'));
  assert.ok(agentSettingChoices('tts.provider', config).includes('custom-voice'));
  assert.deepEqual(agentSettingChoices('display.show_reasoning', config), []);
});

test('only changed settings are written, and a cleared limit unsets the key', () => {
  const before = agentSettingValues({ agent: { max_turns: 40 } });
  const after = { ...before, 'display.show_reasoning': false, 'agent.max_turns': '', 'terminal.cwd': before['terminal.cwd'] };
  assert.deepEqual(agentSettingChanges(before, after), [
    { key: 'display.show_reasoning', value: false },
    { key: 'agent.max_turns', value: null },
  ]);
  assert.deepEqual(agentSettingArgv('scout', { key: 'display.show_reasoning', value: false }), ['--profile', 'scout', 'config', 'set', 'display.show_reasoning', 'false']);
  assert.deepEqual(agentSettingArgv('scout', { key: 'agent.max_turns', value: null }), ['--profile', 'scout', 'config', 'unset', 'agent.max_turns']);
  assert.equal(agentSettingArgv('scout', { key: 'model.api_key', value: 'x' }), null);
});

test('settings load through cli.exec config get per section and save through config set', async () => {
  const sections = {
    display: '{"personality": "concise", "show_reasoning": false}',
    voice: 'Loaded profile\n{"auto_tts": true, "voice_chat_mode": "auto"}',
    agent: '{"max_turns": 33, "personalities": {"atlas": "Calm"}}',
  };
  const { calls, request } = recorder({
    'cli.exec': ({ argv }) => {
      if (argv[3] === 'get') return sections[argv[4]] ? { blocked: false, code: 0, output: sections[argv[4]] } : { blocked: false, code: 1, output: 'unknown' };
      return { blocked: false, code: argv.includes('tts.provider') ? 1 : 0, output: '' };
    },
  });
  const loaded = await loadAgentSettings(request, 'scout');
  assert.deepEqual(calls.map(([, params]) => params.argv[4]), AGENT_SETTING_SECTIONS);
  assert.deepEqual(calls.find(([, params]) => params.argv[4] === 'display'), ['cli.exec', { argv: ['--profile', 'scout', 'config', 'get', 'display', '--json'] }]);
  assert.equal(loaded.values['display.personality'], 'concise');
  assert.equal(loaded.values['voice.auto_tts'], true);
  assert.equal(loaded.values['agent.max_turns'], 33);
  assert.equal(loaded.values['tts.provider'], 'edge');
  assert.equal(loaded.complete, false);
  assert.ok(agentSettingChoices('display.personality', loaded.config).includes('atlas'));
  calls.length = 0;
  const saved = await saveAgentSettings(request, 'scout', [
    { key: 'voice.auto_tts', value: false },
    { key: 'tts.provider', value: 'openai' },
  ]);
  assert.deepEqual(calls, [
    ['cli.exec', { argv: ['--profile', 'scout', 'config', 'set', 'voice.auto_tts', 'false'] }],
    ['cli.exec', { argv: ['--profile', 'scout', 'config', 'set', 'tts.provider', 'openai'] }],
  ]);
  assert.equal(saved.ok, false);
  assert.deepEqual(saved.failed, ['tts.provider']);
});

test('settings that no section answers report unavailable', async () => {
  const { request } = recorder({ 'cli.exec': { blocked: true, code: -1, output: '' } });
  await assert.rejects(() => loadAgentSettings(request, 'scout'), /settings-unavailable/);
});

test('a model pin goes through profiles.configure and waits for the expensive-model confirmation', async () => {
  assert.deepEqual(profileModelChange({ provider: 'a', model: 'b' }, { provider: 'a', model: 'b' }), { kind: 'none' });
  assert.deepEqual(profileModelChange({}, { provider: 'openrouter', model: '' }), { kind: 'incomplete' });
  assert.deepEqual(profileModelChange({ provider: 'a', model: 'b' }, {}), { kind: 'unset' });
  let confirmed = false;
  const { calls, request } = recorder({
    'profiles.configure': (params) => {
      if (params.confirm_expensive_model) {
        confirmed = true;
        return { ok: true, applied: { model: true } };
      }
      return { ok: false, applied: {}, confirm_required: true, confirm_message: 'This model costs more.' };
    },
    'cli.exec': { blocked: false, code: 0 },
  });
  const change = profileModelChange({}, { provider: 'openrouter', model: 'example/model-large' });
  const first = await applyProfileModel(request, 'scout', change);
  assert.deepEqual(first, { ok: false, reason: 'confirm', message: 'This model costs more.' });
  const second = await applyProfileModel(request, 'scout', change, { confirmed: true });
  assert.equal(second.ok, true);
  assert.equal(confirmed, true);
  assert.deepEqual(calls[0], ['profiles.configure', { name: 'scout', model: 'example/model-large', provider: 'openrouter' }]);
  const unset = await applyProfileModel(request, 'scout', { kind: 'unset' });
  assert.equal(unset.ok, true);
  assert.deepEqual(calls.at(-1), ['cli.exec', { argv: ['--profile', 'scout', 'config', 'unset', 'model'] }]);
});

test('a model save that loses the gateway reports it instead of throwing', async () => {
  const request = async () => { throw new Error('socket closed'); };
  const change = profileModelChange({}, { provider: 'openrouter', model: 'example/model-large' });
  assert.deepEqual(await applyProfileModel(request, 'scout', change), { ok: false, reason: 'unreachable', message: 'socket closed' });
});

test('a profile name that could read as a command option is never sent to delete or rename', async () => {
  for (const name of ['-rf', '--yes', 'two words', ' -x', '.hidden', 'a/b']) {
    assert.equal(profileManageArgv('delete', name), null, `delete ${name}`);
    assert.equal(profileManageArgv('rename', name, 'atlas'), null, `rename ${name}`);
  }
  const calls = [];
  assert.deepEqual(await runProfileManage(async (...args) => { calls.push(args); return { code: 0 }; }, 'delete', '--all'), { ok: false, reason: 'invalid' });
  assert.deepEqual(calls, []);
  assert.deepEqual(profileManageArgv('delete', 'scout.v2'), ['profile', 'delete', 'scout.v2', '--yes']);
});

test('manage actions build the profile CLI commands and refuse the default profile for destructive ones', async () => {
  assert.equal(profileManageArgv('default', 'scout'), null);
  assert.deepEqual(profileManageArgv('delete', 'scout'), ['profile', 'delete', 'scout', '--yes']);
  assert.deepEqual(profileManageArgv('rename', 'scout', 'atlas'), ['profile', 'rename', 'scout', 'atlas']);
  assert.equal(profileManageArgv('rename', 'scout', 'bad name'), null);
  assert.equal(profileManageArgv('delete', 'default'), null);
  const { request } = recorder({ 'cli.exec': { blocked: true, code: -1, hint: 'no' } });
  assert.deepEqual(await runProfileManage(request, 'delete', 'scout'), { ok: false, reason: 'blocked', output: '' });
});
