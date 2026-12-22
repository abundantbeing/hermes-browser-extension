import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panelCss = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const newLookCss = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');

function rule(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `${selector} has a rule`);
  return css.slice(start, css.indexOf('}', start));
}

test('the status handle sits on the chat box top edge instead of floating above it', () => {
  const handle = rule(panelCss, '.status-stack-toggle');
  const top = Number(/top:\s*(-?\d+)px/.exec(handle)?.[1]);
  const height = Number(/height:\s*(\d+)px/.exec(handle)?.[1]);
  assert.ok(top + height >= 0, 'the handle reaches down to the box edge');
  const tab = rule(panelCss, '.status-stack-toggle::after');
  assert.match(tab, /inset:\s*0 0 -1px/);
  assert.match(tab, /border-bottom:\s*0/);
  assert.match(tab, /background:\s*var\(--hermes-paper\)/);
});

test('the new look draws the handle tab in the chat box border and fill', () => {
  const tab = rule(newLookCss, 'html[data-panel-style="new"] .status-stack-toggle::after');
  assert.match(tab, /border-color:\s*rgba\(var\(--hermes-fg-rgb\),0\.30\)/);
  assert.match(tab, /background:\s*color-mix\(in srgb, var\(--hermes-paper\) 88%, transparent\)/);
});
