import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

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

test('the action that turns control on stays the only bordered control in the card head and actions', () => {
  assert.match(html, /id="browserControlEnableButton" class="browser-control-action"/);
  assert.match(css, /\.browser-control-action\s*\{[^}]*border/);
});

test('the Status caption exists in all 21 locales', async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    assert.equal(typeof catalog['browser_control.status_caption'], 'string', locale.id);
    assert.ok(catalog['browser_control.status_caption'].length > 0, locale.id);
  }
});
