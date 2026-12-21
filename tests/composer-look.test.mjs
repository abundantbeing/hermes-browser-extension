import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const layout = read('extension/lib/panel-layout.css');
const look = read('extension/lib/new-look.css');

function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))?.[1] || '';
}

function px(body, prop) {
  const value = body.match(new RegExp(`(?:^|;|\\s)${prop}:\\s*([^;]+)`))?.[1]?.trim() || '';
  return value;
}

test('the new look leaves the field clear, so the rounded composer is the only surface', () => {
  assert.doesNotMatch(look, /composer-input-wrap[^{]*::before/, 'no strip is drawn under the tools');
  const field = look.match(/html\[data-panel-style="new"\] \.composer-input-wrap,[^{]*\{([^}]*)\}/)?.[1] || '';
  assert.match(field, /background:\s*transparent;/);
  assert.match(field, /border-color:\s*transparent;/);
  assert.match(field, /box-shadow:\s*none;/);
});

test('one line of text sits just above the tool row in both looks', () => {
  const field = rule(layout, '.composer #promptInput');
  const [top, , bottom] = px(field, 'padding').split(/\s+/).map((value) => Number.parseFloat(value));
  const room = Number.parseFloat(px(rule(layout, '.composer-input-wrap'), 'padding-bottom'));
  const minHeight = Number.parseFloat(px(field, 'min-height'));
  const lineHeight = 13 * 1.35;
  const toolRowTop = 9 + 22;
  assert.ok(minHeight <= 64, `the empty field is ${minHeight}px tall`);
  assert.ok(minHeight >= top + lineHeight + bottom, 'one line still fits above the tools');
  const gap = room - toolRowTop + bottom;
  assert.ok(gap >= 4 && gap <= 8, `the gap between the text and the tools is ${gap}px`);
  assert.ok(room >= toolRowTop, 'the tool row has its own room under the text');
});

test('the chip row above the field folds away when it shows nothing', () => {
  assert.match(layout, /\.composer-header:not\(:has\(> button:not\(\[hidden\]\)\)\) \{ margin-bottom: 0; \}/);
});
