import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { agentMenuGroups, agentRowsFromRoster, shouldFetchRemoteRoster } from '../extension/lib/agent-menu.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

const home = { id: 'default', name: 'Home', connection: { gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'k1' } };
const studio = { id: 'studio', name: 'Studio VPS', connection: { gatewayUrl: 'https://studio.example:8642', apiKey: 'k2' } };
const laptop = { id: 'laptop', name: 'Laptop', connection: { gatewayUrl: 'http://laptop.lan:9119', apiKey: '' } };

function menuHarness({ connections = [home, studio, laptop], roster = [], remote = new Map() } = {}) {
  const menu = html.slice(html.indexOf('<section id="agentMenu"'), html.indexOf('<div id="roomMemberPopover"'));
  const dom = new JSDOM(`<!doctype html><body><button id="agentMenuButton" aria-expanded="false"></button><button id="elsewhere">x</button>${menu}</body>`);
  const { document } = dom.window;
  const $ = (selector) => document.querySelector(selector);
  const els = {
    agentMenuButton: $('#agentMenuButton'),
    agentMenu: $('#agentMenu'),
    agentMenuSearch: $('#agentMenuSearch'),
    agentMenuList: $('#agentMenuList'),
    agentMenuChoice: $('#agentMenuChoice'),
    agentMenuChoiceFace: $('#agentMenuChoiceFace'),
    agentMenuChoiceName: $('#agentMenuChoiceName'),
    agentMenuChoiceGateway: $('#agentMenuChoiceGateway'),
    agentMenuFoot: $('#agentMenuFoot'),
  };
  const context = vm.createContext({
    document,
    els,
    settings: { savedConnections: connections, activeSavedConnectionId: 'default', activeProfile: 'default' },
    botModeRoster: roster,
    botModeRosterNote: '',
    rosterHasNamesOnlyRows: () => false,
    agentMenuRemoteRosters: remote,
    agentMenuGroups,
    t: (key) => key,
    appendBotModeAvatar: () => {},
    createCompactLoader: (doc, { label = '' } = {}) => { const node = doc.createElement('div'); node.className = 'compact-loading'; node.setAttribute('aria-label', label); return node; },
    remoteAvatarImageOf: () => '',
    hydrateBotModeRemoteAvatar: async () => {},
    hydrateElsewhereFace: async () => {},
    petGateway: () => 'http://127.0.0.1:8642',
    normalizeGatewayUrl: (value) => value,
    updateSavedConnection: async () => true,
    closeFloatingPanels: () => {},
    loadAgentMenuRemoteRosters: async () => {},
    setTimeout,
    clearTimeout,
    String,
    Boolean,
  });
  const names = ['agentMenuConnections', 'agentMenuActiveConnectionId', 'agentMenuStateText', 'agentMenuGateway', 'agentMenuFace', 'renderAgentMenu', 'buildAgentMenuRow',
    'scheduleAgentMenuRender', 'showAgentMenuChoice', 'agentMenuRowFor', 'hideAgentMenuChoice', 'openAgentMenu', 'closeAgentMenu', 'handleAgentMenuKeydown'];
  vm.runInContext(`let agentMenuSelection = null;\nlet agentMenuSearchTimer = 0;\nconst AGENT_MENU_MORE_ICON = '';\n${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')}, selection: () => agentMenuSelection };`, context);
  return { document, els, api: context.api, window: dom.window };
}

test('agent rows are plain buttons inside labelled groups, not list items', () => {
  const { els, api, document } = menuHarness({ roster: [{ profileName: 'default', displayName: 'Hermes' }, { profileName: 'scout', displayName: 'Scout' }] });
  api.renderAgentMenu();
  assert.equal(els.agentMenuList.getAttribute('role'), null, 'the list wrapper claims no list role');
  const groups = [...els.agentMenuList.querySelectorAll('.agent-menu-group')];
  assert.ok(groups.length >= 1);
  for (const group of groups) {
    assert.equal(group.getAttribute('role'), 'group');
    const label = document.getElementById(group.getAttribute('aria-labelledby'));
    assert.ok(label && group.contains(label), 'each group is named by its own connection label');
  }
  const rows = [...els.agentMenuList.querySelectorAll('.agent-menu-row')];
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.tagName, 'BUTTON');
    assert.equal(row.getAttribute('role'), null, 'the row keeps its native button role');
  }
});

test('a search that matches nothing says so instead of claiming there are no agents', () => {
  const { els, api } = menuHarness({ connections: [home], roster: [{ profileName: 'default', displayName: 'Hermes' }] });
  els.agentMenuSearch.value = 'nobody';
  api.renderAgentMenu();
  const notes = [...els.agentMenuList.querySelectorAll('.agent-menu-note')].map((note) => note.textContent);
  assert.deepEqual(notes, ['agent_menu.no_matches']);
});

test('a search keeps connections whose agents are not read yet, with their Switch button', () => {
  const { els, api } = menuHarness({ roster: [{ profileName: 'default', displayName: 'Hermes' }] });
  els.agentMenuSearch.value = 'atlas';
  api.renderAgentMenu();
  const laptopGroup = els.agentMenuList.querySelector('[data-connection-id="laptop"]');
  assert.ok(laptopGroup, 'the connection that must be switched to stays listed');
  assert.ok(laptopGroup.querySelector('.agent-menu-switch'), 'its Switch connection button stays');
  assert.equal(laptopGroup.querySelector('.agent-menu-note').textContent, 'agent_menu.switch_to_see');
});

test('typing in the search waits for a pause before the list is rebuilt', async () => {
  const { els, api } = menuHarness({ roster: [{ profileName: 'default', displayName: 'Hermes' }] });
  els.agentMenu.hidden = false;
  api.renderAgentMenu();
  const first = els.agentMenuList.firstElementChild;
  api.scheduleAgentMenuRender(20);
  api.scheduleAgentMenuRender(20);
  assert.equal(els.agentMenuList.firstElementChild, first, 'nothing is rebuilt while typing');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.notEqual(els.agentMenuList.firstElementChild, first, 'the list is rebuilt once typing pauses');
  assert.match(functionSource('bindAgentMenuAndPanelStyle'), /agentMenuSearch\?\.addEventListener\('input', \(\) => scheduleAgentMenuRender\(\)\)/);
});

function pressEscape(window, target) {
  const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function openChoice(harness) {
  const { els, api, document } = harness;
  api.openAgentMenu();
  els.agentMenu.addEventListener('keydown', api.handleAgentMenuKeydown);
  const row = els.agentMenuList.querySelector('.agent-menu-row[data-profile="scout"]');
  row.focus();
  row.click();
  assert.equal(document.activeElement.dataset.agentOpen, 'bot', 'the choice step takes focus');
  return row;
}

test('Escape on the Bot chat or Regular session step returns focus to the agent that was picked', () => {
  const harness = menuHarness({ roster: [{ profileName: 'default', displayName: 'Hermes' }, { profileName: 'scout', displayName: 'Scout' }] });
  const row = openChoice(harness);
  const event = pressEscape(harness.window, harness.document.activeElement);
  assert.equal(event.defaultPrevented, true);
  assert.equal(harness.els.agentMenuChoice.hidden, true);
  assert.equal(harness.document.activeElement, row, 'focus is back on the agent row, not on a hidden button');
  const second = pressEscape(harness.window, harness.document.activeElement);
  assert.equal(second.defaultPrevented, true);
  assert.equal(harness.els.agentMenu.hidden, true);
  assert.equal(harness.document.activeElement, harness.els.agentMenuButton);
});

test('the close button and a click outside put focus back on the wing, never on the page body', () => {
  const harness = menuHarness({ roster: [{ profileName: 'scout', displayName: 'Scout' }] });
  openChoice(harness);
  harness.api.closeAgentMenu({ restoreFocus: true });
  assert.equal(harness.document.activeElement, harness.els.agentMenuButton);

  openChoice(harness);
  harness.document.activeElement.blur();
  harness.api.closeAgentMenu();
  assert.equal(harness.document.activeElement, harness.els.agentMenuButton, 'an outside click that left focus nowhere returns it to the wing');

  harness.api.openAgentMenu();
  harness.document.getElementById('elsewhere').focus();
  harness.api.closeAgentMenu();
  assert.equal(harness.document.activeElement.id, 'elsewhere', 'focus the user moved elsewhere stays there');

  const bind = functionSource('bindAgentMenuAndPanelStyle');
  assert.match(bind, /agentMenuCloseButton\?\.addEventListener\('click', \(\) => closeAgentMenu\(\{ restoreFocus: true \}\)\)/);
  assert.match(bind, /agentMenuBackButton\?\.addEventListener\('click', \(\) => hideAgentMenuChoice\(\{ restoreFocus: true \}\)\)/);
});

function pickHarness({ switched }) {
  const removed = [];
  const statuses = [];
  const stored = [];
  const context = vm.createContext({
    agentMenuSelection: { connectionId: 'studio', gateway: 'Studio VPS', active: false, agent: { profileName: 'atlas', displayName: 'Atlas' } },
    AGENT_PICK_STORAGE_KEY: 'pick',
    globalThis: { sessionStorage: { setItem: (key, value) => stored.push([key, value]), removeItem: (key) => removed.push(key) } },
    agentPickRecord: (value) => value,
    closeAgentMenu: () => {},
    hydrateElsewhereFace: async () => {},
    petGateway: () => 'http://127.0.0.1:8642',
    normalizeGatewayUrl: (value) => value,
    updateSavedConnection: async () => switched,
    setStatus: (...args) => statuses.push(args),
    t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
    JSON,
    String,
  });
  vm.runInContext(`${functionSource('writeAgentPick')}\n${functionSource('openPickedAgent')}\nthis.openPickedAgent = openPickedAgent;`, context);
  return { removed, statuses, stored, run: (mode) => context.openPickedAgent(mode) };
}

test('a failed connection switch drops the waiting pick and tells the user', async () => {
  const failed = pickHarness({ switched: false });
  await failed.run('bot');
  assert.equal(failed.stored.length, 1, 'the pick was stored before the switch');
  assert.deepEqual(failed.removed, ['pick'], 'the pick does not wait to reopen after a reload');
  assert.equal(failed.statuses.length, 1);
  assert.equal(failed.statuses[0][1], 'agent_menu.switch_failed');
  assert.match(failed.statuses[0][2], /Atlas/);

  const ok = pickHarness({ switched: true });
  await ok.run('bot');
  assert.deepEqual(ok.removed, [], 'a switch that went through keeps the pick for the reloaded panel');
  assert.deepEqual(ok.statuses, []);
});

function rosterHarness({ fail = false } = {}) {
  let fetches = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const rosters = new Map();
  const context = vm.createContext({
    agentMenuRemoteRosters: rosters,
    agentMenuActiveConnectionId: () => 'default',
    agentMenuConnections: () => [home, studio],
    canReadRemoteRoster: (entry) => Boolean(entry.connection.apiKey),
    shouldFetchRemoteRoster,
    normalizeGatewayUrl: (url) => url,
    fetchRosterFromGatewayApi: async () => {
      fetches += 1;
      await gate;
      if (fail) throw new Error('unreachable');
      return [{ profileName: 'atlas', displayName: 'Atlas' }];
    },
    splitBotRosterRows: (payload) => ({ agents: payload }),
    agentRowsFromRoster,
    els: { agentMenu: { hidden: true } },
    renderAgentMenu: () => {},
    Promise,
    Date,
  });
  vm.runInContext(`${functionSource('loadAgentMenuRemoteRosters')}\nthis.load = loadAgentMenuRemoteRosters;`, context);
  return { rosters, load: () => context.load(), release, fetches: () => fetches };
}

test('a roster read already under way is not started again', async () => {
  const harness = rosterHarness();
  const first = harness.load();
  const second = harness.load();
  assert.equal(harness.fetches(), 1, 'the second open waits on the read that is already running');
  harness.release();
  await Promise.all([first, second]);
  assert.equal(harness.rosters.get('studio').state, 'ready');
});

test('an unreachable connection is not asked again on every open', async () => {
  const harness = rosterHarness({ fail: true });
  harness.release();
  await harness.load();
  assert.equal(harness.rosters.get('studio').state, 'error');
  await harness.load();
  assert.equal(harness.fetches(), 1, 'the failed read is not repeated straight away');
});

test('roster reads wait for the one under way, back off after a failure and keep a good read for a minute', () => {
  const now = 1_000_000;
  assert.equal(shouldFetchRemoteRoster(undefined, now), true);
  assert.equal(shouldFetchRemoteRoster({ state: 'loading', at: now - 1_000 }, now), false);
  assert.equal(shouldFetchRemoteRoster({ state: 'loading', at: now - 31_000 }, now), true, 'a read that never answered is tried again');
  assert.equal(shouldFetchRemoteRoster({ state: 'error', at: now - 5_000 }, now), false);
  assert.equal(shouldFetchRemoteRoster({ state: 'error', at: now - 16_000 }, now), true);
  assert.equal(shouldFetchRemoteRoster({ state: 'ready', at: now - 30_000 }, now), false);
  assert.equal(shouldFetchRemoteRoster({ state: 'empty', at: now - 30_000 }, now), false);
  assert.equal(shouldFetchRemoteRoster({ state: 'ready', at: now - 61_000 }, now), true);
});

test('a search keeps connections still loading, unreachable or not yet switched to', () => {
  const groups = agentMenuGroups({
    connections: [home, studio, laptop],
    activeConnectionId: 'default',
    activeRoster: [{ profileName: 'default', displayName: 'Hermes' }],
    remoteRosters: new Map([['studio', { state: 'error', agents: [], at: 0 }]]),
    query: 'atlas',
  });
  assert.deepEqual(groups.map((group) => [group.id, group.state]), [['studio', 'error'], ['laptop', 'switch']]);
});

function triggerHarness() {
  const dom = new JSDOM('<span id="face"></span>');
  let paints = 0;
  const overrides = {};
  const pets = new Map();
  const context = vm.createContext({
    els: { agentMenuAvatar: dom.window.document.getElementById('face') },
    settings: { activeProfile: 'atlas' },
    botModeRoster: [{ profileName: 'atlas', displayName: 'Atlas', avatar: null }],
    isBotModeEngaged: () => false,
    botProfileDisplayName: (row) => row.displayName,
    botProfileOverrideFor: (name) => overrides[name] || null,
    pets: { savedFor: (gateway, name) => pets.get(name) || null },
    petGateway: () => 'http://127.0.0.1:8642',
    remoteAvatarImageOf: (avatar) => avatar?.image || '',
    appendBotModeAvatar: () => { paints += 1; },
    hydrateBotModeRemoteAvatar: async () => {},
    renderAgentMenuGroupTrigger: () => {},
    JSON,
    String,
  });
  vm.runInContext(`let agentMenuTriggerSignature = '';\n${functionSource('agentAvatarSignature')}\n${functionSource('agentFaceNow')}\n${functionSource('renderAgentMenuTrigger')}\nthis.render = renderAgentMenuTrigger;`, context);
  return { render: () => context.render(), paints: () => paints, overrides, pets, roster: context.botModeRoster };
}

test('the agent face on the wing repaints when its picture changes, and only then', () => {
  const harness = triggerHarness();
  harness.render();
  harness.render();
  assert.equal(harness.paints(), 1, 'an unchanged face is not redrawn');
  harness.overrides.atlas = { icon: 'data:image/png;base64,AAAA' };
  harness.render();
  assert.equal(harness.paints(), 2, 'a new avatar override repaints the face');
  harness.pets.set('atlas', { icon: 'pet.png' });
  harness.render();
  assert.equal(harness.paints(), 3, 'a new pet repaints the face');
  harness.roster[0].avatar = { image: 'remote.png' };
  harness.render();
  assert.equal(harness.paints(), 4, 'a remote avatar that arrives later repaints the face');
});

test('the composer send button opens the connect pop-up while unpaired, as the hidden Ask Hermes button did', () => {
  const bind = functionSource('bindConnectDialog');
  assert.match(bind, /els\.inlineSendButton\?\.addEventListener\('click', \(event\) => \{\s*if \(isConnected\(\) \|\| isRemoteWsMode\(\)\) return;\s*event\.preventDefault\(\);\s*openConnectDialog\(\);\s*\}, \{ capture: true \}\);/);
  const busy = functionSource('updateComposerBusyState');
  assert.match(busy, /if \(!startupBlocking && !foreignSource && !isConnected\(\) && !isRemoteWsMode\(\) && els\.inlineSendButton && !document\.body\.classList\.contains\('startup-active'\)\) \{\s*els\.inlineSendButton\.disabled = false;/);
  const form = html.slice(html.indexOf('<form id="composer"'), html.indexOf('</form>', html.indexOf('<form id="composer"')));
  assert.ok(form.indexOf('id="inlineSendButton"') < form.indexOf('id="sendButton"'), 'the visible send button is the form default button');
  assert.match(form, /<button id="inlineSendButton" class="composer-icon composer-send" type="submit"/);
});

test('every new agent menu and Chat only string is translated in every language', async () => {
  const keys = ['agent_menu.no_matches', 'agent_menu.not_found', 'agent_menu.not_found_detail', 'agent_menu.switch_failed',
    'agent_menu.switch_failed_detail', 'agent_menu.open_failed', 'attach_tools.chat_only_hint', 'attach_tools.chat_only_on'];
  const english = (await import('../extension/lib/locales/en.mjs')).default;
  for (const file of readdirSync(new URL('../extension/lib/locales/', import.meta.url))) {
    const catalog = (await import(`../extension/lib/locales/${file}`)).default;
    for (const key of keys) {
      assert.equal(typeof catalog[key], 'string', `${file} has ${key}`);
      if (file !== 'en.mjs') assert.notEqual(catalog[key], english[key], `${file} translates ${key}`);
      if (key.endsWith('_detail')) assert.match(catalog[key], /\{name\}/, `${file} ${key} keeps the name`);
    }
  }
  assert.doesNotMatch(js, /'Agent not found'|is not on this Hermes connection|'Could not open that agent'/);
});
