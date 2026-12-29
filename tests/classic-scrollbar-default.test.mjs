import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const classic = ':where(html:not([data-panel-style="new"]))';
const rule = (pseudo) => {
  const at = css.indexOf(`${classic} ::-webkit-scrollbar${pseudo}`);
  assert.notEqual(at, -1, `Classic default for ::-webkit-scrollbar${pseudo}`);
  return css.slice(at, css.indexOf('}', at));
};

test('every Classic scroller gets the square theme thumb, not the gray browser bar', () => {
  assert.match(rule(''), /width:\s*8px/);
  assert.match(rule('-thumb'), /background:\s*rgba\(var\(--hermes-fg-rgb\),\s*0\.45\)/);
  assert.match(rule('-thumb'), /border:\s*1px solid var\(--hermes-line-strong\)/);
  assert.doesNotMatch(rule('-thumb'), /border-radius/);
  assert.equal(css.includes(`${classic} ::-webkit-scrollbar-button`), false, 'a styled bar shows no arrow buttons by itself');
});

test('the default stays below every scroller of its own', () => {
  assert.ok(css.includes(`${classic} ::-webkit-scrollbar {`), 'wrapped in :where so it adds no weight');
});
