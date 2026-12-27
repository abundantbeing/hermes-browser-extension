import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import { createI18nRuntime } from '../extension/lib/i18n.mjs';
import { materializeSessionRoute, sessionRouteError } from '../extension/lib/session-materialization.mjs';
import { PROFILE_KEY_REFUSAL_KEY, profileKeyRefused, profileKeyRefusalMessage } from '../extension/lib/profile-key-refusal.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

test('a 401 on a named profile other than default is a profile key refusal', () => {
  assert.equal(profileKeyRefused({ status: 401, profile: 'scout' }), true);
  assert.equal(profileKeyRefused({ status: '401', profile: ' scout ' }), true);
  assert.equal(profileKeyRefused({ status: 401, profile: 'default' }), false);
  assert.equal(profileKeyRefused({ status: 401, profile: '' }), false);
  assert.equal(profileKeyRefused({ status: 403, profile: 'scout' }), false);
  assert.equal(profileKeyRefused({ status: 500, profile: 'scout' }), false);
});

test('the message names the profile, its route and the fix', () => {
  assert.equal(
    profileKeyRefusalMessage(' scout '),
    "Hermes refused this key for scout. Hermes answers /p/scout/ only with that profile's own API_SERVER_KEY. Add the key this browser uses to that profile's .env as API_SERVER_KEY, then restart the gateway.",
  );
});

test('the message comes from the translate function the panel passes in', () => {
  const calls = [];
  const translate = (key, params) => {
    calls.push([key, params]);
    return `translated ${params.name}`;
  };
  assert.equal(profileKeyRefusalMessage('scout', translate), 'translated scout');
  assert.deepEqual(calls, [[PROFILE_KEY_REFUSAL_KEY, { name: 'scout' }]]);
});

test('every locale has the message with the profile name, route, .env and API_SERVER_KEY', async () => {
  assert.equal(SUPPORTED_LOCALES.length, 21);
  const english = (await loadLocaleMessages('en'))[PROFILE_KEY_REFUSAL_KEY];
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    const text = messages[PROFILE_KEY_REFUSAL_KEY];
    assert.equal(typeof text, 'string', `${locale.id} has the key`);
    assert.match(text, /\{name\}/, `${locale.id} keeps the {name} placeholder`);
    for (const literal of ['/p/{name}/', '.env', 'API_SERVER_KEY', 'Hermes']) {
      assert.ok(text.includes(literal), `${locale.id} keeps ${literal}`);
    }
    if (locale.id !== 'en') assert.notEqual(text, english, `${locale.id} is translated`);
    const runtime = createI18nRuntime({ documentRef: null, storageArea: null, storageEvents: null });
    await runtime.setLocale(locale.id);
    const shown = profileKeyRefusalMessage('scout', runtime.t);
    assert.equal(shown, text.replaceAll('{name}', 'scout'), `${locale.id} fills the name in`);
  }
});

test('a 401 from the profile session route reaches askHermes as a profile key refusal', async () => {
  const apiFetch = async () => new Response('{"error":{"message":"Invalid gateway API key (API_SERVER_KEY)"}}', { status: 401 });
  await assert.rejects(materializeSessionRoute({
    apiFetch,
    sessionPath: '/api/sessions/hermes-browser-extension-1',
    createBody: () => ({}),
    failure: (details) => sessionRouteError({ ...details, message: 'x' }),
  }), (error) => {
    assert.equal(error.httpStatus, 401);
    assert.equal(profileKeyRefused({ status: error.httpStatus, profile: 'scout' }), true);
    return true;
  });
});

test('the Bot chat lookup and the send share the same message', () => {
  const lookup = source.match(/async function listBotChatRowsViaGateway\([\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(lookup, /profileKeyRefused\(\{ status: response\.status, profile: name \}\)/);
  assert.match(lookup, /throw new Error\(profileKeyRefusalMessage\(name, t\)\)/);
  assert.doesNotMatch(source, /`Hermes refused this key for/);
});

test('a refused send shows the message in the chat once, keeps the draft and leaves the send button alone', () => {
  const reporter = source.match(/function reportProfileKeyRefusal\(profile\) \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(reporter, /addMessage\('system', detail, \{ persist: false \}\)/);
  assert.match(reporter, /els\.messages\.lastElementChild/);
  assert.doesNotMatch(reporter, /els\.input\.value|sendButton|inlineSendButton|disabled/);

  const prepareCatch = source.match(/async function askHermes\([\s\S]*?\n {2}\} catch \(error\) \{\n {4}activeRunControl = markRunTerminal\(activeRunControl, 'failed'\);\n {4}sending = false;[\s\S]*?\n {2}\}\n/)?.[0] || '';
  const branch = prepareCatch.indexOf('profileKeyRefused({ status: error?.httpStatus, profile: settings.activeProfile })');
  assert.ok(branch > 0, 'askHermes must check for a profile key refusal');
  assert.match(prepareCatch, /reportProfileKeyRefusal\(settings\.activeProfile\);\s*return false;/);
  assert.ok(branch < prepareCatch.indexOf("setStatus('error', 'Could not start Hermes session'"), 'handled before the generic setup error');
  assert.doesNotMatch(prepareCatch, /els\.input\.value = ''/);

  const ask = source.match(/async function askHermes\([\s\S]*?\n\}\n/)?.[0] || '';
  assert.ok(ask.indexOf('reportProfileKeyRefusal(') < ask.indexOf("els.input.value = '';"), 'the draft is cleared only after the session is ready');
});
