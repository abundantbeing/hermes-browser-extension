import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { JSDOM } from 'jsdom';

import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const read = (file) => readFileSync(new URL(`../extension/${file}`, import.meta.url), 'utf8');
const html = read('sidepanel.html');
const css = read('sidepanel.css');

const rule = (selector) => {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `${selector} rule exists`);
  return css.slice(start, css.indexOf('}', start));
};

test('the Hermes Control state is a labelled status readout, not a pill that looks like a switch', () => {
  assert.match(html, /<span class="browser-control-status"><span class="browser-control-status-caption" data-i18n="browser_control\.status_caption">Status<\/span><span id="browserControlState" class="browser-control-state">OFF<\/span><\/span>/);
  const readout = rule('.browser-control-state');
  assert.match(readout, /border:\s*0/);
  assert.match(readout, /background:\s*none/);
  assert.match(readout, /padding:\s*0/);
  assert.doesNotMatch(readout, /min-height|min-width/);
  assert.doesNotMatch(rule('.browser-control-state[data-state="ready"]'), /border|background/);
});

// The panel as the browser cascades it: the real markup with the real stylesheet.
function renderedPanel(extraCss = '') {
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '');
  const dom = new JSDOM(markup.replace('</head>', `<style>${css}${extraCss}</style></head>`));
  const border = (id) => {
    const style = dom.window.getComputedStyle(dom.window.document.getElementById(id));
    return { width: style.borderTopWidth, style: style.borderTopStyle };
  };
  return { border };
}

test('the action that turns control on is drawn with a real border and the status readout with none', () => {
  assert.match(html, /id="browserControlEnableButton" class="browser-control-action"/);
  const panel = renderedPanel();
  const action = panel.border('browserControlEnableButton');
  assert.notEqual(action.style, 'none', 'the Enable control action has a border style');
  assert.ok(Number.parseFloat(action.width) > 0, `the Enable control action border is wider than 0 (${action.width})`);
  const status = panel.border('browserControlState');
  assert.ok(status.style === 'none' || Number.parseFloat(status.width) === 0, 'the status readout has no border');
  // The check reads the cascade: a later rule that drops the action's border is caught.
  const dropped = renderedPanel('.browser-control-action { border: 0; }').border('browserControlEnableButton');
  assert.ok(dropped.style === 'none' || Number.parseFloat(dropped.width) === 0, 'a dropped border reads as none');
});

test('the Status readout moves below the title when space runs out instead of crowding it', () => {
  const row = rule('.browser-control-title-row');
  assert.match(row, /display:\s*flex/);
  assert.match(row, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(row, /grid-template-columns/, 'no fixed auto column that can squeeze the title to zero');
  const title = rule('.browser-control-title-row > h5');
  assert.match(title, /flex:\s*1 1 auto/, 'the title keeps its own width before the readout wraps');
  assert.match(title, /min-width:\s*0/);
  const status = rule('.browser-control-status');
  assert.match(status, /flex-wrap:\s*wrap/, 'caption and state wrap inside a very narrow panel');
  assert.match(status, /max-width:\s*100%/);
});

test('the Status caption exists in all 21 locales', async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    assert.equal(typeof catalog['browser_control.status_caption'], 'string', locale.id);
    assert.ok(catalog['browser_control.status_caption'].length > 0, locale.id);
  }
});
