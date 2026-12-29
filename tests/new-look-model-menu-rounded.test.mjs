import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const newLookCss = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');

test('the new look rounds the model menu: provider pills, switches, effort box, view toggle and slider', () => {
  for (const [selector, radius] of [
    ['.model-provider-option', '999px'],
    ['.toggle-switch', '999px'],
    ['.toggle-switch::after', '50%'],
    ['.effort-control', 'var(--look-radius)'],
    ['.effort-control-views', '999px'],
    ['.effort-control .effort-control-view', '999px'],
    ['.effort-control-range::-webkit-slider-thumb', '999px'],
    ['.effort-control-range::-moz-range-thumb', '999px'],
  ]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(newLookCss, new RegExp(`html\\[data-panel-style="new"\\] ${escaped} \\{[^}]*border-radius: ${radius.replace(/[()]/g, '\\$&')}`), selector);
  }
});
