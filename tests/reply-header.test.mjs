import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import {
  formatLiveElapsed,
  formatRunDuration,
  renderReplyHead,
  replyModelLabel,
  resolveReplyModel,
  setReplyHeadModel,
  setReplyHeadTime,
  startReplyHeadClock,
} from '../extension/lib/reply-header.mjs';
import { renderReplyAgentHeader } from '../extension/lib/reply-activity.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import english from '../extension/lib/locales/en.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const source = read('extension/sidepanel.js');
const css = read('extension/lib/reply-header.css');
const translate = (key, vars = {}) => `${key}${vars.time ? `:${vars.time}` : ''}`;

function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

function doc() {
  return new JSDOM('<!doctype html><html><body></body></html>').window.document;
}

function header(document) {
  const node = document.createElement('div');
  node.className = 'message-role';
  document.body.append(node);
  return node;
}

test('a reply header reads avatar, name, short model name, then the time', () => {
  const document = doc();
  const head = header(document);
  renderReplyHead(head, {
    document,
    identity: { name: 'Atlas', profileName: 'atlas', mark: false },
    renderAvatar: (slot) => { const img = document.createElement('img'); slot.append(img); },
    model: 'anthropic/claude-opus-5-6',
    time: { ms: 2400, live: true },
    translate,
  });
  assert.deepEqual([...head.children].map((node) => node.className), [
    'message-role-text', 'reply-agent-avatar', 'reply-agent-name', 'reply-head-model', 'reply-head-time',
  ]);
  assert.equal(head.querySelector('.reply-agent-name').textContent, 'Atlas');
  const model = head.querySelector('.reply-head-model');
  assert.equal(model.textContent, 'Opus 5.6');
  assert.equal(model.title, 'anthropic/claude-opus-5-6', 'the full model id is in the tooltip');
  const time = head.querySelector('.reply-head-time');
  assert.equal(time.textContent, '0:02');
  assert.equal(time.dataset.state, 'live');
  assert.equal(time.title, 'reply.time_so_far');
  renderReplyHead(head, { document, identity: { name: 'Quill', profileName: 'quill', mark: true }, translate });
  assert.deepEqual([...head.children].map((node) => node.className), [
    'message-role-text', 'reply-agent-avatar', 'reply-agent-name', 'reply-head-model', 'reply-head-time',
  ], 'a new agent keeps the model and time in place');
  assert.equal(head.querySelector('.reply-agent-name').textContent, 'Quill');
  assert.equal(head.querySelector('.reply-head-model').textContent, 'Opus 5.6');
  assert.equal(renderReplyAgentHeader(head, { document, identity: { name: 'Quill', profileName: 'quill', mark: true }, model: 'gpt-5.5', translate }), head);
  assert.equal(head.querySelector('.reply-head-model').textContent, 'GPT 5.5');
});

test('the time runs as minutes and seconds while working, then shows how long the reply ran', () => {
  assert.equal(formatLiveElapsed(0), '0:00');
  assert.equal(formatLiveElapsed(2400), '0:02');
  assert.equal(formatLiveElapsed(75_000), '1:15');
  assert.equal(formatRunDuration(40), '100ms');
  assert.equal(formatRunDuration(850), '900ms');
  assert.equal(formatRunDuration(3400), '3.4s');
  assert.equal(formatRunDuration(65_000), '1m 05s');
  const document = doc();
  const head = header(document);
  setReplyHeadTime(head, { ms: 3400, live: false, translate });
  const time = head.querySelector('.reply-head-time');
  assert.equal(time.textContent, 'reply.ran:3.4s');
  assert.equal(time.dataset.state, 'done');
  assert.equal(time.title, 'reply.time_taken');
  setReplyHeadTime(head, { ms: null, translate });
  assert.equal(time.hidden, true, 'no known duration shows no time');
  setReplyHeadModel(head, '');
  assert.equal(head.querySelector('.reply-head-model').hidden, true);
});

test('the header clock ticks each second, stops on its own when the reply leaves, and settles on the run time', () => {
  const document = doc();
  const head = header(document);
  let clock = 1000;
  const timers = [];
  const handle = startReplyHeadClock(head, {
    startedAt: 1000,
    now: () => clock,
    translate,
    setInterval: (fn) => { timers.push(fn); return timers.length; },
    clearInterval: (id) => { timers[id - 1] = null; },
  });
  const time = head.querySelector('.reply-head-time');
  assert.equal(time.textContent, '0:00');
  clock = 3200;
  timers[0]();
  assert.equal(time.textContent, '0:02');
  handle.finish(3400);
  assert.equal(handle.running, false);
  assert.equal(time.textContent, 'reply.ran:3.4s');
  const gone = header(document);
  const other = startReplyHeadClock(gone, { startedAt: 0, now: () => 5000, translate, setInterval: (fn) => { timers.push(fn); return timers.length; }, clearInterval: (id) => { timers[id - 1] = null; } });
  gone.remove();
  timers.at(-1)();
  assert.equal(other.running, false);
});

test('the model shown is the one Hermes reports for the turn, else the session model, else the selected one', () => {
  assert.equal(resolveReplyModel({ model: 'claude-opus-5-6', runtime: { model: 'gpt-5.5' } }, { sessionModel: 'glm-5', selectedModel: 'gpt-5.5' }), 'claude-opus-5-6');
  assert.equal(resolveReplyModel({ runtime: { model: 'gpt-5.5' } }, { sessionModel: 'glm-5', selectedModel: 'gpt-4.1' }), 'gpt-5.5');
  assert.equal(resolveReplyModel({}, { sessionModel: 'glm-5', selectedModel: 'gpt-4.1' }), 'glm-5');
  assert.equal(resolveReplyModel({}, { sessionModel: '', selectedModel: 'gpt-4.1' }), 'gpt-4.1');
  assert.equal(resolveReplyModel(null, {}), '');
  assert.equal(replyModelLabel('openrouter/anthropic/claude-sonnet-5'), 'Sonnet 5');
});

function wiring(document, { sessionModel = '', selected = 'gpt-5.5' } = {}) {
  const durations = new WeakMap();
  const context = vm.createContext({
    document,
    t: translate,
    activeSessionRuntime: { model: sessionModel },
    currentModelRequestId: () => selected,
    turnDurationByRecord: durations,
    resolveReplyModel,
    setReplyHeadModel,
    renderReplyAgentHeader,
    replyAgentIdentityNow: () => ({ name: 'Hermes', profileName: '', mark: true }),
    assistantMessageRoleLabel: () => 'Hermes',
    botModeRoster: [],
    appendBotModeAvatar: () => {},
    remoteAvatarImageOf: () => null,
    hydrateBotModeRemoteAvatar: () => {},
  });
  vm.runInContext(`${['replyModelId', 'replyHeadTime', 'applyReplyAgentIdentity', 'replyHeaderOf', 'noteLiveReplyModel'].map(functionSource).join('\n')}
let liveReplyModelTarget = null;
this.applyReplyAgentIdentity = applyReplyAgentIdentity;
this.noteLiveReplyModel = noteLiveReplyModel;
this.setTarget = (fn) => { liveReplyModelTarget = fn; };`, context);
  return { context, durations };
}

function replyNode(document) {
  const node = document.createElement('article');
  node.className = 'message assistant';
  node.innerHTML = '<div class="message-role"></div><div class="message-content"></div>';
  document.body.append(node);
  return node;
}

test('history replies show their stored model and run time; replies with neither take the session model', () => {
  const document = doc();
  const { context, durations } = wiring(document, { sessionModel: 'claude-opus-5-6', selected: 'gpt-5.5' });
  const older = { role: 'assistant', content: 'Earlier', model: 'glm-5' };
  durations.set(older, 3400);
  const olderNode = replyNode(document);
  context.applyReplyAgentIdentity(olderNode, older);
  assert.equal(olderNode.querySelector('.reply-head-model').textContent, 'GLM 5');
  assert.equal(olderNode.querySelector('.reply-head-time').textContent, 'reply.ran:3.4s');
  const plain = replyNode(document);
  context.applyReplyAgentIdentity(plain, { role: 'assistant', content: 'From Hermes history' });
  assert.equal(plain.querySelector('.reply-head-model').textContent, 'Opus 5.6');
  assert.equal(plain.querySelector('.reply-head-time').hidden, true);
  context.applyReplyAgentIdentity(olderNode, { role: 'assistant' }, { name: 'Hermes', profileName: '', mark: true }, { meta: false });
  assert.equal(olderNode.querySelector('.reply-head-model').textContent, 'GLM 5', 'refreshing the agent leaves the model alone');
  const live = replyNode(document);
  context.applyReplyAgentIdentity(live, { role: 'assistant', content: '' }, undefined, { streaming: true });
  assert.equal(live.querySelector('.reply-head-time'), null, 'a working reply leaves the time to its clock');
});

test('a live reply switches to the model Hermes reports for the turn', () => {
  const document = doc();
  const { context } = wiring(document);
  const node = replyNode(document);
  const record = { role: 'assistant', content: '', model: 'gpt-5.5' };
  context.applyReplyAgentIdentity(node, record, undefined, { streaming: true });
  assert.equal(node.querySelector('.reply-head-model').textContent, 'GPT 5.5');
  context.setTarget((model) => { record.model = model; setReplyHeadModel(node.querySelector('.message-role'), model); });
  context.noteLiveReplyModel('  ');
  assert.equal(record.model, 'gpt-5.5');
  context.noteLiveReplyModel('claude-opus-5-6');
  assert.equal(record.model, 'claude-opus-5-6');
  assert.equal(node.querySelector('.reply-head-model').textContent, 'Opus 5.6');
});

test('the streamed reply stamps its model, follows the turn runtime, and the stored reply keeps it', () => {
  const updater = functionSource('createStreamingMessageUpdater');
  assert.match(updater, /record\.model = String\(currentModelRequestId\(\) \|\| ''\)\.trim\(\)/);
  assert.match(updater, /headClock\?\.finish\(elapsed\(\)\)/);
  assert.match(functionSource('applyTurnRuntimePayload'), /noteLiveReplyModel\(runtime\.model\)/);
  assert.match(source, /messages\.push\(\{ role: 'assistant', content: finalAnswerForStorage, ts: Date\.now\(\), responseStyle: assistantStyle, \.\.\.\(record\?\.model \? \{ model: record\.model \} : \{\}\)/);
  assert.match(functionSource('revealCompletionReply'), /createStreamingMessageUpdater\(node, undefined, \{ liveHead: false \}\)/, 'revealing a finished reply starts no clock');
});

test('the new look shows model and time in the header and drops the duplicate footer timer; Classic hides them', () => {
  assert.match(css, /^\.message-role \.reply-head-model,\n\.message-role \.reply-head-time \{ display: none; \}/m);
  assert.match(css, /html\[data-panel-style="new"\] \.message\.assistant \.message-role \.reply-head-model:not\(\[hidden\]\) \{\s*display: inline;/);
  assert.match(css, /html\[data-panel-style="new"\] \.message\.assistant \.message-role \.reply-head-time:not\(\[hidden\]\) \{\s*display: inline;/);
  assert.match(css, /html\[data-panel-style="new"\] \.message-row:has\(> \.message\.assistant > \.message-role > \.reply-head-time:not\(\[hidden\]\)\) > \.message-rail :is\(\.message-timer, \.message-duration\) \{ display: none; \}/);
  assert.match(read('extension/sidepanel.html'), /<link rel="stylesheet" href="lib\/reply-header\.css" \/>/);
});

test('the new look draws the thinking line as a small bordered bubble with a shimmering phrase; Classic keeps its rolling words', () => {
  assert.match(read('extension/lib/activity-icon.css'), /^\.thinking-phrase \{ display: none; \}/m);
  const bubble = css.slice(css.indexOf('html[data-panel-style="new"] .thinking-indicator {'));
  assert.match(bubble, /^[^}]*border: 1px solid/);
  assert.match(bubble, /^[^}]*border-radius: 8px;/);
  assert.match(css, /html\[data-panel-style="new"\] \.thinking-indicator > \.thinking-words \{ display: none; \}/);
  assert.match(css, /html\[data-panel-style="new"\] \.thinking-indicator > \.thinking-phrase \{[^}]*animation: thinkingPhraseShimmer/);
});

test('the run time string is translated in every locale', async () => {
  assert.equal(english['reply.ran'], 'Ran {time}');
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    assert.match(messages['reply.ran'], /\{time\}/, locale.id);
    if (locale.id !== 'en') assert.notEqual(messages['reply.ran'], english['reply.ran'], locale.id);
  }
});
