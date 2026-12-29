import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const SELECTOR = 'html[data-panel-style="classic"] .generated-image-lightbox-actions :is(a, button):not(.generated-image-lightbox-zoom, .generated-image-lightbox-step)';

test('Classic viewer labels (100%, Download, Close) sit in the vertical middle of their buttons', () => {
  const at = css.indexOf(`${SELECTOR} {`);
  assert.notEqual(at, -1, 'Classic has its own centring rule for the text buttons');
  const rule = css.slice(at, css.indexOf('}', at));
  assert.match(rule, /display:\s*inline-flex/, 'the link and the buttons lay out the same way');
  assert.match(rule, /align-items:\s*center/);
  assert.match(rule, /line-height:\s*1;/);
  const [top, , bottom] = rule.match(/padding:\s*(\d+)px (\d+)px (\d+)px/).slice(1).map(Number);
  assert.equal(top - bottom, 1, 'the mono capitals ride high in their line box, so the top gets one pixel more');
});

test('the pixel icon buttons and the new look keep their own spacing', () => {
  const base = css.slice(css.indexOf('.generated-image-lightbox-actions a,\n.generated-image-lightbox-actions button {'));
  assert.match(base.slice(0, base.indexOf('}')), /padding:\s*6px 9px;/);
  assert.doesNotMatch(base.slice(0, base.indexOf('}')), /inline-flex/);
});
