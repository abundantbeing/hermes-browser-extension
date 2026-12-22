// The composer's context meter belongs to the viewed session. Starting a new chat (a REST draft, a socket
// session or a REST session) and opening an older one each repaint it for the session now on screen, so it
// never keeps showing the previous session's numbers. The panel's REAL functions are sliced from
// extension/sidepanel.js and run in a VM.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

import * as common from '../extension/lib/common.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const between = (from, to) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `could not slice ${from}`);
  return source.slice(start, end);
};

const NEW_ID = 'hermes-browser-extension-20261221120000-abc123';
const OLD_ID = 'hermes-browser-extension-20261220090000-def456';
const OLD_MESSAGES = [{ role: 'user', content: 'previous chat question' }, { role: 'assistant', content: 'previous chat answer' }, { role: 'user', content: 'previous chat follow-up' }];

function panel(code, extra = {}) {
  const renders = [];
  const known = {
    console,
    Promise,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    Map,
    Set,
    DEFAULT_SETTINGS: common.DEFAULT_SETTINGS,
    settings: { ...common.DEFAULT_SETTINGS, sessionId: OLD_ID, sessionTitle: 'Previous chat', model: 'atlas-model' },
    messages: OLD_MESSAGES.slice(),
    availableSessions: [],
    availableModels: [],
    activeSessionRuntime: { sessionId: OLD_ID, usedTokens: 20_000 },
    activeConversationTransport: 'rest',
    activeGroupGeneration: 0,
    panelNavigationGeneration: 0,
    sessionLoadRequestId: 1,
    previousConversationScope: 'scope',
    loadedSessionContextEstimate: { sessionId: OLD_ID, contextTokens: 20_000, visibleTokens: 40 },
    scopeRevision: { current: () => 1, isCurrent: () => true },
    els: { input: { focus() {} } },
    isRemoteWsMode: () => false,
    isNamedHermesProfile: () => false,
    makeBrowserSessionId: () => NEW_ID,
    makeBrowserSessionTitle: () => 'New chat',
    preferredModelBindingForNewSession: () => null,
    preferredModelOptionsForNewSession: () => ({ thinkingEnabled: true, reasoningEffort: 'medium', fastMode: false }),
    modelForBinding: () => null,
    shouldUseBotDashboardTransport: () => false,
    normalizeHermesSessions: (input) => (input.sessions || input.data || []),
    safeActiveProfile: () => '',
    sessionCreateParamsFor: (_client, params) => params,
    dashboardSessionModelParams: () => ({}),
    restSessionCreateSource: (value) => value,
    buildHermesModelOptions: () => ({}),
    currentHermesBrowserSystemPrompt: () => '',
    readJsonResponse: async (response) => response.payload,
    setPackedBrowserSettings: async () => {},
    saveSessionBindingForActiveScope: async () => true,
    saveMessagesForActiveScope: async () => true,
    activeMessagesStorageKey: () => 'messages-key',
    estimateLocalSessionContextTokens: common.estimateLocalSessionContextTokens,
    browserDisplayMessages: (list) => list,
    reconcileBrowserUserHistory: (list) => list,
    preserveUserImageAttachments: (list) => list,
    preserveReadAloudReplyIds: (list) => list,
    preserveAssistantResponseStyles: (list) => list,
    extractHistoryMediaAttachments: () => [],
    normalizeUserImageAttachments: () => [],
    responsePresentationFromSettings: () => ({ responseStyle: 'default' }),
    bindRowIdsFromHistory: (list) => list,
    sessionAssistantStylesBySession: new Map(),
    hydrateSessionMedia: async () => true,
    pendingSteerText: '',
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
    renderContextWindow: () => {
      renders.push({ sessionId: known.settings.sessionId, messages: known.messages.length, estimate: known.loadedSessionContextEstimate.sessionId });
    },
    ...extra,
  };
  const context = vm.createContext(new Proxy(known, {
    has: () => true,
    get: (target, key) => (key in target ? target[key] : (typeof key === 'string' ? () => undefined : undefined)),
    set: (target, key, value) => { target[key] = value; return true; },
  }));
  vm.runInContext(code, context);
  return { context, renders, known };
}

const lastRender = (renders) => renders[renders.length - 1];

test('a new REST draft repaints the meter for the new, empty chat', async () => {
  const p = panel(between('async function beginHermesBrowserDraft(', 'function preferredModelOptionsForNewSession('));
  await vm.runInContext('beginHermesBrowserDraft({ focus: false })', p.context);
  assert.equal(p.known.settings.sessionId, NEW_ID);
  assert.deepEqual(lastRender(p.renders), { sessionId: NEW_ID, messages: 0, estimate: OLD_ID });
});

test('a new chat on the session socket repaints the meter for the session Hermes just created', async () => {
  const client = {
    readyState: 1,
    readyPayload: { session_authority: true },
    request: async (method) => (method === 'session.create' ? { session_id: 'local-new', stored_session_id: 'local-new' } : {}),
  };
  const p = panel(between('async function createHermesBrowserSession(', 'function renderSessionHistoryLoading('), {
    activeConversationTransport: 'dashboard-ws',
    ensureActiveDashboardWsConnection: async () => ({ client, baseUrl: 'http://127.0.0.1:9119' }),
    establishGatewaySession: async () => ({ liveId: 'local-new', storedId: 'local-new' }),
  });
  await vm.runInContext("createHermesBrowserSession({ focus: false, transport: 'dashboard-ws' })", p.context);
  assert.equal(p.known.settings.sessionId, 'local-new');
  assert.deepEqual(lastRender(p.renders), { sessionId: 'local-new', messages: 0, estimate: OLD_ID });
});

test('a new chat made over REST repaints the meter for that session', async () => {
  const p = panel(between('async function createHermesBrowserSession(', 'function renderSessionHistoryLoading('), {
    apiFetch: async () => ({ ok: true, payload: { id: NEW_ID, title: 'New chat' } }),
  });
  await vm.runInContext("createHermesBrowserSession({ focus: false, transport: 'rest' })", p.context);
  assert.equal(p.known.settings.sessionId, NEW_ID);
  assert.deepEqual(lastRender(p.renders), { sessionId: NEW_ID, messages: 0, estimate: OLD_ID });
});

test('opening an older chat repaints the meter after its own transcript has loaded, not with the chat left behind', async () => {
  const opened = [{ role: 'user', content: 'older chat question '.repeat(40) }, { role: 'assistant', content: 'older chat answer '.repeat(60) }];
  let p = null;
  p = panel(between('async function commitFetchedSessionMessages(', 'let completionRevealSequence = 0;'), {
    settings: { ...common.DEFAULT_SETTINGS, sessionId: 'older-chat' },
    messages: OLD_MESSAGES.slice(),
    applySessionRuntimeSnapshot: () => p.known.renderContextWindow(),
  });
  const committed = await vm.runInContext(
    `commitFetchedSessionMessages(${JSON.stringify({ session: { id: 'older-chat', input_tokens: 900 }, messages: opened, contextMessages: opened })}, { sessionId: 'older-chat' })`,
    p.context,
  );
  assert.equal(committed, true);
  assert.deepEqual(lastRender(p.renders), { sessionId: 'older-chat', messages: 2, estimate: 'older-chat' });
});

test('restoring the transcript of another agent or gateway repaints the meter for the session it restored', async () => {
  const stored = [{ role: 'user', content: 'agent two question '.repeat(30) }];
  const p = panel(between('async function loadMessagesForActiveScope(', 'const sessionAssistantStylesBySession'), {
    settings: { ...common.DEFAULT_SETTINGS, sessionId: 'agent-two-chat' },
    activeMessagesStorageKey: () => 'agent-two-messages',
    browserApi: { storage: { local: { get: async () => ({ 'agent-two-messages': stored }) } } },
  });
  await vm.runInContext('loadMessagesForActiveScope()', p.context);
  assert.deepEqual(lastRender(p.renders), { sessionId: 'agent-two-chat', messages: 1, estimate: 'agent-two-chat' });
});
