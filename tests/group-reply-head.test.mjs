import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import {
  createBotGroupRuntime,
  groupProjectionEntryFromDisplayMessage,
} from '../extension/lib/bot-group-runtime.mjs';
import { groupProjectionMessagesForDisplay } from '../extension/lib/bot-mode.mjs';
import { displayMessagesFromHostedLog } from '../extension/lib/hosted-group-room.mjs';
import {
  resolveRoomReplyModel,
  roomReplyDuration,
  setReplyHeadModel,
  setReplyHeadTime,
} from '../extension/lib/reply-header.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const source = read('extension/sidepanel.js');

function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

function fakeClient({ runtimeModel = '' } = {}) {
  const listeners = new Map();
  const emit = (type, event) => { for (const handler of listeners.get(type) || []) handler(event); };
  return {
    on(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
      return () => listeners.get(type)?.delete(handler);
    },
    async request(method, params = {}) {
      if (method === 'session.list') return { sessions: [] };
      if (method === 'session.create') return { session_id: `live-${params.profile}`, stored_session_id: `stored-${params.profile}`, info: { profile_name: params.profile } };
      if (method === 'prompt.submit') {
        const payload = { text: `${params.session_id} reply`, ...(runtimeModel ? { runtime: { model: runtimeModel } } : {}) };
        queueMicrotask(() => emit('message.complete', { sessionId: params.session_id, payload }));
        return { accepted: true };
      }
      return {};
    },
  };
}

test('a group reply keeps the model Hermes reports for that turn and how long it ran', async () => {
  let clock = 1_000;
  const replies = [];
  const runtime = createBotGroupRuntime({
    client: fakeClient({ runtimeModel: 'anthropic/claude-opus-4-5' }),
    timeoutMs: 1000,
    now: () => { clock += 700; return clock; },
    onMessage: (message) => { if (message.role === 'assistant') replies.push(message); },
  });
  await runtime.send({ roomId: 'room', groupName: 'Crew', members: [{ name: 'scout', title: 'Scout' }, { name: 'muse', title: 'Muse' }], text: '@scout hello' });
  assert.equal(replies.length, 1);
  assert.equal(replies[0].model, 'anthropic/claude-opus-4-5');
  assert.ok(replies[0].durationMs > 0, 'the run time rides on the reply');
});

test('a group reply without a reported model carries no model of its own', async () => {
  const replies = [];
  const runtime = createBotGroupRuntime({
    client: fakeClient(),
    timeoutMs: 1000,
    now: () => 5_000,
    onMessage: (message) => { if (message.role === 'assistant') replies.push(message); },
  });
  await runtime.send({ roomId: 'room', groupName: 'Crew', members: [{ name: 'scout', title: 'Scout' }, { name: 'muse', title: 'Muse' }], text: '@scout hello' });
  assert.equal(Object.hasOwn(replies[0], 'model'), false);
  assert.equal(Object.hasOwn(replies[0], 'durationMs'), false);
});

test('the synced group chat record keeps the model and run time of a reply, never of the user', () => {
  const entry = groupProjectionEntryFromDisplayMessage({ role: 'assistant', speaker: 'scout', content: 'Found it', ts: 9, model: 'gpt-5.5', durationMs: 4200 });
  assert.equal(entry.model, 'gpt-5.5');
  assert.equal(entry.durationMs, 4200);
  const user = groupProjectionEntryFromDisplayMessage({ role: 'user', content: 'hi', ts: 8, model: 'gpt-5.5', durationMs: 10 });
  assert.equal(Object.hasOwn(user, 'model'), false);
  const rows = groupProjectionMessagesForDisplay({ messages: [
    { id: 'a', from: { kind: 'user', name: 'You' }, text: 'hi', at: 8 },
    { id: 'b', from: { kind: 'member', name: 'scout' }, text: 'Found it', at: 9, model: 'gpt-5.5', duration_ms: 4200 },
  ] });
  assert.equal(Object.hasOwn(rows[0], 'model'), false);
  assert.equal(rows[1].model, 'gpt-5.5');
  assert.equal(rows[1].durationMs, 4200);
});

test('a hosted group chat reply runs from the first event of its turn', () => {
  const rows = displayMessagesFromHostedLog([
    { seq: 1, kind: 'message.user', created_at: 10, payload: { text: 'hi', thread_id: 'main' } },
    { seq: 2, kind: 'turn.tools', created_at: 11, payload: { turn_id: 't1', member_id: 'scout' } },
    { seq: 3, kind: 'message.member', created_at: 14.5, actor: { kind: 'member', id: 'scout' }, payload: { text: 'hello', thread_id: 'main', member_id: 'scout', turn_id: 't1' } },
    { seq: 4, kind: 'message.member', created_at: 15, actor: { kind: 'member', id: 'muse' }, payload: { text: 'hey', thread_id: 'main', member_id: 'muse' } },
  ], [{ name: 'scout', title: 'Scout' }, { name: 'muse', title: 'Muse' }]);
  assert.equal(rows[1].durationMs, 3500);
  assert.equal(Object.hasOwn(rows[2], 'durationMs'), false, 'no turn start, no made-up time');
});

test('the group reply model prefers what ran, then the chat pick, then the profile model', () => {
  assert.equal(resolveRoomReplyModel({ model: 'ran' }, { boundModel: 'bound', profileModel: 'profile' }), 'ran');
  assert.equal(resolveRoomReplyModel({}, { boundModel: 'bound', profileModel: 'profile' }), 'bound');
  assert.equal(resolveRoomReplyModel({}, { profileModel: 'profile' }), 'profile');
  assert.equal(resolveRoomReplyModel({}, {}), '');
  assert.deepEqual(roomReplyDuration({ durationMs: 3100 }), { ms: 3100, live: false });
  assert.deepEqual(roomReplyDuration({}), { ms: null });
});

test('a group reply header shows avatar button, name, model, then time', () => {
  const body = functionSource('applyRoomReplyMeta');
  const identity = functionSource('applyRoomMessageIdentity');
  assert.match(identity, /header\.append\(avatar, name\);\n {2}applyRoomReplyMeta\(header, record, member\);/);
  assert.match(body, /resolveRoomReplyModel\(record, \{ boundModel: binding\?\.model, profileModel: rosterRow\?\.model \}\)/);
  const { document } = new JSDOM('<!doctype html><div class="message-role"></div>').window;
  const head = document.querySelector('.message-role');
  const button = document.createElement('button');
  button.className = 'room-avatar room-avatar-button';
  const name = document.createElement('span');
  name.className = 'room-name';
  name.textContent = 'Scout';
  head.append(button, name);
  setReplyHeadModel(head, resolveRoomReplyModel({}, { profileModel: 'anthropic/claude-opus-4-5' }));
  setReplyHeadTime(head, { ...roomReplyDuration({ durationMs: 8400 }), translate: (key, vars) => `${key}:${vars?.time}` });
  assert.deepEqual([...head.children].map((node) => node.className), ['room-avatar room-avatar-button', 'room-name', 'reply-head-model', 'reply-head-time']);
  assert.equal(head.querySelector('.reply-head-model').textContent, 'Opus 4.5');
  assert.equal(head.querySelector('.reply-head-time').textContent, 'reply.ran:8.4s');
});

test('a live group reply runs a clock that stops when the reply lands or the bubble goes', () => {
  const update = functionSource('updateActiveGroupActivity');
  assert.match(update, /activeGroupTurnStarts\.set\(activity\.member, Date\.now\(\)\)/);
  assert.match(update, /startReplyHeadClock\(liveHeader/);
  assert.match(functionSource('clearActiveGroupLiveMessage'), /activeGroupLiveMessage\?\.clock\?\.stop\(\)/);
  assert.match(source, /live\.clock\?\.stop\(\);\n\s+Object\.assign\(live\.record, message\);/);
});
