import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AGENT_SETTING_KEYS,
  AGENT_SETTING_SECTIONS,
  agentSettingArgv,
  agentSettingChanges,
  agentSettingChoices,
  agentSettingValues,
  applyProfileModel,
  loadAgentSettings,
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

test('the settings rows follow the desktop agent page groups', () => {
  assert.deepEqual(AGENT_SETTING_KEYS, [
    'display.personality', 'display.show_reasoning',
    'memory.memory_enabled', 'memory.user_profile_enabled', 'memory.provider',
    'context.engine', 'compression.enabled',
    'voice.voice_chat_mode', 'stt.enabled', 'stt.provider', 'voice.auto_tts', 'tts.provider',
    'terminal.cwd', 'code_execution.mode',
    'terminal.backend', 'agent.max_turns',
  ]);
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
  assert.deepEqual(calls[0], ['cli.exec', { argv: ['--profile', 'scout', 'config', 'get', 'display', '--json'] }]);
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

test('manage actions build the profile CLI commands and refuse the default profile for destructive ones', async () => {
  assert.deepEqual(profileManageArgv('default', 'scout'), ['profile', 'use', 'scout']);
  assert.deepEqual(profileManageArgv('delete', 'scout'), ['profile', 'delete', 'scout', '--yes']);
  assert.deepEqual(profileManageArgv('rename', 'scout', 'atlas'), ['profile', 'rename', 'scout', 'atlas']);
  assert.equal(profileManageArgv('rename', 'scout', 'bad name'), null);
  assert.equal(profileManageArgv('delete', 'default'), null);
  const { request } = recorder({ 'cli.exec': { blocked: true, code: -1, hint: 'no' } });
  assert.deepEqual(await runProfileManage(request, 'delete', 'scout'), { ok: false, reason: 'blocked', output: '' });
});
