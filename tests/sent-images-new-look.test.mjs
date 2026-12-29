import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');

test('sent pictures in the new look are rounded with a quiet border', () => {
  const start = css.indexOf('html[data-panel-style="new"] .user-message-image-open {');
  assert.notEqual(start, -1);
  const rule = css.slice(start, css.indexOf('}', start));
  assert.match(rule, /border-radius:\s*var\(--look-radius-sm\)/);
  const border = rule.match(/border-color:\s*color-mix\(in srgb, currentColor (\d+)%, transparent\)/);
  assert.ok(border, 'the border is a tint of the bubble text, not solid');
  assert.ok(Number(border[1]) <= 30, 'the frame stays quiet');
});

test('sent picture names keep their own case in the new look', () => {
  const line = css.split('\n').find((row) => row.startsWith('html[data-panel-style="new"] .user-message-image-name {'));
  assert.ok(line);
  assert.match(line, /text-transform:\s*none/);
});
