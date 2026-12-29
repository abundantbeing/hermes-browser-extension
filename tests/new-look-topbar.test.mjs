import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { AGENT_PRESENCE, agentPresence, paintAgentPresence } from '../extension/lib/agent-presence.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');
const STYLES = ['extension/sidepanel.css', 'extension/sidepanel-themes.css', 'extension/lib/panel-layout.css', 'extension/lib/new-look.css', 'extension/lib/new-look-bot-mode.css', 'extension/lib/new-look-topbar.css'];
const css = STYLES.map(read).join('\n');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

let panelDom = null;
function panel({ look = 'new', theme = 'nous', mode = 'dark' } = {}) {
  panelDom ||= new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link rel="stylesheet"[^>]*>/g, '').replace('</head>', `<style>${css}</style></head>`));
  const { document } = panelDom.window;
  Object.assign(document.documentElement.dataset, { panelStyle: look, hermesTheme: theme, hermesMode: mode });
  const style = (selector) => panelDom.window.getComputedStyle(document.querySelector(selector));
  const shown = (selector) => style(selector).display !== 'none';
  return { document, style, shown };
}

const RIGHT = [
  ['newSessionButton', 'plus', 'ui.new.hermes.browser.extension.session', 'ui.new.session'],
  ['historyButton', 'chat-bubbles', 'history.open', 'history.open'],
  ['openFullViewButton', 'globe', 'webapp.open_title', 'ui.hermes.web'],
  ['settingsButton', 'settings-cog', 'ui.settings', 'ui.open.settings'],
];

test('the new look top bar is the agent face alone on the left and four plain icons on the right', () => {
  const { document, style, shown } = panel();
  const bar = document.querySelector('.topbar');
  const visible = [...bar.children].filter((node) => node.matches('button') && !node.hidden && style(`#${node.id}`).display !== 'none').map((node) => node.id);
  assert.deepEqual(visible, ['agentMenuButton', ...RIGHT.map(([id]) => id)]);
  assert.equal(shown('#sessionMenuButton'), false, 'no session name dropdown');
  assert.equal(document.getElementById('botModeButton'), null, 'no Bot Mode button');
  assert.equal(style('#agentMenuButton').getPropertyValue('margin-inline-end'), 'auto', 'the face pushes the icons to the far side');
  for (const [id] of RIGHT) {
    const button = style(`#${id}`);
    assert.equal(button.borderTopWidth === '0px' || button.borderTopStyle === 'none', true, `${id} has no box`);
    assert.match(button.backgroundColor, /^(transparent|rgba\(0, 0, 0, 0\))$/, `${id} has no bubble`);
  }
  assert.equal(shown('.agent-menu-avatar'), true);
  assert.equal(shown('.brand-mini-mark'), false, 'the wing stays a Classic thing');
  const avatar = style('.agent-menu-avatar');
  assert.ok(avatar.borderTopStyle === 'none' || avatar.borderTopWidth === '0px', 'no ring around the face');
  assert.notEqual(avatar.borderRadius, '50%', 'no circle around the face');
});

test('each top bar icon is a pixel glyph with a translated name and tooltip in every language', async () => {
  const header = html.slice(html.indexOf('<header class="topbar"'), html.indexOf('</header>'));
  const keys = new Set();
  for (const [id, icon, title, label] of RIGHT) {
    const button = header.match(new RegExp(`<button id="${id}"[^>]*>[\\s\\S]*?</button>`))?.[0] || '';
    assert.match(button, new RegExp(`<svg[^>]*data-icon="${icon}"`), `${id} draws ${icon}`);
    assert.match(button, new RegExp(`data-i18n-title="${title.replace(/\./g, '\\.')}"`), `${id} has a tooltip`);
    assert.match(button, new RegExp(`data-i18n-aria-label="${label.replace(/\./g, '\\.')}"`), `${id} has a name`);
    keys.add(title).add(label);
  }
  for (const file of readdirSync(new URL('../extension/lib/locales/', import.meta.url))) {
    const catalog = (await import(`../extension/lib/locales/${file}`)).default;
    for (const key of [...keys, 'history.tab_bots', 'history.row_options', 'agent_menu.new_agent', 'agent_menu.manage_connections', 'agent_menu.edit_profile', 'agent_menu.edit_profile_for', 'agent_menu.refresh']) {
      assert.equal(typeof catalog[key], 'string', `${file} has ${key}`);
      assert.ok(catalog[key].trim(), `${file} ${key} is not empty`);
    }
    if (file !== 'en.mjs') {
      const english = (await import('../extension/lib/locales/en.mjs')).default;
      assert.notEqual(catalog['history.tab_bots'], english['history.tab_bots'], `${file} translates Bot chats`);
      assert.notEqual(catalog['history.row_options'], english['history.row_options'], `${file} translates the row options label`);
      assert.match(catalog['history.row_options'], /\{title\}/, `${file} keeps the title placeholder`);
    }
  }
});

test('the bar sits on the page background with only a hairline under it, on every theme and mode', () => {
  const themes = [...new Set([...read('extension/sidepanel-themes.css').matchAll(/data-hermes-theme="([a-z-]+)"/g)].map((match) => match[1]))];
  assert.ok(themes.length >= 10);
  for (const theme of themes) {
    for (const mode of ['dark', 'light']) {
      const bar = panel({ theme, mode }).style('.topbar');
      assert.match(bar.backgroundColor, /^(transparent|rgba\(0, 0, 0, 0\))$/, `${theme} ${mode}: no darker band`);
      assert.equal(`${bar.borderBottomWidth} ${bar.borderBottomStyle}`, '1px solid', `${theme} ${mode}: a hairline`);
      assert.equal(bar.getPropertyValue('border-bottom-color'), 'rgba(var(--hermes-fg-rgb), 0.1)', `${theme} ${mode}: a faint one`);
    }
  }
  const classic = panel({ look: 'classic', theme: 'anti-nous', mode: 'dark' }).style('.topbar');
  assert.equal(classic.backgroundColor, 'rgb(138, 26, 45)', 'Classic keeps its own band');
});

test('Classic keeps its wing and session name, drops the Bot Mode button, and takes none of the new look additions', () => {
  const { document, shown } = panel({ look: 'classic' });
  assert.equal(shown('.brand-mini-mark'), true);
  assert.equal(shown('#sessionMenuButton'), true);
  assert.equal(document.getElementById('botModeButton'), null);
  for (const selector of ['#agentPresenceDot', '.agent-menu-avatar']) {
    assert.equal(shown(selector), false, `${selector} stays out of Classic`);
  }
  assert.equal(shown('#historyButton'), true, 'Classic reaches Chats and groups too');
  assert.equal(shown('#agentMenuFoot'), true, 'Classic keeps New agent and Manage connections in the wing menu');
});

test('the face carries a small square online dot: green only when Hermes answers', () => {
  assert.deepEqual(AGENT_PRESENCE, ['online', 'offline', 'unknown']);
  assert.equal(agentPresence({ state: 'connected', connected: true }), 'online');
  assert.equal(agentPresence({ state: 'degraded', connected: true }), 'online');
  assert.equal(agentPresence({ state: 'unreachable', connected: false }), 'offline');
  assert.equal(agentPresence({ state: 'connecting', connected: false }), 'unknown');
  assert.equal(agentPresence({ state: 'unconfigured', connected: false }), 'unknown');
  assert.equal(agentPresence(), 'unknown');
  const { document, style } = panel();
  const dot = document.getElementById('agentPresenceDot');
  assert.equal(dot.getAttribute('aria-hidden'), 'true');
  assert.equal(dot.closest('#agentMenuButton')?.id, 'agentMenuButton');
  const colors = {};
  for (const state of [{ connected: true }, { state: 'unreachable' }, { state: 'connecting' }]) {
    const presence = paintAgentPresence(dot, state);
    assert.equal(dot.dataset.presence, presence);
    colors[presence] = style('#agentPresenceDot').backgroundColor;
  }
  assert.equal(colors.online, 'rgb(58, 208, 107)');
  assert.notEqual(colors.offline, colors.online);
  assert.equal(colors.offline, 'rgb(139, 144, 153)', 'a neutral grey that does not take the theme tint');
  assert.equal(colors.unknown, colors.offline, 'offline and unknown share the neutral grey');
  assert.notEqual(style('#agentPresenceDot').borderRadius, '50%', 'a square pixel, not a round badge');
  assert.equal(`${style('#agentPresenceDot').width} ${style('#agentPresenceDot').height}`, '8px 8px');
  assert.equal(paintAgentPresence(null, { connected: true }), 'online');
});

test('every connection change repaints the dot', () => {
  const body = functionSource('updateConnectionPrompt');
  assert.match(body, /^function updateConnectionPrompt\(\) \{\n {2}const state = currentConnectionState\(\);\n {2}paintAgentPresence\(els\.agentPresenceDot, state\);/);
  assert.match(js, /agentPresenceDot: \$\('#agentPresenceDot'\)/);
});

function agentMenuHarness() {
  const menu = html.slice(html.indexOf('<section id="agentMenu"'), html.indexOf('<div id="roomMemberPopover"'));
  const dom = new JSDOM(`<!doctype html><body><button id="agentMenuButton" aria-expanded="false"></button>${menu}</body>`);
  const { document } = dom.window;
  const $ = (selector) => document.querySelector(selector);
  const calls = { sheets: [], settings: [], switches: [], statuses: [] };
  const storage = new Map();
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
    agentMenuNewAgentButton: $('#agentMenuNewAgentButton'),
    agentMenuConnectionsButton: $('#agentMenuConnectionsButton'),
  };
  const context = vm.createContext({
    document,
    els,
    appendBotModeAvatar: () => {},
    remoteAvatarImageOf: () => '',
    hydrateBotModeRemoteAvatar: () => {},
    hydrateElsewhereFace: async () => {},
    petGateway: () => 'http://127.0.0.1:8642',
    normalizeGatewayUrl: (value) => value,
    agentMenuActiveConnectionId: () => 'default',
    agentMenuConnections: () => [],
    openBotProfileSheet: (options) => { calls.sheets.push(options); return true; },
    openSettingsDialog: (options) => { calls.settings.push(options); },
    agentPickRecord: ({ connectionId, profileName, mode }) => ({ connectionId, profileName, mode, at: 1 }),
    AGENT_PICK_STORAGE_KEY: 'hermesBrowserAgentPick',
    updateSavedConnection: async (action, payload) => { calls.switches.push([action, payload]); return true; },
    setStatus: (...args) => calls.statuses.push(args),
    t: (key, vars) => (vars ? `${key}:${vars.name}` : key),
    sessionStorage: { setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    clearTimeout,
    String,
    JSON,
  });
  const names = ['agentMenuGateway', 'agentMenuFace', 'showAgentMenuChoice', 'agentMenuRowFor', 'hideAgentMenuChoice', 'closeAgentMenu', 'newAgentFromAgentMenu', 'manageConnectionsFromAgentMenu', 'writeAgentPick', 'editProfileFromAgentMenu', 'buildAgentMenuRow'];
  const icon = js.match(/const AGENT_MENU_MORE_ICON = .*;/)[0];
  vm.runInContext(`let agentMenuSelection = null;\nlet agentMenuSearchTimer = 0;\n${icon}\n${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')} };`, context);
  return { document, els, api: context.api, calls, storage };
}

const scout = { profileName: 'scout', displayName: 'Scout', row: {} };
const home = { id: 'default', label: 'Home', active: true };
const studio = { id: 'studio', label: 'Studio VPS', active: false };

test('the agent menu ends with New agent and Manage connections, in both looks', () => {
  const { els, api, calls, document } = agentMenuHarness();
  assert.equal(els.agentMenuFoot.hidden, false);
  assert.match(els.agentMenuNewAgentButton.innerHTML, /data-icon="plus"[\s\S]*data-i18n="agent_menu\.new_agent"/);
  assert.match(els.agentMenuConnectionsButton.innerHTML, /data-icon="plug"[\s\S]*data-i18n="agent_menu\.manage_connections"/);
  assert.equal(document.getElementById('agentMenuNewBotButton'), null, 'the old New Bot entry is gone');
  assert.equal(document.getElementById('agentMenuEditButton'), null, 'the old Edit Profile entry is gone');
  api.showAgentMenuChoice({ connectionId: 'default', gateway: 'Home', active: true, agent: scout });
  assert.equal(els.agentMenuFoot.hidden, true, 'the foot steps aside while one agent is picked');
  api.hideAgentMenuChoice();
  assert.equal(els.agentMenuFoot.hidden, false);
  els.agentMenu.hidden = false;
  api.newAgentFromAgentMenu();
  assert.equal(JSON.stringify(calls.sheets), JSON.stringify([{ mode: 'create' }]));
  assert.equal(els.agentMenu.hidden, true);
  assert.equal(document.activeElement, els.agentMenuButton);
  els.agentMenu.hidden = false;
  api.manageConnectionsFromAgentMenu();
  assert.equal(JSON.stringify(calls.settings), JSON.stringify([{ pane: 'connections' }]));
  assert.equal(els.agentMenu.hidden, true);
  for (const look of ['new', 'classic']) {
    assert.equal(panel({ look }).shown('#agentMenuFoot'), true, `${look} shows the foot`);
  }
});

test('every agent row carries a labelled 3-dots button that opens Edit profile for that agent', async () => {
  const { api, calls } = agentMenuHarness();
  const wrap = api.buildAgentMenuRow(home, scout, 'scout');
  assert.equal(wrap.className, 'agent-menu-row-wrap');
  const [row, more] = wrap.children;
  assert.equal(row.className, 'agent-menu-row is-current');
  assert.equal(row.querySelector('.agent-menu-row-name').textContent, 'Scout');
  assert.ok(more.classList.contains('agent-menu-row-more'));
  assert.equal(more.tagName, 'BUTTON', 'a real button, so Tab reaches it');
  assert.equal(more.getAttribute('aria-label'), 'agent_menu.edit_profile_for:Scout');
  assert.equal(more.dataset.tip, 'agent_menu.edit_profile');
  assert.match(more.innerHTML, /data-icon="more"/);
  assert.ok(!row.contains(more), 'the dots are not nested inside the row button');
  more.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(JSON.stringify(calls.sheets), JSON.stringify([{ mode: 'edit', profileName: 'scout' }]));
});

test('the 3 dots on an agent from another connection switch to it, then open Edit profile there', async () => {
  const { api, calls, storage } = agentMenuHarness();
  const [, more] = api.buildAgentMenuRow(studio, scout).children;
  more.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.sheets.length, 0, 'nothing opens against the wrong Hermes');
  assert.equal(JSON.stringify(calls.switches), JSON.stringify([['select', { id: 'studio' }]]));
  assert.equal(JSON.parse(storage.get('hermesBrowserAgentPick')).mode, 'edit');
  const consume = functionSource('consumePendingAgentPick');
  assert.match(consume, /else if \(pick\.mode === 'edit'\) openBotProfileSheet\(\{ mode: 'edit', profileName: pick\.profileName \}\);/);
});

test('the 3 dots show on hover, on keyboard focus and always on touch screens', () => {
  const layout = read('extension/lib/panel-layout.css');
  assert.match(layout, /\.agent-menu-row-more \{[^}]*opacity: 0;/);
  assert.match(layout, /\.agent-menu-row-wrap:is\(:hover, :focus-within\) \.agent-menu-row-more \{ opacity: 1; \}/);
  assert.match(layout, /@media \(pointer: coarse\) \{\s*\.agent-menu-row-more \{ opacity: 1; \}/);
  assert.match(layout, /\.agent-menu-row-more:focus-visible \{ box-shadow: inset 0 0 0 2px var\(--hermes-accent\); \}/);
  assert.match(layout, /\.agent-menu-row:focus-visible \{ background: [^}]*; color: var\(--hermes-fg\); \}/, 'a hovered row keeps readable ink on light themes');
});

test('agent names sit centred beside their faces: the face art fills its box instead of overflowing it', () => {
  const layout = read('extension/lib/panel-layout.css');
  assert.match(layout, /\.agent-menu-face > \* \{ display: block; width: 100%; height: 100%; max-width: 100%; max-height: 100%; object-fit: contain; \}/);
  const { document, style } = panel();
  const list = document.getElementById('agentMenuList');
  list.innerHTML = '<div class="agent-menu-row-wrap"><button class="agent-menu-row" type="button"><span class="agent-menu-face"><svg width="40" height="40"></svg></span><span class="agent-menu-row-name">Scout</span></button></div>';
  assert.equal(style('.agent-menu-row-wrap').alignItems, 'center');
  assert.equal(style('.agent-menu-row').alignItems, 'center');
  assert.equal(style('.agent-menu-face > svg').width, '100%');
  assert.equal(style('.agent-menu-face > svg').height, '100%');
});

test('the agent menu wires New agent, Manage connections and refresh', () => {
  const bind = functionSource('bindAgentMenuAndPanelStyle');
  assert.match(bind, /els\.agentMenuNewAgentButton\?\.addEventListener\('click', \(\) => newAgentFromAgentMenu\(\)\);/);
  assert.match(bind, /els\.agentMenuConnectionsButton\?\.addEventListener\('click', \(\) => manageConnectionsFromAgentMenu\(\)\);/);
  assert.match(bind, /els\.agentMenuRefreshButton\?\.addEventListener\('click', \(\) => \{ void refreshAgentMenu\(\); \}\);/);
});

test('with no Bot Mode button, everything it offered is still a click or two away', () => {
  const { shown, document } = panel({ look: 'new' });
  assert.equal(document.getElementById('botModeButton'), null);
  assert.equal(document.getElementById('botModePanel'), null);
  assert.equal(shown('#agentMenuButton'), true, 'the face opens the agent roster across every connection');
  assert.ok(document.getElementById('agentMenuFoot').contains(document.getElementById('agentMenuNewAgentButton')), 'New agent sits under the roster');
  assert.ok(document.querySelector('#agentMenuChoice [data-agent-open="bot"]'), 'Open bot chat is the Bot chat choice');
  assert.equal(shown('#historyButton'), true, 'Chats and groups holds Bot chats and Group chats, with New group chat');
  const wiring = functionSource('getHistorySheet');
  assert.match(wiring, /newGroup: \(\) => openNewGroupModal\(\{ fromHistorySheet: true \}\),/);
  assert.match(wiring, /openBotChat: \(botChat\) => \{ void openBotChatFromHistory\(botChat\); \}/);
});

test('the new top bar pads by reading direction, so right-to-left keeps the wider inset at the start', () => {
  const css = read('extension/lib/new-look-topbar.css');
  assert.doesNotMatch(css, /padding: \d+px \d+px \d+px \d+px;/);
  assert.match(css, /padding-inline: 12px 8px;/);
  assert.match(css, /padding-inline: 4px 8px;/);
});
