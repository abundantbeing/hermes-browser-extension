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

test('a finished test swaps the glyph for a check or an alert icon, with no word on screen', () => {
  assert.match(button, /class="settings-connection-test-result"[^>]*data-icon="check"/);
  assert.match(button, /class="settings-connection-test-result"[^>]*data-icon="square-alert"/);
  assert.match(css, /\.settings-connection-test-result \{[^}]*display: none/);
  assert.match(css, /#testConnectionButton\.success \.settings-connection-test-icon,\s*#testConnectionButton\.error \.settings-connection-test-icon \{ display: none; \}/);
  assert.match(css, /#testConnectionButton\.success \.settings-connection-test-result\[data-icon="check"\] \{ display: block; color: var\(--hermes-accent/);
  assert.match(css, /#testConnectionButton\.error \.settings-connection-test-result\[data-icon="square-alert"\] \{ display: block; color: var\(--hermes-danger/);
  assert.doesNotMatch(css, /\.settings-connection-test\.(is-testing|success|error) \.settings-connection-test-label/, 'the word never leaves sr-only');
  assert.match(js, /setTestConnectionButtonLabel\('idle'\)/);
  assert.doesNotMatch(js, /setTestConnectionButtonLabel\(ok \?/);
});

test('a finished test writes its result under the Settings title, in the same line Save uses', () => {
  const announce = js.match(/function announceTestConnectionResult\(ok, detail = ''\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(announce, /testConnectionResultNote\(ok, \{/);
  assert.match(announce, /setSettingsSaveNote\(note\.kind, t\(note\.key, note\.params\)\)/);
  assert.match(announce, /currentConnectionTroubleshooting\(\)/);
  const flash = js.match(/function flashTestConnectionResult\(ok, \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(flash, /announceTestConnectionResult\(ok, detail\)/);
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
