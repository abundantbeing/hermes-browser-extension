import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/lib/classic-composer.css', import.meta.url), 'utf8');
const base = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const block = (source, selector) => {
  const at = source.indexOf(`${selector} {`);
  assert.notEqual(at, -1, `missing ${selector}`);
  return source.slice(at, source.indexOf('}', at));
};
const px = (rule, prop) => Number(rule.match(new RegExp(`(?:^|[;\\s{])${prop}:\\s*(-?\\d+)px`))?.[1] ?? Number.NaN);
const TOGGLE = 'html[data-panel-style="classic"] .composer > .status-stack-toggle';
const TYPING = 'html[data-panel-style="classic"] .composer:is(:has(#promptInput:focus), :has(.composer-input-wrap.dragging)):not([data-drawer-open]) > .status-stack-toggle';

test('the Classic handle is only a line, never a box or a tab', () => {
  const line = block(css, `${TOGGLE}::before`);
  assert.doesNotMatch(line, /border\s*:/, 'no frame around the handle');
  assert.doesNotMatch(line, /hermes-paper|linear-gradient/, 'no filled tab and no grip bar inside it');
  assert.match(line, /border-radius:\s*0;/, 'Classic is square: the line has square ends');
  assert.match(block(css, TOGGLE), /border-radius:\s*0;/, 'the handle itself and its focus outline are square');
  assert.equal(px(line, 'height'), 3, 'a 3px line on the 1px border at rest');
  const shared = block(base, '.status-stack-toggle::before');
  assert.match(shared, /background:\s*currentColor/);
});

test('while typing the line grows taller than the thick focused border and stays centred on it', () => {
  const focused = block(css, 'html[data-panel-style="classic"] .composer:is(:has(#promptInput:focus), :has(.composer-input-wrap.dragging))');
  const outline = Number(focused.match(/outline:\s*(\d+)px solid/)?.[1]);
  const band = 1 + outline;
  const grown = px(block(css, `${TYPING}::before`), 'height');
  assert.ok(grown >= band + 4, `the ${grown}px line must stand out at least 2px above and below the ${band}px focused border`);
  const box = block(css, TOGGLE);
  const typingBox = block(css, TYPING);
  assert.equal(px(box, 'top') + px(box, 'height') / 2, -0.5, 'at rest the line is centred on the 1px border');
  assert.equal(px(typingBox, 'top') + px(box, 'height') / 2, -(band / 2), 'while typing the line is centred on the border and its focus ring');
});

test('the handle keeps the border colour of the theme at rest and while typing', () => {
  const colour = block(css, `${TOGGLE},\n${TOGGLE}:is(:hover, :focus-visible, :active)`);
  assert.match(colour, /color:\s*var\(--composer-edge-top, var\(--composer-edge\)\)/);
  assert.match(css, /:has\(#promptInput:focus\)[^{]*\{[^}]*--composer-edge-top:\s*var\(--composer-focus-edge\)/);
});

test('no Classic handle rule rounds the line again, at rest or while typing', () => {
  const rules = [...css.matchAll(/([^{}]*status-stack-toggle[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length >= 4);
  for (const [, selector, body] of rules) {
    const radius = body.match(/border-radius:\s*([^;]+)/)?.[1]?.trim();
    if (radius !== undefined) assert.equal(radius, '0', `${selector.trim()} must keep square ends`);
  }
});
