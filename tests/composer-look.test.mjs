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

test('the new look draws no box behind the tool row while the draft fits', () => {
  assert.match(rule(look, 'html[data-panel-style="new"] .composer-input-wrap:not(.composer-text-below)::before'), /background:\s*transparent;/);
  assert.doesNotMatch(look, /html\[data-panel-style="new"\] \.composer-input-wrap::before \{[^}]*background:/, 'the glass for text scrolled under the tools still shows');
  assert.match(rule(look, 'html[data-panel-style="new"] .composer-input-wrap'), /--composer-glass-color:\s*var\(--hermes-paper\);/);
});

test('one line of text sits just above the tool row in both looks', () => {
  const field = rule(layout, '.composer #promptInput');
  const [top, , bottom] = px(field, 'padding').split(/\s+/).map((value) => Number.parseFloat(value));
  const strip = Number.parseFloat(px(rule(layout, '.composer-input-wrap::before'), 'height'));
  const minHeight = Number.parseFloat(px(field, 'min-height'));
  const lineHeight = 13 * 1.35;
  const toolRowTop = 9 + 22;
  assert.ok(minHeight <= 64, `the empty field is ${minHeight}px tall`);
  assert.ok(minHeight >= top + lineHeight + bottom, 'one line still fits above the tools');
  const gap = bottom - toolRowTop;
  assert.ok(gap >= 4 && gap <= 8, `the gap between the text and the tools is ${gap}px`);
  assert.ok(strip < bottom && strip > toolRowTop, 'the strip under the tools never covers the last line');
});

test('the chip row above the field folds away when it shows nothing', () => {
  assert.match(layout, /\.composer-header:not\(:has\(> button:not\(\[hidden\]\)\)\) \{ margin-bottom: 0; \}/);
});
