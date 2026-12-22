import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agentMenuGroups,
  agentPickRecord,
  agentRowsFromRoster,
  canReadRemoteRoster,
  gatewayLabel,
  readAgentPick,
  rosterCacheFresh,
} from '../extension/lib/agent-menu.mjs';

const home = { id: 'default', name: 'Home', connection: { gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'k1' } };
const studio = { id: 'studio', name: 'Studio VPS', connection: { gatewayUrl: 'https://studio.example:8642', apiKey: 'k2' } };
const laptop = { id: 'laptop', name: '', connection: { gatewayUrl: 'http://laptop.lan:9119', apiKey: '' } };
const cloud = { id: 'cloud', name: 'Cloud', connection: { gatewayUrl: 'https://cloud.example', apiKey: 'k3', connectionMode: 'cloud' } };

test('a connection is named by its saved name, then its host', () => {
  assert.equal(gatewayLabel(home), 'Home');
  assert.equal(gatewayLabel(laptop), 'laptop.lan:9119');
  assert.equal(gatewayLabel({ connection: { gatewayUrl: 'not a url' } }), 'Hermes');
});

test('another connection is read only when it has its own address and key, and never a cloud account', () => {
  assert.equal(canReadRemoteRoster(studio), true);
  assert.equal(canReadRemoteRoster(laptop), false);
  assert.equal(canReadRemoteRoster(cloud), false);
  assert.equal(canReadRemoteRoster({}), false);
});

test('roster rows become menu rows by name, and rows without a profile are dropped', () => {
  const rows = agentRowsFromRoster([
    { profileName: 'default', displayName: 'Hermes' },
    { profileName: 'scout', title: 'Scout' },
    { displayName: 'no profile' },
    null,
  ]);
  assert.deepEqual(rows.map((row) => [row.profileName, row.displayName]), [['default', 'Hermes'], ['scout', 'Scout']]);
  assert.deepEqual(agentRowsFromRoster('nope'), []);
});

test('groups put the connected Hermes first and say what each other connection can show', () => {
  const remoteRosters = new Map([
    ['studio', { state: 'ready', agents: agentRowsFromRoster([{ profileName: 'atlas', displayName: 'Atlas' }]), at: Date.now() }],
  ]);
  const groups = agentMenuGroups({
    connections: [studio, home, laptop],
    activeConnectionId: 'default',
    activeRoster: [{ profileName: 'default', displayName: 'Hermes' }, { profileName: 'scout', displayName: 'Scout' }],
    remoteRosters,
  });
  assert.deepEqual(groups.map((group) => [group.id, group.active, group.state, group.agents.map((agent) => agent.displayName)]), [
    ['default', true, 'ready', ['Hermes', 'Scout']],
    ['studio', false, 'ready', ['Atlas']],
    ['laptop', false, 'switch', []],
  ]);
});

test('a connection still being read shows as loading, and an empty roster as empty', () => {
  const groups = agentMenuGroups({ connections: [home, studio], activeConnectionId: 'default', activeRoster: [] });
  assert.deepEqual(groups.map((group) => group.state), ['empty', 'loading']);
});

test('search matches agent names, profile names and connection names', () => {
  const remoteRosters = new Map([['studio', { state: 'ready', agents: agentRowsFromRoster([{ profileName: 'atlas', displayName: 'Atlas' }]) }]]);
  const options = {
    connections: [home, studio],
    activeConnectionId: 'default',
    activeRoster: [{ profileName: 'default', displayName: 'Hermes' }, { profileName: 'scout', displayName: 'Scout' }],
    remoteRosters,
  };
  assert.deepEqual(agentMenuGroups({ ...options, query: 'sco' }).map((group) => [group.id, group.agents.length]), [['default', 1]]);
  assert.deepEqual(agentMenuGroups({ ...options, query: 'studio' }).map((group) => group.id), ['studio']);
  assert.deepEqual(agentMenuGroups({ ...options, query: 'nobody' }), []);
});

test('with no saved connections the connected Hermes is still listed', () => {
  const groups = agentMenuGroups({ connections: [], activeConnectionId: 'default', activeRoster: [{ profileName: 'default', displayName: 'Hermes' }] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].active, true);
});

test('a pick that waits for a connection switch runs only on that connection and only soon after', () => {
  const now = 1_000_000;
  const record = agentPickRecord({ connectionId: 'studio', profileName: 'atlas', mode: 'regular' }, now);
  assert.deepEqual(record, { connectionId: 'studio', profileName: 'atlas', mode: 'regular', at: now });
  assert.deepEqual(readAgentPick(JSON.stringify(record), { activeConnectionId: 'studio', now: now + 5_000 }), record);
  assert.equal(readAgentPick(JSON.stringify(record), { activeConnectionId: 'default', now: now + 5_000 }), null);
  assert.equal(readAgentPick(JSON.stringify(record), { activeConnectionId: 'studio', now: now + 10 * 60_000 }), null);
  assert.equal(readAgentPick(JSON.stringify(record), { activeConnectionId: 'studio', now: now - 1 }), null);
  assert.equal(readAgentPick('{not json', { activeConnectionId: 'studio', now }), null);
  assert.equal(agentPickRecord({ connectionId: 'studio', profileName: 'atlas', mode: 'delete' }), null);
  assert.equal(agentPickRecord({ connectionId: '', profileName: 'atlas', mode: 'bot' }), null);
});

test('a roster read is reused for a minute', () => {
  const now = 10_000_000;
  assert.equal(rosterCacheFresh({ state: 'ready', at: now - 30_000 }, now), true);
  assert.equal(rosterCacheFresh({ state: 'ready', at: now - 90_000 }, now), false);
  assert.equal(rosterCacheFresh({ state: 'error', at: now }, now), false);
  assert.equal(rosterCacheFresh(null, now), false);
});
