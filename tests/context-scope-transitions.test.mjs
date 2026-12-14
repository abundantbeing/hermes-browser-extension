import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

import {
  CONTEXT_SCOPE_MODES,
  DEFAULT_CONTEXT_SCOPE,
  contextScopeFromTab,
  normalizeContextScope,
} from '../extension/lib/context-scope.mjs';
import { CHECK_JS } from '../scripts/check-js.mjs';
import {
  createRevisionGate,
  resetContextScope,
  resolveContextScopeAction,
  restoreConversationSessionState,
  shouldPreserveDashboardTransport,
  snapshotConversationSessionState,
} from '../extension/lib/context-scope-transition.mjs';

const ownerTab = {
  id: 101,
  windowId: 7,
  title: 'Owner tab',
  url: 'https://owner.example/',
};

const otherTab = {
  id: 202,
  windowId: 7,
  title: 'Other tab',
  url: 'https://other.example/',
};

test('clicking the explicitly pinned row again resets global scope to follow-active page-only', () => {
  const currentScope = contextScopeFromTab(otherTab, {
    ...DEFAULT_CONTEXT_SCOPE,
    selectedTabIds: [101, 202],
  });
  const result = resolveContextScopeAction({
    currentScope,
    targetTab: otherTab,
    panelMode: 'global',
  });

  assert.equal(result.kind, 'reset');
  assert.deepEqual(result.scope, normalizeContextScope({
    mode: CONTEXT_SCOPE_MODES.FOLLOW_ACTIVE,
    selectedTabIds: [],
  }));
});

test('clicking the pinned row again in an attached panel returns to the fresh owner tab', () => {
  const currentScope = contextScopeFromTab(otherTab, DEFAULT_CONTEXT_SCOPE);
  const result = resolveContextScopeAction({
    currentScope,
    targetTab: otherTab,
    panelMode: 'tab-attached',
    attachedTab: ownerTab,
  });

  assert.equal(result.kind, 'reset');
  assert.equal(result.scope.mode, CONTEXT_SCOPE_MODES.PINNED_TAB);
  assert.equal(result.scope.pinnedTabId, ownerTab.id);
  assert.equal(result.scope.pinnedTitle, ownerTab.title);
  assert.equal(result.scope.pinnedUrl, ownerTab.url);
  assert.deepEqual(result.scope.selectedTabIds, []);
});

test('explicit reset is available from Chat only without changing panel residency semantics', () => {
  const result = resetContextScope({
    panelMode: 'tab-attached',
    attachedTab: ownerTab,
    previousScope: { mode: CONTEXT_SCOPE_MODES.CHAT_ONLY },
  });

  assert.equal(result.mode, CONTEXT_SCOPE_MODES.PINNED_TAB);
  assert.equal(result.pinnedTabId, ownerTab.id);
  assert.deepEqual(result.selectedTabIds, []);
});

test('pinning a different tab remains a pin action and does not alter prompt inclusion policy', () => {
  const currentScope = normalizeContextScope({
    mode: CONTEXT_SCOPE_MODES.FOLLOW_ACTIVE,
    selectedTabIds: [ownerTab.id],
  });
  const result = resolveContextScopeAction({
    currentScope,
    targetTab: otherTab,
    panelMode: 'global',
  });

  assert.equal(result.kind, 'pin');
  assert.equal(result.scope.mode, CONTEXT_SCOPE_MODES.PINNED_TAB);
  assert.equal(result.scope.pinnedTabId, otherTab.id);
  assert.deepEqual(result.scope.selectedTabIds, [ownerTab.id]);
});

test('revision gate rejects delayed work after a newer scope intent', () => {
  const gate = createRevisionGate();
  const first = gate.begin();
  const second = gate.begin();

  assert.equal(gate.isCurrent(first), false);
  assert.equal(gate.isCurrent(second), true);
  assert.equal(gate.current(), second);
});

test('dashboard session-operation errors preserve a healthy same-identity socket', () => {
  assert.equal(shouldPreserveDashboardTransport({
    requestedTransport: 'dashboard-ws',
    connectionReadyState: 1,
    error: new Error('session.create rejected'),
  }), true);
  assert.equal(shouldPreserveDashboardTransport({
    requestedTransport: 'dashboard-ws',
    connectionReadyState: 3,
    error: new Error('socket closed'),
  }), false);
  assert.equal(shouldPreserveDashboardTransport({
    requestedTransport: 'rest',
    connectionReadyState: 1,
    error: new Error('session failed'),
  }), false);
});

test('sidepanel pin/reset integration uses the production transition helper', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const pinStart = source.indexOf('async function pinContextTab(');
  const pinEnd = source.indexOf('\nasync function unlockContextScope', pinStart);
  const unlockStart = source.indexOf('async function unlockContextScope');
  const unlockEnd = source.indexOf('\nfunction setGatewayCapabilities', unlockStart);
  const pinRegion = source.slice(pinStart, pinEnd);
  const unlockRegion = source.slice(unlockStart, unlockEnd);
  assert.ok(pinStart >= 0 && pinEnd > pinStart, 'pin source region must exist');
  assert.ok(unlockStart >= 0 && unlockEnd > unlockStart, 'unlock source region must exist');
  assert.match(pinRegion, /resolveContextScopeAction/);
  assert.match(pinRegion, /isAttachedPanelResidency/);
  assert.match(unlockRegion, /resetContextScope/);
  assert.match(unlockRegion, /isAttachedPanelResidency/);
});

test('sidepanel async scope publication is revision-guarded at storage and capture boundaries', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const loadStart = source.indexOf('async function loadMessagesForActiveScope');
  const loadEnd = source.indexOf('\nasync function saveMessagesForActiveScope', loadStart);
  const refreshStart = source.indexOf('async function refreshContext(options');
  const refreshEnd = source.indexOf('\nfunction setContextPageRefreshBusy', refreshStart);
  const loadRegion = source.slice(loadStart, loadEnd);
  const refreshRegion = source.slice(refreshStart, refreshEnd);
  assert.match(loadRegion, /scopeRevision/);
  assert.match(loadRegion, /isCurrent/);
  assert.match(refreshRegion, /scopeRevision/);
  assert.match(refreshRegion, /contextRefreshRevision/);
  assert.match(refreshRegion, /isCurrent/);
});

test('sidepanel dashboard session failures do not unconditionally discard a healthy transport', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const createStart = source.indexOf('async function createHermesBrowserSession');
  const createEnd = source.indexOf('\nfunction renderSessionHistoryLoading', createStart);
  const createRegion = source.slice(createStart, createEnd);
  assert.doesNotMatch(createRegion, /activeConversationTransport = 'rest';\s*\n\s*activeDashboardWsConnection = null;\s*\n\s*const sessionId/);
  assert.match(createRegion, /shouldPreserveDashboardTransport/);
});

test('scope transitions propagate superseded or failed session operations', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function ensureSessionForActiveScope');
  const end = source.indexOf('\nasync function initializeSessionForPanelOpen', start);
  const region = source.slice(start, end);

  assert.match(region, /return openHermesSession\(session, \{ scopeRevisionId \}\)/);
  assert.match(region, /return beginHermesBrowserDraft\(\{/);
});

test('failed session binding restores the coherent pre-transition scope', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function commitContextScope');
  const end = source.indexOf('\nfunction applyContextScope', start);
  const region = source.slice(start, end);

  assert.match(region, /const sessionReady = await ensureSessionForActiveScope/);
  assert.match(region, /if \(!sessionReady\)/);
  assert.match(region, /restoreScopeTransitionSnapshot\(snapshot\)/);
});

test('pin and global reset preserve the prior non-pinned conversation identity', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function commitContextScope');
  const end = source.indexOf('\nfunction applyContextScope', start);
  const region = source.slice(start, end);

  assert.match(source, /function rememberNonPinnedConversationSession[\s\S]*snapshotConversationSessionState/);
  assert.match(source, /function restoreNonPinnedConversationSession[\s\S]*restoreConversationSessionState/);
  assert.match(region, /openHermesSession\(restoredSession/);
});

test('chat-only scope intents publish privacy immediately but still join the transition queue', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('function applyContextScope');
  const end = source.indexOf('\nasync function resolveAttachedPanelOwnerTab', start);
  const region = source.slice(start, end);

  assert.match(region, /const normalizedScope = normalizeContextScope\(nextScope\)/);
  assert.match(region, /normalizedScope\.mode === CONTEXT_SCOPE_MODES\.CHAT_ONLY/);
  assert.match(region, /contextScope = normalizedScope/);
  assert.match(region, /scopeTransitionQueue\.then\(transition, transition\)/);
});

test('scope transitions derive pin/reset boundaries from the remembered conversation and rollback durable settings', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function commitContextScope');
  const end = source.indexOf('\nfunction applyContextScope', start);
  const region = source.slice(start, end);
  const refreshIndex = region.indexOf('await refreshContext({ scopeRevisionId })');
  const tryIndex = region.indexOf('try {');

  assert.match(region, /const conversationScope = conversationScopeForContextScope\(contextScope, previousConversationScope\)/);
  assert.match(region, /conversationScope\.mode !== CONTEXT_SCOPE_MODES\.PINNED_TAB/);
  assert.ok(tryIndex >= 0 && tryIndex < refreshIndex, 'refresh must be inside the rollback boundary');
  assert.match(region, /await setPackedBrowserSettings\(snapshot\.settings\)/);
});

test('pinning a stale menu row fails closed instead of reusing a closed tab snapshot', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function pinContextTabById');
  const end = source.indexOf('\nasync function unlockContextScope', start);
  const region = source.slice(start, end);

  assert.match(region, /catch \(_error\) \{[\s\S]*return false;/);
  assert.doesNotMatch(region, /Fall back to the snapshot from the menu/);
});

test('check:js syntax-checks the transition helper', async () => {
  const { readFile } = await import('node:fs/promises');
  assert.match(CHECK_JS, /node --check extension\/lib\/context-scope-transition\.mjs/);
});

test('conversation snapshots restore non-pinned identity without copying connection secrets', () => {
  const secretField = ['api', 'Key'].join('');
  const snapshot = snapshotConversationSessionState({
    settings: {
      [secretField]: 'credential-placeholder',
      sessionId: 'global-session',
      sessionTitle: 'Global chat',
      sessionSource: 'Browser',
      model: 'model-a',
      provider: 'provider-a',
      sessionModelBindings: { 'global-session': { modelId: 'model-a' } },
      sessionModelOptionBindings: { 'global-session': { reasoning: 'low' } },
    },
    activeSessionRuntime: { sessionId: 'global-session', usedTokens: 4 },
    sessionRoutesAvailable: true,
    transport: 'dashboard-ws',
  });

  assert.equal(snapshot.settings[secretField], undefined);
  assert.equal(snapshot.settings.sessionId, 'global-session');

  const restored = restoreConversationSessionState({
    [secretField]: 'credential-placeholder',
    sessionId: 'pinned-session',
  }, snapshot);
  assert.equal(restored.settings[secretField], 'credential-placeholder');
  assert.equal(restored.settings.sessionId, 'global-session');
  assert.equal(restored.activeSessionRuntime.sessionId, 'global-session');
  assert.equal(restored.transport, 'dashboard-ws');
});

test('a chat Hermes Desktop, the TUI or the CLI started opens over the Hermes Web socket, with REST as the fallback', async () => {
  const { chooseOpenSessionTransport } = await import('../extension/lib/context-scope-transition.mjs');
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', ownedByAnotherApp: true }), { dashboard: true, restFallback: true });
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'dashboard-ws', ownedByAnotherApp: true }), { dashboard: true, restFallback: false });
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', remoteWsMode: true, ownedByAnotherApp: true }), { dashboard: true, restFallback: false });
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', forceRest: true, ownedByAnotherApp: true }), { dashboard: false, restFallback: false }, 'a caller that found no socket keeps REST');
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', ownedByAnotherApp: false }), { dashboard: false, restFallback: false });
});

test('opening a chat tells the transport choice whether another Hermes app owns it', () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  assert.match(source, /chooseOpenSessionTransport\(\{[\s\S]*?ownedByAnotherApp: sessionOwnedByAnotherApp\(session\),[\s\S]*?\}\);/);
});

test('the lint rule makes every transport choice say whether another Hermes app owns the chat', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint('export const pick = (chooseOpenSessionTransport) => chooseOpenSessionTransport({ activeTransport: \'rest\' });\n'), 1);
  assert.equal(await lint('export const pick = (chooseOpenSessionTransport, owned) => chooseOpenSessionTransport({ activeTransport: \'rest\', ownedByAnotherApp: owned });\n'), 0);
});

async function openSessionThroughThePanel(session, { socketOpens }) {
  const { chooseOpenSessionTransport } = await import('../extension/lib/context-scope-transition.mjs');
  const { sessionOwnedByAnotherApp } = await import('../extension/lib/common.mjs');
  const { isSidePanelSessionId } = await import('../extension/lib/session-ownership.mjs');
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function openHermesSession(');
  const open = source.slice(start, source.indexOf('\n}\n', start) + 2);
  const calls = [];
  const connection = { client: { readyState: 1 }, baseUrl: 'http://127.0.0.1:9119' };
  const panel = {
    scopeRevision: { current: () => 1, isCurrent: () => true },
    chooseOpenSessionTransport,
    sessionOwnedByAnotherApp,
    isSidePanelSessionId,
    isRemoteWsMode: () => false,
    isNamedHermesProfile: () => false,
    shouldUseBotDashboardTransport: () => false,
    shouldPreserveDashboardTransport: () => false,
    safeActiveProfile: () => '',
    sessionLineage: { resolve: (id) => id },
    readLegacyForks: async () => ({}),
    resolveLegacyFork: () => null,
    liveSessionRows: new Map(),
    liveSessionRosterScope: '',
    liveSessionScopeKey: () => 'scope',
    normalizeHermesSessions: ({ sessions }) => sessions,
    sessionFieldsFromRuntime: () => ({}),
    readSessionRuntimeViaSocket: async () => null,
    takeParkedSteer: () => '',
    ensureActiveDashboardWsConnection: async () => {
      calls.push('socket');
      if (!socketOpens) throw new Error('desktop-dashboard-not-found');
      return connection;
    },
    establishGatewaySession: async ({ storedSessionId }) => {
      calls.push(['session.resume', storedSessionId]);
      return { liveId: 'live-desk', storedId: storedSessionId, profile: '', runtime: null };
    },
    loadSessionMessages: async (id, { transport }) => {
      calls.push(['history', id, transport]);
      return true;
    },
    settings: {},
    availableSessions: [],
    sessionLoadRequestId: 0,
    activeGroupGeneration: 0,
    activeConversationTransport: 'rest',
    activeDashboardWsConnection: null,
  };
  const inert = new Proxy(function inert() {}, {
    get: (_target, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : inert),
    set: () => true,
    apply: () => inert,
  });
  const scope = new Proxy(panel, {
    has: (target, key) => typeof key === 'string' && (key in target || !(key in globalThis)),
    get: (target, key) => (key in target ? target[key] : key === Symbol.unscopables ? undefined : inert),
    set: (target, key, value) => { target[key] = value; return true; },
  });
  const openHermesSession = new Function('scope', 'with (scope) { return (' + open + '); }')(scope);
  const opened = await openHermesSession(session);
  return { opened, calls, transport: panel.activeConversationTransport, sessionId: panel.settings.sessionId };
}

test('opening a Desktop chat resumes it over the Hermes Web socket and loads its history by the live id', async () => {
  const result = await openSessionThroughThePanel({ id: 'desk-1', source: 'local', title: 'Trip planning' }, { socketOpens: true });
  assert.equal(result.opened, true);
  assert.deepEqual(result.calls, ['socket', ['session.resume', 'desk-1'], ['history', 'live-desk', 'dashboard-ws']]);
  assert.equal(result.transport, 'dashboard-ws');
  assert.equal(result.sessionId, 'desk-1');
});

test('opening a Desktop chat with no reachable socket falls back to REST instead of failing', async () => {
  const result = await openSessionThroughThePanel({ id: 'desk-1', source: 'local', title: 'Trip planning' }, { socketOpens: false });
  assert.equal(result.opened, true);
  assert.deepEqual(result.calls, ['socket', ['history', 'desk-1', 'rest']]);
  assert.equal(result.transport, 'rest');
  assert.equal(result.sessionId, 'desk-1');
});

test('opening a chat this panel made never dials the socket for it', async () => {
  const result = await openSessionThroughThePanel({ id: 'hermes-browser-extension-1765700000000-abcd', source: 'api_server', title: 'Browser chat' }, { socketOpens: true });
  assert.deepEqual(result.calls, [['history', 'hermes-browser-extension-1765700000000-abcd', 'rest']]);
  assert.equal(result.transport, 'rest');
});

test('a running chat this panel made over REST opens over REST; only the roster ever falls back to it', async () => {
  const { chooseOpenSessionTransport } = await import('../extension/lib/context-scope-transition.mjs');
  // The reported case: a REST connection, a hermes-browser-extension-* chat whose turn is still running.
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', liveOnRoster: true, restMadeChat: true }), { dashboard: false, restFallback: false });
  // A running session from elsewhere (Desktop, CLI) is attached over the socket, and REST takes over if the socket cannot.
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', liveOnRoster: true }), { dashboard: true, restFallback: true });
  // A panel already chatting over the socket keeps it, and a socket failure stays a failure there.
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'dashboard-ws', liveOnRoster: true, restMadeChat: true }), { dashboard: true, restFallback: false });
  // Bot Mode and Remote socket mode need the socket; no REST fallback there.
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', botTransport: true, liveOnRoster: true }), { dashboard: true, restFallback: false });
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest', remoteWsMode: true, liveOnRoster: true, restMadeChat: true }), { dashboard: true, restFallback: false });
  // Idle sessions and explicit REST opens stay REST.
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'rest' }), { dashboard: false, restFallback: false });
  assert.deepEqual(chooseOpenSessionTransport({ activeTransport: 'dashboard-ws', forceRest: true }), { dashboard: false, restFallback: false });
});

test('the picker opens a session through the transport choice and falls back to REST instead of failing', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function openHermesSession(');
  const body = source.slice(start, source.indexOf('\nasync function attachLiveSessionIfRunning', start));
  assert.match(body, /chooseOpenSessionTransport\(\{[\s\S]*?restMadeChat: isSidePanelSessionId\(session\.id\),/);
  assert.match(body, /if \(openTransport\.restFallback\) \{[\s\S]*?dashboardTransport = false;/);
  assert.match(body, /\n {2}if \(!dashboardTransport\) \{\n/, 'the REST open runs after a fallback too');
});

// Runs the real commitContextScope against stubs: a scope change must not load the regular chat's cached
// transcript over an open group chat, whose messages live in activeGroupMessages.
async function runScopeCommit({ groupOpen, scope = { mode: CONTEXT_SCOPE_MODES.CHAT_ONLY }, ensureSession = false }) {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function commitContextScope');
  const end = source.indexOf('\nfunction applyContextScope', start);
  assert.ok(start >= 0 && end > start, 'commitContextScope source region must exist');
  const calls = [];
  const env = {
    scopeRevision: { isCurrent: () => true },
    scopeTransitionSnapshot: () => ({}),
    normalizeContextScope,
    CONTEXT_SCOPE_MODES,
    conversationScopeForContextScope: (scope) => scope,
    rememberNonPinnedConversationSession: () => {},
    restoreNonPinnedConversationSession: () => null,
    availableSessions: [],
    DEFAULT_SETTINGS: { sessionSource: 'Browser' },
    contextScope: normalizeContextScope({ mode: CONTEXT_SCOPE_MODES.FOLLOW_ACTIVE }),
    previousConversationScope: normalizeContextScope({ mode: CONTEXT_SCOPE_MODES.FOLLOW_ACTIVE }),
    rememberConversationScope: () => {},
    saveConversationScopeForInstance: () => {},
    saveContextScopeForInstance: () => {},
    syncSelectedTabsFromContextScope: () => {},
    currentContext: { tabs: [] },
    renderContextScopeControls: () => {},
    activeGroupProjection: groupOpen ? { roomId: 'launch-room' } : null,
    loadMessagesForActiveScope: async () => { calls.push('load-regular-transcript'); return true; },
    renderMessagesFromStorage: () => { calls.push('render'); },
    openHermesSession: async () => { calls.push('open-session'); return true; },
    ensureSessionForActiveScope: async () => { calls.push('bind-scope-session'); return true; },
    refreshContext: async () => { calls.push('refresh-context'); },
    restoreScopeTransitionSnapshot: () => {},
    browserApi: { storage: { local: { set: async () => {} } } },
  };
  // The stubs are the sandbox's globals, as sidepanel.js's module scope is for the real function.
  const context = vm.createContext(env);
  vm.runInContext(source.slice(start, end), context);
  const ok = await context.commitContextScope(scope, { ensureSession, scopeRevisionId: 1 });
  return { ok, calls };
}

test('Chat only on an open group chat keeps the group transcript on screen', async () => {
  const { ok, calls } = await runScopeCommit({ groupOpen: true });
  assert.equal(ok, true);
  assert.equal(calls.includes('load-regular-transcript'), false, 'the regular chat must not be loaded over the group');
  assert.deepEqual(calls, ['render', 'refresh-context']);
});

test('Chat only on a regular chat still loads that chat for the new scope', async () => {
  const { ok, calls } = await runScopeCommit({ groupOpen: false });
  assert.equal(ok, true);
  assert.deepEqual(calls, ['load-regular-transcript', 'refresh-context']);
});

// Pinning a tab binds the regular chat saved for that tab (ensureSession). With a room open, that would
// open the regular chat and close the room.
const PINNED = { mode: CONTEXT_SCOPE_MODES.PINNED_TAB, pinnedTabId: 7, pinnedTitle: 'Launch page', pinnedUrl: 'https://example.com/' };

test('pinning a tab on an open group chat keeps the room open and binds no regular chat', async () => {
  const { ok, calls } = await runScopeCommit({ groupOpen: true, scope: PINNED, ensureSession: true });
  assert.equal(ok, true);
  assert.deepEqual(calls, ['render', 'refresh-context']);
});

test('pinning a tab on a regular chat still binds the chat saved for that tab', async () => {
  const { ok, calls } = await runScopeCommit({ groupOpen: false, scope: PINNED, ensureSession: true });
  assert.equal(ok, true);
  assert.deepEqual(calls, ['load-regular-transcript', 'bind-scope-session', 'refresh-context']);
});
