import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { normalizeHermesSessions } from '../extension/lib/common.mjs';
import { PANEL_RESIDENCY_MODES, buildSidePanelPath } from '../extension/lib/panel-residency.mjs';
import { sessionExportFilename, sessionExportPayload, sessionFailureKey } from '../extension/lib/session-options.mjs';

const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function panel(overrides = {}) {
  const log = [];
  const options = {
    change: async (session, change) => { log.push(['change', session.id, change]); return { ok: true }; },
    remove: async (session) => { log.push(['remove', session.id]); return { ok: true }; },
    opened: async (session) => { log.push(['opened', session.id]); },
  };
  const context = vm.createContext({
    settings: { sessionId: 's1', apiKey: 'k' },
    activeGroupProjection: null,
    availableSessions: [{ id: 's1', title: 'Plan', messageCount: 2 }],
    linkedSessionId: '',
    historySheet: { notice: (text, extra) => log.push(['notice', text, extra.kind]) },
    els: { input: { focus: () => log.push(['focus']) } },
    browserApi: {
      runtime: { getURL: (path) => `chrome-extension://hbe/${path}` },
      tabs: { create: async (tab) => log.push(['tab', tab.url]) },
      windows: { create: async (win) => log.push(['window', win.url, win.type]) },
      downloads: { download: async (item) => { log.push(['download', item.filename, item.saveAs]); return 1; } },
    },
    URL: { createObjectURL: (blob) => { log.push(['blob', blob]); return 'blob:x'; } },
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    DASHBOARD_SESSION_PAGE_LIMIT: 2,
    PANEL_RESIDENCY_MODES,
    buildSidePanelPath,
    normalizeHermesSessions,
    sessionExportFilename,
    sessionExportPayload,
    sessionFailureKey,
    getSessionOptions: () => options,
    t: (key) => key,
    renderSessionMenu: () => {},
    renderHistorySheetIfOpen: () => {},
    safeActiveProfile: () => '',
    scheduleArtifactBlobRevoke: () => {},
    isRemoteWsMode: () => false,
    sessionAuthoritySideSocket: () => null,
    beginHermesBrowserDraft: async () => log.push(['draft']),
    openHermesSession: async (session) => { log.push(['open', session.id, session.title]); return true; },
    loadSessions: async () => log.push(['list']),
    readSessionThroughApi: async (id) => ({ id, title: 'From Hermes' }),
    readSessionTranscript: async () => ({ id: 's1', source: 'cli', messages: [{ role: 'user', content: 'Hi' }] }),
    console: { warn: () => {} },
    ...overrides,
  });
  const names = ['changeSessionFromHistory', 'deleteSessionFromHistory', 'openSessionPage', 'exportSessionFromHistory', 'openLinkedSession', 'readSessionOptionRows'];
  vm.runInContext(`${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')} };`, context);
  return { api: context.api, log, options, context };
}

test('deleting the open session moves on to a new chat, deleting another one stays where you are', async () => {
  const open = panel();
  assert.equal((await open.api.deleteSessionFromHistory({ id: 's1' })).ok, true);
  assert.deepEqual(open.log, [['remove', 's1'], ['draft']]);
  const other = panel();
  await other.api.deleteSessionFromHistory({ id: 's2' });
  assert.deepEqual(other.log, [['remove', 's2']]);
  other.options.remove = async () => ({ ok: false, failures: [{ reason: 'running' }] });
  const refused = await other.api.deleteSessionFromHistory({ id: 's1' });
  assert.deepEqual([refused.ok, refused.message, other.log.length], [false, 'history.running', 1]);
});

test('a change Hermes refuses is explained in the sheet, and unarchiving reloads the list', async () => {
  const { api, log, options } = panel();
  assert.equal(await api.changeSessionFromHistory({ id: 's1' }, { archived: false }), true);
  assert.deepEqual(log, [['change', 's1', { archived: false }], ['list']]);
  options.change = async () => ({ ok: false, failures: [{ reason: 'not_signed_in' }] });
  assert.equal(await api.changeSessionFromHistory({ id: 's1' }, { pinned: true }), false);
  assert.deepEqual(log.at(-1), ['notice', 'history.sign_in_tab', 'warn']);
});

test('a session opens in its own tab or window through an address that names it', async () => {
  const { api, log } = panel();
  await api.openSessionPage({ id: 's 1' }, 'tab');
  await api.openSessionPage({ id: 's 1' }, 'window');
  const url = 'chrome-extension://hbe/sidepanel.html?panel=global&session=s%201';
  assert.deepEqual(log, [['tab', url], ['opened', 's 1'], ['window', url, 'popup'], ['opened', 's 1']]);
});

test('a page opened for a session shows it once, and falls back to the usual start when it cannot', async () => {
  const { api, log, context } = panel({ linkedSessionId: 's1' });
  assert.equal(await api.openLinkedSession({ focus: true }), true);
  assert.equal(await api.openLinkedSession(), false);
  assert.deepEqual(log, [['list'], ['open', 's1', 'Plan'], ['opened', 's1'], ['focus']]);
  context.linkedSessionId = 'elsewhere';
  await api.openLinkedSession();
  assert.deepEqual(log.at(-2), ['open', 'elsewhere', 'From Hermes']);
  const missing = panel({ linkedSessionId: 'gone', openHermesSession: async () => false });
  assert.equal(await missing.api.openLinkedSession(), false);
});

test('Export saves the whole session as JSON, and a cancelled save says nothing', async () => {
  const { api, log, context } = panel();
  assert.equal(await api.exportSessionFromHistory({ id: 's1', title: 'Plan' }), true);
  const saved = JSON.parse(log[0][1].text);
  assert.deepEqual([saved.session_id, saved.title, saved.message_count, saved.session.source], ['s1', 'Plan', 1, 'cli']);
  assert.deepEqual(log[1], ['download', 'plan-s1.json', true]);
  context.browserApi.downloads.download = async () => { throw new Error('Download canceled by the user'); };
  await api.exportSessionFromHistory({ id: 's1', title: 'Plan' });
  assert.equal(log.some(([kind]) => kind === 'notice'), false);
  context.readSessionTranscript = async () => { throw new Error('offline'); };
  await api.exportSessionFromHistory({ id: 's1' });
  assert.deepEqual(log.at(-1), ['notice', 'history.export_failed', 'warn']);
});

test('session marks are read page by page, and no answer is told apart from an empty archive', async () => {
  const asked = [];
  const pages = [[{ id: 'a', pinned: true }, { id: 'b' }], [{ id: 'c', unread: true }]];
  const { api } = panel({ readDashboardSessionPage: async (query) => { asked.push({ ...query }); return { sessions: pages[query.offset / 2] || [] }; } });
  assert.deepEqual([...await api.readSessionOptionRows()].map((row) => [row.id, row.pinned, row.unread]), [['a', true, null], ['b', null, null], ['c', null, true]]);
  assert.deepEqual(asked.map((query) => [query.limit, query.offset]), [[2, 0], [2, 2]]);
  const silent = panel({ readDashboardSessionPage: async () => null });
  assert.equal(await silent.api.readSessionOptionRows({ archived: true }), null);
});
