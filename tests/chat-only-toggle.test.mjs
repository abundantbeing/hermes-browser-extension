import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { chatOnlyToggleState, renderChatOnlyToggle } from '../extension/lib/chat-only-toggle.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');
const layout = read('extension/lib/panel-layout.css');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

const attachMenu = html.slice(html.indexOf('<section id="attachMenu"'), html.indexOf('<section id="pageCommentTray"'));
const composerHeader = html.slice(html.indexOf('<div class="composer-header"'), html.indexOf('<div id="contextPreview"'));

function composerDom() {
  const dom = new JSDOM(`<!doctype html><body>${composerHeader}<button id="attachMenuButton" title="Attach context"></button>${attachMenu}</body>`);
  const { document } = dom.window;
  return { document, toggle: document.getElementById('chatOnlyToggle'), plus: document.getElementById('attachMenuButton'), scope: document.getElementById('contextScopeButton') };
}

test('Chat only is a switch in the + menu, not a chip in the composer', () => {
  const toggle = attachMenu.match(/<button id="chatOnlyToggle"[\s\S]*?<\/button>/)?.[0] || '';
  assert.match(toggle, /role="switch" aria-checked="false"/);
  assert.match(toggle, /data-icon="message"/, 'it uses the pixel icon set');
  assert.match(toggle, /data-i18n="ui\.chat\.only">Chat only</);
  assert.match(toggle, /data-i18n="attach_tools\.chat_only_hint"/);
  assert.match(html, /<span id="chatOnlyStateNote" class="sr-only" hidden data-i18n="attach_tools\.chat_only_on">/);
});

test('the switch reads the chosen scope, and a scope forced by missing consent still shows as on', () => {
  assert.deepEqual(chatOnlyToggleState({ requestedMode: 'chat-only', effectiveMode: 'chat-only' }), { on: true, chosen: true, forced: false });
  assert.deepEqual(chatOnlyToggleState({ requestedMode: 'follow-active', effectiveMode: 'chat-only' }), { on: true, chosen: false, forced: true });
  assert.deepEqual(chatOnlyToggleState({ requestedMode: 'follow-active', effectiveMode: 'follow-active' }), { on: false, chosen: false, forced: false });
});

test('while Chat only is on the composer chip folds away and the + button carries a mark', () => {
  const { toggle, plus, scope } = composerDom();
  renderChatOnlyToggle({ toggle, plus, scopeButton: scope, state: { on: true }, plusTitle: 'Attach context', onTitle: 'Chat only is on' });
  assert.equal(toggle.getAttribute('aria-checked'), 'true');
  assert.equal(scope.hidden, true, 'the CHAT ONLY chip takes no room in the composer');
  assert.ok(plus.classList.contains('chat-only-on'));
  assert.equal(plus.title, 'Attach context · Chat only is on');
  assert.equal(plus.getAttribute('aria-describedby'), 'chatOnlyStateNote', 'screen readers hear the state on the + button');

  renderChatOnlyToggle({ toggle, plus, scopeButton: scope, state: { on: false }, plusTitle: 'Attach context', onTitle: 'Chat only is on' });
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
  assert.equal(scope.hidden, false, 'the tab scope chip comes back when Hermes reads pages');
  assert.ok(!plus.classList.contains('chat-only-on'));
  assert.equal(plus.title, 'Attach context');
  assert.equal(plus.getAttribute('aria-describedby'), null);
  assert.match(layout, /\.attach-menu-button\.composer-plus\.chat-only-on::after \{/);
  assert.match(layout, /\.attach-chat-only\[aria-checked="true"\] \.attach-switch \{/);
});

function toggleHarness({ mode, effective = mode, consent = true }) {
  const calls = [];
  const context = vm.createContext({
    contextScope: { mode },
    CONTEXT_SCOPE_MODES: { CHAT_ONLY: 'chat-only' },
    effectiveContextGate: () => ({ scope: { mode: effective } }),
    chatOnlyToggleState,
    applyContextScope: async (scope, options) => { calls.push(['apply', scope.mode, options.ensureSession]); return true; },
    unlockContextScope: async () => {
      calls.push(['unlock']);
      if (!consent) context.els.contextScopeMenu.hidden = false;
      return consent;
    },
    els: { contextScopeMenu: { hidden: true }, attachMenu: { hidden: false }, attachMenuButton: { setAttribute: (name, value) => calls.push([name, value]) } },
  });
  vm.runInContext(`${functionSource('toggleChatOnlyFromMenu')}\nthis.toggle = toggleChatOnlyFromMenu;`, context);
  return { calls, toggle: () => context.toggle(), els: context.els };
}

test('turning the switch on keeps the same Chat only scope the scope menu sets', async () => {
  const harness = toggleHarness({ mode: 'follow-active' });
  assert.equal(await harness.toggle(), true);
  assert.deepEqual(harness.calls, [['apply', 'chat-only', false]]);
  assert.equal(harness.els.attachMenu.hidden, false, 'the menu stays open so the switch shows its new state');
});

test('turning the switch off goes back to reading tabs, and asks for page consent where that is still needed', async () => {
  const harness = toggleHarness({ mode: 'chat-only' });
  assert.equal(await harness.toggle(), true);
  assert.deepEqual(harness.calls, [['unlock']]);

  const blocked = toggleHarness({ mode: 'follow-active', effective: 'chat-only', consent: false });
  assert.equal(await blocked.toggle(), false);
  assert.deepEqual(blocked.calls, [['unlock'], ['aria-expanded', 'false']]);
  assert.equal(blocked.els.attachMenu.hidden, true, 'the + menu steps aside for the consent notice');
});

test('the scope controls keep the switch and the + mark in step', () => {
  assert.match(functionSource('renderContextScopeControls'), /renderChatOnlyControls\(visibleScope\);\n {2}renderAttachPageControls\(\);\n\}$/);
  assert.match(js, /els\.chatOnlyToggle\?\.addEventListener\('click', \(event\) => \{\s*event\.stopPropagation\(\);\s*toggleChatOnlyFromMenu\(\)/);
});
