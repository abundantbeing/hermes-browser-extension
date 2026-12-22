import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { createHistorySheet } from '../extension/lib/history-sheet.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const NOW = new Date(2026, 11, 21, 15, 0).getTime();
const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};

function mount({ remove = async () => ({ ok: true }) } = {}) {
  const dom = new JSDOM('<!doctype html><body><button id="outside">x</button><section id="sheet"></section></body>', { pretendToBeVisual: true });
  const { document } = dom.window;
  const container = document.getElementById('sheet');
  const calls = [];
  const data = {
    agentName: 'Hermes',
    connectionName: 'Home',
    currentSessionId: 's-plan',
    sessions: [
      { id: 's-plan', title: 'Plan the launch', lastActive: NOW - 60_000 },
      { id: 's-trip', title: 'Weekend trip', lastActive: NOW - 120_000, unread: true },
      { id: 's-books', title: 'Reconcile invoices', lastActive: NOW - 900_000_000, pinned: true },
    ],
    archived: [{ id: 's-old', title: 'Old notes', lastActive: NOW - 999_000_000, archived: true }],
    archivedPartial: true,
  };
  const sheet = createHistorySheet({
    container,
    t,
    getLocale: () => 'en-US',
    now: () => NOW,
    renameSession: async () => true,
    copySessionId: () => {},
    moveSession: () => {},
    canMoveSession: () => true,
    openSessionInTab: (session) => calls.push(['tab', session.id]),
    openSessionInWindow: (session) => calls.push(['window', session.id]),
    changeSession: (session, change) => calls.push(['change', session.id, change]),
    exportSession: (session) => calls.push(['export', session.id]),
    deleteSession: (session) => { calls.push(['delete', session.id]); return remove(session, data, sheet); },
  });
  sheet.render(data);
  const key = (target, name, init = {}) => {
    const event = new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const more = (id) => [...container.querySelectorAll('.history-row-more')].find((button) => button.dataset.sessionId === id);
  const pick = (id, action) => { more(id).click(); container.querySelector(`[data-history-action="${action}"]`).click(); };
  return { dom, document, container, sheet, calls, data, key, more, pick };
}

const labels = (container) => [...container.querySelectorAll('.history-row-menu > *')].map((node) => (node.getAttribute('role') === 'separator' ? '-' : node.textContent));

test('the options come in four groups, with Delete last and marked as the dangerous one', () => {
  const { container, more } = mount();
  more('s-plan').click();
  assert.deepEqual(labels(container), ['Open in new tab', 'New window', '-', 'Rename…', 'Pin', 'Mark as unread', 'Copy session ID', 'Move to a project', '-', 'Export', '-', 'Archive', 'Delete']);
  assert.deepEqual([...container.querySelectorAll('.history-menu-item.is-danger')].map((item) => item.dataset.historyAction), ['delete']);
  for (const item of container.querySelectorAll('.history-menu-item')) assert.ok(item.querySelector('svg[data-icon]'), `${item.textContent} has its icon`);
  more('s-trip').click();
  assert.ok(labels(container).includes('Mark as read'));
  assert.equal(container.querySelector('[data-history-action="unread"] svg').dataset.icon, 'mail-open');
  more('s-books').click();
  assert.ok(labels(container).includes('Unpin'));
});

test('pinned sessions stand on top under their own heading, and an unread one says so', () => {
  const { container } = mount();
  const list = container.querySelector('.history-list');
  assert.equal(list.firstElementChild.textContent, 'Pinned');
  assert.equal(list.firstElementChild.querySelector('svg').dataset.icon, 'pin');
  assert.deepEqual([...list.querySelectorAll('.history-row')].map((row) => row.dataset.sessionId), ['s-books', 's-plan', 's-trip']);
  assert.deepEqual([...list.querySelectorAll('.history-row.is-unread')].map((row) => [row.dataset.sessionId, row.querySelector('.history-unread').textContent]), [['s-trip', 'Unread']]);
});

test('each option reaches the panel for its own row and leaves focus on that row', () => {
  const { container, calls, pick, more, document } = mount();
  pick('s-plan', 'open-tab');
  pick('s-plan', 'open-window');
  pick('s-plan', 'export');
  pick('s-plan', 'pin');
  assert.equal(document.activeElement, more('s-plan'));
  pick('s-trip', 'unread');
  pick('s-trip', 'archive');
  assert.deepEqual(calls, [
    ['tab', 's-plan'], ['window', 's-plan'], ['export', 's-plan'], ['change', 's-plan', { pinned: true }],
    ['change', 's-trip', { unread: false }], ['change', 's-trip', { archived: true }],
  ]);
  assert.equal(container.querySelector('.history-row-menu'), null);
});

test('archived sessions wait behind one row at the end of the list, with a way back', () => {
  const { container, sheet, calls, pick, more, document } = mount();
  const open = container.querySelector('.history-archived-open');
  assert.equal(container.querySelector('.history-list').lastElementChild, open);
  assert.deepEqual([open.querySelector('.history-archived-label').textContent, open.querySelector('.history-archived-count').textContent], ['Archived', '1']);
  open.click();
  assert.deepEqual([...container.querySelectorAll('.history-row')].map((row) => row.dataset.sessionId), ['s-old']);
  assert.match(container.querySelector('.history-archived-note').textContent, /archived from this browser/);
  assert.equal(document.activeElement, container.querySelector('.history-archived-back'));
  assert.equal(container.querySelector('[data-history-tab="sessions"] .history-tab-count').textContent, '3');
  more('s-old').click();
  assert.deepEqual(labels(container), ['Open in new tab', 'New window', '-', 'Rename…', 'Copy session ID', '-', 'Export', '-', 'Unarchive', 'Delete']);
  more('s-old').click();
  pick('s-old', 'archive');
  assert.deepEqual(calls.at(-1), ['change', 's-old', { archived: false }]);
  container.querySelector('.history-archived-back').click();
  assert.equal(container.querySelectorAll('.history-row').length, 3);
  sheet.setQuery('old');
  assert.ok(container.querySelector('.history-archived-open'), 'search still points to an archived match');
  sheet.setQuery('trip');
  assert.equal(container.querySelector('.history-archived-open'), null);
});

test('Delete asks inside the panel first: Cancel has focus, Escape only closes the question', () => {
  const { container, calls, pick, more, key, document } = mount();
  let escapes = 0;
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') escapes += 1; });
  pick('s-trip', 'delete');
  const card = container.querySelector('[role="alertdialog"]');
  assert.equal(document.getElementById(card.getAttribute('aria-labelledby')).textContent, 'Delete this session?');
  assert.match(document.getElementById(card.getAttribute('aria-describedby')).textContent, /Weekend trip.*can't be undone/);
  const [cancel, accept] = card.querySelectorAll('button');
  assert.equal(document.activeElement, cancel);
  assert.ok(container.querySelector('.history-list').closest('[inert]'));
  key(cancel, 'Tab', { shiftKey: true });
  assert.equal(document.activeElement, accept);
  key(accept, 'Tab');
  assert.equal(document.activeElement, cancel);
  key(cancel, 'Escape');
  assert.equal(escapes, 0);
  assert.equal(container.querySelector('.history-confirm'), null);
  assert.equal(document.querySelector('[inert]'), null);
  assert.equal(document.activeElement, more('s-trip'));
  assert.deepEqual(calls, []);
});

test('a confirmed delete runs once, and a refusal stays in the question with its reason', async () => {
  let answer = { ok: false, message: 'Hermes is still working in this session.' };
  const { container, calls, pick, document, more } = mount({
    remove: async (session, data, sheet) => {
      if (answer.ok) sheet.render({ ...data, sessions: data.sessions.filter((item) => item.id !== session.id) });
      return answer;
    },
  });
  pick('s-plan', 'delete');
  const accept = container.querySelector('.history-confirm-delete');
  accept.click();
  accept.click();
  assert.equal(accept.textContent, 'Deleting…');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['delete', 's-plan']]);
  assert.equal(container.querySelector('.history-confirm-error').textContent, 'Hermes is still working in this session.');
  assert.equal(accept.textContent, 'Delete');
  answer = { ok: true };
  accept.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(container.querySelector('.history-confirm'), null);
  assert.equal(more('s-plan'), undefined);
  assert.equal(document.activeElement, more('s-trip'), 'focus moves on to the next row');
});

test('a message shows in the sheet, and a fresh opening starts clean', () => {
  const { container, sheet, pick } = mount();
  sheet.notice('Hermes did not save that.', { kind: 'warn', duration: 0 });
  const notice = container.querySelector('.history-notice');
  assert.deepEqual([notice.hidden, notice.textContent, notice.getAttribute('role'), notice.dataset.kind], [false, 'Hermes did not save that.', 'status', 'warn']);
  container.querySelector('.history-archived-open').click();
  container.querySelector('.history-archived-back').click();
  pick('s-plan', 'delete');
  sheet.reset();
  assert.equal(notice.hidden, true);
  assert.equal(container.querySelector('.history-confirm'), null);
});

test('the new pieces throw no shadow in either look and round only the new look', () => {
  const css = read('extension/lib/session-options.css');
  assert.match(read('extension/sidepanel.html'), /href="lib\/session-options\.css"/);
  for (const [, value] of css.matchAll(/(?:box-shadow|text-shadow|(?<!backdrop-)filter):\s*([^;]+);/g)) assert.equal(value, 'none');
  for (const [, value] of css.matchAll(/border-radius:\s*([^;]+);/g)) assert.match(value, /^var\(--look-radius(?:-sm)?\)$|^50%$/);
  assert.match(css, /html\[data-panel-style="new"\] \.history-unread::before \{ border-radius: 50%; \}/);
  assert.match(css, /\.history-row-menu \{[^}]*max-height: calc\(100% - 16px\);[^}]*overflow-y: auto;/);
});

test('after a pin re-renders the list, focus is back on that row', () => {
  const { sheet, data, pick, more, document } = mount();
  pick('s-plan', 'pin');
  data.sessions = data.sessions.map((session) => (session.id === 's-plan' ? { ...session, pinned: true } : session));
  sheet.render(data);
  assert.equal(document.activeElement, more('s-plan'));
});

test('after an archive re-renders the list, focus moves to the next row', () => {
  const { sheet, data, pick, more, document } = mount();
  pick('s-plan', 'archive');
  data.archived = [...data.archived, { ...data.sessions.find((session) => session.id === 's-plan'), archived: true }];
  data.sessions = data.sessions.filter((session) => session.id !== 's-plan');
  sheet.render(data);
  assert.equal(document.activeElement, more('s-trip'));
});

test('a re-render while focus is on a row keeps it there', () => {
  const { sheet, data, more, document } = mount();
  more('s-trip').focus();
  sheet.render(data);
  assert.equal(document.activeElement, more('s-trip'));
});

test('Tab out of a row menu closes it and hands focus back to its row first', () => {
  const { container, key, more, document } = mount();
  more('s-plan').click();
  const item = container.querySelector('[data-history-action="pin"]');
  item.focus();
  key(item, 'Tab');
  assert.equal(container.querySelector('.history-row-menu'), null);
  assert.equal(document.activeElement, more('s-plan'));
});
