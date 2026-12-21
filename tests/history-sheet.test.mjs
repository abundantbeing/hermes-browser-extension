import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import {
  createHistorySheet,
  filterHistoryRooms,
  filterHistorySessions,
  groupSessionsByDay,
  historySessions,
  sessionSourceTag,
} from '../extension/lib/history-sheet.mjs';

const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};

const NOW = new Date(2026, 11, 19, 15, 0).getTime();
const at = (daysAgo, hour) => {
  const date = new Date(NOW);
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, 30, 0, 0);
  return Math.floor(date.getTime() / 1000);
};

function fixture() {
  return {
    agentName: 'Atlas',
    connectionName: 'Home',
    currentSessionId: 's-today',
    botChat: { profileName: 'atlas', agentName: 'Atlas', sessionId: 'bot-atlas', title: 'Bot Chat', preview: 'Reminders are set.', startedAt: at(52, 9), lastActive: at(0, 9) },
    sessions: [
      { id: 's-old', title: 'Write the changelog', source: 'desktop', messageCount: 33, preview: 'Draft for the release notes', lastActive: at(20, 10) },
      { id: 's-today', title: 'Draft the onboarding checklist', source: 'desktop', messageCount: 24, preview: 'Clone the repo first', lastActive: at(0, 11) },
      { id: 'bot-atlas', title: 'Bot Chat', source: 'desktop', messageCount: 52, lastActive: at(0, 12) },
      { id: 's-yesterday', title: 'Fix the flaky upload test', source: 'cli', messageCount: 1, preview: 'The timer in notes.txt', lastActive: at(1, 8) },
      { id: 's-week', title: 'Compare hosting quotes', source: 'telegram', messageCount: 9, preview: 'Quote B is cheapest', lastActive: at(3, 14) },
      { id: 's-hidden', title: 'Hidden one', source: 'cli', hidden: true, lastActive: at(0, 13) },
    ],
    rooms: [
      { id: 'room-a', type: 'group', displayName: 'Launch crew', members: ['atlas', 'scout', 'quill'], messages: [{ from: { kind: 'member', name: 'scout' }, text: 'Thursday works for the launch.', at: NOW - 30 * 60_000 }], activity: { lastActive: NOW - 30 * 60_000 } },
      { id: 'room-b', type: 'group', displayName: 'Bookkeeping', members: ['ledger', 'atlas'], messages: [], activity: { lastActive: NOW - 5 * 86_400_000 }, syncState: 'local-only' },
    ],
    memberName: (name) => ({ atlas: 'Atlas', scout: 'Scout', quill: 'Quill', ledger: 'Ledger' }[name] || name),
  };
}

function mount(handlers = {}) {
  const dom = new JSDOM('<!doctype html><section id="sheet"></section>');
  const container = dom.window.document.getElementById('sheet');
  const calls = [];
  const sheet = createHistorySheet({
    container,
    t,
    getLocale: () => 'en-US',
    now: () => NOW,
    renderFace: (node, profile) => { node.dataset.face = profile; },
    onClose: () => calls.push(['close']),
    openSession: (session) => calls.push(['session', session.id]),
    openBotChat: (botChat) => calls.push(['bot', botChat.profileName]),
    openRoom: (room) => calls.push(['room', room.id]),
    newGroup: () => calls.push(['new-group']),
    ...handlers,
  });
  sheet.render(fixture());
  return { dom, container, sheet, calls };
}

const texts = (container, selector) => [...container.querySelectorAll(selector)].map((node) => node.textContent);

test('the Sessions tab pins the agent Bot Chat on top and groups the other sessions by day', () => {
  const { container } = mount();
  const list = container.querySelector('.history-list');
  assert.equal(list.firstElementChild.className, 'history-bot-chat');
  assert.match(list.firstElementChild.textContent, /Bot chat/);
  assert.match(list.firstElementChild.textContent, /Atlas/);
  assert.match(list.firstElementChild.textContent, /Direct agent chat · 52d/);
  assert.deepEqual(texts(container, '.history-day'), ['Today', 'Yesterday', new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(at(3, 14) * 1000), 'Nov 29']);
  assert.deepEqual([...container.querySelectorAll('.history-row')].map((row) => row.dataset.sessionId), ['s-today', 's-yesterday', 's-week', 's-old']);
  assert.equal(container.querySelector('[data-session-id="bot-atlas"]'), null, 'the Bot Chat is not listed twice');
  assert.equal(container.querySelector('[data-session-id="s-hidden"]'), null);
  assert.equal(container.querySelector('[data-session-id="s-today"]').getAttribute('aria-current'), 'true');
  assert.equal(container.querySelector('.history-eyebrow').textContent, 'Chats and groups');
  assert.equal(container.querySelector('.history-who').textContent, 'Atlas');
});

test('each session row carries its source tag, message count and time', () => {
  const { container } = mount();
  const row = container.querySelector('[data-session-id="s-yesterday"]');
  assert.equal(row.querySelector('.history-row-title').textContent, 'Fix the flaky upload test');
  assert.equal(row.querySelector('.history-source-tag').textContent, 'CLI');
  assert.equal(row.querySelector('.history-row-count').textContent, '1 message');
  assert.equal(row.querySelector('.history-row-time').textContent, new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(at(1, 8) * 1000));
  assert.equal(container.querySelector('[data-session-id="s-today"] .history-row-count').textContent, '24 messages');
  assert.equal(container.querySelector('.history-tab[data-history-tab="sessions"] .history-tab-count').textContent, '4');
});

test('search filters sessions by title and by message text, and hides the Bot Chat when it does not match', () => {
  const { container, sheet, dom } = mount();
  const input = container.querySelector('.history-search-input');
  input.value = 'notes.txt';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(sheet.query, 'notes.txt');
  assert.deepEqual([...container.querySelectorAll('.history-row')].map((row) => row.dataset.sessionId), ['s-yesterday']);
  assert.equal(container.querySelector('.history-bot-chat'), null);
  input.value = 'reminders';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.ok(container.querySelector('.history-bot-chat'));
  assert.equal(container.querySelectorAll('.history-row').length, 0);
  input.value = 'nothing like this';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(container.querySelector('.history-empty').textContent, 'Nothing matches this search.');
});

test('the Group chats tab lists rooms with faces, last line, age and tag, and searches by agent', () => {
  const { container, sheet, dom } = mount();
  container.querySelector('[data-history-tab="groups"]').click();
  assert.equal(sheet.tab, 'groups');
  assert.equal(container.querySelector('[data-history-tab="groups"]').getAttribute('aria-selected'), 'true');
  assert.equal(container.querySelector('[data-history-tab="sessions"]').getAttribute('aria-selected'), 'false');
  assert.equal(container.querySelector('.history-eyebrow').textContent, 'Group chats');
  assert.equal(container.querySelector('.history-who').textContent, 'Home');
  assert.equal(container.querySelector('.history-search-input').placeholder, 'Search group chats and agents');
  const launch = container.querySelector('[data-room-id="room-a"]');
  assert.deepEqual([...launch.querySelectorAll('.history-room-face')].map((face) => face.dataset.face), ['atlas', 'scout', 'quill']);
  assert.equal(launch.querySelector('.history-room-line').textContent, 'Scout: Thursday works for the launch.');
  assert.equal(launch.querySelector('.history-room-time').textContent, '30m');
  assert.equal(launch.querySelector('.history-room-tag').textContent, 'Hosted');
  const books = container.querySelector('[data-room-id="room-b"]');
  assert.equal(books.querySelector('.history-room-line').textContent, '2 agents');
  assert.equal(books.querySelector('.history-room-tag').textContent, 'This device');
  const input = container.querySelector('.history-search-input');
  input.value = 'quill';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.deepEqual([...container.querySelectorAll('.history-room')].map((row) => row.dataset.roomId), ['room-a']);
  assert.ok(container.querySelector('.history-new-group'), 'New group chat stays while searching');
});

test('switching tabs clears the search', () => {
  const { container, sheet, dom } = mount();
  const input = container.querySelector('.history-search-input');
  input.value = 'upload';
  input.dispatchEvent(new dom.window.Event('input'));
  sheet.setTab('groups');
  assert.equal(input.value, '');
  assert.equal(container.querySelectorAll('.history-room').length, 2);
});

test('rows open what they show, and New group chat runs the room creation flow', () => {
  const { container, calls } = mount();
  container.querySelector('.history-bot-chat').click();
  container.querySelector('[data-session-id="s-week"]').click();
  container.querySelector('.history-close').click();
  container.querySelector('[data-history-tab="groups"]').click();
  container.querySelector('[data-room-id="room-b"]').click();
  container.querySelector('.history-new-group').click();
  assert.deepEqual(calls, [['bot', 'atlas'], ['session', 's-week'], ['close'], ['room', 'room-b'], ['new-group']]);
});

test('a room still waiting to sync cannot be opened', () => {
  const { container, sheet, calls } = mount();
  sheet.render({ ...fixture(), rooms: [{ id: 'room-c', type: 'group', displayName: 'Pending', members: ['atlas', 'scout'], sourceId: 'canonical' }] });
  sheet.setTab('groups');
  const row = container.querySelector('[data-room-id="room-c"]');
  assert.equal(row.disabled, true);
  assert.equal(row.querySelector('.history-room-tag').textContent, 'Awaiting sync');
  row.click();
  assert.deepEqual(calls, []);
});

test('empty lists say so', () => {
  const { container, sheet } = mount();
  sheet.render({ agentName: 'Atlas', sessions: [], rooms: [] });
  assert.equal(container.querySelector('.history-empty').textContent, 'No sessions yet.');
  sheet.setTab('groups');
  assert.equal(container.querySelector('.history-empty').textContent, 'No group chats yet.');
});

test('helpers: day groups, source tags, filters and exclusions', () => {
  const sessions = historySessions(fixture().sessions, { excludeIds: ['bot-atlas'] });
  assert.deepEqual(sessions.map((s) => s.id), ['s-today', 's-yesterday', 's-week', 's-old']);
  const groups = groupSessionsByDay(sessions, { now: NOW, locale: 'en-US' });
  assert.deepEqual(groups.map((group) => group.sessions.length), [1, 1, 1, 1]);
  assert.equal(groups[0].label, 'Today');
  assert.equal(groupSessionsByDay([{ id: 'x', lastActive: at(400, 9) }], { now: NOW, locale: 'en-US' })[0].label, 'Nov 14, 2025');
  assert.equal(sessionSourceTag({ source: 'hermes_browser' }), 'Browser');
  assert.equal(sessionSourceTag({ source: 'matrix', sourceLabel: 'Matrix' }), 'Matrix');
  assert.deepEqual(filterHistorySessions(sessions, 'TELEGRAM').map((s) => s.id), ['s-week']);
  assert.deepEqual(filterHistoryRooms(fixture().rooms, 'ledger').map((room) => room.id), ['room-b']);
});

test('the side panel wires the sheet to its own session, Bot Chat, room and room creation flows', () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const wiring = source.slice(source.indexOf('function getHistorySheet()'), source.indexOf('function renderHistorySheetIfOpen()'));
  assert.match(wiring, /openRoom: \(room\) => \{\s*closeHistorySheet\(\);\s*void openBotGroupChat\(room\);/);
  assert.match(wiring, /newGroup: \(\) => \{\s*closeHistorySheet\(\);\s*openNewGroupModal\(\);/);
  assert.match(source, /async function openBotChatFromHistory\(botChat\) \{[\s\S]*?return openBotProfile\(row\);/);
  assert.match(source, /async function openSessionFromHistory\(session\) \{[\s\S]*?leaveBotModeForRegularSession\(\)[\s\S]*?return openHermesSession\(/);
  const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /<button id="historyButton"[^>]*data-i18n-title="history\.open"[^>]*data-i18n-aria-label="history\.open"/);
  assert.match(html, /<button id="historyButton"[^>]*>\s*<svg[^>]*data-icon="chat-bubbles"/);
});

test('the sheet is titled Chats and groups in its heading, its close button and the button that opens it, in every language', async () => {
  const { container } = mount();
  assert.equal(container.querySelector('.history-eyebrow').textContent, 'Chats and groups');
  assert.equal(container.querySelector('.history-close').getAttribute('aria-label'), 'Close chats and groups');
  assert.equal(container.querySelector('.history-close').title, 'Close chats and groups');
  const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  for (const node of [doc.getElementById('historyButton'), doc.getElementById('historySheet')]) {
    assert.equal(node.getAttribute('aria-label'), 'Chats and groups');
    assert.equal(node.dataset.i18nAriaLabel, 'history.open');
  }
  assert.equal(doc.getElementById('historyButton').title, 'Chats and groups');
  const { SUPPORTED_LOCALES, loadLocaleMessages } = await import('../extension/lib/i18n-registry.mjs');
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    assert.equal(messages['history.eyebrow_sessions'], messages['history.open'], `${locale.id} heads the sheet with its own name`);
    if (locale.id !== 'en') assert.notEqual(messages['history.open'], en['history.open'], `${locale.id} is translated`);
  }
});
