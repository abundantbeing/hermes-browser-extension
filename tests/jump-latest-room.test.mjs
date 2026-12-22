import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { NEAR_BOTTOM_THRESHOLD_PX } from '../extension/lib/scroll-latest.mjs';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const px = (rule, property) => Number(rule.match(new RegExp(`(?:^|[\\s;{])${property}:\\s*(\\d+)px`))?.[1] ?? Number.NaN);
const jump = css.match(/\.jump-to-latest \{[^}]*\}/)[0];

test('Jump to latest is a small icon button at the right edge, not a wide pill across the list', () => {
  assert.equal(px(jump, 'inline-size'), 32);
  assert.equal(px(jump, 'block-size'), 32);
  assert.match(jump, /[\s;{]padding:\s*0;/);
  assert.match(jump, /inset-inline-end:\s*8px/);
  assert.doesNotMatch(jump, /inset-inline:\s*0|margin-inline:\s*auto|max-content/);
  assert.match(css, /\.jump-to-latest-label \{ display: none; \}/, 'the words stay out of sight; they are the tooltip and the name');
  const button = html.match(/<button id="jumpToLatestButton"[^>]*>/)[0];
  assert.match(button, /data-i18n-aria-label="chat\.jump_to_latest"/);
  assert.match(button, /data-i18n-title="chat\.jump_to_latest"/);
  assert.match(html.slice(html.indexOf('id="jumpToLatestButton"'), html.indexOf('</button>', html.indexOf('id="jumpToLatestButton"'))), /data-icon="chevron-down"/);
});

test('the button only shows far enough up that it never sits on the end of the list, so no extra room is kept there', () => {
  const footprint = px(jump, 'block-size') + Number(jump.match(/inset-block-end:\s*calc\(100% \+ (\d+)px\)/)[1]);
  assert.ok(footprint < NEAR_BOTTOM_THRESHOLD_PX, `the ${footprint}px button fits in the ${NEAR_BOTTOM_THRESHOLD_PX}px that hides it`);
  assert.doesNotMatch(css, /\.messages:has\(\.message-row\) \{ padding-bottom/);
});
