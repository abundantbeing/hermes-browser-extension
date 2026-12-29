import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { HISTORY_ROOM_ACTIONS, createHistorySheet, historyRoomActions } from '../extension/lib/history-sheet.mjs';

const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};

const rooms = [
  { id: 'room-a', type: 'group', displayName: 'Launch crew', members: ['atlas', 'scout'], messages: [] },
  { id: 'room-b', type: 'group', displayName: 'Bookkeeping', members: ['quill', 'atlas'], messages: [] },
  { id: 'room-c', type: 'group', displayName: 'Waiting room', sourceId: 'canonical', members: ['atlas', 'muse'], messages: [] },
];

function mount(handlers = {}) {
  const dom = new JSDOM('<!doctype html><body><section id="sheet"></section></body>', { pretendToBeVisual: true });
  const { document } = dom.window;
  const container = document.getElementById('sheet');
  const calls = [];
  const sheet = createHistorySheet({
    container,
    t,
    openRoom: (room) => calls.push(['room', room.id]),
    openRoomAgents: (room) => calls.push(['agents', room.id]),
    openRoomSettings: (room) => calls.push(['settings', room.id]),
    canRoomActions: () => true,
    ...handlers,
  });
  sheet.setTab('groups');
  sheet.render({ rooms, activeRoomId: 'room-a' });
  const key = (target, name) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const more = (id) => container.querySelector(`.history-room-more[data-room-id="${id}"]`);
  return { document, container, sheet, calls, key, more };
}

test('each group chat row has an options button that names the group', () => {
  const { container, more } = mount();
  const button = more('room-a');
  assert.ok(button);
  assert.equal(button.getAttribute('aria-label'), 'Options for Launch crew');
  assert.equal(button.title, 'Options for Launch crew');
  assert.equal(button.getAttribute('aria-haspopup'), 'menu');
  assert.ok(more('room-b'));
  assert.equal(more('room-c'), null, 'a group chat that is not ready yet has no options');
  assert.equal(container.querySelector('[data-room-row="room-a"] .history-room').getAttribute('aria-current'), 'true');
});

test('the options list the agents in the group chat and its settings, and each opens for that group', () => {
  const { container, calls, more, document } = mount();
  more('room-b').click();
  const menu = container.querySelector('.history-row-menu[data-menu-room="room-b"]');
  assert.ok(menu);
  assert.equal(menu.getAttribute('aria-label'), 'Options for Bookkeeping');
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  assert.deepEqual(items.map((item) => item.textContent), ['Agents in this group chat', 'Group settings']);
  assert.equal(document.activeElement, items[0]);
  assert.equal(more('room-b').getAttribute('aria-expanded'), 'true');
  items[0].click();
  assert.deepEqual(calls, [['agents', 'room-b']]);
  assert.equal(container.querySelector('.history-row-menu'), null);
  assert.equal(more('room-b').getAttribute('aria-expanded'), 'false');
  more('room-a').click();
  container.querySelector('[data-history-room-action="settings"]').click();
  assert.deepEqual(calls, [['agents', 'room-b'], ['settings', 'room-a']]);
});

test('the options menu works from the keyboard and Escape goes back to its button', () => {
  const { container, document, key, more } = mount();
  more('room-a').click();
  const menu = container.querySelector('.history-row-menu');
  key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement.dataset.historyRoomAction, 'settings');
  key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement.dataset.historyRoomAction, 'agents');
  key(menu, 'Escape');
  assert.equal(container.querySelector('.history-row-menu'), null);
  assert.equal(document.activeElement, more('room-a'));
});

test('without the handlers, or when the look turns them off, group chat rows stay plain', () => {
  assert.equal(HISTORY_ROOM_ACTIONS.length, 2);
  assert.deepEqual(historyRoomActions({}), []);
  assert.deepEqual(historyRoomActions({ openRoomAgents() {}, openRoomSettings() {}, canRoomActions: () => false }), []);
  const { container } = mount({ canRoomActions: () => false });
  assert.equal(container.querySelector('.history-room-more'), null);
  assert.equal(container.querySelector('.history-room-wrap'), null);
  assert.equal(container.querySelectorAll('.history-room').length, 3);
});
