import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { selectorSpecificity } from '../scripts/check-layout-guards.mjs';
import { OVERLAY_SCROLLBAR_CSS } from '../extension/lib/overlay-scrollbar.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('extension/lib/new-look-scrollbar.css');
const html = read('extension/sidepanel.html');

function rules(text) {
  const { window } = new JSDOM(`<style>${text}</style>`);
  const out = [];
  const walk = (list, parents) => {
    for (const rule of list) {
      if (rule.selectorText) out.push({ selector: rule.selectorText, style: rule.style, parents });
      else if (rule.cssRules) walk(rule.cssRules, [...parents, rule.conditionText]);
    }
  };
  walk(window.document.styleSheets[0].cssRules, []);
  return out;
}

const find = (list, selector, parent = null) => list.find((rule) => rule.selector === selector && (parent === null ? !rule.parents.length : rule.parents.includes(parent)));

test('the new look has one scrollbar: a 10px bar, dotted track, thumb 4px wide in the accent, brighter on hover', () => {
  const list = rules(css);
  const bar = find(list, ':root[data-panel-style="new"] ::-webkit-scrollbar');
  assert.equal(bar.style.width, '10px');
  assert.equal(bar.style.height, '10px');
  const track = find(list, ':root[data-panel-style="new"] ::-webkit-scrollbar-track');
  assert.match(track.style.background, /linear-gradient\(var\(--look-scroll-line\) 50%, transparent 0/);
  const thumb = find(list, ':root[data-panel-style="new"] ::-webkit-scrollbar-thumb');
  assert.equal(thumb.style.borderWidth || thumb.style.getPropertyValue('border-top-width'), '3px');
  assert.match(thumb.style.background, /var\(--look-scroll-thumb\) padding-box/);
  assert.match(find(list, ':root[data-panel-style="new"] ::-webkit-scrollbar-thumb:hover').style.background, /--look-scroll-thumb-hover/);
  assert.match(css, /--look-scroll-thumb: color-mix\(in srgb, var\(--look-scroll-accent\) 38%, var\(--look-scroll-line-strong\)\)/);
});

test('the one rule outranks every older per-scroller rule and loads after them', () => {
  assert.deepEqual(selectorSpecificity(':root[data-panel-style="new"] ::-webkit-scrollbar-thumb'), [0, 2, 1]);
  for (const older of ['.messages::-webkit-scrollbar-thumb', '.message-content pre::-webkit-scrollbar-thumb', '[data-overlay-scroll]::-webkit-scrollbar']) {
    const [a, b, c] = selectorSpecificity(older);
    assert.ok(a === 0 && (b < 2 || (b === 2 && c < 1)), `${older} is weaker`);
  }
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((match) => match[1]);
  const own = links.indexOf('lib/new-look-scrollbar.css');
  assert.ok(own >= 0);
  for (const later of links.slice(own + 1)) {
    assert.doesNotMatch(readFileSync(new URL(`../extension/${later}`, import.meta.url), 'utf8'), /::-webkit-scrollbar|scrollbar-(?:width|color)/, `${later} loads after the one rule, so it styles no scrollbar`);
  }
});

test('the floating thumb gives way to the real bar in the new look, so nothing runs under it', () => {
  assert.match(OVERLAY_SCROLLBAR_CSS, /\[data-overlay-scroll\]::-webkit-scrollbar \{ display:none;/);
  const list = rules(css);
  const area = find(list, ':root[data-panel-style="new"] [data-overlay-scroll]');
  assert.equal(area.style.getPropertyValue('scrollbar-width'), 'auto');
  assert.equal(area.style.getPropertyValue('scrollbar-gutter'), '', 'the real bar takes its own room only while it shows, so no empty strip is kept and nothing sits under it');
  assert.equal(find(list, ':root[data-panel-style="new"] [data-overlay-scroll]::-webkit-scrollbar').style.display, 'block');
  const thumb = list.find((rule) => rule.selector.includes('[data-overlay-scroll="shown"]::before'));
  assert.equal(thumb.style.display, 'none');
});

test('Firefox gets the same colours through scrollbar-width and scrollbar-color, and Chrome never sees them', () => {
  const list = rules(css);
  const condition = 'not selector(::-webkit-scrollbar)';
  assert.equal(find(list, ':where(:root[data-panel-style="new"]) *', condition).style.getPropertyValue('scrollbar-width'), 'thin');
  assert.match(find(list, ':root[data-panel-style="new"] *', condition).style.getPropertyValue('scrollbar-color'), /var\(--look-scroll-thumb\) transparent/);
  for (const rule of list.filter((entry) => !entry.parents.length)) {
    assert.ok(!/^(thin|none)$/.test(rule.style.getPropertyValue('scrollbar-width')), `${rule.selector} would switch Chrome off the styled bar`);
    assert.equal(rule.style.getPropertyValue('scrollbar-color'), '', `${rule.selector} sets scrollbar-color outside @supports`);
  }
});
