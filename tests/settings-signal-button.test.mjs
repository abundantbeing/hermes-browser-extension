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
  assert.match(css, /#testConnectionButton\.success \.settings-connection-test-icon,\s*#testConnectionButton\.error \.settings-connection-test-icon,[^{]*\{ display: none; \}/);
  assert.match(css, /#testConnectionButton\.success \.settings-connection-test-result\[data-icon="check"\],[^{]*\{ display: block; color: var\(--hermes-accent/);
  assert.match(css, /#testConnectionButton\.error \.settings-connection-test-result\[data-icon="square-alert"\],[^{]*\{ display: block; color: var\(--hermes-danger/);
  assert.doesNotMatch(css, /\.settings-connection-test\.(is-testing|success|error) \.settings-connection-test-label/, 'the word never leaves sr-only');
  assert.match(js, /setTestConnectionButtonLabel\('idle'\)/);
  assert.doesNotMatch(js, /setTestConnectionButtonLabel\(ok \?/);
});

test('a finished test puts its result in the button tooltip and a polite live region, not under the Settings title', () => {
  const announce = js.match(/function announceTestConnectionResult\(ok, detail = ''\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(announce, /testConnectionResultTip\(ok, \{/);
  assert.match(announce, /renderTestConnectionTip\(t\(tip\.key, tip\.params\)\)/);
  assert.doesNotMatch(announce, /setSettingsSaveNote/);
  const tip = js.match(/function renderTestConnectionTip\(text = ''\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(tip, /els\.testConnectionButton\.title = text \|\| t\('ui\.test\.the\.current\.hermes\.connection'\)/);
  assert.match(tip, /els\.testConnectionAnnouncement\.textContent = text/);
  assert.match(html, /<body>\s*<span id="testConnectionAnnouncement" class="sr-only" role="status" aria-live="polite"><\/span>/, 'the live region sits outside Settings so the startup screen announces too');
  assert.doesNotMatch(button, /role="status"/);
  const edit = js.match(/function handleSettingsFormEdit\(event\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(edit, /renderTestConnectionTip\(\);/, 'an edit clears the old result from the tooltip');
  const run = js.match(/async function testConnection\(\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.ok(run.indexOf('renderTestConnectionTip();') < run.indexOf('setTestConnectionBusy(true);'), 'a new test clears the old result first');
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

test('the startup Test connection button shows the same result icons and keeps the result in its dock tooltip', () => {
  const startup = (html.match(/<button id="startupTestConnectionButton"[\s\S]*?<\/button>/) || [''])[0];
  assert.match(startup, /class="settings-connection-test-result"[^>]*data-icon="check"/);
  assert.match(startup, /class="settings-connection-test-result"[^>]*data-icon="square-alert"/);
  assert.match(css, /#startupTestConnectionButton\.success svg\[data-icon="cellular-signal-3"\]/);
  assert.match(css, /#startupTestConnectionButton\.success \.settings-connection-test-result\[data-icon="check"\]/);
  assert.match(css, /#startupTestConnectionButton\.error \.settings-connection-test-result\[data-icon="square-alert"\]/);
  const tip = js.match(/function renderTestConnectionTip\(text = ''\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(tip, /testConnectionTipText = text;/);
  assert.match(tip, /startupButton\?\.dataset\.tip\) startupButton\.dataset\.tip = text \|\| t\(testConnectionButtonLabelKey\('idle', \{ startup: true \}\)\)/);
  assert.match(js, /if \(button\.dataset\.tip\) button\.dataset\.tip = testConnectionTipText \|\| nextLabel;/, 'the flash reset keeps the result in the tip');
});

test('a long result wraps inside the panel in the startup dock tooltip', () => {
  const rule = css.match(/\.startup-actions #startupTestConnectionButton\[data-tip\]::after \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /max-width: min\(280px, calc\(100vw - 96px\)\)/);
  assert.match(rule, /white-space: normal/);
  assert.match(rule, /overflow-wrap: anywhere/);
});
