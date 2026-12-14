import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  TEST_CONNECTION_LABEL_KEYS,
  apiKeyProbeVerdict,
  createSettingsEditClock,
  testConnectionButtonLabelKey,
  testConnectionResultNote,
} from '../extension/lib/connection-test-result.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const fnBody = (name) => js.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`))?.[0] || '';

test('reads work but Hermes refuses writes: the note carries the refusal, not the gateway address', () => {
  const refusal = 'Hermes answers this browser\'s reads but refuses its messages: chrome-extension://abc is not in API_SERVER_CORS_ORIGINS.';
  const note = testConnectionResultNote(false, {
    detail: refusal,
    troubleshooting: '', // still connected, so there is nothing to troubleshoot
    probeDetail: 'http://127.0.0.1:8642',
    fallback: 'Not connected to Hermes',
  });
  assert.deepEqual(note, { kind: 'warn', key: 'settings.test.failed', params: { detail: refusal } });
});

test('Save rejected before the test: the note carries the save error', () => {
  const note = testConnectionResultNote(false, {
    detail: 'Agent ports must be numbers from 1 to 65535, separated by commas.',
    troubleshooting: 'Start Hermes Gateway.',
    probeDetail: 'http://127.0.0.1:8642',
    fallback: 'Not connected to Hermes',
  });
  assert.equal(note.params.detail, 'Agent ports must be numbers from 1 to 65535, separated by commas.');
});

test('no explicit reason: troubleshooting, then the probe detail, then the fallback', () => {
  assert.equal(testConnectionResultNote(false, { troubleshooting: 'T', probeDetail: 'P', fallback: 'F' }).params.detail, 'T');
  assert.equal(testConnectionResultNote(false, { probeDetail: 'P', fallback: 'F' }).params.detail, 'P');
  assert.equal(testConnectionResultNote(false, { fallback: 'F' }).params.detail, 'F');
  assert.deepEqual(testConnectionResultNote(true, { detail: 'ignored' }), { kind: 'saved', key: 'settings.test.connected', params: {} });
});

test('an edit while the test runs makes its result stale', () => {
  const clock = createSettingsEditClock();
  const untouched = clock.start();
  assert.equal(untouched(), true);
  const edited = clock.start();
  clock.edited();
  assert.equal(edited(), false, 'the address changed after the test started');
  assert.equal(untouched(), false);
  assert.equal(clock.start()(), true, 'a test started after the edit is current');
});

test('the button states come from the catalog and are translated in every locale', async () => {
  const english = await loadLocaleMessages('en');
  assert.equal(testConnectionButtonLabelKey('idle'), 'ui.test.984816fd');
  assert.equal(testConnectionButtonLabelKey('idle', { startup: true }), 'ui.test.connection.f7dafbab');
  for (const state of ['testing', 'online', 'failed']) {
    assert.equal(testConnectionButtonLabelKey(state, { startup: true }), TEST_CONNECTION_LABEL_KEYS[state]);
  }
  assert.equal(english[TEST_CONNECTION_LABEL_KEYS.testing], 'TESTING');
  assert.equal(english[TEST_CONNECTION_LABEL_KEYS.online], 'ONLINE');
  assert.equal(english[TEST_CONNECTION_LABEL_KEYS.failed], 'FAILED');
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    for (const key of Object.values(TEST_CONNECTION_LABEL_KEYS)) {
      assert.equal(typeof catalog[key], 'string', `${locale.id} ${key}`);
      assert.ok(catalog[key].length > 0, `${locale.id} ${key}`);
    }
    if (locale.id !== 'en') {
      for (const state of ['testing', 'online', 'failed']) {
        assert.notEqual(catalog[TEST_CONNECTION_LABEL_KEYS[state]], english[TEST_CONNECTION_LABEL_KEYS[state]], `${locale.id} translates ${state}`);
      }
    }
  }
});

test('sidepanel wires the helpers: no English state words, failure detail passed through, stale results skipped', () => {
  const label = fnBody('setTestConnectionButtonLabel');
  assert.match(label, /t\(testConnectionButtonLabelKey\(state, \{ startup: button === els\.startupTestConnectionButton \}\)\)/);
  assert.doesNotMatch(js, /setTestConnectionButtonLabel\('(TEST|TESTING|ONLINE|FAILED)'\)/);
  assert.doesNotMatch(js, /'TEST CONNECTION'/);
  const flash = fnBody('flashTestConnectionResult');
  assert.match(flash, /function flashTestConnectionResult\(ok, \{ detail = '', isCurrent = \(\) => true \} = \{\}\)/);
  assert.match(flash, /if \(isCurrent\(\)\) announceTestConnectionResult\(ok, detail\)/);
  const run = fnBody('testConnection');
  assert.match(run, /const resultIsCurrent = settingsEditClock\.start\(\);/);
  assert.match(run, /flashTestConnectionResult\(false, \{ detail: error\?\.message \|\| String\(error\), isCurrent: resultIsCurrent \}\)/, 'a rejected Save keeps its error');
  assert.match(run, /failureDetail = refusalDetail;/, 'an origin refusal keeps its reason');
  assert.match(run, /flashTestConnectionResult\(ok, \{ detail: ok \? '' : failureDetail \|\| currentConnectionTroubleshooting\(\) \|\| caughtDetail, isCurrent: resultIsCurrent \}\)/);
  assert.match(fnBody('handleSettingsFormEdit'), /settingsEditClock\.edited\(\);/);
});

test('a key Hermes refuses on an authenticated route fails the test; other answers leave the verdict to the rest of the test', () => {
  assert.equal(apiKeyProbeVerdict(401), 'rejected');
  assert.equal(apiKeyProbeVerdict(403), 'rejected');
  for (const status of [200, 404, 405, 500, 502, 0, undefined]) {
    assert.equal(apiKeyProbeVerdict(status), 'accepted', String(status));
  }
});

test('Test connection checks the API key on /v1/models, since /health answers without one', () => {
  const run = fnBody('testConnection');
  const probe = run.match(/if \(!dashboardAttached && hermesGatewayKey\(\)\) \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(probe, /apiFetch\('\/v1\/models', \{ method: 'GET', cache: 'no-store' \}\)\.catch\(\(\) => null\)/);
  assert.match(probe, /apiKeyProbeVerdict\(keyProbe\.status\) === 'rejected'/);
  assert.match(probe, /failureDetail = t\('settings\.test\.key_rejected', \{ status: keyProbe\.status \}\)/);
  assert.match(probe, /keyError\.httpStatus = keyProbe\.status;\s*throw keyError;/);
  assert.ok(run.indexOf(probe) < run.indexOf('await loadGatewayCapabilities('), 'the key is checked before the capability fallback swallows a 401');
});

test('the rejected key reason exists in every locale, translated, with the status kept', async () => {
  const english = await loadLocaleMessages('en');
  assert.match(english['settings.test.key_rejected'], /\{status\}/);
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    assert.match(catalog['settings.test.key_rejected'] || '', /\{status\}/, locale.id);
    if (locale.id !== 'en') assert.notEqual(catalog['settings.test.key_rejected'], english['settings.test.key_rejected'], `${locale.id} translated`);
  }
});
