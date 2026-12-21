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
function panel({ look = 'new', theme = 'nous', mode = 'dark', botMode = true } = {}) {
  panelDom ||= new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link rel="stylesheet"[^>]*>/g, '').replace('</head>', `<style>${css}</style></head>`));
  const { document } = panelDom.window;
  Object.assign(document.documentElement.dataset, { panelStyle: look, hermesTheme: theme, hermesMode: mode });
  document.getElementById('botModeButton').hidden = !botMode;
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
  assert.equal(shown('#botModeButton'), false, 'no Bot Mode button, even with Bot Mode on');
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
    for (const key of [...keys, 'history.tab_bots', 'history.row_options', 'bot_mode.new_agent', 'bot_mode.edit_profile']) {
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

test('Classic keeps its wing, session name and Bot Mode button, and none of the new look additions', () => {
  const { shown } = panel({ look: 'classic' });
  assert.equal(shown('.brand-mini-mark'), true);
  assert.equal(shown('#sessionMenuButton'), true);
  assert.equal(shown('#botModeButton'), true);
  for (const selector of ['#agentPresenceDot', '#historyButton', '#agentMenuNewBotButton', '#agentMenuEditButton', '.agent-menu-avatar']) {
    assert.equal(shown(selector), false, `${selector} stays out of Classic`);
  }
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
  const sheets = [];
  const els = {
    agentMenuButton: $('#agentMenuButton'),
    agentMenu: $('#agentMenu'),
    agentMenuSearch: $('#agentMenuSearch'),
    agentMenuList: $('#agentMenuList'),
    agentMenuChoice: $('#agentMenuChoice'),
    agentMenuChoiceFace: $('#agentMenuChoiceFace'),
    agentMenuChoiceName: $('#agentMenuChoiceName'),
    agentMenuChoiceGateway: $('#agentMenuChoiceGateway'),
    agentMenuNewBotButton: $('#agentMenuNewBotButton'),
    agentMenuEditButton: $('#agentMenuEditButton'),
  };
  const context = vm.createContext({
    document,
    els,
    appendBotModeAvatar: () => {},
    openBotProfileSheet: (options) => { sheets.push(options); return true; },
    clearTimeout,
    String,
  });
  const names = ['agentMenuFace', 'showAgentMenuChoice', 'agentMenuRowFor', 'hideAgentMenuChoice', 'closeAgentMenu', 'newBotFromAgentMenu', 'editProfileFromAgentMenu'];
  vm.runInContext(`let agentMenuSelection = null;\nlet agentMenuSearchTimer = 0;\n${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')} };`, context);
  return { document, els, api: context.api, sheets };
}

const scout = { profileName: 'scout', displayName: 'Scout', row: {} };

test('the agent menu offers New Bot under the agents, and Edit Profile next to Bot chat and Regular session', () => {
  const { els, api, sheets, document } = agentMenuHarness();
  assert.equal(els.agentMenuNewBotButton.hidden, false);
  assert.match(els.agentMenuNewBotButton.innerHTML, /data-icon="plus"[\s\S]*data-i18n="bot_mode\.new_agent"/);
  assert.match(els.agentMenuEditButton.innerHTML, /data-icon="pencil"[\s\S]*data-i18n="bot_mode\.edit_profile"/);
  api.showAgentMenuChoice({ connectionId: 'default', gateway: 'Home', active: true, agent: scout });
  assert.equal(els.agentMenuNewBotButton.hidden, true, 'New Bot steps aside while one agent is picked');
  assert.equal(els.agentMenuEditButton.hidden, false);
  assert.ok(els.agentMenuChoice.contains(els.agentMenuEditButton));
  els.agentMenu.hidden = false;
  assert.equal(api.editProfileFromAgentMenu(), true);
  assert.equal(JSON.stringify(sheets), JSON.stringify([{ mode: 'edit', profileName: 'scout' }]));
  assert.equal(els.agentMenu.hidden, true);
  assert.equal(els.agentMenuNewBotButton.hidden, false);
  els.agentMenu.hidden = false;
  api.newBotFromAgentMenu();
  assert.equal(JSON.stringify(sheets.at(-1)), JSON.stringify({ mode: 'create' }));
  assert.equal(els.agentMenu.hidden, true);
  assert.equal(document.activeElement, els.agentMenuButton);
});

test('an agent on another connection cannot be edited from here, since its profile lives on that Hermes', () => {
  const { els, api, sheets } = agentMenuHarness();
  api.showAgentMenuChoice({ connectionId: 'studio', gateway: 'Studio VPS', active: false, agent: scout });
  assert.equal(els.agentMenuEditButton.hidden, true);
  assert.equal(api.editProfileFromAgentMenu(), false);
  assert.equal(sheets.length, 0);
});

test('the agent menu wires its New Bot and Edit Profile buttons', () => {
  const bind = functionSource('bindAgentMenuAndPanelStyle');
  assert.match(bind, /els\.agentMenuNewBotButton\?\.addEventListener\('click', \(\) => newBotFromAgentMenu\(\)\);/);
  assert.match(bind, /els\.agentMenuEditButton\?\.addEventListener\('click', \(\) => editProfileFromAgentMenu\(\)\);/);
});

test('with no Bot Mode button in the new look, everything it offered is still a click or two away', () => {
  const { shown, document } = panel({ look: 'new', botMode: true });
  assert.equal(shown('#botModeButton'), false);
  assert.equal(shown('#agentMenuButton'), true, 'the face opens the agent roster across every connection');
  assert.equal(shown('#agentMenuNewBotButton'), true, 'New Bot sits under the roster');
  assert.ok(document.getElementById('agentMenuChoice').contains(document.getElementById('agentMenuEditButton')), 'Edit Profile sits with Bot chat and Regular session');
  assert.ok(document.querySelector('#agentMenuChoice [data-agent-open="bot"]'), 'Open bot chat is the Bot chat choice');
  assert.equal(shown('#historyButton'), true, 'Chats and groups holds Bot chats and Group chats, with New group chat');
  const wiring = functionSource('getHistorySheet');
  assert.match(wiring, /newGroup: \(\) => \{\s*closeHistorySheet\(\);\s*openNewGroupModal\(\);/);
  assert.match(wiring, /newBot: \(\) => \{\s*closeHistorySheet\(\);\s*openBotProfileSheet\(\{ mode: 'create' \}\);/);
  assert.match(wiring, /openBotChat: \(botChat\) => \{ void openBotChatFromHistory\(botChat\); \}/);
});
