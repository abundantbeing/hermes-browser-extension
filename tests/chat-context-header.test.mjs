import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { chatContextFor, renderChatContextHeader } from '../extension/lib/chat-context-header.mjs';

const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};

function container() {
  const dom = new JSDOM('<!doctype html><div id="header" hidden></div>');
  return dom.window.document.getElementById('header');
}

test('a group chat shows the room name, up to four member faces and the agent count', () => {
  const node = container();
  const calls = [];
  const context = chatContextFor({ room: { id: 'room-a', displayName: 'Launch crew', members: ['atlas', 'scout', 'quill', 'muse', 'ledger'] } });
  const button = renderChatContextHeader(node, context, {
    t,
    memberName: (name) => name[0].toUpperCase() + name.slice(1),
    renderFace: (face, name) => { face.dataset.face = name; },
    onRoom: () => calls.push('room'),
  });
  assert.equal(node.hidden, false);
  assert.equal(node.dataset.kind, 'room');
  assert.equal(button.querySelector('.chat-context-name').textContent, 'Launch crew');
  assert.equal(button.querySelector('.chat-context-meta').textContent, '5 agents');
  assert.deepEqual([...button.querySelectorAll('.chat-context-face')].map((face) => face.dataset.face), ['atlas', 'scout', 'quill', 'muse']);
  assert.equal(button.querySelector('.chat-context-more').textContent, '+1');
  assert.equal(button.getAttribute('aria-label'), 'Agents in Launch crew');
  button.click();
  assert.deepEqual(calls, ['room']);
});

test('a project chat shows the project, and only while that session is open', () => {
  const node = container();
  const calls = [];
  const projectChat = { sessionId: 's-1', name: 'Website', path: '/home/example/website' };
  const button = renderChatContextHeader(node, chatContextFor({ projectChat, sessionId: 's-1' }), { t, onProject: () => calls.push('project') });
  assert.equal(node.dataset.kind, 'project');
  assert.equal(button.querySelector('.chat-context-eyebrow').textContent, 'Project');
  assert.equal(button.querySelector('.chat-context-name').textContent, 'Website');
  assert.match(button.title, /Open the project Website\n\/home\/example\/website/);
  button.click();
  assert.deepEqual(calls, ['project']);
  assert.equal(chatContextFor({ projectChat, sessionId: 's-2' }), null);
  renderChatContextHeader(node, chatContextFor({ projectChat, sessionId: 's-2' }), { t });
  assert.equal(node.hidden, true);
  assert.equal(node.childElementCount, 0);
});

test('a room wins over a remembered project', () => {
  const context = chatContextFor({ room: { id: 'r', displayName: 'Room', members: ['atlas', 'scout'] }, projectChat: { sessionId: 's-1', name: 'Website' }, sessionId: 's-1' });
  assert.equal(context.kind, 'room');
});

test('the side panel remembers the project when a chat opens from Projects or starts in a project folder', () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const fromDrawer = source.slice(source.indexOf('function openProjectSessionFromDrawer(row)'), source.indexOf('async function createSessionInProjectFolder'));
  assert.match(fromDrawer, /rememberProjectChat\(row\.id, project\?\.name/);
  const created = source.slice(source.indexOf('async function createSessionInProjectFolder'), source.indexOf('function syncSessionMenuChrome()'));
  assert.match(created, /rememberProjectChat\(created\?\.id \|\| settings\.sessionId, projectName, cwd\)/);
  assert.match(source, /function updateSessionLabel\(\) \{\n {2}promptController\.refresh\(\);\n {2}renderGatewayQueue\(\);\n {2}renderChatContextHeaderNow\(\);/);
});
