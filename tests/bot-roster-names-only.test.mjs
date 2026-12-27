import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import english from '../extension/lib/locales/en.mjs';
import { BOT_CHAT_TITLE, botProfileRowsToHermesProfiles } from '../extension/lib/bot-mode.mjs';
import { buildNamesOnlyRoster, rosterHasNamesOnlyRows } from '../extension/lib/bot-roster-names.mjs';
import { agentMenuGroups } from '../extension/lib/agent-menu.mjs';
import { profileKeyRefused, profileKeyRefusalMessage } from '../extension/lib/profile-key-refusal.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const loadSource = source.slice(source.indexOf('async function loadProfilesFromGatewayRoutes('), source.indexOf('\nasync function loadProfiles('));

const NOTE = english['bot_mode.roster_names_only'];

test('names-only roster rows carry the name, a degraded state and an honest note key', () => {
  const result = buildNamesOnlyRoster({ names: ['default', 'riku', 'default', ' '], sourceId: 'gw' });
  assert.equal(result.state, 'degraded');
  assert.deepEqual(result.rows.map((row) => row.profileName), ['default', 'riku']);
  assert.ok(result.rows.every((row) => row.namesOnly === true));
  assert.equal(result.rows[0].displayName, 'Hermes');
  assert.equal(result.rows[1].displayName, 'Riku');
  assert.equal(result.rows[1].rosterKey, 'gw::riku');
  assert.equal(result.rows[1].hasAvatar, false);
  assert.equal(result.detail, '2 PROFILES LISTED BY NAME.');
  assert.equal(buildNamesOnlyRoster({ names: ['default'] }).detail, '1 PROFILE LISTED BY NAME.');
  assert.equal(english[result.noteKey], NOTE);
  assert.equal(english[result.actionKey], 'Open connection settings');
  assert.equal(rosterHasNamesOnlyRows(result.rows), true);
});

test('a bot the browser already knew in full keeps its details; Bot Chat lookups add preview and recency', () => {
  const known = { profileName: 'riku', displayName: 'Riku the Bold', hasAvatar: true, title: 'Riku the Bold' };
  const result = buildNamesOnlyRoster({
    names: ['riku', 'namine'],
    richRows: [known, { profileName: 'stale', namesOnly: true }],
    bots: [{ name: 'namine', canonical_session: { id: 'bot-1', title: BOT_CHAT_TITLE, preview: 'Hello there', last_active: 1_700_000_000 } }],
    now: 1_700_000_100_000,
  });
  assert.equal(result.rows[0], known);
  assert.equal(result.rows[0].namesOnly, undefined);
  assert.equal(result.rows[1].namesOnly, true);
  assert.equal(result.rows[1].canonical.durableId, 'bot-1');
  assert.equal(result.rows[1].preview, 'Hello there');
});

function loadHarness({ names = ['default', 'riku'], rosterStatus = 404, sessionRows = {}, health = true } = {}) {
  const statuses = [];
  const fetched = [];
  const renders = { roster: 0, profiles: 0 };
  const context = {
    settings: { activeProfile: 'default', gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'test-key' },
    botModeRosterGeneration: 0, botModeRoster: [], botModeGroupChats: [], availableProfiles: [], botModeRosterNote: 'stale', rosterRetryCount: 2,
    els: { botModeSearch: { value: '' } },
    BOT_CHAT_TITLE,
    normalizeGatewayUrl: (url) => url,
    fetchRosterFromGatewayApi: async () => { throw Object.assign(new Error(`gateway-roster-${rosterStatus}`), { status: rosterStatus }); },
    fetchRosterFromGateway: async () => {
      throw Object.assign(new Error('gateway-profiles-degraded'), { metadata: { profileNames: health ? names : [] } });
    },
    readLastKnownRoster: async () => ({ agents: [] }),
    writeLastKnownRoster: async () => { throw new Error('a names-only roster must never be cached as rich'); },
    adoptSyncedGroupChats: () => { throw new Error('a names-only roster carries no rooms'); },
    splitBotRosterRows: () => ({ agents: [], groupChats: [] }),
    botProfileRowsToHermesProfiles,
    buildNamesOnlyRoster,
    profileKeyRefused,
    profileKeyRefusalMessage,
    hermesClient: {
      fetch: async (path) => {
        fetched.push(path);
        const name = decodeURIComponent(path.match(/^\/p\/([^/]+)\//)?.[1] || '');
        return { ok: true, status: 200, name };
      },
      readJson: async (response) => ({ data: sessionRows[response.name] || [] }),
    },
    renderProfiles() { renders.profiles += 1; },
    renderRosterSurfaces() { renders.roster += 1; },
    renderActiveProfileIndicator() {},
    setStatus: (...args) => statuses.push(args),
    t: (key) => english[key] || key,
    AbortSignal,
  };
  vm.createContext(context);
  vm.runInContext(`${loadSource}\nthis.run = loadProfilesFromGatewayRoutes;`, context);
  return { context, statuses, fetched, renders };
}

test('stock gateway with only an API key lists profiles by name, degraded, with an honest note', async () => {
  const { context, statuses, fetched, renders } = loadHarness({
    sessionRows: { riku: [{ id: 'riku-bot-chat', title: 'Bot Chat', preview: 'Last words', last_active: 1_700_000_000 }] },
  });
  const result = await context.run({ quiet: false, generation: 0, gatewayUrl: 'http://127.0.0.1:8642' });
  assert.equal(result.status, 'degraded', 'names only is degraded, never ready');
  assert.equal(result.detail, '2 PROFILES LISTED BY NAME.');
  assert.deepEqual(context.botModeRoster.map((row) => row.profileName), ['default', 'riku']);
  assert.equal(context.availableProfiles.length, 2);
  assert.equal(context.botModeRosterNote, NOTE);
  assert.equal(context.rosterRetryCount, 0);
  assert.ok(renders.roster > 0, 'the agent menu and Chats and groups repaint with the listed bots');
  assert.equal(context.botModeRoster[1].preview, 'Last words');
  assert.equal(context.botModeRoster[1].canonical.durableId, 'riku-bot-chat');
  assert.equal(statuses.at(-1)[0], 'warn');
  assert.equal(statuses.at(-1)[2], NOTE);
  assert.ok(fetched.every((path) => path.includes('title=Bot%20Chat') && path.includes('include_hidden=true')), 'Bot Chats are looked up over the REST session list');
  assert.notEqual(result.detail, '2 PROFILES LOADED.');
});

test('no confirmed profile names still falls through so the dashboard path can run', async () => {
  const { context } = loadHarness({ health: false });
  const result = await context.run({ quiet: true, generation: 0, gatewayUrl: 'http://127.0.0.1:8642' });
  assert.equal(result, null);
  assert.equal(context.botModeRoster.length, 0);
});

test('a superseded sync leaves the roster alone', async () => {
  const { context } = loadHarness();
  const pending = context.run({ quiet: true, generation: 0, gatewayUrl: 'http://127.0.0.1:8642' });
  context.botModeRosterGeneration = 5;
  const result = await pending;
  assert.equal(result.status, 'skipped');
  assert.equal(context.botModeRoster.length, 0);
});

function functionSource(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return source.slice(start, source.indexOf('\n}\n', start) + 2);
}

function renderHarness({ roster, note }) {
  const { document } = parseHTML('<section id="agentMenu"><div id="agentMenuList"></div></section>');
  const calls = { settings: [], closed: 0 };
  const context = {
    document,
    settings: { savedConnections: [], activeSavedConnectionId: 'default', activeProfile: 'default' },
    botModeRoster: roster,
    botModeRosterNote: note,
    agentMenuRemoteRosters: new Map(),
    els: { agentMenu: document.getElementById('agentMenu'), agentMenuList: document.getElementById('agentMenuList'), agentMenuSearch: { value: '' } },
    agentMenuGroups,
    appendBotModeAvatar() {},
    remoteAvatarImageOf: () => '',
    hydrateBotModeRemoteAvatar() {},
    hydrateElsewhereFace: async () => {},
    petGateway: () => 'http://127.0.0.1:8642',
    normalizeGatewayUrl: (value) => value,
    rosterHasNamesOnlyRows,
    closeAgentMenu: () => { calls.closed += 1; },
    openSettingsDialog: (arg) => calls.settings.push(arg),
    t: (key) => english[key] || key,
    String,
  };
  vm.createContext(context);
  const names = ['agentMenuConnections', 'agentMenuActiveConnectionId', 'agentMenuStateText', 'agentMenuGateway', 'agentMenuFace', 'renderAgentMenu', 'buildAgentMenuRow', 'manageConnectionsFromAgentMenu'];
  vm.runInContext(`const AGENT_MENU_MORE_ICON = '';\n${names.map(functionSource).join('\n')}\nthis.render = renderAgentMenu;`, context);
  return { context, calls, host: context.els.agentMenuList };
}

test('the agent menu lists names-only bots with the note and a way to fix it', () => {
  const roster = buildNamesOnlyRoster({ names: ['default', 'riku'] }).rows;
  const { context, host, calls } = renderHarness({ roster, note: NOTE });
  context.render();
  assert.equal(host.querySelectorAll('.agent-menu-row').length, 2, 'the bots are listed');
  const notes = [...host.querySelectorAll('.agent-menu-note')].map((node) => node.textContent);
  assert.ok(notes.includes(NOTE));
  const action = [...host.querySelectorAll('.agent-menu-switch')].find((node) => node.textContent === 'Open connection settings');
  assert.ok(action, 'the note comes with Open connection settings');
  action.dispatchEvent(new context.document.defaultView.Event('click'));
  assert.equal(JSON.stringify(calls.settings), JSON.stringify([{ pane: 'connections' }]));
  assert.equal(calls.closed, 1);
});

test('an empty roster says it has no agents and shows no settings button', () => {
  const { context, host } = renderHarness({ roster: [], note: 'Reason it is empty.' });
  context.render();
  assert.equal(host.querySelector('.agent-menu-row'), null);
  assert.equal([...host.querySelectorAll('.agent-menu-switch')].some((node) => node.textContent === 'Open connection settings'), false);
});

test('a full roster shows no names-only note', () => {
  const rows = buildNamesOnlyRoster({ names: ['default'] }).rows.map((row) => ({ ...row, namesOnly: undefined }));
  const { context, host } = renderHarness({ roster: rows, note: NOTE });
  context.render();
  assert.equal([...host.querySelectorAll('.agent-menu-note')].some((node) => node.textContent === NOTE), false);
});
