import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/lib/classic-composer.css', import.meta.url), 'utf8');
const block = (selector) => {
  const at = css.indexOf(`${selector} {`);
  assert.notEqual(at, -1, `missing ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};
const px = (rule, prop) => Number(rule.match(new RegExp(`(?:^|[;\\s{])${prop}:\\s*(\\d+)px`))?.[1] || 0);

test('the Classic handle stands out from a thick focused border by its shape', () => {
  const tab = block('html[data-panel-style="classic"] .composer > .status-stack-toggle::before');
  assert.ok(px(tab, 'height') >= 8, 'clearly taller than the 1px border plus the 2px focus ring');
  assert.match(tab, /border:\s*1px solid currentColor/);
  assert.match(tab, /border-radius:\s*0/);
  assert.match(tab, /var\(--hermes-paper\)/, 'a filled tab cuts through the line, so it never melts into it');
  assert.match(tab, /linear-gradient\(currentColor, currentColor\) center \/ \d+px 2px no-repeat/, 'a grip bar sits inside with a gap around it');
});

test('the handle keeps the border colour of the theme at rest and while typing', () => {
  const colour = block('html[data-panel-style="classic"] .composer > .status-stack-toggle,\nhtml[data-panel-style="classic"] .composer > .status-stack-toggle:is(:hover, :focus-visible, :active)');
  assert.match(colour, /color:\s*var\(--composer-edge-top, var\(--composer-edge\)\)/);
  assert.match(css, /:has\(#promptInput:focus\)[^{]*\{[^}]*--composer-edge-top:\s*var\(--hermes-accent\)/);
});
