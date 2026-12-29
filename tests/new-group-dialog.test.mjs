import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import { GROUP_MAX, createNewGroupDialog, newGroupAgents, newGroupRoomName } from '../extension/lib/new-group-dialog.mjs';

const used = new Set();
const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  used.add(key);
  return formatMessage(en[key], params, 'en');
};

const AGENTS = [
  { profileName: 'atlas', name: 'Atlas' },
  { profileName: 'scout', name: 'Scout' },
  { profileName: 'ledger', name: 'Ledger' },
  { profileName: 'muse', name: 'Muse' },
  { profileName: 'quill', name: 'Quill' },
  { profileName: 'hermes', name: 'Hermes' },
  { profileName: 'echo', name: 'Echo' },
];

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(options = {}) {
  const dom = new JSDOM('<!doctype html><body><main id="app"><button id="opener" type="button">New group chat</button><p id="other">Chat</p></main><section id="dialog" class="group-dialog" hidden></section></body>', { pretendToBeVisual: true });
  const { document } = dom.window;
  const root = document.getElementById('dialog');
  const calls = [];
  const dialog = createNewGroupDialog({
    root,
    t,
    renderFace: (node, profile) => { node.dataset.face = profile; },
    renderCrest: (node, members, image) => { node.dataset.members = members.join(','); node.dataset.image = image || ''; },
    readImage: async (file) => `data:image/png;base64,${file.name}`,
    generateImage: async () => { throw new Error('no images here'); },
    onCreate: async (draft) => { calls.push(['create', draft]); return { id: 'room-1' }; },
    onClose: (result) => calls.push(['close', result]),
    ...options,
  });
  const opener = document.getElementById('opener');
  opener.focus();
  dialog.open({ agents: AGENTS, focusAfter: opener });
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const pick = (...names) => names.forEach((name) => $(`.group-dialog-agent[data-profile="${name}"]`).click());
  return { dom, document, root, dialog, calls, opener, $, $$, pick };
}

test('New group chat opens as a pop-up over the panel with a name field, the agents and a disabled Create', () => {
  const { document, root, $, $$ } = mount();
  assert.equal(root.hidden, false);
  const frame = $('.group-dialog-frame');
  assert.equal(frame.getAttribute('role'), 'dialog');
  assert.equal(frame.getAttribute('aria-modal'), 'true');
  assert.equal(document.getElementById(frame.getAttribute('aria-labelledby')).textContent, 'New group chat');
  assert.equal(document.activeElement, $('#newGroupNameInput'));
  assert.equal($('#newGroupNameInput').placeholder, 'Research crew');
  assert.equal($('label[for="newGroupNameInput"]').textContent, 'Name');
  assert.equal(document.getElementById('app').hasAttribute('inert'), true, 'the panel behind it is out of reach');
  assert.deepEqual($$('.group-dialog-agent').map((card) => card.dataset.profile), AGENTS.map((agent) => agent.profileName));
  assert.deepEqual($$('.group-dialog-agent').map((card) => card.querySelector('.group-dialog-face').dataset.face), AGENTS.map((agent) => agent.profileName));
  assert.ok($$('.group-dialog-agent').every((card) => card.getAttribute('aria-pressed') === 'false'));
  assert.equal($('.group-dialog-count').textContent, `0 / ${GROUP_MAX}`);
  assert.equal($('.group-dialog-status').textContent, 'Pick 2 to 6 agents');
  assert.equal($('.group-dialog-create').disabled, true);
  assert.equal($('.group-dialog-create').textContent, 'Create group chat');
  assert.equal($('.group-dialog-cancel').textContent, 'Cancel');
  assert.equal($('.group-dialog-search-wrap').hidden, true, 'a short roster needs no search box');
});

test('picking agents ticks them, counts them and allows Create from two up to six', () => {
  const { $, $$, pick } = mount();
  pick('scout');
  assert.equal($('.group-dialog-create').disabled, true);
  pick('ledger');
  assert.equal($('.group-dialog-create').disabled, false);
  assert.equal($('.group-dialog-status').textContent, '');
  assert.equal($('.group-dialog-count').textContent, '2 / 6');
  assert.equal($('[data-profile="scout"]').getAttribute('aria-pressed'), 'true');
  assert.ok($('[data-profile="scout"] .group-dialog-tick svg[data-icon="check"]'));
  assert.equal($('[data-profile="atlas"] .group-dialog-tick svg'), null);
  assert.equal($('.group-dialog-crest').dataset.members, 'scout,ledger');
  pick('scout');
  assert.equal($('[data-profile="scout"]').getAttribute('aria-pressed'), 'false');
  assert.equal($('.group-dialog-create').disabled, true);
  pick('scout', 'muse', 'quill', 'hermes', 'atlas');
  assert.equal($('.group-dialog-count').textContent, '6 / 6');
  assert.equal($('[data-profile="echo"]').disabled, true, 'a seventh agent cannot join');
  assert.equal($$('.group-dialog-agent:disabled').length, 1);
  pick('echo');
  assert.equal($('[data-profile="echo"]').getAttribute('aria-pressed'), 'false');
});

test('Create hands the name, the agents and the picture to the room flow, then closes', async () => {
  const { root, calls, $, pick } = mount();
  pick('scout', 'muse');
  $('#newGroupNameInput').value = '  Weekend research  ';
  $('.group-dialog-create').click();
  await tick();
  assert.deepEqual(calls, [['create', { name: 'Weekend research', members: ['scout', 'muse'], image: null }], ['close', { created: { id: 'room-1' } }]]);
  assert.equal(root.hidden, true);
  assert.equal(root.ownerDocument.getElementById('app').hasAttribute('inert'), false);
});

test('Enter in the name creates, and an empty name falls back to the agent names', async () => {
  const { calls, $, pick, document } = mount();
  pick('ledger', 'atlas');
  $('#newGroupNameInput').dispatchEvent(new document.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick();
  assert.deepEqual(calls[0], ['create', { name: 'Ledger, Atlas', members: ['ledger', 'atlas'], image: null }]);
  assert.equal(newGroupRoomName('', ['Scout', ' ', 'Muse']), 'Scout, Muse');
  assert.equal(newGroupRoomName('x'.repeat(80), []).length, 64);
});

test('Escape, Cancel, the close button and a click outside close it and focus goes back where it came from', () => {
  const closers = [
    ({ document }) => document.dispatchEvent(new document.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    ({ $ }) => $('.group-dialog-cancel').click(),
    ({ $ }) => $('.group-dialog-close').click(),
    ({ root, document }) => root.dispatchEvent(new document.defaultView.Event('pointerdown', { bubbles: true })),
  ];
  for (const closeIt of closers) {
    const mounted = mount();
    closeIt(mounted);
    assert.equal(mounted.root.hidden, true);
    assert.deepEqual(mounted.calls, [['close', { created: null }]]);
    assert.equal(mounted.document.activeElement, mounted.opener);
    assert.equal(mounted.document.getElementById('app').hasAttribute('inert'), false);
  }
  const inside = mount();
  inside.$('.group-dialog-body').dispatchEvent(new inside.document.defaultView.Event('pointerdown', { bubbles: true }));
  assert.equal(inside.root.hidden, false, 'a click inside keeps it open');
});

test('a room that cannot be made keeps the pop-up open with a plain message and the choices intact', async () => {
  const { root, $, pick } = mount({ onCreate: async () => { throw new Error('socket closed'); } });
  pick('scout', 'muse');
  $('.group-dialog-create').click();
  await tick();
  assert.equal(root.hidden, false);
  assert.equal($('.group-dialog-status').textContent, 'Could not create the group chat.');
  assert.ok($('.group-dialog-status').classList.contains('is-error'));
  assert.equal($('.group-dialog-create').disabled, false);
  assert.equal($('[data-profile="scout"]').getAttribute('aria-pressed'), 'true');
});

test('the room picture can be uploaded and removed, and a failed picture says so', async () => {
  const { dialog, $, document } = mount();
  assert.equal($('[data-group-picture="remove"]').hidden, true);
  const input = $('input[type="file"]');
  Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'crest.png' }] });
  input.dispatchEvent(new document.defaultView.Event('change'));
  await tick();
  assert.equal(dialog.image, 'data:image/png;base64,crest.png');
  assert.equal($('.group-dialog-crest').dataset.image, 'data:image/png;base64,crest.png');
  assert.equal($('[data-group-picture="remove"]').hidden, false);
  $('[data-group-picture="remove"]').click();
  assert.equal(dialog.image, null);
  $('[data-group-picture="generate"]').click();
  await tick();
  await tick();
  assert.equal($('.group-dialog-status').textContent, 'That picture did not work. Try another one.');
  assert.equal($('[data-group-picture="generate"]').disabled, false);
});

test('a long roster gets a search box that filters by name', () => {
  const many = Array.from({ length: 10 }, (_, index) => ({ profileName: `agent-${index}`, name: `Agent ${index}` }));
  const { dialog, $, $$, document } = mount();
  dialog.close();
  dialog.open({ agents: [...many, { profileName: 'atlas', name: 'Atlas' }] });
  assert.equal($('.group-dialog-search-wrap').hidden, false);
  const search = $('.group-dialog-search');
  assert.equal(search.getAttribute('aria-label'), 'Search agents');
  search.value = 'atl';
  search.dispatchEvent(new document.defaultView.Event('input'));
  assert.deepEqual($$('.group-dialog-agent').map((card) => card.dataset.profile), ['atlas']);
  search.value = 'zzz';
  search.dispatchEvent(new document.defaultView.Event('input'));
  assert.equal($('.group-dialog-empty').textContent, 'No agents match your search.');
});

test('only real agents are offered, once each', () => {
  assert.deepEqual(newGroupAgents([{ profileName: 'a', name: 'A' }, { profileName: 'a', name: 'Again' }, { profileName: 'room', type: 'group' }, { profileName: ' ' }, { profileName: 'b' }]), [{ profileName: 'a', name: 'A' }, { profileName: 'b', name: 'b' }]);
});

test('icon-only buttons carry a translated name and tooltip, and every string is in every language', async () => {
  const { $$ } = mount();
  const icons = $$('.group-dialog .pixel-icon-button, .group-dialog-frame .pixel-icon-button');
  assert.ok(icons.length >= 4);
  for (const button of icons) {
    assert.ok(button.getAttribute('aria-label'), 'named');
    assert.equal(button.dataset.tip, button.getAttribute('aria-label'), 'tooltip matches the name');
    assert.ok(button.querySelector('svg[data-icon]'), 'pixel glyph');
  }
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    for (const key of used) assert.ok(messages[key], `${locale.id} has ${key}`);
    if (locale.id !== 'en') {
      for (const key of ['group_dialog.pick_range', 'group_dialog.create', 'group_dialog.create_failed', 'group_dialog.picture_failed', 'group_dialog.name_placeholder']) {
        assert.notEqual(messages[key], en[key], `${locale.id} translates ${key}`);
      }
    }
  }
});

test('the side panel opens the pop-up over Chats and groups and hands the sheet back on Cancel', () => {
  const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="newGroupModal" class="group-dialog" hidden><\/section>/);
  assert.match(html, /<link rel="stylesheet" href="lib\/group-dialog\.css" \/>/);
  assert.match(js, /newGroup: \(\) => openNewGroupModal\(\{ fromHistorySheet: true \}\),/);
  const open = js.slice(js.indexOf('function openNewGroupModal('), js.indexOf('// ── Group Settings modal'));
  assert.match(open, /if \(fromSheet\) historySheetLayer\?\.close\(\);/);
  assert.match(open, /focusAfter: \(\) => \(fromSheet \? els\.historySheet\.querySelector\('\[data-history-new-group\]'\) : opener\)/);
  const wiring = js.slice(js.indexOf('function getNewGroupDialog('), js.indexOf('function newGroupDialogAgents('));
  assert.match(wiring, /onCreate: \(draft\) => createNewGroupChat\(draft\),/);
  assert.match(wiring, /if \(created \|\| !els\.historySheet \|\| els\.historySheet\.hidden\) return;\s*historySheetModal\(\)\.open\(\);/);
  const create = js.slice(js.indexOf('async function createNewGroupChat('), js.indexOf('async function syncLocalGroupRoom('));
  assert.ok(create.indexOf('closeHistorySheet();') < create.indexOf('await openBotGroupChat(row)'));
  assert.match(create, /botModeGroupChats = mergeGroupChatLists\(\[row\], botModeGroupChats\);/);
  assert.match(js, /if \(historySheetLayer\?\.isOpen \|\| pageCommentTrayLayer\?\.isOpen\) return;\n\s+if \(newGroupDialog\?\.isOpen\) return;/);
});
