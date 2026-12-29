import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../extension/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const html = read('sidepanel.html');
const ring = read('lib/focus-ring.css');
const sheets = ['sidepanel.css', 'sidepanel-themes.css', 'context-menu-editor.css', ...readdirSync(new URL('lib/', root)).filter((name) => name.endsWith('.css')).map((name) => `lib/${name}`)];

test('every focusable control in the panel falls back to the theme focus ring', () => {
  assert.match(html, /<link rel="stylesheet" href="lib\/focus-ring\.css" \/>/);
  const fallback = ring.match(/:where\(([^)]*)\):focus-visible \{([^}]*)\}/);
  assert.ok(fallback, 'a zero-specificity fallback so every control rule can still set its own focus look');
  for (const kind of ['button', 'a[href]', 'input', 'select', 'textarea', 'summary', '[tabindex]']) assert.ok(fallback[1].includes(kind), `the fallback covers ${kind}`);
  assert.match(fallback[2], /outline:\s*2px solid var\(--hermes-accent\)/);
});

test('the plus drawer rows draw the ring inside the row so the drawer never clips it', () => {
  assert.match(ring, /\.attach-menu :is\(button, input, label, summary, a\[href\]\):focus-visible \{\s*outline:\s*2px solid var\(--hermes-accent\);\s*outline-offset:\s*-2px;/);
  assert.match(ring, /html\[data-panel-style="classic"\] \.attach-menu [^{]*:focus-visible \{\s*outline-offset:\s*-4px;/, 'Classic rows run edge to edge, so the ring keeps clear of the drawer border');
});

test('the chat box text field draws no ring inside the chat box, which shows focus itself', () => {
  assert.match(ring, /\.composer #promptInput:focus-visible \{\s*outline:\s*none;\s*\}/);
  assert.match(read('lib/classic-composer.css'), /html\[data-panel-style="classic"\] \.composer:is\(:has\(#promptInput:focus\)/, 'Classic lights the chat box border while typing');
  assert.match(read('lib/new-look.css'), /html\[data-panel-style="new"\] \.composer-input-wrap:has\(#promptInput:focus\)/, 'the new look styles the chat box while typing');
});

test('no panel style brings back the browser focus ring', () => {
  for (const sheet of sheets) {
    const css = read(sheet);
    assert.doesNotMatch(css, /outline(?:-style)?:\s*auto/, `${sheet} sets outline auto, the browser's own ring`);
    assert.doesNotMatch(css, /-webkit-focus-ring-color/, `${sheet} uses the browser's focus ring colour`);
  }
});

test('the plus drawer moves focus into its rows only when the keyboard opened it', () => {
  const js = read('sidepanel.js');
  assert.match(js, /if \(event\.key === 'Enter' \|\| event\.key === ' '\) attachMenuKeyboardOpen = true;/);
  assert.match(js, /els\.attachMenuButton\.addEventListener\('pointerdown', \(\) => \{ attachMenuKeyboardOpen = false; \}\);/);
  assert.match(js, /const fromKeyboard = attachMenuKeyboardOpen && event\.detail === 0;/);
});
