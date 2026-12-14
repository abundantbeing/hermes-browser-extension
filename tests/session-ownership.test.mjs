import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_SURFACE_SOURCES,
  foreignSessionSourceLabel,
  isSidePanelSessionId,
  requiresSessionOwnershipConfirmation,
  sessionMessageCount,
  sessionOwnedBySurface,
  sessionOwnershipNotice,
} from '../extension/lib/session-ownership.mjs';

test('each Browser surface owns only its own durable session source', () => {
  const approved = new Set();
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'browser-1', source: 'hermes_browser' },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
    approvedSessionIds: approved,
  }), false);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'web-1', source: 'hermes_web' },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
    approvedSessionIds: approved,
  }), true);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'browser-1', source: 'hermes_browser' },
    expectedSource: SESSION_SURFACE_SOURCES.FULL_TAB,
    approvedSessionIds: approved,
  }), true);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'web-1', source: 'hermes_web' },
    expectedSource: SESSION_SURFACE_SOURCES.FULL_TAB,
    approvedSessionIds: approved,
  }), false);
});

test('API-server sessions the side panel and Hermes Assist created stay the Browser\'s', () => {
  // Created as api_server (Hermes refuses REST turns on hermes_browser), so the id marks them.
  for (const id of ['hermes-browser-extension', 'hermes-browser-extension-20261019-abc123', 'hermes-assist-mf3k2-0123456789ab']) {
    assert.equal(isSidePanelSessionId(id), true, id);
    assert.equal(requiresSessionOwnershipConfirmation({
      session: { id, source: 'api_server', message_count: 3 },
      expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
      approvedSessionIds: new Set(),
    }), false, id);
  }
  assert.equal(isSidePanelSessionId('hermes-web-1'), false);
  assert.equal(isSidePanelSessionId('telegram-42'), false);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'telegram-42', source: 'api_server', message_count: 3 },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
    approvedSessionIds: new Set(),
  }), true);
});

test('new or nullable session input never triggers the foreign-session guard', () => {
  assert.equal(requiresSessionOwnershipConfirmation({
    session: null,
    expectedSource: SESSION_SURFACE_SOURCES.FULL_TAB,
  }), false);
  assert.equal(sessionOwnedBySurface(null, SESSION_SURFACE_SOURCES.FULL_TAB), false);
  assert.equal(sessionMessageCount(null), null);
});

test('an explicit approval is exact-session and ephemeral policy input', () => {
  const approved = new Set(['cli-1']);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'cli-1', source: 'cli' },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
    approvedSessionIds: approved,
  }), false);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'cli-2', source: 'cli' },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
    approvedSessionIds: approved,
  }), true);
});

test('message count uses runtime truth without creating a safety threshold', () => {
  assert.equal(sessionMessageCount({ message_count: 2 }), 2);
  assert.equal(sessionMessageCount({ messageCount: 101 }), 101);
  assert.equal(sessionMessageCount({ messages: [{}, {}, {}] }), 3);
  assert.equal(sessionMessageCount({ message_count: -1 }), null);
  assert.equal(requiresSessionOwnershipConfirmation({
    session: { id: 'api-1', source: 'api', message_count: 0 },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
  }), true, 'concurrent writers are unsafe even before a long transcript exists');
});

test('ownership copy states source, exact blast radius, and overwrite/reorder risk', () => {
  const notice = sessionOwnershipNotice({
    session: { id: 'web-1', source: 'hermes_web', message_count: 2 },
    expectedSource: SESSION_SURFACE_SOURCES.SIDE_PANEL,
  });
  assert.equal(notice.sourceLabel, 'Hermes Web');
  assert.match(notice.title, /Hermes Web session selected/);
  assert.match(notice.detail, /already contains 2 messages/);
  assert.match(notice.detail, /Two apps writing to the same session can overwrite or reorder each other’s updates/);
  assert.equal(notice.newChatLabel, 'New chat');

  const unknown = sessionOwnershipNotice({
    session: { id: 'external-1', source: 'external' },
    expectedSource: SESSION_SURFACE_SOURCES.FULL_TAB,
  });
  assert.match(unknown.detail, /message count is unavailable/);
  assert.equal(unknown.newChatLabel, 'New Hermes Web chat');
});

test('source labels are stable and user-facing', () => {
  assert.equal(foreignSessionSourceLabel({ source: 'hermes_browser' }), 'Hermes Browser Extension');
  assert.equal(foreignSessionSourceLabel({ source: 'hermes_web' }), 'Hermes Web');
  assert.equal(foreignSessionSourceLabel({ source: 'webui' }), 'Hermes Web');
  assert.equal(foreignSessionSourceLabel({ source: 'api' }), 'API');
  assert.equal(foreignSessionSourceLabel({ source: 'cli' }), 'CLI');
});

test('chats from Hermes Desktop, the TUI, cron and Telegram carry a readable source name', () => {
  assert.equal(foreignSessionSourceLabel({ source: 'local' }), 'Hermes Desktop / TUI / CLI');
  assert.equal(foreignSessionSourceLabel({ source: 'gui' }), 'Hermes Desktop');
  assert.equal(foreignSessionSourceLabel({ source: 'desktop' }), 'Hermes Desktop');
  assert.equal(foreignSessionSourceLabel({ source: 'tui' }), 'TUI');
  assert.equal(foreignSessionSourceLabel({ source: 'cron' }), 'Cron');
  assert.equal(foreignSessionSourceLabel({ source: 'bot_room' }), 'Bot Room');
  assert.equal(foreignSessionSourceLabel({ source: 'Telegram' }), 'Telegram');
});

test('the session list groups Desktop, TUI and cron chats under the same readable names', async () => {
  const { normalizeHermesSessions } = await import('../extension/lib/common.mjs');
  const rows = ['local', 'gui', 'desktop', 'tui', 'cron', 'bot_room'].map((source, index) => ({ id: `row-${index}`, source }));
  const labels = normalizeHermesSessions({ data: rows }).map((session) => session.sourceLabel);
  assert.deepEqual(labels, ['Hermes Desktop / TUI / CLI', 'Hermes Desktop', 'Hermes Desktop', 'TUI', 'Cron', 'Bot Room']);
  for (const [index, label] of labels.entries()) assert.equal(label, foreignSessionSourceLabel(rows[index]));
});

test('source names are product names, so the same words serve every language', () => {
  for (const source of ['local', 'gui', 'desktop', 'tui', 'cli', 'cron', 'bot_room', 'telegram', 'api_server', 'dashboard']) {
    assert.doesNotMatch(foreignSessionSourceLabel({ source }), /\b(?:or|and|job|room)\b/);
  }
});

test('the shared-session continue button says the chat continues here in the panel, in every language', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readdirSync } = await import('node:fs');
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const panel = await read('../extension/sidepanel.js');
  assert.match(panel, /continueButton\.textContent = t\('ui\.continue\.here\.in\.panel'\);/);
  assert.doesNotMatch(panel, /continueButton\.textContent = notice\.continueLabel/);
  assert.match(await read('../extension/sidepanel.html'), /data-session-ownership-action="continue" data-i18n="ui\.continue\.here\.in\.panel"/);
  const localeDir = new URL('../extension/lib/locales/', import.meta.url);
  const locales = readdirSync(localeDir).filter((name) => name.endsWith('.mjs'));
  assert.equal(locales.length, 21);
  for (const name of locales) {
    const messages = (await import(new URL(name, localeDir))).default;
    const label = messages['ui.continue.here.in.panel'];
    assert.ok(label && label.trim(), name + ' translates the continue button');
    if (name !== 'en.mjs') assert.notEqual(label, messages['ui.continue.here'], name + ' names the panel');
    assert.doesNotMatch(messages['session.foreign_source'], /only there/, name + ' no longer says Hermes takes messages only there');
  }
  const english = (await import(new URL('en.mjs', localeDir))).default;
  assert.equal(english['ui.continue.here.in.panel'], 'Continue here in the panel');
  assert.match(english['session.foreign_source'], /Hermes refused this message from the panel/);
});
