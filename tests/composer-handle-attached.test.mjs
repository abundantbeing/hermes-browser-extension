import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panelCss = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const newLookCss = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');
const layoutCss = readFileSync(new URL('../extension/lib/panel-layout.css', import.meta.url), 'utf8');

function rule(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `${selector} has a rule`);
  return css.slice(start, css.indexOf('}', start));
}

test('the status handle is a short line centred on the chat box top border', () => {
  const handle = rule(panelCss, '.status-stack-toggle');
  const top = Number(/top:\s*(-?\d+)px/.exec(handle)?.[1]);
  const height = Number(/\bheight:\s*(\d+)px/.exec(handle)?.[1]);
  assert.ok(top < 0 && top + height > 0, 'the hit area straddles the border');
  assert.ok(Math.abs(top + height / 2 + 1) <= 1, 'the line is centred on the one pixel border');
  assert.match(handle, /background:\s*transparent/);
  const line = rule(panelCss, '.status-stack-toggle::before');
  assert.match(line, /width:\s*28px/);
  assert.match(line, /height:\s*3px/);
  assert.match(line, /background:\s*currentColor/);
});

test('the handle draws no tab, bump or fill behind the line', () => {
  assert.equal(panelCss.includes('.status-stack-toggle::after'), false);
  assert.equal(newLookCss.includes('.status-stack-toggle::after'), false);
});

test('the dock draws no full width line above the chat box', () => {
  assert.match(rule(panelCss, '.bottom-dock'), /border-top:\s*0;/);
});

test('the status row slides open and shut, and stays still with reduced motion', () => {
  assert.match(rule(panelCss, '#composerStatusStack'), /transition:\s*max-height/);
  const shut = rule(panelCss, '.composer.status-stack-collapsed #composerStatusStack');
  assert.match(shut, /max-height:\s*0/);
  assert.match(shut, /visibility:\s*hidden/);
  const reduced = panelCss.slice(panelCss.indexOf('@media (prefers-reduced-motion: reduce) {\n  .status-stack-toggle,'));
  assert.match(reduced.slice(0, 200), /#composerStatusStack,\s*\n\s*\.composer\.status-stack-collapsed #composerStatusStack \{ transition: none; \}/);
});

test('the new look has no handle and no row above the chat box', () => {
  assert.match(layoutCss, /html\[data-panel-style="new"\] \.status-stack-toggle,\nhtml\[data-panel-style="new"\] #composerStatusStack \{ display: none !important; \}/);
});

test('a folded row in Classic never hides the preview or tab menu in the new look', () => {
  assert.doesNotMatch(panelCss, /^\.composer\.status-stack-collapsed #contextPreview/m);
  assert.match(panelCss, /html:not\(\[data-panel-style="new"\]\) \.composer\.status-stack-collapsed #contextPreview/);
});
