import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

const button = (html.match(/<button id="testConnectionButton"[\s\S]*?<\/button>/) || [''])[0];

test('the Settings connection test is the signal glyph alone', () => {
  assert.ok(button, 'testConnectionButton not found');
  assert.match(button, /data-icon="cellular-signal-3"/);
  // The word stays for screen readers and the tooltip, not on screen.
  assert.match(button, /class="settings-connection-test-label sr-only"/);
  assert.match(button, /title="/);
});

test('the signal glyph shows the live connection state in theme colours', () => {
  assert.match(js, /function renderTestConnectionSignal\(/);
  assert.match(js, /dataset\.signal = /);
  for (const level of ['strong', 'searching', 'lost', 'none']) {
    assert.match(css, new RegExp(`#testConnectionButton\\[data-signal="${level}"\\]`), `${level} needs a style`);
  }
  assert.match(css, /#testConnectionButton\[data-signal="strong"\][^{]*\{[^}]*var\(--hermes-accent/);
  assert.match(css, /#testConnectionButton\[data-signal="lost"\][^{]*\{[^}]*var\(--hermes-danger/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?#testConnectionButton/);
});

test('the result word is spoken and shown while the test runs and for a moment after it, then goes back to the glyph alone', () => {
  assert.match(button, /class="settings-connection-test-label sr-only" role="status" aria-live="polite"/);
  for (const state of ['is-testing', 'success', 'error']) {
    assert.match(css, new RegExp(`\\.settings-connection-test\\.${state} \\.settings-connection-test-label`), `${state} shows the word`);
  }
  const reveal = css.match(/\.settings-connection-test\.is-testing \.settings-connection-test-label,[\s\S]*?\{([^}]*)\}/)?.[1] || '';
  assert.match(reveal, /position:\s*static/);
  assert.match(reveal, /overflow:\s*visible/);
  assert.match(js, /setTestConnectionButtonLabel\(ok \? 'ONLINE' : 'FAILED'\)/);
  assert.match(js, /setTestConnectionButtonLabel\('TEST'\)/);
});

test('a finished test writes its result under the Settings title, in the same line Save uses', () => {
  const announce = js.match(/function announceTestConnectionResult\(ok\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(announce, /setSettingsSaveNote\('saved', t\('settings\.test\.connected'\)\)/);
  assert.match(announce, /setSettingsSaveNote\('warn', t\('settings\.test\.failed', \{ detail \}\)\)/);
  assert.match(announce, /currentConnectionTroubleshooting\(\)/);
  const flash = js.match(/function flashTestConnectionResult\(ok\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(flash, /announceTestConnectionResult\(ok\)/);
});

test('both result lines exist in every locale with the detail placeholder kept', async () => {
  const { SUPPORTED_LOCALES, loadLocaleMessages } = await import('../extension/lib/i18n-registry.mjs');
  const english = await loadLocaleMessages('en');
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    assert.equal(typeof catalog['settings.test.connected'], 'string', `${locale.id} connected`);
    assert.match(catalog['settings.test.failed'], /\{detail\}/, `${locale.id} failed keeps {detail}`);
    if (locale.id !== 'en') {
      assert.notEqual(catalog['settings.test.connected'], english['settings.test.connected'], `${locale.id} translated`);
      assert.notEqual(catalog['settings.test.failed'], english['settings.test.failed'], `${locale.id} translated`);
    }
  }
});
