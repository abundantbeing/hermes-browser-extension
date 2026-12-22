import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { HISTORY_TABS, createHistorySheet, historyBotChats, historySessionActions, normalizeHistoryTab } from '../extension/lib/history-sheet.mjs';

const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};

const NOW = new Date(2026, 11, 21, 15, 0).getTime();
const at = (daysAgo, hour) => {
  const date = new Date(NOW);
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, 10, 0, 0);
  return Math.floor(date.getTime() / 1000);
};

function fixture() {
  return {
    agentName: 'Hermes',
    connectionName: 'Home',
    currentSessionId: 's-plan',
    sessions: [
      { id: 's-plan', title: 'Launch plan', source: 'hermes_browser_extension', messageCount: 2, lastActive: at(0, 14) },
      { id: 's-books', title: 'Reconcile invoices', source: 'desktop', messageCount: 48, lastActive: at(0, 9) },
      { id: 's-quotes', title: 'Compare hosting quotes', source: 'telegram', messageCount: 9, lastActive: at(1, 21) },
      { id: 's-plain', title: 'No source here', messageCount: 0, lastActive: at(6, 8) },
    ],
    botChats: [
      { profileName: 'scout', agentName: 'Scout', sessionId: 'bot-scout', preview: 'Found three venues.', lastActive: at(1, 9) },
      { profileName: 'default', agentName: 'Hermes', sessionId: 'bot-default', preview: 'Reminders are set.', lastActive: at(0, 13), current: true },
      { profileName: 'scout', agentName: 'Scout again', lastActive: at(0, 1) },
      { profileName: 'muse', agentName: 'Muse', lastActive: 0 },
    ],
    rooms: [{ id: 'room-a', type: 'group', displayName: 'Launch crew', members: ['default', 'scout'], messages: [] }],
  };
}

function mount(handlers = {}, data = fixture()) {
  const dom = new JSDOM('<!doctype html><body><button id="outside">x</button><section id="sheet"></section></body>', { pretendToBeVisual: true });
  const { document } = dom.window;
  const container = document.getElementById('sheet');
  const calls = [];
  const sheet = createHistorySheet({
    container,
    t,
    getLocale: () => 'en-US',
    now: () => NOW,
    renderFace: (node, profile) => { node.dataset.face = profile; },
    openSession: (session) => calls.push(['session', session.id]),
    openBotChat: (botChat) => calls.push(['bot', botChat.profileName]),
    openRoom: (room) => calls.push(['room', room.id]),
    newGroup: () => calls.push(['new-group']),
    newBot: () => calls.push(['new-bot']),
    renameSession: async (session, title) => { calls.push(['rename', session.id, title]); return true; },
    copySessionId: (session) => calls.push(['copy', session.id]),
    moveSession: (session) => calls.push(['move', session.id]),
    canMoveSession: () => true,
    ...handlers,
  });
  sheet.render(data);
  const key = (target, name) => {
    const event = new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  const more = (id) => [...container.querySelectorAll('.history-row-more')].find((button) => button.dataset.sessionId === id);
  return { dom, document, container, sheet, calls, key, more };
}

test('the sheet has Sessions, Bot chats and Group chats tabs, and arrow keys move between them', () => {
  const { container, sheet, key, document } = mount();
  assert.deepEqual(HISTORY_TABS, ['sessions', 'bots', 'groups']);
  assert.deepEqual([...container.querySelectorAll('[role="tab"]')].map((tab) => tab.querySelector('.history-tab-label').textContent), ['Sessions', 'Bot chats', 'Group chats']);
  assert.deepEqual([...container.querySelectorAll('.history-tab-count')].map((count) => count.textContent), ['4', '3', '1']);
  key(container.querySelector('[data-history-tab="sessions"]'), 'ArrowRight');
  assert.equal(sheet.tab, 'bots');
  assert.equal(document.activeElement, container.querySelector('[data-history-tab="bots"]'));
  key(document.activeElement, 'ArrowRight');
  key(document.activeElement, 'ArrowRight');
  assert.equal(sheet.tab, 'sessions');
  key(document.activeElement, 'ArrowLeft');
  assert.equal(sheet.tab, 'groups');
  assert.equal(normalizeHistoryTab('bots'), 'bots');
  assert.equal(normalizeHistoryTab('elsewhere'), 'sessions');
});

test('the Bot chats tab lists each agent once, newest first, with New agent on top, and opens the picked one', () => {
  const { container, sheet, calls } = mount();
  sheet.setTab('bots');
  assert.equal(container.querySelector('.history-eyebrow').textContent, 'Bot chats');
  assert.equal(container.querySelector('.history-who').textContent, 'Home');
  assert.equal(container.querySelector('.history-search-input').placeholder, 'Search agents');
  const list = container.querySelector('.history-list');
  assert.ok(list.firstElementChild.matches('[data-history-new-bot]'));
  assert.equal(list.firstElementChild.textContent, 'New agent');
  const rows = [...container.querySelectorAll('.history-bot-row')];
  assert.deepEqual(rows.map((row) => row.dataset.historyBotChat), ['default', 'scout', 'muse']);
  assert.equal(rows[0].getAttribute('aria-current'), 'true');
  assert.equal(rows[0].querySelector('.history-bot-meta').textContent, 'Reminders are set.');
  assert.equal(rows[0].querySelector('.history-room-time').textContent, '1h');
  assert.equal(rows[2].querySelector('.history-bot-meta').textContent, 'Direct agent chat');
  assert.equal(rows[2].querySelector('.history-room-time').textContent, '');
  rows[1].click();
  list.firstElementChild.click();
  assert.deepEqual(calls, [['bot', 'scout'], ['new-bot']]);
  assert.deepEqual(historyBotChats([{ profileName: 'a', agentName: 'B' }, { profileName: '' }, { profileName: 'b', agentName: 'A' }]).map((row) => row.profileName), ['b', 'a']);
});

test('the Bot chats tab searches agents and says so when nothing matches', () => {
  const { container, sheet, dom } = mount();
  sheet.setTab('bots');
  const input = container.querySelector('.history-search-input');
  input.value = 'mus';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.deepEqual([...container.querySelectorAll('.history-bot-row')].map((row) => row.dataset.historyBotChat), ['muse']);
  input.value = 'zzz';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(container.querySelector('.history-empty').textContent, 'Nothing matches this search.');
  sheet.render({ ...fixture(), botChats: [] });
  sheet.setQuery('');
  assert.equal(container.querySelector('.history-empty').textContent, 'No agents yet.');
});

test('New group chat leads the Group chats tab and runs the room creation flow', () => {
  const { container, sheet, calls } = mount();
  sheet.setTab('groups');
  const first = container.querySelector('.history-list').firstElementChild;
  assert.ok(first.matches('[data-history-new-group]'));
  assert.equal(first.textContent, 'New group chat');
  first.click();
  assert.deepEqual(calls, [['new-group']]);
});

test('a session row says where it lives: its Hermes source, else the connection it came from', () => {
  const { container } = mount();
  const tag = (id) => container.querySelector(`.history-row[data-session-id="${id}"] .history-source-tag`)?.textContent;
  assert.equal(tag('s-books'), 'Desktop');
  assert.equal(tag('s-quotes'), 'Telegram');
  assert.equal(tag('s-plan'), 'Browser');
  assert.equal(tag('s-plain'), 'Home');
  assert.equal(container.querySelector('.history-row[data-session-id="s-plain"] .history-row-count'), null);
});

test('every session row has a labelled "..." button that opens a menu of only the actions the panel can do', () => {
  const { container, more, document } = mount();
  const button = more('s-books');
  assert.equal(button.getAttribute('aria-haspopup'), 'menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(button.getAttribute('aria-label'), 'Options for Reconcile invoices');
  assert.equal(button.title, 'Options for Reconcile invoices');
  assert.equal(button.querySelector('svg').dataset.icon, 'more');
  button.click();
  const menu = container.querySelector('.history-row-menu');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.getAttribute('aria-label'), 'Options for Reconcile invoices');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.deepEqual([...menu.querySelectorAll('[role="menuitem"]')].map((item) => [item.dataset.historyAction, item.textContent, item.querySelector('svg').dataset.icon]), [
    ['rename', 'Rename…', 'pencil'],
    ['copy-id', 'Copy session ID', 'copy'],
    ['move', 'Move to a project', 'folder'],
  ]);
  assert.equal(document.activeElement, menu.querySelector('[data-history-action="rename"]'));
  button.click();
  assert.equal(container.querySelector('.history-row-menu'), null, 'a second press closes it');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
});

test('Move to a project shows only while projects are available, and the menu is skipped when nothing is wired', () => {
  let available = false;
  const { container, more } = mount({ canMoveSession: () => available });
  more('s-books').click();
  assert.deepEqual([...container.querySelectorAll('[role="menuitem"]')].map((item) => item.dataset.historyAction), ['rename', 'copy-id']);
  available = true;
  more('s-books').click();
  more('s-books').click();
  assert.deepEqual([...container.querySelectorAll('[role="menuitem"]')].map((item) => item.dataset.historyAction), ['rename', 'copy-id', 'move']);
  const bare = mount({ renameSession: null, copySessionId: null, moveSession: null });
  assert.equal(bare.container.querySelectorAll('.history-row-more').length, 0);
  assert.equal(bare.container.querySelectorAll('.history-row').length, 4);
  assert.deepEqual(historySessionActions({ copySessionId() {}, moveSession() {} }).map((action) => action.id), ['copy-id']);
});

test('menu actions call the panel with the row they belong to', () => {
  const { container, calls, more, document } = mount();
  more('s-quotes').click();
  container.querySelector('[data-history-action="copy-id"]').click();
  assert.equal(container.querySelector('.history-row-menu'), null);
  assert.equal(document.activeElement, more('s-quotes'), 'focus goes back to the row button');
  more('s-books').click();
  container.querySelector('[data-history-action="move"]').click();
  assert.deepEqual(calls, [['copy', 's-quotes'], ['move', 's-books']]);
});

test('the menu is keyboard driven: arrows move, Escape closes it without closing the sheet', () => {
  const { container, more, key, document } = mount();
  let sheetEscapes = 0;
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) sheetEscapes += 1; });
  more('s-books').click();
  const items = [...container.querySelectorAll('[role="menuitem"]')];
  key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement, items[1]);
  key(document.activeElement, 'End');
  assert.equal(document.activeElement, items[2]);
  key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement, items[0]);
  key(document.activeElement, 'ArrowUp');
  assert.equal(document.activeElement, items[2]);
  const escape = key(document.activeElement, 'Escape');
  assert.equal(escape.defaultPrevented, true);
  assert.equal(sheetEscapes, 0);
  assert.equal(container.querySelector('.history-row-menu'), null);
  assert.equal(document.activeElement, more('s-books'));
});

test('a press outside the menu closes it, and a fresh list keeps it on the same row', () => {
  const { container, sheet, more, dom } = mount();
  more('s-books').click();
  sheet.render(fixture());
  assert.ok(container.querySelector('.history-row-menu'), 'a list refresh keeps the open menu');
  assert.equal(more('s-books').getAttribute('aria-expanded'), 'true');
  container.querySelector('.history-search').dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  assert.equal(container.querySelector('.history-row-menu'), null);
  more('s-books').click();
  sheet.render({ ...fixture(), sessions: fixture().sessions.filter((session) => session.id !== 's-books') });
  assert.equal(container.querySelector('.history-row-menu'), null, 'the menu goes when its row goes');
});

test('Rename edits the title in place: Enter saves through the panel, Escape keeps the old name', async () => {
  const { container, calls, more, key, document } = mount();
  more('s-quotes').click();
  container.querySelector('[data-history-action="rename"]').click();
  const input = container.querySelector('.history-rename-input');
  assert.equal(document.activeElement, input);
  assert.equal(input.value, 'Compare hosting quotes');
  assert.equal(input.getAttribute('aria-label'), 'Rename session Compare hosting quotes');
  input.value = 'Pick a host';
  input.dispatchEvent(new document.defaultView.Event('input'));
  key(input, 'Enter');
  assert.equal(container.querySelector('.history-rename-input'), null);
  assert.equal(container.querySelector('.history-row[data-session-id="s-quotes"] .history-row-title').textContent, 'Pick a host', 'the new name shows at once');
  assert.deepEqual(calls, [['rename', 's-quotes', 'Pick a host']]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(container.querySelector('.history-row[data-session-id="s-quotes"] .history-row-title').textContent, 'Compare hosting quotes', 'after the save the panel data decides the name');

  more('s-books').click();
  container.querySelector('[data-history-action="rename"]').click();
  const again = container.querySelector('.history-rename-input');
  again.value = 'Something else';
  again.dispatchEvent(new document.defaultView.Event('input'));
  const escape = key(again, 'Escape');
  assert.equal(escape.defaultPrevented, true);
  assert.equal(container.querySelector('.history-rename-input'), null);
  assert.equal(document.activeElement, more('s-books'));
  assert.equal(calls.length, 1, 'Escape saves nothing');
});

test('an unchanged or empty name is not sent', () => {
  const { container, calls, more, key } = mount();
  more('s-books').click();
  container.querySelector('[data-history-action="rename"]').click();
  key(container.querySelector('.history-rename-input'), 'Enter');
  more('s-books').click();
  container.querySelector('[data-history-action="rename"]').click();
  const input = container.querySelector('.history-rename-input');
  input.value = '   ';
  input.dispatchEvent(new input.ownerDocument.defaultView.Event('input'));
  key(input, 'Enter');
  assert.deepEqual(calls, []);
});
