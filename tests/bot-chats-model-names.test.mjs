import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { createHistorySheet } from '../extension/lib/history-sheet.mjs';
import { friendlyModelName } from '../extension/lib/model-friendly-name.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const t = (key, params = {}) => formatMessage(en[key] ?? key, params, 'en');
function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  return source.slice(start, source.indexOf('\n}\n', start) + 2);
}

function panelRows(roster) {
  const context = vm.createContext({
    botModeRoster: roster,
    settings: { sessionId: '' },
    activeGroupProjection: null,
    BOT_CHAT_TITLE: 'Bot Chat',
    isBotModeEngaged: () => false,
    botProfileDisplayName: (row) => row.displayName || row.profileName,
    friendlyModelName,
  });
  vm.runInContext(`${functionSource('historyBotChatRows')}\nthis.historyBotChatRows = historyBotChatRows;`, context);
  return context.historyBotChatRows();
}

test('each Bot chats row names the agent model by its short name when the roster has one', () => {
  const rows = panelRows([
    { profileName: 'scout', displayName: 'Scout', model: 'gpt-6.3-astra' },
    { profileName: 'ledger', displayName: 'Ledger', model: 'gpt-5.5' },
    { profileName: 'muse', displayName: 'Muse' },
  ]);
  assert.deepEqual(rows.map((row) => row.model || ''), ['Astra 6.3', 'GPT 5.5', '']);
  const dom = new JSDOM('<!doctype html><section id="sheet"></section>');
  const container = dom.window.document.getElementById('sheet');
  const sheet = createHistorySheet({ container, t, getLocale: () => 'en', now: () => 0, renderFace: () => {}, onClose: () => {}, openSession: () => {}, openBotChat: () => {}, openRoom: () => {}, newGroup: () => {}, newBot: () => {} });
  sheet.render({ agentName: 'Hermes', connectionName: 'Home', sessions: [], rooms: [], memberName: (name) => name, botChats: rows });
  sheet.setTab('bots');
  const shown = Object.fromEntries([...container.querySelectorAll('.history-bot-row')].map((row) => [row.dataset.historyBotChat, row.querySelector('.history-bot-row-model')?.textContent || '']));
  assert.deepEqual(shown, { scout: 'Astra 6.3', ledger: 'GPT 5.5', muse: '' });
  assert.equal(container.querySelector('[data-history-bot-chat="scout"] .history-bot-row-name').textContent, 'Scout');
});
