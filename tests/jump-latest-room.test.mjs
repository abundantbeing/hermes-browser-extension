import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const px = (rule, property) => Number(rule.match(new RegExp(`${property}:\\s*(\\d+)px`))?.[1] || 0);

test('the message list keeps room at the bottom for Jump to latest', () => {
  const room = css.match(/\.messages:has\(\.message-row\) \{[^}]*\}/)?.[0];
  assert.ok(room, 'a list with messages reserves room at its end');
  const jump = css.match(/\.jump-to-latest \{[^}]*\}/)[0];
  const footprint = px(jump, 'min-block-size') + Number(jump.match(/inset-block-end:\s*calc\(100% \+ (\d+)px\)/)[1]);
  assert.ok(px(room, 'padding-bottom') >= footprint, 'the last card can sit above the button');
});
