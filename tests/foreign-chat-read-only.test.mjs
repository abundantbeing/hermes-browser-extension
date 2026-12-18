import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { BOT_CHAT_TITLE } from '../extension/lib/bot-canonical-session.mjs';
import { GATEWAY_QUIRK } from '../extension/lib/gateway-quirks.mjs';
import { hermesRefusesForeignRestTurns, readOnlyForeignChatSource } from '../extension/lib/legacy-session-fork.mjs';
import { normalizeHermesSessions } from '../extension/lib/common.mjs';

const refusing = { transport: 'rest', gatewayRefuses: true };

test('a chat another Hermes app started is read only over REST on a gateway that refuses such turns', () => {
  assert.equal(readOnlyForeignChatSource({ id: 'desk-1', source: 'local' }, refusing), 'local');
  assert.equal(readOnlyForeignChatSource({ session: { id: 'cli-1', source: 'cli' } }, refusing), 'cli');
  assert.equal(readOnlyForeignChatSource({ id: 'tg-1', source: 'telegram' }, refusing), 'telegram');
});

test('the panel keeps chats it can send into writable', () => {
  assert.equal(readOnlyForeignChatSource({ id: 'desk-1', source: 'local' }, { transport: 'dashboard-ws', gatewayRefuses: true }), '');
  assert.equal(readOnlyForeignChatSource({ id: 'desk-1', source: 'local' }, { transport: 'rest', gatewayRefuses: false }), '');
  assert.equal(readOnlyForeignChatSource({ id: 'api-1', source: 'api_server' }, refusing), '');
  assert.equal(readOnlyForeignChatSource({ id: 'room-1', source: 'bot_room' }, refusing), '');
  assert.equal(readOnlyForeignChatSource({ id: 'hermes-browser-extension-1-a', source: 'local' }, refusing), '');
  assert.equal(readOnlyForeignChatSource({ id: 'bot-1', source: 'local', title: BOT_CHAT_TITLE }, refusing), '');
  assert.equal(readOnlyForeignChatSource(null, refusing), '');
});

test('a compressed Bot Chat stays writable after the session list replaces its row', () => {
  const [row] = normalizeHermesSessions({ data: [{ id: 'bot-2', source: 'local', title: 'Bot Chat #3', root_title: BOT_CHAT_TITLE }] });
  assert.equal(row.rootTitle, BOT_CHAT_TITLE);
  assert.equal(readOnlyForeignChatSource(row, refusing), '');
});

test('a listed chat whose source Hermes did not send stays writable', () => {
  const [row] = normalizeHermesSessions({ data: [{ id: 'api-2', title: 'No source' }] });
  assert.equal(row.source, 'sessions');
  assert.equal(readOnlyForeignChatSource(row, refusing), '');
});

test('Hermes 0.23 and later refuse REST turns in other apps\' chats; older or unknown versions are not assumed to', () => {
  for (const version of ['0.23.0', 'v0.23.6', '1.0.0', 'v1.0.6', '1.1.0-canary', '2.0']) {
    assert.equal(hermesRefusesForeignRestTurns(version), true, version);
  }
  for (const version of ['0.22.9', 'v0.21.0', '', 'unknown', null, undefined]) {
    assert.equal(hermesRefusesForeignRestTurns(version), false, String(version));
  }
});

test('a refusal is remembered per gateway, and the composer refuses before sending', () => {
  assert.equal(GATEWAY_QUIRK.FOREIGN_CHAT_REST_TURN, 'foreign-chat-rest-turn');
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const recovery = panel.slice(panel.indexOf('function offerForeignAppSessionRecovery('));
  assert.match(recovery.slice(0, 400), /markUnsupported\(refusingGateway, GATEWAY_QUIRK\.FOREIGN_CHAT_REST_TURN\)/);
  const offer = panel.slice(panel.indexOf('async function offerLegacySessionRecovery('));
  assert.ok(offer.indexOf('const refusingGateway = settings.gatewayUrl;') > 0);
  assert.ok(offer.indexOf('const refusingGateway = settings.gatewayUrl;') < offer.indexOf('await apiFetch('), 'the gateway is read before the session read waits');
  assert.match(offer.slice(0, 1600), /offerForeignAppSessionRecovery\(streamView, plan\.source, refusingGateway\)/);
  const ask = panel.slice(panel.indexOf('async function askHermes('));
  const guard = ask.indexOf('if (readOnlyForeignChat()) {');
  const transport = ask.indexOf('usesDashboardWsChatTransport()');
  assert.ok(guard > 0, 'askHermes refuses a read-only chat');
  assert.ok(transport > 0);
  assert.ok(guard < transport, 'the refusal comes before any transport is picked');
  assert.match(ask.slice(guard, guard + 240), /return false;/);
  const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /id="foreignChatNotice"[^>]*hidden/);
});

test('leaving a read-only chat gives dictation back', () => {
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = panel.indexOf('function updateComposerBusyState(');
  const body = panel.slice(start, panel.indexOf('\n}\n', start));
  assert.match(body, /if \(foreignSource\) \{[\s\S]*?els\.voiceButton[\s\S]*?voiceLockedByReadOnlyChat = true;/);
  assert.match(body, /else if \(voiceLockedByReadOnlyChat\) \{\s*voiceLockedByReadOnlyChat = false;\s*if \(!startupBlocking\) updateVoiceButtonState\(\);/);
});

test('the Hermes version comes from the health check when capabilities leave it out', async () => {
  const vm = await import('node:vm');
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = panel.indexOf('let gatewayHermesVersion = ');
  const code = panel.slice(start, panel.indexOf('function readOnlyForeignChat() {', start));
  let refreshed = 0;
  const context = {
    settings: { gatewayUrl: 'http://127.0.0.1:8642' },
    gatewayCapabilities: { raw: {} },
    normalizeGatewayUrl: (url) => String(url || '').replace(/\/+$/, ''),
    publicApiFetch: async () => ({ ok: true, json: async () => ({ status: 'ok', version: '0.23.4' }) }),
    readJsonResponse: (response) => response.json(),
    updateComposerBusyState: () => { refreshed += 1; },
  };
  vm.createContext(context);
  vm.runInContext(`${code}\nthis.refresh = refreshGatewayHermesVersion; this.version = connectedHermesVersion;`, context);
  assert.equal(context.version(), '');
  await context.refresh();
  assert.equal(context.version(), '0.23.4');
  assert.equal(hermesRefusesForeignRestTurns(context.version()), true);
  assert.equal(refreshed, 1);
  context.settings.gatewayUrl = 'http://127.0.0.1:9999';
  assert.equal(context.version(), '', 'another gateway never borrows the version');
});

test('opening a chat or loading the chat list shows the read-only notice straight away', () => {
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const open = panel.slice(panel.indexOf('async function openHermesSession('));
  const openBody = open.slice(0, open.indexOf('\n}\n'));
  assert.match(openBody, /updateComposerBusyState\(\);\n {2}return true;$/);
  const list = panel.slice(panel.indexOf('async function loadSessionsOverRest('));
  assert.match(list.slice(0, list.indexOf('\n}\n')), /renderSessionMenu\(\);\n {4}updateComposerBusyState\(\);/);
});
