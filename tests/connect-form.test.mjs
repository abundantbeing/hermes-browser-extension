import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { KEY_COMMAND, WEB_COMMAND, connectView, createConnectForm } from '../extension/lib/connect-form.mjs';
import { CONNECT_PLACES, CONNECT_STEPS } from '../extension/lib/connect-route.mjs';
import { findCloudAgentTab } from '../extension/lib/cloud-agent-tab.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const html = fs.readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

test('a Hermes with sign-in never shows a key field or a command', () => {
  const view = connectView({ step: CONNECT_STEPS.SIGN_IN, found: { providers: ['nous'] } });
  assert.equal(view.buttonKey, 'account.sign_in_nous');
  assert.equal(view.showKey, false);
  assert.equal(view.command, '');
});

test('each dead end names the one thing to do next', () => {
  assert.equal(connectView({ step: CONNECT_STEPS.KEY }).command, KEY_COMMAND);
  assert.equal(connectView({ step: CONNECT_STEPS.NOT_FOUND }).command, WEB_COMMAND);
  assert.equal(connectView({ step: CONNECT_STEPS.WEB, problem: 'web-signed-out' }).command, WEB_COMMAND);
  const remote = connectView({ place: CONNECT_PLACES.REMOTE, step: CONNECT_STEPS.NOT_FOUND, address: ' nas ' });
  assert.equal(remote.command, '', 'a command for this computer would not start a remote Hermes');
  assert.deepEqual(remote.statusValues, { address: 'nas' });
});

test('a wrong key keeps the key field and says so', () => {
  const view = connectView({ step: CONNECT_STEPS.KEY, problem: 'key-wrong' });
  assert.equal(view.showKey, true);
  assert.equal(view.failed, true);
  assert.equal(view.statusKey, 'connect.key_wrong');
});

test('the window follows its state, and arrow keys move between the places', () => {
  const { document, window } = parseHTML(html);
  const panel = document.getElementById('connectPanel');
  const chosen = [];
  let pressed = 0;
  const form = createConnectForm({ panel, translate: (key) => key, onPlace: (place) => chosen.push(place), onAddress: () => {}, onPress: () => { pressed += 1; }, copyText: async () => true });
  form.render({ place: CONNECT_PLACES.REMOTE, step: '' });
  assert.equal(document.getElementById('connectAddressField').hidden, false);
  assert.equal(document.querySelector('[data-connect-place="remote"]').getAttribute('aria-checked'), 'true');
  form.render({ place: CONNECT_PLACES.LOCAL, step: CONNECT_STEPS.KEY });
  assert.equal(document.getElementById('connectAddressField').hidden, true);
  assert.equal(document.getElementById('connectKeyField').hidden, false);
  assert.equal(document.getElementById('connectCommandText').textContent, KEY_COMMAND);
  const arrow = new window.Event('keydown', { bubbles: true, cancelable: true });
  arrow.key = 'ArrowRight';
  document.querySelector('[data-connect-place="local"]').dispatchEvent(arrow);
  assert.deepEqual(chosen, ['remote']);
  document.getElementById('connectButton').click();
  assert.equal(pressed, 1);
});

test('the Hermes Cloud agent tab is found without being the active one, and two agents are never guessed between', async () => {
  const tab = (id, host, active = false) => ({ id, active, status: 'complete', url: `https://${host}.agents.nousresearch.com/`, windowId: 1 });
  const found = (tabs) => findCloudAgentTab({ tabsApi: { query: async () => tabs } });
  assert.equal((await found([tab(4, 'one')])).tabId, 4);
  assert.equal(await found([tab(4, 'one'), tab(5, 'two')]), null);
  assert.equal((await found([tab(4, 'one'), tab(5, 'two', true)])).tabId, 5);
  assert.equal(await found([]), null);
});

test('every Connect message exists in all 21 languages with its placeholders', async () => {
  const english = await loadLocaleMessages('en');
  const keys = Object.keys(english).filter((key) => /^connect\.(place|address|found|not_found|key|cloud|web|lead|searching|cop)/.test(key));
  assert.ok(keys.length >= 23);
  const names = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    for (const key of keys) assert.deepEqual(names(catalog[key]), names(english[key]), `${locale.id} ${key}`);
  }
});
