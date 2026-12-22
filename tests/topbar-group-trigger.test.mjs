import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import en from '../extension/lib/locales/en.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';
import { createModalLayer } from '../extension/lib/modal-layer.mjs';
import { applyGroupTrigger, groupTriggerFor, groupTriggerSignature, groupTriggerText } from '../extension/lib/group-trigger.mjs';
import { loadPanelDom, setLook } from '../scripts/check-layout-guards.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const js = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');
const t = (key, params = {}) => {
  assert.ok(Object.hasOwn(en, key), `missing English string ${key}`);
  return formatMessage(en[key], params, 'en');
};

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function constSource(name) {
  const start = js.indexOf(`const ${name} = `);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf(']);\n', start) + 4);
}

const plain = (value) => JSON.parse(JSON.stringify(value));
const room = { id: 'room-a', displayName: 'Launch crew', members: ['atlas', 'scout', 'quill', 'muse'] };

function harness({ style = 'new' } = {}) {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''), { pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const tabs = [];
  const els = {
    agentMenuButton: document.getElementById('agentMenuButton'),
    agentMenuHint: document.getElementById('agentMenuHint'),
    agentMenu: document.getElementById('agentMenu'),
    historySheet: document.getElementById('historySheet'),
    historyButton: document.getElementById('historyButton'),
  };
  els.historySheet.innerHTML = '<input id="historySearchProbe" />';
  const context = vm.createContext({
    syncComposerModelButton: () => {},
    document,
    els,
    createModalLayer,
    applyGroupTrigger,
    groupTriggerFor,
    groupTriggerSignature,
    groupTriggerText,
    t,
    getLocale: () => 'en',
    botModeRoster: [],
    agentAvatarSignature: (name) => name,
    historyMemberName: (name) => name[0].toUpperCase() + name.slice(1),
    renderHistoryFace: (face, member) => { face.dataset.face = member; },
    closeAgentMenu: () => { els.agentMenu.hidden = true; },
    getHistorySheet: () => ({ setTab(tab) { tabs.push(tab); }, render() {}, focusSearch() { document.getElementById('historySearchProbe').focus(); } }),
    historySheetData: () => ({}),
    closeFloatingPanels: () => {},
    loadProfiles: async () => {},
    loadSessions: async () => {},
    renderHistorySheetIfOpen: () => {},
    getSessionOptions: () => ({ refresh: async () => {} }),
  });
  const names = ['topbarGroup', 'renderAgentMenuGroupTrigger', 'toggleHistoryFromGroupTrigger', 'historySheetModal', 'openHistorySheet', 'closeHistorySheet'];
  vm.runInContext(`let currentPanelStyle = ${JSON.stringify(style)};
let activeGroupProjection = null;
let historySheetLayer = null;
let historySheetOpener = null;
${constSource('AGENT_MENU_TRIGGER_I18N')}
${names.map(functionSource).join('\n')}
this.api = { ${names.join(', ')}, enter(row) { activeGroupProjection = row; }, leave() { activeGroupProjection = null; }, setStyle(next) { currentPanelStyle = next; } };`, context);
  return { window, document, els, api: context.api, tabs };
}

test('in a group chat the new look top-left button shows the group and its agents, with no presence dot', () => {
  const { els, api } = harness();
  api.enter(room);
  api.renderAgentMenuGroupTrigger();
  const button = els.agentMenuButton;
  assert.equal(button.dataset.trigger, 'group');
  assert.deepEqual([...button.querySelectorAll('.agent-menu-group-face')].map((face) => face.dataset.face), ['atlas', 'scout', 'quill']);
  assert.equal(button.querySelector('.agent-menu-group-name').textContent, 'Launch crew');
  assert.equal(button.getAttribute('aria-label'), 'Group chat Launch crew: open chats and groups');
  assert.equal(button.getAttribute('aria-controls'), 'historySheet');
  assert.equal(button.hasAttribute('data-i18n-aria-label'), false, 'a language switch cannot put the agent label back while in the group chat');
  assert.equal(els.agentMenuHint.textContent, 'Chats and groups · Atlas, Scout, Quill, Muse');
  assert.equal(els.agentMenuHint.hasAttribute('data-i18n'), false);
  const css = read('extension/lib/new-look-topbar.css');
  assert.match(css, /\.agent-menu-button\[data-trigger="group"\] :is\(\.agent-menu-avatar, \.agent-presence-dot\) \{ display: none; \}/);
});

test('clicking it opens Chats and groups on Group chats, and closing goes back to it', () => {
  const { document, els, api, tabs, window } = harness();
  api.enter(room);
  api.renderAgentMenuGroupTrigger();
  api.toggleHistoryFromGroupTrigger();
  assert.equal(els.historySheet.hidden, false);
  assert.deepEqual(tabs, ['groups']);
  assert.equal(els.agentMenuButton.getAttribute('aria-expanded'), 'true');
  assert.equal(els.agentMenuButton.closest('[inert]'), null, 'the button stays reachable to close the sheet again');
  document.getElementById('historySearchProbe').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(els.historySheet.hidden, true);
  assert.equal(els.agentMenuButton.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, els.agentMenuButton);
  api.toggleHistoryFromGroupTrigger();
  api.toggleHistoryFromGroupTrigger();
  assert.equal(els.historySheet.hidden, true, 'a second click closes it');
  assert.equal(document.activeElement, els.agentMenuButton);
});

test('leaving the group chat puts the agent button back as it was', () => {
  const { els, api } = harness();
  api.enter(room);
  api.renderAgentMenuGroupTrigger();
  api.leave();
  api.renderAgentMenuGroupTrigger();
  const button = els.agentMenuButton;
  assert.equal(button.dataset.trigger, undefined);
  assert.equal(button.querySelector('.agent-menu-group'), null);
  assert.ok(button.querySelector('#agentMenuAvatar'));
  assert.equal(button.getAttribute('aria-label'), 'Choose an agent');
  assert.equal(button.getAttribute('data-i18n-aria-label'), 'agent_menu.trigger');
  assert.equal(button.getAttribute('aria-controls'), 'agentMenu');
  assert.equal(els.agentMenuHint.textContent, 'Pick an agent from any of your Hermes connections');
  assert.equal(els.agentMenuHint.getAttribute('data-i18n'), 'agent_menu.hint');
  api.enter({ ...room, id: 'room-b', displayName: 'Bookkeeping', members: ['quill', 'atlas'] });
  api.renderAgentMenuGroupTrigger();
  assert.equal(button.querySelector('.agent-menu-group-name').textContent, 'Bookkeeping');
  assert.deepEqual([...button.querySelectorAll('.agent-menu-group-face')].map((face) => face.dataset.face), ['quill', 'atlas']);
});

test('Classic keeps the wing button in a group chat', () => {
  const { els, api } = harness({ style: 'classic' });
  api.enter(room);
  api.renderAgentMenuGroupTrigger();
  assert.equal(els.agentMenuButton.dataset.trigger, undefined);
  assert.equal(els.agentMenuButton.getAttribute('aria-label'), 'Choose an agent');
  api.setStyle('new');
  api.renderAgentMenuGroupTrigger();
  assert.equal(els.agentMenuButton.dataset.trigger, 'group');
});

test('the side panel routes the group button to Chats and groups and adds no group header under the bar', () => {
  const bind = functionSource('bindAgentMenuAndPanelStyle');
  assert.match(bind, /if \(els\.agentMenuButton\.dataset\.trigger === 'group'\) \{\n {6}toggleHistoryFromGroupTrigger\(\);\n {6}return;\n {4}\}\n {4}flapAgentMenuWing\(\);/);
  const header = functionSource('renderChatContextHeaderNow');
  assert.match(header, /^function renderChatContextHeaderNow\(\) \{\n {2}renderAgentMenuGroupTrigger\(\);/);
  assert.doesNotMatch(header, /room:/);
  assert.match(functionSource('renderAgentMenuTrigger'), /^function renderAgentMenuTrigger\(\) \{\n {2}renderAgentMenuGroupTrigger\(\);/);
  assert.match(js, /\n {2}agentMenuHint: \$\('#agentMenuHint'\),\n/, 'the hint the trigger rewrites is wired into els');
});

function roomHarness() {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''), { pretendToBeVisual: true });
  const { document } = dom.window;
  const calls = [];
  const context = vm.createContext({
    syncComposerModelButton: () => {},
    document,
    els: { agentMenuButton: document.getElementById('agentMenuButton'), activeProfileIndicator: document.getElementById('activeProfileIndicator') },
    closeHistorySheet: () => calls.push('close-sheet'),
    openRoomPopover: () => calls.push('agents'),
    openGroupSettingsModal: (row) => calls.push(['settings', row.id, row.live === true]),
  });
  vm.runInContext(`let activeGroupProjection = null;
${['roomPopoverReturnTarget', 'openRoomAgentsFromHistory', 'openRoomSettingsFromHistory'].map(functionSource).join('\n')}
this.api = { roomPopoverReturnTarget, openRoomAgentsFromHistory, openRoomSettingsFromHistory, enter(row) { activeGroupProjection = row; } };
this.openBotGroupChat = async (row) => { this.calls.push(['open', row.id]); if (row.id !== 'room-locked') activeGroupProjection = row; };`, Object.assign(context, { calls }));
  return { document, calls, api: context.api, els: context.els };
}

test('Agents in this group chat from Chats and groups opens the list, opening that group chat first if needed', async () => {
  const { calls, api } = roomHarness();
  api.enter({ id: 'room-a', live: true });
  await api.openRoomAgentsFromHistory({ id: 'room-a' });
  assert.deepEqual(calls, ['close-sheet', 'agents']);
  calls.length = 0;
  await api.openRoomAgentsFromHistory({ id: 'room-b' });
  assert.deepEqual(plain(calls), ['close-sheet', ['open', 'room-b'], 'agents']);
  calls.length = 0;
  await api.openRoomAgentsFromHistory({ id: 'room-locked' });
  assert.deepEqual(plain(calls), ['close-sheet', ['open', 'room-locked']], 'no list when the group chat did not open');
});

test('Group settings from Chats and groups edits the open group chat itself, or the row picked', () => {
  const { calls, api } = roomHarness();
  api.enter({ id: 'room-a', live: true });
  api.openRoomSettingsFromHistory({ id: 'room-a' });
  api.openRoomSettingsFromHistory({ id: 'room-b' });
  assert.deepEqual(calls, ['close-sheet', ['settings', 'room-a', true], 'close-sheet', ['settings', 'room-b', false]]);
});

test('closing the agent list goes back to the top-left button when the composer roster is hidden', () => {
  const { api, els } = roomHarness();
  els.activeProfileIndicator.hidden = true;
  assert.equal(api.roomPopoverReturnTarget(), els.agentMenuButton);
});

test('the group styles of the top left button leave the connection groups in the agent menu as a list, in both looks', () => {
  const { window } = loadPanelDom('extension/sidepanel.html');
  const { document } = window;
  const section = document.createElement('section');
  section.className = 'agent-menu-group';
  document.querySelector('#agentMenuList').append(section);
  for (const look of ['new', 'classic']) {
    setLook(window, look);
    assert.equal(window.getComputedStyle(section).display, 'block', `${look} look`);
  }
  window.close();
});
