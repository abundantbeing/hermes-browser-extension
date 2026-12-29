import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { botRosterMatches, createHistorySheet } from '../extension/lib/history-sheet.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const t = (key, params = {}) => formatMessage(en[key] ?? key, params, 'en');
const NAMES = ['Atlas', 'Scout', 'Ledger', 'Muse', 'Quill', 'Hermes', 'Orbit', 'Beacon', 'Cedar', 'Delta', 'Ember', 'Fable',
  'Grove', 'Harbor', 'Indigo Bay', 'Juniper', 'Kite', 'Lumen', 'Maple', 'Nova', 'Onyx', 'Pilot', 'Relay', 'Sable'];

function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

function roster() {
  return NAMES.map((name, index) => ({
    profileName: name.toLowerCase().replace(/\s+/g, '-'),
    displayName: name,
    preview: index % 3 === 0 ? `Notes from ${name}` : '',
    canonical: index % 2 === 0 ? { durableId: `bot-${index}`, lastActive: 1_797_500_000 - index * 60, startedAt: 1_790_000_000 } : null,
  }));
}

function panelRows(rows, { sessionId = '', engaged = false } = {}) {
  const context = vm.createContext({
    botModeRoster: rows,
    settings: { sessionId },
    activeGroupProjection: null,
    BOT_CHAT_TITLE: 'Bot Chat',
    isBotModeEngaged: () => engaged,
    botProfileDisplayName: (row) => row.displayName || row.profileName,
  });
  vm.runInContext(`${functionSource('historyBotChatRows')}\nthis.historyBotChatRows = historyBotChatRows;`, context);
  return context.historyBotChatRows();
}

test('the panel hands the Bot chats tab every agent on the connection, 24 of them included', () => {
  const rows = panelRows([...roster(), { type: 'group', profileName: 'crew' }], { sessionId: 'bot-4', engaged: true });
  assert.equal(rows.length, 24);
  assert.deepEqual(rows.map((row) => row.agentName), NAMES);
  assert.equal(rows.find((row) => row.profileName === 'quill').current, true);
  assert.equal(rows.filter((row) => row.current).length, 1);
});

test('Bot chats lists all 24 agents in a scrolling list, searches by name, and opens the one clicked', () => {
  const dom = new JSDOM('<!doctype html><section id="sheet"></section>');
  const container = dom.window.document.getElementById('sheet');
  const opened = [];
  const sheet = createHistorySheet({
    container,
    t,
    getLocale: () => 'en-US',
    now: () => 1_797_500_100_000,
    renderFace: (node, profile) => { node.dataset.face = profile; },
    onClose: () => {},
    openSession: () => {},
    openBotChat: (botChat) => opened.push(botChat.profileName),
    openRoom: () => {},
    newGroup: () => {},
    newBot: () => {},
  });
  sheet.render({ agentName: 'Atlas', connectionName: 'Home', sessions: [], rooms: [], memberName: (name) => name, botChats: panelRows(roster()) });
  sheet.setTab('bots');
  const rows = () => [...container.querySelectorAll('.history-bot-row')];
  assert.equal(rows().length, 24);
  assert.equal(new Set(rows().map((row) => row.dataset.historyBotChat)).size, 24);
  assert.equal(container.querySelector('.history-tab[data-history-tab="bots"] .history-tab-count').textContent, '24');
  const input = container.querySelector('.history-search-input');
  input.value = 'chat';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(rows().length, 0, 'the shared Bot Chat title does not match every agent');
  input.value = 'sab';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.deepEqual(rows().map((row) => row.dataset.historyBotChat), ['sable']);
  input.value = 'indigo-bay';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.deepEqual(rows().map((row) => row.dataset.historyBotChat), ['indigo-bay'], 'the profile name matches too');
  input.value = '';
  input.dispatchEvent(new dom.window.Event('input'));
  rows().find((row) => row.dataset.historyBotChat === 'pilot').click();
  assert.deepEqual(opened, ['pilot']);
  assert.equal(botRosterMatches({ agentName: 'Nova', profileName: 'nova', title: 'Bot Chat' }, 'bot'), false);
});

test('clicking an agent opens that agent\'s own bot chat from the roster', async () => {
  const rows = roster();
  const opened = [];
  const context = vm.createContext({
    botModeRoster: rows,
    closeHistorySheet: () => opened.push('closed'),
    openBotProfile: async (row) => { opened.push(row.profileName); return true; },
  });
  vm.runInContext(`${functionSource('openBotChatFromHistory')}\nthis.openBotChatFromHistory = openBotChatFromHistory;`, context);
  assert.equal(await context.openBotChatFromHistory({ profileName: 'sable' }), true);
  assert.deepEqual(opened, ['closed', 'sable']);
  assert.equal(await context.openBotChatFromHistory({ profileName: 'missing' }), false);
});

test('the bot chat list scrolls in both looks instead of growing past the sheet', async () => {
  const css = await readFile(new URL('../extension/lib/new-look-bot-mode.css', import.meta.url), 'utf8');
  assert.match(css, /html\[data-panel-style\] \.history-list \{\s*flex: 1;\s*min-height: 0;\s*overflow: auto;/);
});
