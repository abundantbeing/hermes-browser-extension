import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { buildRoomAgentMenu, placeRoomAgentMenu, roomAgentModelState, roomMemberModelText } from '../extension/lib/room-agent-menu.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const t = (key, vars = {}) => `${key}${vars.name ? `:${vars.name}` : ''}`;
const scout = { name: 'scout', title: 'Scout' };

function menuFor(state, handlers = {}) {
  const { document } = parseHTML('<html><body></body></html>');
  const menu = buildRoomAgentMenu(document, {
    member: scout,
    state,
    t,
    modelLabel: (id) => `label(${id})`,
    renderAvatar: (slot, who) => { slot.dataset.who = who.name; },
    ...handlers,
  });
  document.body.append(menu);
  return { document, menu };
}

test('a room Hermes hosts runs every agent on its profile model, so there is no model change in the menu', () => {
  const state = roomAgentModelState({ runtime: { hosted: true }, binding: { model: 'stub-alt' }, profileModel: 'stub-large' });
  assert.deepEqual(state, { model: 'stub-large', scope: 'profile', canReset: false, enabled: false, reason: 'hosted' });
  const { menu } = menuFor(state);
  assert.equal(menu.querySelector('[data-room-agent-action="model"]'), null);
  assert.equal(menu.querySelector('.room-agent-note'), null);
  assert.equal(menu.querySelector('.room-agent-model').textContent, 'label(stub-large) · ui.room.profile.default');
  assert.equal(menu.querySelector('[data-room-agent-action="reset"]'), null);
  assert.deepEqual([...menu.querySelectorAll('.room-agent-item')].map((item) => item.dataset.roomAgentAction), ['mention']);
});

test('a room that cannot change models right now keeps the greyed control with its reason', () => {
  const state = roomAgentModelState({ runtime: null, profileModel: 'stub-large' });
  let asked = 0;
  const { menu } = menuFor(state, { onChangeModel: () => { asked += 1; } });
  const change = menu.querySelector('[data-room-agent-action="model"]');
  assert.equal(change.disabled, true);
  const note = menu.querySelector('.room-agent-note');
  assert.equal(note.textContent, 'ui.room.agent.model.offline');
  assert.equal(change.getAttribute('aria-describedby'), note.id);
  change.dispatchEvent(new menu.ownerDocument.defaultView.Event('click'));
  assert.equal(asked, 0);
});

test('the agent list names each agent\'s model instead of Unknown', () => {
  const label = (id) => `label(${id})`;
  assert.equal(roomMemberModelText({ state: 'ok', model: 'stub-alt', provider: 'custom' }, { modelLabel: label, t }), 'label(stub-alt) · custom');
  assert.equal(roomMemberModelText({ state: 'no-session' }, { profileModel: 'stub-large', modelLabel: label, t }), 'label(stub-large)');
  assert.equal(roomMemberModelText({ state: 'unknown' }, { profileModel: 'stub-large', modelLabel: label, t }), 'label(stub-large)');
  assert.equal(roomMemberModelText({ state: 'unknown' }, { replyModel: 'stub-reply', profileModel: 'stub-large', modelLabel: label, t }), 'label(stub-reply)');
  assert.equal(roomMemberModelText({ state: 'unknown' }, { boundModel: 'stub-bound', replyModel: 'stub-reply', modelLabel: label, t }), 'label(stub-bound)');
  assert.equal(roomMemberModelText({ state: 'no-session' }, { modelLabel: label, t }), 'ui.room.profile.default');
  assert.equal(roomMemberModelText(null, { modelLabel: label, t }), 'ui.room.unknown');
});

test('a room the panel drives offers this chat\'s model, a way back to the profile model, and a mention', () => {
  const state = roomAgentModelState({ runtime: { hosted: false }, binding: { model: 'stub-alt', provider: 'custom' }, profileModel: 'stub-large' });
  assert.deepEqual(state, { model: 'stub-alt', scope: 'chat', canReset: true, enabled: true, reason: '' });
  const calls = [];
  const { menu } = menuFor(state, {
    onChangeModel: (who) => calls.push(['model', who.name]),
    onReset: (who) => calls.push(['reset', who.name]),
    onMention: (who) => calls.push(['mention', who.name]),
  });
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.getAttribute('aria-label'), 'ui.room.agent.options:Scout');
  assert.equal(menu.querySelector('.room-agent-avatar').dataset.who, 'scout');
  assert.equal(menu.querySelector('.room-agent-name').textContent, 'Scout');
  assert.equal(menu.querySelector('.room-agent-model').textContent, 'label(stub-alt) · ui.room.agent.chat.model');
  assert.equal(menu.querySelector('.room-agent-model').dataset.scope, 'chat');
  assert.equal(menu.querySelector('.room-agent-note'), null);
  const actions = [...menu.querySelectorAll('.room-agent-item')].map((item) => item.dataset.roomAgentAction);
  assert.deepEqual(actions, ['model', 'reset', 'mention']);
  for (const item of menu.querySelectorAll('.room-agent-item')) {
    assert.equal(item.getAttribute('role'), 'menuitem');
    assert.ok(item.querySelector('svg[data-icon]'), 'each item carries a pixel icon');
    item.dispatchEvent(new menu.ownerDocument.defaultView.Event('click'));
  }
  assert.deepEqual(calls, [['model', 'scout'], ['reset', 'scout'], ['mention', 'scout']]);
  assert.equal(menu.querySelector('[data-room-agent-action="mention"]').textContent, 'ui.room.agent.mention:Scout');
});

test('with no room runtime, or while the agent replies, the model control waits and says why', () => {
  assert.deepEqual(roomAgentModelState({ runtime: null, profileModel: 'stub-large' }),
    { model: 'stub-large', scope: 'profile', canReset: false, enabled: false, reason: 'offline' });
  assert.deepEqual(roomAgentModelState({ runtime: {}, binding: { model: 'stub-alt' }, busy: true }),
    { model: 'stub-alt', scope: 'chat', canReset: false, enabled: false, reason: 'busy' });
  const { menu } = menuFor(roomAgentModelState({ runtime: null }));
  assert.equal(menu.querySelector('.room-agent-note').textContent, 'ui.room.agent.model.offline');
  assert.equal(menu.querySelector('.room-agent-model').textContent, 'ui.room.profile.default');
});

test('the menu opens under the avatar and stays inside the panel', () => {
  const style = {};
  const menu = { offsetWidth: 240, offsetHeight: 150, style, dataset: {} };
  assert.deepEqual(placeRoomAgentMenu(menu, { left: 12, top: 100, bottom: 120 }, { innerWidth: 420, innerHeight: 860 }), { top: 126, left: 12, below: true });
  assert.deepEqual(placeRoomAgentMenu(menu, { left: 400, top: 800, bottom: 820 }, { innerWidth: 420, innerHeight: 860 }), { top: 644, left: 172, below: false });
  assert.equal(menu.dataset.side, 'above');
  assert.equal(style.top, '644px');
});

test('room reply avatars open the agent menu and every new string is translated', () => {
  const source = read('extension/sidepanel.js');
  const body = source.slice(source.indexOf('function applyRoomMessageIdentity'), source.indexOf('function clearActiveGroupLiveMessage'));
  assert.match(body, /document\.createElement\('button'\)/);
  assert.match(body, /setPixelIconLabel\(avatar, t\('ui\.room\.agent\.options'/);
  assert.match(body, /toggleRoomAgentMenu\(member, avatar\)/);
  assert.match(source, /onChangeModel: \(who\) => \{\s*closeRoomAgentMenu\(\);\s*openRoomMemberModelMenu\(roomId, who\);/);
  assert.match(source, /labelFor: \(owner\) => groupRuntimeMembers\(\)\.find/);
  assert.match(read('extension/sidepanel.html'), /<link rel="stylesheet" href="lib\/room-agents\.css" \/>/);
  const keys = ['ui.room.agent.options', 'ui.room.agent.change.model', 'ui.room.agent.mention', 'ui.room.agent.chat.model', 'ui.room.agent.model.hosted', 'ui.room.agent.model.offline'];
  const english = read('extension/lib/locales/en.mjs');
  for (const locale of ['ar', 'da', 'de', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt-BR', 'ru', 'th', 'tr', 'uk', 'vi', 'zh-CN', 'zh-TW']) {
    const text = read(`extension/lib/locales/${locale}.mjs`);
    for (const key of keys) {
      const own = text.match(new RegExp(`"${key.replace(/\./g, '\\.')}": "([^"]+)"`))?.[1];
      const base = english.match(new RegExp(`"${key.replace(/\./g, '\\.')}": "([^"]+)"`))?.[1];
      assert.ok(own, `${locale} has ${key}`);
      assert.notEqual(own, base, `${locale} translates ${key}`);
    }
  }
});

test('room avatars are bare buttons, and mentions keep their agent colour in the user bubble', () => {
  const css = read('extension/lib/room-agents.css');
  const button = css.match(/\.message-role \.room-avatar-button \{[^}]*\}/)?.[0] || '';
  assert.match(button, /border-radius: 0;/);
  assert.match(button, /background: transparent;/);
  assert.match(button, /border: 0;/);
  assert.match(css, /\.room-agent-avatar \{[^}]*border-radius: 0;/);
  const panel = read('extension/sidepanel.css');
  const userMention = panel.match(/\n\.message\.user \.room-mention \{[^}]*\}/)?.[0] || '';
  assert.match(userMention, /var\(--_mention\)/, 'a mention in the user bubble keeps its agent colour');
  assert.doesNotMatch(userMention, /color: inherit/);
});

test('the room\'s agent list drops Change where Hermes hosts the room and keeps it where the change works', () => {
  const source = read('extension/sidepanel.js');
  const row = source.slice(source.indexOf('function roomMemberRow'), source.indexOf('function renderRoomPopover'));
  assert.match(row, /if \(activeGroupRuntime\?\.hosted !== true\) \{\s*change = document\.createElement\('button'\);/);
  assert.doesNotMatch(row, /change\.disabled = true/);
  const render = source.slice(source.indexOf('function renderRoomPopover'), source.indexOf('function openRoomPopover'));
  assert.match(render, /note\.textContent = t\('ui\.room\.agent\.model\.hosted'\);\s*list\.after\(note\);/);
  assert.match(render, /roomOnlyNote\.hidden = activeGroupRuntime\?\.hosted === true/, 'the "this room only" promise is hidden where it cannot hold');
  assert.match(render, /roomMemberModelText\(read, \{[^}]*profileModel: roomAgentProfileModel\(member\.name\)/s);
  assert.doesNotMatch(render, /read\?\.state === 'no-session' \? 'ui\.room\.profile\.default' : 'ui\.room\.unknown'/);
});
