import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');
const thread = readFileSync(new URL('../extension/lib/message-thread-ui.mjs', import.meta.url), 'utf8');

test('the new look shows no copy button under a reply that has no text yet', () => {
  const rule = css.split('\n').find((line) => line.includes('.thinking-indicator') && line.includes('.message-rail'));
  assert.ok(rule, 'a rule hides the rail copy while the thinking bubble is all the reply holds');
  assert.match(rule, /^html\[data-panel-style="new"\] \.message-row:has\(\.thinking-indicator\) > \.message-rail/);
  assert.match(rule, /\.message-copy-wrap/);
  assert.match(rule, /\.message-action-copy/);
  assert.match(rule, /display:\s*none/);
  assert.match(thread, /row\.append\(rail\)/, 'the rail is a direct child of the row');
});
