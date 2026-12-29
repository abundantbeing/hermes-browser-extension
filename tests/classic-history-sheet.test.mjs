import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');
const STYLES = ['extension/sidepanel.css', 'extension/sidepanel-themes.css', 'extension/lib/new-look.css', 'extension/lib/new-look-bot-mode.css', 'extension/lib/classic-history-sheet.css', 'extension/lib/new-look-topbar.css'];
const css = STYLES.map(read).join('\n');

function panel(look) {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link rel="stylesheet"[^>]*>/g, '').replace('</head>', `<style>${css}</style></head>`));
  const { document } = dom.window;
  Object.assign(document.documentElement.dataset, { panelStyle: look, hermesTheme: 'nous', hermesMode: 'dark' });
  const sheet = document.getElementById('historySheet');
  sheet.innerHTML = '<header class="history-head"><div class="history-title"><span class="history-eyebrow">Chats and groups</span><strong class="history-who">Hermes</strong></div><button class="history-close" type="button"></button></header><div class="history-tabs" role="tablist"><button class="history-tab" role="tab" aria-selected="true"><svg data-icon="history"></svg><span class="history-tab-label">Sessions</span></button></div><div class="history-list"><button class="history-new-group" type="button">New group chat</button></div>';
  sheet.hidden = false;
  const style = (selector) => dom.window.getComputedStyle(document.querySelector(selector));
  return { document, style };
}

test('Classic shows the Chats and groups button next to its own top bar icons and opens the same sheet', () => {
  const { style } = panel('classic');
  assert.notEqual(style('#historyButton').display, 'none');
  assert.notEqual(style('#historySheet').display, 'none');
  assert.equal(style('#historySheet').position, 'fixed');
  assert.notEqual(style('.history-new-group').display, 'none', 'New group chat is reachable from Classic');
  assert.notEqual(style('#sessionMenuButton').display, 'none', 'Classic keeps its session name dropdown');
});

test('in Classic the sheet takes the Classic heading, square boxes and capital tabs, and the new look keeps its own', () => {
  const classic = panel('classic').style;
  assert.match(read('extension/lib/classic-history-sheet.css'), /html\[data-panel-style="classic"\] \.history-eyebrow \{\s*font: 500 calc\(34px \* var\(--hermes-text-zoom, 1\)\)\/var\(--hermes-display-line-height, 1\.2\) var\(--hermes-font-display\);/);
  assert.equal(classic('.history-eyebrow').textTransform, 'uppercase');
  assert.equal(classic('.history-tab').textTransform, 'uppercase');
  assert.equal(classic('.history-tab > svg').display, 'none');
  const fresh = panel('new').style;
  assert.equal(fresh('.history-tab').textTransform, 'none');
  assert.notEqual(fresh('.history-tab > svg').display, 'none');
});

test('switching looks leaves an open sheet open, since both looks have it', () => {
  const start = js.indexOf('async function setPanelStyle(');
  const body = js.slice(start, js.indexOf('\n}\n', start));
  assert.doesNotMatch(body, /closeHistorySheet\(\)/);
  assert.match(html, /<link rel="stylesheet" href="lib\/classic-history-sheet\.css" \/>/);
});

test('in Classic the Chats and groups button shows it is open while the sheet is up', () => {
  assert.match(read('extension/lib/classic-history-sheet.css'), /html\[data-panel-style="classic"\] \.topbar \.history-button\[aria-expanded="true"\] \{\s*border-color: var\(--hermes-primary-fg, var\(--hermes-paper\)\);\s*background: var\(--hermes-primary-bg, var\(--hermes-ink\)\);\s*color: var\(--hermes-primary-fg, var\(--hermes-paper\)\);/);
  assert.match(js, /els\.historyButton\?\.setAttribute\('aria-expanded', 'true'\);/);
});
