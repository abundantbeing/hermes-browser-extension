import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');

test('Settings text wraps so no line is left with one word on it', () => {
  const at = css.indexOf('.settings-dialog {');
  assert.notEqual(at, -1);
  const rule = css.slice(at, css.indexOf('}', at));
  assert.match(rule, /text-wrap-style:\s*pretty;/);
  assert.doesNotMatch(css, /\.settings-dialog[^{]*\{[^}]*text-wrap(?:-style)?:\s*(?:auto|stable)/, 'no Settings rule turns the even wrapping back off');
});
