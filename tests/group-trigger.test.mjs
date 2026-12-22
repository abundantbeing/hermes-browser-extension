import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { GROUP_TRIGGER_MAX_FACES, applyGroupTrigger, groupTriggerFor, groupTriggerSignature, groupTriggerText } from '../extension/lib/group-trigger.mjs';

const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};
const nameOf = (name) => name[0].toUpperCase() + name.slice(1);
const room = { id: 'room-a', displayName: 'Launch crew', members: ['atlas', { name: 'scout' }, 'quill', 'muse'] };

function button() {
  const dom = new JSDOM('<button id="trigger"><span class="agent-menu-avatar"></span></button>');
  return dom.window.document.getElementById('trigger');
}

test('a group chat names its group and its agents for the top-left button', () => {
  const group = groupTriggerFor(room, nameOf);
  assert.deepEqual(group, { id: 'room-a', name: 'Launch crew', members: ['atlas', 'scout', 'quill', 'muse'], memberNames: ['Atlas', 'Scout', 'Quill', 'Muse'] });
  assert.equal(groupTriggerFor(null), null);
  assert.equal(groupTriggerFor({ displayName: 'No id' }), null);
  assert.equal(groupTriggerFor({ id: 'room-b', members: [] }).name, 'room-b');
});

test('the button says the group name and that it opens Chats and groups', () => {
  const text = groupTriggerText(groupTriggerFor(room, nameOf), t);
  assert.equal(text.label, 'Group chat Launch crew: open chats and groups');
  assert.equal(text.hint, 'Chats and groups · Atlas, Scout, Quill, Muse');
});

test('the button shows up to three stacked faces and the group name, and drops them outside a group chat', () => {
  const node = button();
  const painted = [];
  applyGroupTrigger(node, groupTriggerFor(room, nameOf), { renderFace: (face, member, name) => painted.push([member, name]) });
  assert.equal(node.dataset.trigger, 'group');
  const slot = node.querySelector('.agent-menu-group');
  assert.equal(slot.getAttribute('aria-hidden'), 'true');
  assert.equal(GROUP_TRIGGER_MAX_FACES, 3);
  assert.deepEqual([...slot.querySelectorAll('.agent-menu-group-face')].map((face) => face.dataset.profile), ['atlas', 'scout', 'quill']);
  assert.deepEqual(painted, [['atlas', 'Atlas'], ['scout', 'Scout'], ['quill', 'Quill']]);
  assert.equal(slot.querySelector('.agent-menu-group-name').textContent, 'Launch crew');
  applyGroupTrigger(node, groupTriggerFor({ ...room, displayName: 'Renamed' }, nameOf));
  assert.equal(node.querySelectorAll('.agent-menu-group').length, 1);
  assert.equal(node.querySelector('.agent-menu-group-name').textContent, 'Renamed');
  applyGroupTrigger(node, null);
  assert.equal(node.querySelector('.agent-menu-group'), null);
  assert.equal(node.dataset.trigger, undefined);
  assert.ok(node.querySelector('.agent-menu-avatar'), 'the agent avatar stays for when the group chat is left');
});

test('the signature changes with the group, its name and its agents', () => {
  const group = groupTriggerFor(room, nameOf);
  assert.equal(groupTriggerSignature(null), '');
  assert.notEqual(groupTriggerSignature(group), groupTriggerSignature(groupTriggerFor({ ...room, displayName: 'Other' }, nameOf)));
  assert.notEqual(groupTriggerSignature(group), groupTriggerSignature(groupTriggerFor({ ...room, members: ['atlas'] }, nameOf)));
});
