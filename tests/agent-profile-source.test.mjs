import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createSocketAgentSource,
  openCompanionAgentSource,
  parsePluginRows,
  parseScheduleRows,
  parseStatusPlatforms,
  readyProviders,
  scheduleRowsFromJobs,
} from '../extension/lib/agent-profile-source.mjs';

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('plugins list only what was added, with its switch', () => {
  const output = 'Loaded profile scout\n[{"name":"notes","source":"user","status":"enabled","description":"Keeps notes\\nmore"},{"name":"core","source":"bundled","status":"enabled"},{"name":"tags","source":"user","status":"disabled"}]';
  assert.deepEqual(parsePluginRows(output), [
    { id: 'notes', name: 'notes', detail: 'Keeps notes', enabled: true },
    { id: 'tags', name: 'tags', detail: '', enabled: false },
  ]);
  assert.deepEqual(parsePluginRows('nothing here'), []);
});

test('schedules read the same from the command line and from the API', () => {
  const rows = parseScheduleRows([
    '  9760f73d5b1e [active]', '    Name:      Morning notes', '    Schedule:  0 8 * * *', '    Next run:  2026-12-23T08:00:00+01:00', '',
    '  8465157bef6a [paused]', '    Name:      Tidy tabs', '    Schedule:  every 120m',
  ].join('\n'));
  assert.deepEqual(rows, [
    { id: '9760f73d5b1e', name: 'Morning notes', schedule: '0 8 * * *', nextRunAt: '2026-12-23T08:00:00+01:00', paused: false, done: false },
    { id: '8465157bef6a', name: 'Tidy tabs', schedule: 'every 120m', nextRunAt: '', paused: true, done: false },
  ]);
  assert.deepEqual(scheduleRowsFromJobs({ jobs: [{ id: 'a1', name: 'Morning notes', schedule_display: '0 8 * * *', next_run_at: '2026-12-23T08:00:00+01:00', state: 'scheduled', enabled: true }] })[0], {
    ...rows[0], id: 'a1',
  });
});

test('chat apps and ready providers are names only', () => {
  assert.deepEqual(parseStatusPlatforms('  Platforms:    telegram, slack\n'), ['telegram', 'slack']);
  assert.deepEqual(parseStatusPlatforms('  Platforms:    none\n'), []);
  assert.equal(parseStatusPlatforms('something else'), null);
  assert.deepEqual(readyProviders({ providers: [{ name: 'Stand-in', authenticated: true, key: 'hidden' }, { name: 'Other', authenticated: false }] }), ['Stand-in']);
});

test('every socket command names the edited agent, and model choices fall back to the connected one', async () => {
  const calls = [];
  const source = createSocketAgentSource(async (method, params) => {
    calls.push([method, params]);
    if (method === 'model.options' && params.profile) throw new Error('profile_mismatch');
    return method === 'model.options' ? { providers: [] } : { code: 0, output: '[]' };
  });
  await source.setPlugin('scout', 'notes', false);
  await source.addSchedule('scout', { title: 'Tidy', when: 'every 2h', prompt: '--list tabs' });
  await source.schedule('scout', 'a1', 'pause');
  assert.deepEqual(calls.map(([, params]) => params.argv), [
    ['--profile', 'scout', 'plugins', 'disable', 'notes'],
    ['--profile', 'scout', 'cron', 'add', '--name=Tidy', '--', 'every 2h', '--list tabs'],
    ['--profile', 'scout', 'cron', 'pause', 'a1'],
  ]);
  assert.equal(await source.schedule('scout', 'a1', 'explode'), false);
  assert.equal(await source.setApp('scout', '--all', true), false);
  assert.equal(calls.length, 3);
  assert.deepEqual(await source.modelOptions('scout'), { providers: [] });
  assert.deepEqual(calls.slice(3).map(([, params]) => params), [{ profile: 'scout' }, {}]);
});

test('an API key connection reads through the companion plugin and names what is missing', async () => {
  const snapshot = { object: 'hermes.browser_companion.agent_settings', profile: 'scout', description: '', soul: '', model: {}, config: { agent: { max_turns: 9 } }, own: false };
  const source = await openCompanionAgentSource(async (path) => {
    assert.equal(path, '/api/plugins/hermes-browser-extension/profiles/scout/settings');
    return answer(200, snapshot);
  }, 'scout');
  assert.equal(source.readOnly, true);
  assert.equal(source.can.schedules, false);
  assert.deepEqual((await source.readSettings('scout', ['agent', 'tts'])).config, { agent: { max_turns: 9 } });
  assert.equal(source.saveSettings, undefined);
  const refused = (routes) => assert.rejects(openCompanionAgentSource(async (path) => routes(path), 'scout'), (error) => {
    refused.reason = error.reason;
    return true;
  });
  await refused(() => answer(404, { error: { code: 'agent_not_served' } }));
  assert.equal(refused.reason, 'not-served');
  await refused((path) => (path.endsWith('/status') ? answer(200, {}) : answer(404, null)));
  assert.equal(refused.reason, 'plugin-old');
  await refused(() => answer(404, null));
  assert.equal(refused.reason, 'no-plugin');
  await refused(() => answer(503, null));
  assert.equal(refused.reason, 'unavailable');
});
