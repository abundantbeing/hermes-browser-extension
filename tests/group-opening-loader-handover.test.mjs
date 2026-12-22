import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const start = source.indexOf('async function openBotGroupChat(');
const openGroupSource = source.slice(start, source.indexOf('\n// A room Hermes runs itself', start));

function room({ connect, hosted = null }) {
  const { document } = new JSDOM('<div id="messages"></div>').window;
  const messagesEl = document.getElementById('messages');
  const log = { rendered: 0, stopped: 0 };
  const context = {
    isRemoteMode: () => false,
    isRemoteWsMode: () => false,
    sending: false,
    reattachBackgroundGroupTurn: () => false,
    releaseBackgroundLocalRun() {},
    localTurnBlocksNavigation: () => false,
    activeRunControl: null,
    activeGroupGeneration: 0,
    activeGroupProjection: null,
    activeGroupRuntime: null,
    activeGroupMessages: [],
    activeGroupDisplayEvents: [],
    activeGroupThreadId: '',
    activeGroupPendingNewThread: false,
    activeGroupExpandedThreads: new Set(),
    messages: [],
    activeConversationTransport: 'rest',
    botHistoryVisibleCount: 0,
    BOT_HISTORY_PAGE_SIZE: 40,
    readRoomDisplayEvents: () => [],
    roomEventStore: null,
    groupProjectionMessagesForDisplay: () => [],
    resetActiveGroupTypingIndicator() {},
    renderGroupThreadStrip() {},
    renderMessagesFromStorage() {
      log.rendered += 1;
      messagesEl.replaceChildren();
    },
    renderGroupOpeningLoading() {
      const loading = document.createElement('section');
      loading.className = 'new-session-loading group-opening-loading';
      messagesEl.replaceChildren(loading);
    },
    stopSessionLoader() { log.stopped += 1; },
    updateSessionLabel() {},
    document: { body: { classList: { add() {} } } },
    els: { messages: messagesEl, input: { focus() {} } },
    settings: { activeProfile: 'default' },
    ensureActiveDashboardWsConnection: connect,
    probeHostedGroups: async () => hosted,
    setStatus() {},
  };
  vm.createContext(context);
  vm.runInContext(`${openGroupSource}\nthis.open = openBotGroupChat;`, context);
  return { context, log, messagesEl };
}

test('an empty group chat leaves the loader when the room cannot be reached', async () => {
  const view = room({ connect: async () => { throw new Error('no socket'); } });
  assert.equal(await view.context.open({ id: 'launch-crew', displayName: 'Launch crew' }), false);
  assert.equal(view.messagesEl.querySelector('.group-opening-loading'), null);
  assert.equal(view.log.stopped, 1);
});

test('an empty group chat leaves the loader once a busy Hermes answers', async () => {
  const view = room({
    connect: async () => ({ client: { readyPayload: { session_authority: true } } }),
    hosted: { mode: 'unavailable', error: new Error('busy') },
  });
  assert.equal(await view.context.open({ id: 'launch-crew', displayName: 'Launch crew' }), false);
  assert.equal(view.messagesEl.querySelector('.group-opening-loading'), null);
});

test('a group chat that another open replaced keeps the newer view', async () => {
  let release;
  const view = room({ connect: () => new Promise((resolve, reject) => { release = () => reject(new Error('late')); }) });
  const first = view.context.open({ id: 'launch-crew', displayName: 'Launch crew' });
  view.context.activeGroupGeneration += 1;
  release();
  await first;
  assert.ok(view.messagesEl.querySelector('.group-opening-loading'));
  assert.equal(view.log.stopped, 0);
});
