import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');
const layout = read('extension/lib/panel-layout.css');

const header = html.slice(html.indexOf('<header class="topbar"'), html.indexOf('</header>'));
const attachMenu = html.slice(html.indexOf('<section id="attachMenu"'), html.indexOf('</section>', html.indexOf('<div class="attach-tools"')));

function functionBody(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start));
}

test('the wing at the top left is the agent menu button, with a hint outside the clipped top bar', () => {
  assert.match(header, /<button id="agentMenuButton" class="brand-mini agent-menu-button" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="agentMenu" aria-describedby="agentMenuHint"/);
  assert.match(header, /<span class="brand-mini-mark" aria-hidden="true"><\/span>\s*<span class="brand-mini-trail" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(header, /id="agentMenuHint"/);
  assert.match(html, /<\/header>\s*<span id="agentMenuHint" class="agent-menu-hint" role="tooltip"/);
  assert.match(layout, /\.shell:has\(\.agent-menu-button:is\(:hover, :focus-visible\)\) \.agent-menu-hint/);
});

test('the Bot Mode button and its screen are gone from the panel', () => {
  assert.doesNotMatch(header, /id="botModeButton"/);
  assert.doesNotMatch(html, /id="botModePanel"/);
  assert.doesNotMatch(js, /els\.botModeButton|els\.botModePanel/);
});

test('the agent menu asks for Bot chat or a regular session before opening an agent', () => {
  const menu = html.slice(html.indexOf('<section id="agentMenu"'), html.indexOf('</section>\n      </section>', html.indexOf('<section id="agentMenu"')));
  assert.match(menu, /role="dialog" aria-labelledby="agentMenuTitle"/);
  assert.match(menu, /id="agentMenuBotChatButton"[^>]*data-agent-open="bot"/);
  assert.match(menu, /id="agentMenuRegularButton"[^>]*data-agent-open="regular"/);
  const open = functionBody('openPickedAgent');
  assert.match(open, /if \(mode === 'bot'\) \{[\s\S]*await openBotProfile\(row\);[\s\S]*\} else \{\s*await openAgentRegularSession\(profileName\);/);
});

test('an agent on another connection waits in this tab until that connection has loaded', () => {
  const open = functionBody('openPickedAgent');
  const store = open.indexOf('writeAgentPick(record);');
  assert.match(functionBody('writeAgentPick'), /sessionStorage\?\.setItem\(AGENT_PICK_STORAGE_KEY, JSON\.stringify\(record\)\)/);
  const switchAt = open.indexOf("await updateSavedConnection('select', { id: selection.connectionId });");
  assert.ok(store > 0 && switchAt > store, 'the pick is stored before the connection switch reloads the panel');
  const consume = functionBody('consumePendingAgentPick');
  assert.match(consume, /removeItem\(AGENT_PICK_STORAGE_KEY\)/);
  assert.match(consume, /readAgentPick\(raw, \{ activeConnectionId: agentMenuActiveConnectionId\(\) \}\)/);
  assert.match(js, /await initializePanelStyle\(\);\nvoid consumePendingAgentPick\(\);/);
});

test('a regular session leaves Bot Mode, switches the profile when needed and starts a fresh chat', () => {
  const body = functionBody('openAgentRegularSession');
  const leave = body.indexOf('await leaveBotModeForRegularSession()');
  const profile = body.indexOf('await handleRegularProfileSelection(profileName)');
  const draft = body.indexOf('await beginDraftWithLoader()');
  assert.ok(leave >= 0 && leave < profile && profile < draft);
});

test('other connections are read with their own address and key, never the active one', () => {
  const body = functionBody('loadAgentMenuRemoteRosters');
  assert.match(body, /entry\.id !== active && canReadRemoteRoster\(entry\)/);
  assert.match(body, /fetchRosterFromGatewayApi\(\{ gatewayUrl, apiKey: entry\.connection\.apiKey \}\)/);
});

test('the tools that sat under the composer now live in the + menu with a label each', () => {
  assert.match(attachMenu, /<div class="attach-tools" role="group" aria-labelledby="attachToolsHeading">/);
  for (const [id, key] of [
    ['botModeThreadsButton', 'attach_tools.threads'],
    ['botModeNewThreadButton', 'attach_tools.new_thread'],
    ['commandMenuButton', 'attach_tools.commands'],
    ['browserControlMenuButton', 'attach_tools.hermes_control'],
  ]) {
    const button = attachMenu.match(new RegExp(`<button id="${id}"[\\s\\S]*?</button>`))?.[0] || '';
    assert.ok(button, `${id} is in the + menu`);
    const marker = key ? `data-i18n="${key.replace('.', '\\.')}"` : 'data-i18n-runtime>';
    assert.match(button, new RegExp(`class="attach-tool-label" ${marker}`), `${id} has a visible label`);
  }
  assert.match(js, /if \(!event\.target\.closest\('\.attach-tools button'\)\) return;\s*els\.attachMenu\.hidden = true;/);
  assert.doesNotMatch(attachMenu, /id="pageCommentTrayButton"/, 'page comments open from their own pill above the chat box');
});

test('nothing sits under the composer: the old row with Ask Hermes and the agent switch is hidden', () => {
  assert.match(layout, /^\.composer-actions \{ display: none; \}$/m);
  const row = html.slice(html.indexOf('<div class="composer-actions">'), html.indexOf('</form>', html.indexOf('<div class="composer-actions">')));
  assert.deepEqual([...row.matchAll(/id="([^"]+)"/g)].map((match) => match[1]), ['activeProfileIndicator', 'sendButton']);
});

test('the page comment tray slides out of the chat box as a drawer, opened from a pill above it', () => {
  const form = html.slice(html.indexOf('<form id="composer"'), html.indexOf('</form>', html.indexOf('<form id="composer"')));
  assert.doesNotMatch(form, /id="pageCommentTray"/);
  const after = html.slice(html.indexOf('</form>', html.indexOf('<form id="composer"')));
  assert.match(after, /^<\/form>\s*<section id="pageCommentTray" class="page-comment-tray" hidden>/);
  const row = html.slice(html.indexOf('<div id="composerFloatRow"'), html.indexOf('<form id="composer"'));
  assert.match(row, /<button id="pageCommentTrayButton" class="page-comment-pill"/);
  assert.match(js, /createComposerDrawer\(\{ drawer: els\.pageCommentTray, host: els\.composer \}\)/);
  assert.doesNotMatch(layout, /\.composer-input-wrap \.page-comment-tray/);
});

test('the wing flaps once per click, and holds still for reduced motion', () => {
  const body = functionBody('flapAgentMenuWing');
  assert.match(body, /prefers-reduced-motion: reduce/);
  assert.match(body, /createWingFlap\(\{\s*button,\s*mark: button\.querySelector\('\.brand-mini-mark'\),\s*layer: button\.querySelector\('\.brand-mini-trail'\),/);
  assert.match(body, /agentMenuWingFlap\.play\(\)/);
  assert.match(layout, /\.agent-menu-button \.brand-mini-mark \{ position: relative; z-index: 1; transform-origin: 6% 90%; \}/);
  assert.match(layout, /@media \(prefers-reduced-motion: reduce\) \{\s*\.agent-menu-button:hover \.brand-mini-mark \{ animation: none; \}\s*\.brand-mini-trail \{ display: none; \}/);
  assert.doesNotMatch(layout, /hermes-wing-flap|hermes-wing-trail/);
});

test('every new string is translated in every language', async () => {
  const keys = [...new Set([...html.matchAll(/data-i18n(?:-[a-z-]+)?="((?:agent_menu|attach_tools|panel_style|new_look)\.[a-z_]+)"/g)].map((match) => match[1]))];
  for (const key of ['agent_menu.loading', 'agent_menu.unreachable', 'agent_menu.switch_to_see', 'agent_menu.none', 'agent_menu.connected', 'agent_menu.switch']) keys.push(key);
  assert.ok(keys.length >= 25);
  const english = (await import('../extension/lib/locales/en.mjs')).default;
  for (const file of readdirSync(new URL('../extension/lib/locales/', import.meta.url))) {
    const catalog = (await import(`../extension/lib/locales/${file}`)).default;
    for (const key of keys) {
      assert.equal(typeof catalog[key], 'string', `${file} has ${key}`);
      assert.ok(catalog[key].trim(), `${file} ${key} is not empty`);
      if (file !== 'en.mjs' && ['new_look.body', 'agent_menu.hint', 'agent_menu.switch_to_see'].includes(key)) {
        assert.notEqual(catalog[key], english[key], `${file} translates ${key}`);
      }
    }
  }
});

function pendingPickHarness({ pick }) {
  const opened = [];
  const state = { navigation: 0, scope: 1, connection: 'studio', roster: [] };
  const context = {
    AGENT_PICK_STORAGE_KEY: 'pick',
    globalThis: { sessionStorage: { getItem: () => JSON.stringify(pick), removeItem: () => {} } },
    readAgentPick: (raw) => JSON.parse(raw),
    agentMenuActiveConnectionId: () => state.connection,
    scopeRevision: { current: () => state.scope, isCurrent: (id) => id === state.scope },
    setStatus: () => {},
    openBotProfile: async (row) => { opened.push(['bot', row.profileName]); },
    openAgentRegularSession: async (name) => { opened.push(['regular', name]); },
    setTimeout: (fn) => setTimeout(fn, 1),
    Date,
    Promise,
    JSON,
    String,
  };
  Object.defineProperty(context, 'botModeRoster', { get: () => state.roster });
  Object.defineProperty(context, 'panelNavigationGeneration', { get: () => state.navigation });
  vm.createContext(context);
  vm.runInContext(`async ${functionBody('consumePendingAgentPick')}\n}\nthis.consumePendingAgentPick = consumePendingAgentPick;`, context);
  return { state, opened, consume: (options) => context.consumePendingAgentPick(options) };
}

test('a pending agent pick opens its agent once that connection lists it', async () => {
  const { state, opened, consume } = pendingPickHarness({ pick: { profileName: 'atlas', mode: 'bot' } });
  const running = consume({ waitMs: 1000 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  state.roster = [{ profileName: 'atlas' }];
  await running;
  assert.deepEqual(opened, [['bot', 'atlas']]);
});

test('a pending agent pick is dropped when another chat opens while it waits', async () => {
  const { state, opened, consume } = pendingPickHarness({ pick: { profileName: 'atlas', mode: 'regular' } });
  const running = consume({ waitMs: 1000 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  state.navigation += 1;
  state.roster = [{ profileName: 'atlas' }];
  await running;
  assert.deepEqual(opened, []);
});

test('a pending agent pick is dropped when the connection changes while it waits', async () => {
  const { state, opened, consume } = pendingPickHarness({ pick: { profileName: 'atlas', mode: 'bot' } });
  const running = consume({ waitMs: 1000 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  state.connection = 'home';
  state.roster = [{ profileName: 'atlas' }];
  await running;
  assert.deepEqual(opened, []);
});

test('every way of opening a chat moves the navigation count a pending pick checks', () => {
  for (const name of ['openBotProfile', 'beginHermesBrowserDraft', 'openHermesSession']) {
    assert.match(functionBody(name), /^[^\n]*\{\n {2}panelNavigationGeneration \+= 1;/, name);
  }
});

test('the wing only flaps where it shows, so the flap never sticks while the new look hides it', () => {
  assert.match(functionBody('flapAgentMenuWing'), /if \(!button \|\| currentPanelStyle === 'new' \|\|/);
});
