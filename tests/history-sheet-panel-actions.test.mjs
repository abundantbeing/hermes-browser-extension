import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function harness({ renameFails = false, projects = true, roster = [], botMode = false, sessionId = '', maxChars = 64 } = {}) {
  const log = [];
  const titles = new Map([['s-1', 'Compare hosting quotes']]);
  const sheetOptions = {};
  const els = {
    historySheet: {},
    sessionMenu: { hidden: true },
    sessionMenuButton: { setAttribute: (name, value) => log.push(['menu-button', name, value]) },
  };
  const context = vm.createContext({
    els,
    settings: { sessionId },
    botModeRoster: roster,
    activeGroupProjection: null,
    BOT_CHAT_TITLE: 'Bot Chat',
    SESSION_RENAME_MAX_CHARS: maxChars,
    isBotModeEngaged: () => botMode,
    botProfileDisplayName: (row) => row.title || row.profileName,
    sessionDisplayName: (session) => titles.get(session.id) || session.title || session.id,
    applySessionTitleLocally: (id, title) => { titles.set(id, title); log.push(['local', id, title]); },
    renderHistorySheetIfOpen: () => log.push(['render']),
    updateSessionLabel: () => {},
    renameHermesSessionTitle: async (id, title) => {
      log.push(['save', id, title]);
      if (renameFails) throw new Error('Hermes said no');
      return true;
    },
    setStatus: (kind, title) => log.push(['status', kind, title]),
    closeHistorySheet: () => log.push(['close-sheet']),
    closeFloatingPanels: () => log.push(['close-floating']),
    openMoveToProjectFromRecents: (session) => log.push(['move', session.id, els.sessionMenu.hidden]),
    openBotProfileSheet: (options) => log.push(['profile-sheet', options.mode]),
    copyTextToClipboard: (text) => log.push(['copy', text]),
    translateUiText: (text) => text,
    getProjectsController: () => ({ availability: () => ({ available: projects }) }),
    createHistorySheet: (options) => { Object.assign(sheetOptions, options); return { options }; },
    t: (key) => key,
    getLocale: () => 'en',
    renderHistoryFace: () => {},
    openSessionFromHistory: async () => {},
    openBotChatFromHistory: async () => {},
    openBotGroupChat: async () => {},
    openNewGroupModal: () => {},
    String,
    Boolean,
    Error,
  });
  const names = ['renameSessionFromHistory', 'moveSessionFromHistory', 'historyBotChatRows', 'getHistorySheet'];
  vm.runInContext(`let historySheet = null;\n${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')} };`, context);
  return { api: context.api, log, titles, els, sheetOptions };
}

test('Rename from the sheet shows the new name at once and saves it through the panel rename path', async () => {
  const { api, log, titles } = harness({ maxChars: 12 });
  assert.equal(await api.renameSessionFromHistory({ id: 's-1', title: 'Compare hosting quotes' }, '  Pick a host for the site  '), true);
  assert.equal(titles.get('s-1'), 'Pick a host');
  assert.deepEqual(log, [['local', 's-1', 'Pick a host'], ['render'], ['save', 's-1', 'Pick a host'], ['render']]);
});

test('a rename Hermes refuses puts the old name back and says why', async () => {
  const { api, log, titles } = harness({ renameFails: true });
  assert.equal(await api.renameSessionFromHistory({ id: 's-1' }, 'Pick a host'), false);
  assert.equal(titles.get('s-1'), 'Compare hosting quotes');
  assert.deepEqual(log.filter(([kind]) => kind === 'local').map(([, , title]) => title), ['Pick a host', 'Compare hosting quotes']);
  assert.deepEqual(log.find(([kind]) => kind === 'status'), ['status', 'warn', 'Could not rename session']);
});

test('an empty or unchanged name never reaches Hermes', async () => {
  const { api, log } = harness();
  assert.equal(await api.renameSessionFromHistory({ id: 's-1' }, '   '), false);
  assert.equal(await api.renameSessionFromHistory({ id: 's-1' }, 'Compare hosting quotes'), false);
  assert.equal(await api.renameSessionFromHistory({ id: '' }, 'Anything'), false);
  assert.deepEqual(log, []);
});

test('Move to a project closes the sheet and opens the panel move flow for that session', () => {
  const { api, log, els } = harness();
  api.moveSessionFromHistory({ id: 's-1' });
  assert.equal(els.sessionMenu.hidden, false);
  assert.deepEqual(log, [['close-sheet'], ['close-floating'], ['menu-button', 'aria-expanded', 'true'], ['move', 's-1', false]]);
});

test('the sheet gets the panel copy, rename, move and New Bot actions, and Move only while projects are available', async () => {
  const { api, log, sheetOptions } = harness({ projects: false });
  api.getHistorySheet();
  assert.equal(sheetOptions.canMoveSession(), false);
  sheetOptions.copySessionId({ id: 's-1' });
  sheetOptions.newBot();
  sheetOptions.moveSession({ id: 's-1' });
  await sheetOptions.renameSession({ id: 's-1' }, 'Short');
  assert.deepEqual(log.slice(0, 4), [['copy', 's-1'], ['close-sheet'], ['profile-sheet', 'create'], ['close-sheet']]);
  assert.ok(log.some(([kind, id, title]) => kind === 'save' && id === 's-1' && title === 'Short'));
  const withProjects = harness({ projects: true });
  withProjects.api.getHistorySheet();
  assert.equal(withProjects.sheetOptions.canMoveSession(), true);
});

test('Bot chats lists every agent on this connection with its own Bot Chat, never the group rooms', () => {
  const roster = [
    { profileName: 'default', title: 'Hermes', canonical: { durableId: 'bot-default', preview: 'Reminders are set.', lastActive: 30, startedAt: 10 } },
    { profileName: 'scout', title: 'Scout', preview: 'Found three venues.', lastActive: 20 },
    { profileName: 'launch-crew', type: 'group', title: 'Launch crew' },
    { title: 'No name' },
  ];
  const { api } = harness({ roster, botMode: true, sessionId: 'bot-default' });
  const rows = JSON.parse(JSON.stringify(api.historyBotChatRows()));
  assert.deepEqual(rows, [
    { profileName: 'default', agentName: 'Hermes', sessionId: 'bot-default', title: 'Bot Chat', preview: 'Reminders are set.', startedAt: 10, lastActive: 30, current: true },
    { profileName: 'scout', agentName: 'Scout', sessionId: '', title: 'Bot Chat', preview: 'Found three venues.', startedAt: 0, lastActive: 20, current: false },
  ]);
  const regular = harness({ roster, botMode: false, sessionId: 'bot-default' }).api.historyBotChatRows();
  assert.equal(regular[0].current, false, 'a Bot Chat is only current while Bot Mode is showing it');
});
