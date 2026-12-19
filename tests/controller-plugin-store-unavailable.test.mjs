import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { createControllerConnector } from '../extension/lib/controller-connector.mjs';
import { browserControlView } from '../extension/lib/browser-control-ui.mjs';
import { CONTROLLER_PLUGIN_STORE_PREFIX } from '../extension/lib/controller-protocol.mjs';
import { formatMessage } from '../extension/lib/i18n.mjs';

const CORE_REGISTER = 'http://127.0.0.1:8642/v1/browser-control/register';
const PLUGIN_REGISTER = 'http://127.0.0.1:8642/api/plugins/hermes-browser-extension/control/register';

const IDENTITY = Object.freeze({
  controllerId: 'controller-fixture',
  browserProfileId: 'browser-profile-fixture',
  hermesSessionId: 'stored-session-fixture',
  capabilities: ['browser_click', 'browser_snapshot'],
  product: { id: 'chromium', engine: 'chromium', label: 'Chromium browser' },
});
const SETTINGS = Object.freeze({
  connectionTransport: 'local-api',
  gatewayUrl: 'http://127.0.0.1:8642',
  apiKey: 'fixture-key',
});

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, async json() { return structuredClone(body); } };
}

function connectAgainst(routes, extraSettings = {}) {
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(url);
    return routes[url] || jsonResponse(404, { error: { message: 'Not found' } });
  };
  const connector = createControllerConnector({ fetchImpl, WebSocketImpl: class {} });
  const attempt = connector.connect({ settings: { ...SETTINGS, ...extraSettings }, identity: IDENTITY, onFrame: () => undefined, onClose: () => undefined });
  return { attempt, requests };
}

const REMOVE_CATALOG_COPY = 'hermes plugins remove hermes-browser-extension';
const INSTALL_FROM_REPOSITORY = 'hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable';
const LOCALES = ['ar', 'da', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt-BR', 'ru', 'th', 'tr', 'uk', 'vi', 'zh-CN', 'zh-TW'];

function assertRemovesBeforeInstalling(text, label) {
  const removeAt = text.indexOf(REMOVE_CATALOG_COPY);
  const installAt = text.indexOf(INSTALL_FROM_REPOSITORY);
  assert.ok(removeAt >= 0, `${label}: names the remove command`);
  assert.ok(installAt > removeAt, `${label}: installs from the repository after removing the catalog copy`);
  assert.doesNotMatch(text, /reinstall/i, label);
}

const STORE_REFUSAL = jsonResponse(503, { error: { code: 'session_db_unavailable', message: 'Session database unavailable.' } });

test('a plugin that cannot open the session store is named as a possible older copy, not a network fault', async () => {
  const { attempt, requests } = connectAgainst({ [PLUGIN_REGISTER]: STORE_REFUSAL });
  const error = await attempt.then(() => null, (failure) => failure);
  assert.ok(error, 'registration fails');
  assert.deepEqual(requests, [CORE_REGISTER, PLUGIN_REGISTER]);
  assert.ok(error.message.startsWith(CONTROLLER_PLUGIN_STORE_PREFIX), error.message);
  assert.match(error.message, /0\.4\.1/);
  assert.match(error.message, /hermes plugins list/);
  assertRemovesBeforeInstalling(error.message, 'thrown message');
});

test('the same 503 on Hermes core keeps the gateway message', async () => {
  const { attempt } = connectAgainst({ [CORE_REGISTER]: STORE_REFUSAL });
  const error = await attempt.then(() => null, (failure) => failure);
  assert.equal(error.message, 'Session database unavailable.');
});

test('the Control card shows the plugin store refusal as a translated detail that asks for attention', async () => {
  const { attempt } = connectAgainst({ [PLUGIN_REGISTER]: STORE_REFUSAL });
  const error = await attempt.then(() => null, (failure) => failure);
  const view = browserControlView({
    settings: { browserControlEnabled: true },
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: error.message } },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(view.state, 'reconnecting');
  assert.doesNotMatch(view.detail, /Could not reach the controller/);
  assert.match(view.detail, /session store/);
  assert.match(view.detail, /0\.4\.1/);
  assert.equal(view.attention, true);
  for (const locale of ['en', 'de', 'ja', 'ar', 'pt-BR', 'zh-TW']) {
    const source = readFileSync(new URL(`../extension/lib/locales/${locale}.mjs`, import.meta.url), 'utf8');
    assert.match(source, /"browser_control\.plugin_store_detail": "/, locale);
  }
  const english = readFileSync(new URL('../extension/lib/locales/en.mjs', import.meta.url), 'utf8');
  assert.ok(english.includes(JSON.stringify(view.detail)), 'the detail has a catalog entry');
  assertRemovesBeforeInstalling(view.detail, 'card detail');
});

test('every locale tells the reader to remove the catalog copy before installing from the repository, with the commands untranslated', async () => {
  const catalogs = await Promise.all(LOCALES.map((locale) => import(`../extension/lib/locales/${locale}.mjs`)));
  const english = catalogs[LOCALES.indexOf('en')].default['browser_control.plugin_store_detail'];
  LOCALES.forEach((locale, index) => {
    const text = catalogs[index].default['browser_control.plugin_store_detail'];
    assert.ok(text, locale);
    assertRemovesBeforeInstalling(text, locale);
    assert.match(text, /hermes plugins list/, locale);
    if (locale !== 'en') assert.notEqual(text, english, `${locale} is translated`);
  });
});

const LIST_PLUGINS = 'hermes plugins list';
const PROFILE_COMMANDS = [LIST_PLUGINS, REMOVE_CATALOG_COPY, INSTALL_FROM_REPOSITORY];
const ATLAS_PLUGIN_REGISTER = 'http://127.0.0.1:8642/p/atlas/api/plugins/hermes-browser-extension/control/register';

test('a named bot gets the plugin commands for its own profile', async () => {
  const { attempt, requests } = connectAgainst({ [ATLAS_PLUGIN_REGISTER]: STORE_REFUSAL }, { activeProfile: 'atlas' });
  const error = await attempt.then(() => null, (failure) => failure);
  assert.ok(requests.includes(ATLAS_PLUGIN_REGISTER), requests.join(' '));
  assert.ok(error.message.startsWith(CONTROLLER_PLUGIN_STORE_PREFIX), error.message);
  for (const command of PROFILE_COMMANDS) assert.ok(error.message.includes(`${command} --profile atlas`), `${command}: ${error.message}`);
  assertRemovesBeforeInstalling(error.message, 'thrown message for a named bot');

  const view = browserControlView({
    settings: { browserControlEnabled: true, activeProfile: 'atlas' },
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: error.message } },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(view.detailKey, 'browser_control.plugin_store_profile_detail');
  assert.deepEqual(view.detailParams, { profile: 'atlas' });
  for (const command of PROFILE_COMMANDS) assert.ok(view.detail.includes(`${command} --profile atlas`), command);
  assert.equal(view.attention, true);
  const catalogs = await Promise.all(LOCALES.map((locale) => import(`../extension/lib/locales/${locale}.mjs`)));
  LOCALES.forEach((locale, index) => {
    const shown = formatMessage(catalogs[index].default[view.detailKey], view.detailParams, locale);
    for (const command of PROFILE_COMMANDS) assert.ok(shown.includes(`${command} --profile atlas`), `${locale}: ${command}`);
    assertRemovesBeforeInstalling(shown, locale);
    assert.doesNotMatch(shown, /\{profile\}/, locale);
  });
  assert.equal(formatMessage(catalogs[LOCALES.indexOf('en')].default[view.detailKey], view.detailParams, 'en'), view.detail);
});

test('the default profile keeps the plain commands, and a name that is not a plain token is shown as a placeholder', async () => {
  for (const activeProfile of ['', 'default']) {
    const { attempt } = connectAgainst({ [PLUGIN_REGISTER]: STORE_REFUSAL }, { activeProfile });
    const error = await attempt.then(() => null, (failure) => failure);
    assert.doesNotMatch(error.message, /--profile/, JSON.stringify(activeProfile));
    const view = browserControlView({
      settings: { browserControlEnabled: true, activeProfile },
      status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: error.message } },
    });
    assert.equal(view.detailKey, undefined);
    assert.doesNotMatch(view.detail, /--profile/);
  }
  const view = browserControlView({
    settings: { browserControlEnabled: true, activeProfile: 'two words; rm' },
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: CONTROLLER_PLUGIN_STORE_PREFIX } },
  });
  assert.deepEqual(view.detailParams, { profile: '<name>' });
  assert.ok(view.detail.includes(`${REMOVE_CATALOG_COPY} --profile <name>`));
});

test('every locale has a named-bot version of the refusal that differs only by the profile on each command', async () => {
  const catalogs = await Promise.all(LOCALES.map((locale) => import(`../extension/lib/locales/${locale}.mjs`)));
  const english = catalogs[LOCALES.indexOf('en')].default['browser_control.plugin_store_profile_detail'];
  LOCALES.forEach((locale, index) => {
    const plain = catalogs[index].default['browser_control.plugin_store_detail'];
    const named = catalogs[index].default['browser_control.plugin_store_profile_detail'];
    assert.ok(named, locale);
    for (const command of PROFILE_COMMANDS) assert.ok(named.includes(`${command} --profile {profile}`), `${locale}: ${command}`);
    assert.equal(named.replaceAll(' --profile {profile}', ''), plain, `${locale} matches the default-profile text`);
    if (locale !== 'en') assert.notEqual(named, english, `${locale} is translated`);
  });
});
