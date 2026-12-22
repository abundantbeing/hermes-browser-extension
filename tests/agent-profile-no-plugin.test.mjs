import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { agentSourceNote } from '../extension/lib/agent-profile-sections.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');

function functionSource(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function dialog() {
  const { document } = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '')).window;
  const tabs = [];
  const context = vm.createContext({
    document,
    els: { botModeSheet: document.getElementById('botModeSheet') },
    agentSourceNote,
    t: (key) => key,
    setAgentProfileFieldsReadOnly: () => {},
    refreshBotModeSheetDirtyState: () => {},
    switchBotModeSheetTab: (tab) => {
      tabs.push(tab);
      for (const button of document.querySelectorAll('[data-sheet-tab]')) button.setAttribute('aria-selected', String(button.dataset.sheetTab === tab));
    },
  });
  vm.runInContext(`let botSheetMode = 'edit';\n${functionSource('applyAgentProfileSource')}\nthis.apply = applyAgentProfileSource;`, context);
  return { document, tabs, apply: context.apply };
}

test('without the plugin Edit profile opens on the part that holds Retry', () => {
  const view = dialog();
  view.apply(null, 'no-plugin');
  view.apply(null, 'no-plugin');
  assert.deepEqual(view.tabs, ['settings']);
  assert.equal(view.document.getElementById('agentProfileSourceNote').textContent, 'agent_profile.note_no_plugin');
});

test('a connection that shares the agent keeps the tab people picked', () => {
  const view = dialog();
  view.apply({ kind: 'companion', readOnly: true }, '');
  view.apply({ kind: 'socket', readOnly: false }, '');
  assert.deepEqual(view.tabs, []);
});

test('Save hides when nothing can be saved, and read-only text looks read-only', () => {
  const sections = read('extension/lib/agent-profile-sections.css');
  const dialogCss = read('extension/lib/agent-profile-dialog.css');
  assert.match(sections, /\.agent-profile-dialog\[data-source="none"\] #botModeSheetSaveButton \{ display: none; \}/);
  assert.match(dialogCss, /\.agent-profile-dialog :is\(button, input, select, textarea\):disabled \{ opacity: 0\.45;/);
});

test('the page behind Edit profile fades in the theme color, so the chat box lines do not show through', () => {
  const rule = read('extension/lib/agent-profile-dialog.css').match(/^\.agent-profile-dialog \{[^}]*\}/m)[0];
  assert.match(rule, /background: color-mix\(in srgb, var\(--hermes-app-bg\) 74%, transparent\);/);
  assert.match(rule, /backdrop-filter: blur\(10px\);/);
  assert.doesNotMatch(rule, /rgba\(0, 0, 0/);
});

test('the New look keeps the theme-colored backdrop behind Edit profile', () => {
  assert.doesNotMatch(read('extension/lib/agent-profile-dialog.css'), /\.agent-profile-dialog \{ background: rgba\(0, 0, 0/);
});
