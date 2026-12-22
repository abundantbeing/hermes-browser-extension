import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../extension/lib/session-options.css', import.meta.url), 'utf8');
const themes = readFileSync(new URL('../extension/sidepanel-themes.css', import.meta.url), 'utf8');

function rule(selector) {
  const start = css.lastIndexOf(`${selector} {`);
  assert.notEqual(start, -1, `missing rule ${selector}`);
  return css.slice(start, css.indexOf('}', start));
}

function themeBlock(selector) {
  const start = themes.indexOf(`${selector} {`);
  return start === -1 ? '' : themes.slice(start, themes.indexOf('}', start));
}

test('Nous sets no danger token of its own, so the dialog needs a fallback', () => {
  for (const mode of ['dark', 'light']) {
    assert.doesNotMatch(themeBlock(`html[data-hermes-theme="nous"][data-hermes-mode="${mode}"]`), /--hermes-danger:/);
  }
});

test('every danger colour in the session sheet works without a theme danger token', () => {
  const bare = css.match(/var\(--hermes-(?:on-)?danger\)/g) || [];
  assert.deepEqual(bare, []);
});

test('Delete in the session delete question is a filled danger button', () => {
  const tokens = rule('html[data-panel-style] .history-confirm');
  assert.match(tokens, /--confirm-danger:\s*var\(--hermes-danger,\s*#[0-9a-f]{6}\)/i);
  assert.match(tokens, /--confirm-on-danger:\s*var\(--hermes-on-danger,\s*#[0-9a-f]{6}\)/i);
  const button = rule('html[data-panel-style] .history-confirm-actions .history-confirm-delete');
  assert.match(button, /background:\s*var\(--confirm-danger\)/);
  assert.match(button, /border-color:\s*var\(--confirm-danger\)/);
  assert.match(button, /color:\s*var\(--confirm-on-danger\)/);
});
