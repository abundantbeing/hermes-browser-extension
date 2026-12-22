import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import { renderReasoningBox, reasoningPreview, renderReplyAgentHeader, replyAgentIdentity } from '../extension/lib/reply-activity.mjs';
import { createToolCallGroup, mergeToolCallActivity, refreshToolCallDurations, toolCallDurationMs, updateToolCallGroup } from '../extension/lib/tool-call-group.mjs';
import { buildMessageRail, setReadAloudState } from '../extension/lib/message-actions.mjs';
import { createMessageThreadUi } from '../extension/lib/message-thread-ui.mjs';
import { canBranchFromReply, branchChatFromReply, latestReply } from '../extension/lib/message-branch.mjs';
import { gridToPath, pixelGlyph } from '../extension/lib/message-glyphs.mjs';

const page = () => parseHTML('<html><body><div id="messages"></div></body></html>');
const reply = (document) => {
  const node = document.createElement('article');
  node.className = 'message assistant';
  node.innerHTML = '<div class="message-role">Hermes</div><div class="message-content">Done.</div>';
  return node;
};

test('a reply names its agent with the agent face, or the Hermes mark when no profile is known', () => {
  const { document } = page();
  const known = reply(document);
  const painted = [];
  renderReplyAgentHeader(known.querySelector('.message-role'), {
    document,
    identity: replyAgentIdentity({ profileName: 'atlas', row: { profileName: 'atlas' }, displayName: 'Atlas' }),
    renderAvatar: (container, who) => { painted.push(who.profileName); container.append(document.createElement('img')); },
  });
  const header = known.querySelector('.message-role');
  assert.deepEqual(painted, ['atlas']);
  assert.equal(header.querySelector('.reply-agent-name').textContent, 'Atlas');
  assert.ok(header.querySelector('.reply-agent-avatar img'));
  assert.equal(header.querySelector('.message-role-text').textContent, 'Hermes');
  assert.equal(header.querySelector('.reply-agent-avatar').getAttribute('aria-hidden'), 'true');

  const unknown = reply(document);
  renderReplyAgentHeader(unknown.querySelector('.message-role'), {
    document,
    identity: replyAgentIdentity({ profileName: 'atlas', row: null }),
    renderAvatar: () => assert.fail('no profile, no face'),
  });
  assert.equal(unknown.querySelector('.reply-agent-name').textContent, 'Hermes');
  assert.ok(unknown.querySelector('.reply-agent-avatar .reply-agent-mark'));

  assert.equal(replyAgentIdentity({ profileName: 'default', row: { profileName: 'default' }, displayName: 'Default' }).name, 'Hermes');
  assert.equal(replyAgentIdentity({ profileName: 'default', row: { profileName: 'default' }, displayName: 'Muse' }).name, 'Muse');
});

test('repainting the same agent keeps the header nodes, a new agent replaces them', () => {
  const { document } = page();
  const header = reply(document).querySelector('.message-role');
  const identity = replyAgentIdentity({ profileName: 'atlas', row: {}, displayName: 'Atlas' });
  renderReplyAgentHeader(header, { document, identity, renderAvatar: () => {} });
  const name = header.querySelector('.reply-agent-name');
  renderReplyAgentHeader(header, { document, identity, renderAvatar: () => {} });
  assert.equal(header.querySelector('.reply-agent-name'), name);
  renderReplyAgentHeader(header, { document, identity: replyAgentIdentity({ profileName: 'muse', row: {}, displayName: 'Muse' }), renderAvatar: () => {} });
  assert.equal(header.querySelector('.reply-agent-name').textContent, 'Muse');
});

test('reasoning is a Thought row with a one-line preview that opens while live and folds once done', () => {
  const { document } = page();
  const node = reply(document);
  const text = 'First I read the **changelog**.\n\nThen I compare `manifest.json` with the package.';
  const live = renderReasoningBox(node, text, { document, live: true });
  assert.equal(live.tagName, 'DETAILS');
  assert.equal(live.open, true);
  assert.equal(live.querySelector('.message-reasoning-label').textContent, 'Thinking');
  assert.equal(live.querySelector('.message-reasoning-preview').textContent, 'Then I compare manifest.json with the package.');
  assert.ok(live.querySelector('.message-reasoning-chevron svg[data-icon="chevron-right"]'));
  assert.ok(live.querySelector('.message-reasoning-glyph svg[data-icon="thought"]'));
  const done = renderReasoningBox(node, text, { document, live: false });
  assert.equal(done, live);
  assert.equal(done.open, false);
  assert.equal(done.querySelector('.message-reasoning-label').textContent, 'Thought');
  assert.equal(done.querySelector('.message-reasoning-title').textContent, 'Thoughts');
  assert.match(done.querySelector('.message-reasoning-preview').textContent, /^First I read the changelog\. Then I compare/);
  assert.doesNotMatch(done.querySelector('.message-reasoning-preview').textContent, /\n/);
  done.open = true;
  renderReasoningBox(node, `${text}\n\nMore.`, { document, live: false });
  assert.equal(done.open, true, 'a row the reader opened stays open');
  const reasoningBody = done.querySelector('.message-reasoning-body');
  assert.equal(reasoningBody.textContent, 'First I read the changelog.\n\nThen I compare manifest.json with the package.\n\nMore.');
  assert.equal(reasoningBody.querySelector('strong')?.textContent, 'changelog');
  assert.equal(reasoningBody.querySelector('code')?.textContent, 'manifest.json');
  assert.equal(renderReasoningBox(node, '', { document }), null);
  assert.equal(node.querySelector('.message-reasoning'), null);
});

test('a Thought row sits above the tool rows of the same reply', () => {
  const { document } = page();
  const node = reply(document);
  const group = createToolCallGroup({ document, calls: [{ rawName: 'terminal', status: 'completed' }] });
  node.querySelector('.message-content').before(group);
  renderReasoningBox(node, 'Checking.', { document });
  assert.deepEqual([...node.children].map((child) => child.className), ['message-role', 'message-reasoning', 'tool-call-group', 'message-content']);
  assert.equal(reasoningPreview('a\nb', { live: true }), 'b');
  assert.equal(reasoningPreview('x'.repeat(400)).length, 140);
});

test('tool rows show the tool, a short target, a status and how long each call took', () => {
  const { document } = page();
  let calls = [];
  calls = mergeToolCallActivity(calls, { rawName: 'read_file', activityId: 'a', preview: '/home/example/notes.txt', ts: 1_000 });
  calls = mergeToolCallActivity(calls, { rawName: 'read_file', activityId: 'a', status: 'completed', ts: 3_500 });
  calls = mergeToolCallActivity(calls, { rawName: 'terminal', activityId: 'b', preview: 'ls /home/example', ts: 4_000 });
  calls = mergeToolCallActivity(calls, { rawName: 'search_files', activityId: 'c', status: 'failed', ts: 5_000 });
  assert.equal(calls[0].startedAt, 1_000);
  assert.equal(calls[0].endedAt, 3_500);
  assert.equal(calls[0].preview, '/home/example/notes.txt');
  assert.equal(toolCallDurationMs(calls[0]), 2_500);
  assert.equal(toolCallDurationMs(calls[1], { running: true, now: 9_000 }), 5_000);
  assert.equal(toolCallDurationMs(calls[1], { running: false, now: 9_000 }), null);

  const format = (ms) => `${Math.round(ms / 1000)}s`;
  const group = createToolCallGroup({ document, calls, running: true, formatDuration: format, now: () => 9_000 });
  const items = [...group.querySelectorAll('.tool-call-list > li')];
  assert.deepEqual(items.map((item) => item.dataset.status), ['done', 'running', 'failed']);
  assert.deepEqual(items.map((item) => item.querySelector('.tool-call-status').textContent), ['Completed', 'Running', 'Failed']);
  assert.equal(items[0].querySelector('.tool-call-name').textContent, 'read_file');
  assert.equal(items[0].querySelector('.tool-call-preview').textContent, '/home/example/notes.txt');
  assert.equal(items[0].querySelector('.tool-call-duration').textContent, '3s');
  assert.equal(items[1].querySelector('.tool-call-duration').textContent, '5s');
  assert.equal(items[2].querySelector('.tool-call-duration').hasAttribute('hidden'), true);
  assert.equal(items[0].querySelector('.tool-call-duration').hasAttribute('hidden'), false);
  assert.ok(group.querySelector(':scope > summary .tool-call-chevron svg[data-icon="chevron-right"]'));

  refreshToolCallDurations(group, calls, { running: true, now: () => 12_000, formatDuration: format });
  assert.equal(items[1].querySelector('.tool-call-duration').textContent, '8s');
});

test('opening a tool row survives later updates of the same turn', () => {
  const { document } = page();
  const calls = [{ rawName: 'terminal', activityId: 'a', preview: 'make', status: 'progress', startedAt: 1 }];
  const group = createToolCallGroup({ document, calls, running: true });
  const entry = group.querySelector('.tool-call-entry');
  assert.equal(group.open, false);
  assert.ok(!entry.open);
  group.open = true;
  entry.open = true;
  updateToolCallGroup(group, { calls: [{ ...calls[0], status: 'completed', endedAt: 5 }, { rawName: 'read_file', activityId: 'b' }], running: false });
  assert.equal(group.querySelector('.tool-call-entry'), entry);
  assert.equal(group.open, true);
  assert.equal(entry.open, true);
  assert.equal(entry.querySelector('.tool-call-status').dataset.status, 'done');
});

const ACTIONS = { onCopy: () => true, onCopyMarkdown: () => true, onReadAloud: () => {}, onBranch: () => {} };

test('both looks keep the footer: time, duration, copy, read aloud and branch', () => {
  for (const look of ['classic', 'new']) {
    const { document } = page();
    const rail = buildMessageRail({
      document, role: 'assistant', ts: Date.UTC(2026, 0, 2, 10), now: Date.UTC(2026, 0, 2, 11), look,
      durationLabel: '14s', canReadAloud: true, canBranch: true, translate: (text) => `T:${text}`, ...ACTIONS,
    });
    assert.ok(rail.querySelector('time.message-time'), look);
    assert.match(rail.querySelector('.message-duration').textContent, /14s/);
    const kinds = [...rail.querySelectorAll('button.message-action')].map((button) => button.className.match(/message-action-(\w+)/)[1]);
    assert.deepEqual(kinds, ['copy', 'speak', 'branch'], look);
    for (const button of rail.querySelectorAll('button.message-action')) {
      assert.match(button.getAttribute('aria-label'), /^T:/);
      if (look === 'new') {
        assert.match(button.getAttribute('data-tip'), /^T:/);
        assert.equal(button.getAttribute('title'), null);
        assert.ok(button.querySelector('svg[data-icon]'), 'new look buttons are pixel icons');
        assert.equal(button.querySelector('svg').getAttribute('fill'), 'currentColor');
      } else {
        assert.match(button.getAttribute('title'), /^T:/);
        assert.equal(button.getAttribute('data-tip'), null);
        assert.equal(button.querySelector('svg[data-icon]'), null);
      }
    }
    assert.equal(rail.querySelector('.message-action-branch').getAttribute('aria-label'), 'T:Branch chat from here');
  }
});

test('the read aloud button swaps to a pixel stop icon in the new look', () => {
  const { document } = page();
  const row = document.createElement('div');
  const rail = buildMessageRail({ document, role: 'assistant', look: 'new', canReadAloud: true, ...ACTIONS });
  row.append(rail);
  setReadAloudState(rail, 'speaking');
  const speak = rail.querySelector('.message-action-speak');
  assert.equal(speak.querySelector('svg').getAttribute('data-icon'), 'stop');
  assert.equal(speak.getAttribute('data-tip'), 'Stop reading aloud');
  setReadAloudState(rail, 'idle');
  assert.equal(speak.querySelector('svg').getAttribute('data-icon'), 'audio-waveform');
});

test('branch only shows on a finished reply that the caller allows, never on your own messages', () => {
  const { document } = page();
  assert.equal(buildMessageRail({ document, role: 'assistant', canBranch: false, ...ACTIONS }).querySelector('.message-action-branch'), null);
  assert.equal(buildMessageRail({ document, role: 'user', canBranch: true, ...ACTIONS }).querySelector('.message-action-branch'), null);
});

function threadFixture(options = {}) {
  const { document, window } = page();
  const root = document.querySelector('#messages');
  let clock = 50_000;
  const timers = [];
  const ui = createMessageThreadUi({
    root, document, window, ResizeObserver: null, requestFrame: (callback) => callback(), now: () => clock,
    setInterval: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearInterval: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    onCopy: () => true, onCopyMarkdown: () => true,
    ...options,
  });
  const add = (record, extra = {}) => {
    const row = document.createElement('div'); row.className = 'message-row';
    const node = reply(document); row.append(node);
    root.append(row);
    ui.attach({ row, node, record, ...extra });
    return { row, node };
  };
  return { ui, add, timers, advance: (ms) => { clock += ms; }, document };
}

test('a working reply shows a running timer that ticks and stops when the reply ends', () => {
  const starts = new WeakMap();
  const fixture = threadFixture({
    liveTimerFor: (record, attachedAt) => `${Math.round((50_000 + fixture.elapsed - (starts.get(record) ?? attachedAt)) / 1000)}s`,
  });
  fixture.elapsed = 0;
  const record = { role: 'assistant', content: '' };
  starts.set(record, 47_000);
  const { row } = fixture.add(record, { streaming: true });
  const timer = row.querySelector('.message-rail .message-timer');
  assert.ok(timer);
  assert.equal(timer.getAttribute('role'), 'timer');
  assert.equal(timer.textContent, '3s');
  assert.equal(fixture.timers.filter((t) => t.live).length, 1);
  fixture.elapsed = 9_000;
  fixture.timers[0].fn();
  assert.equal(row.querySelector('.message-timer').textContent, '12s');
  fixture.ui.setStreaming(row, false);
  assert.equal(row.querySelector('.message-timer'), null);
  assert.equal(fixture.timers.filter((t) => t.live).length, 0, 'no timer runs once nothing is working');
});

test('finished replies get no timer and the thread passes the look and branch to the footer', () => {
  const branched = [];
  const fixture = threadFixture({
    look: () => 'new',
    canBranch: (record) => record.content === 'latest',
    onBranch: (record) => branched.push(record.content),
  });
  const older = fixture.add({ role: 'assistant', content: 'older', ts: 49_000 });
  const latest = fixture.add({ role: 'assistant', content: 'latest', ts: 49_500 });
  assert.equal(fixture.timers.length, 0);
  assert.equal(older.row.querySelector('.message-timer'), null);
  assert.equal(older.row.querySelector('.message-action-branch'), null);
  const button = latest.row.querySelector('.message-action-branch');
  assert.ok(button.getAttribute('data-tip'));
  button.dispatchEvent(new fixture.document.defaultView.Event('click'));
  assert.deepEqual(branched, ['latest']);
  const room = fixture.add({ role: 'assistant', content: 'latest' }, { room: true });
  assert.equal(room.row.querySelector('.message-action-branch'), null);
});

test('branching is offered only on the newest reply of a forkable chat', () => {
  const first = { role: 'assistant', content: 'first' };
  const last = { role: 'assistant', content: 'last' };
  const messages = [{ role: 'user', content: 'q' }, first, { role: 'user', content: 'q2' }, last, { role: 'system', content: 'notice' }];
  const base = { messages, sessionId: 'hermes-browser-extension-1', forkAdvertised: true };
  assert.equal(latestReply(messages), last);
  assert.equal(canBranchFromReply({ ...base, record: last }), true);
  assert.equal(canBranchFromReply({ ...base, record: first }), false);
  assert.equal(canBranchFromReply({ ...base, record: last, forkAdvertised: false }), false);
  assert.equal(canBranchFromReply({ ...base, record: last, busy: true }), false);
  assert.equal(canBranchFromReply({ ...base, record: last, room: true }), false);
  assert.equal(canBranchFromReply({ ...base, record: last, botChat: true }), false);
  assert.equal(canBranchFromReply({ ...base, record: last, restSession: false }), false);
  assert.equal(canBranchFromReply({ ...base, record: last, sessionId: '' }), false);
  assert.equal(latestReply([...messages, { role: 'user', content: 'q3' }]), null);
});

test('branching forks the chat on the gateway and opens the copy without sending anything', async () => {
  const requests = [];
  const opened = [];
  const result = await branchChatFromReply({
    sessionId: 'hermes-browser-extension-1',
    makeCopyId: () => 'hermes-browser-extension-2',
    fetchJson: async (path, init) => { requests.push([path, init.method, JSON.parse(init.body)]); return { ok: true, status: 201, payload: { session: { id: 'hermes-browser-extension-2', title: 'Notes fork' } } }; },
    openCopy: async (copy) => { opened.push(copy.id); return true; },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(requests, [['/api/sessions/hermes-browser-extension-1/fork', 'POST', { id: 'hermes-browser-extension-2' }]]);
  assert.deepEqual(opened, ['hermes-browser-extension-2']);
  const refused = await branchChatFromReply({
    sessionId: 'hermes-browser-extension-1',
    fetchJson: async () => ({ ok: false, status: 404 }),
    openCopy: async () => assert.fail('nothing to open'),
  });
  assert.equal(refused.ok, false);
});

test('drawn glyphs sit on the 24 unit pixel grid', () => {
  assert.equal(gridToPath(['#.##']), 'M0 0h2v2h-2zM4 0h4v2h-4z');
  const { document } = page();
  const svg = pixelGlyph(document, 'branch');
  assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  for (const match of svg.querySelector('path').getAttribute('d').matchAll(/-?\d+/g)) assert.equal(Math.abs(Number(match[0]) % 2), 0);
});

function sidepanelFunction(name) {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0;
  for (let index = source.indexOf('{', start); index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && (depth -= 1) === 0) return source.slice(start, index + 1);
  }
  throw new Error(name);
}

test('the new look keeps a turn\'s tool rows inside its reply, under the header; Classic keeps them above it', () => {
  const run = (look) => {
    const { document } = page();
    const list = document.querySelector('#messages');
    const row = document.createElement('div');
    row.className = 'message-row';
    const node = reply(document);
    row.append(node);
    list.append(row);
    renderReasoningBox(node, 'Thinking it through.', { document });
    const group = createToolCallGroup({ document, calls: [{ rawName: 'terminal', status: 'completed' }] });
    const context = { currentPanelStyle: look };
    vm.runInNewContext(`${sidepanelFunction('toolGroupPlaced')}\n${sidepanelFunction('placeTurnToolGroup')}\nthis.place = placeTurnToolGroup; this.placed = toolGroupPlaced;`, context);
    assert.equal(context.placed(group, row, node), false);
    context.place(group, row, node);
    assert.equal(context.placed(group, row, node), true);
    return { list, node, group };
  };
  const fresh = run('new');
  assert.equal(fresh.group.parentElement, fresh.node);
  assert.deepEqual([...fresh.node.children].map((child) => child.className), ['message-role', 'message-reasoning', 'tool-call-group', 'message-content']);
  const classic = run('classic');
  assert.equal(classic.group.parentElement, classic.list);
  assert.equal(classic.group.nextElementSibling.className, 'message-row');
});

test('new strings are translated in every locale', async () => {
  const keys = ['reply.thought', 'reply.time_taken', 'reply.time_so_far', 'reply.branch_from_here', 'reply.branching', 'reply.branch_failed', 'reply.branched'];
  const locales = ['ar', 'da', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt-BR', 'ru', 'th', 'tr', 'uk', 'vi', 'zh-CN', 'zh-TW'];
  const english = (await import('../extension/lib/locales/en.mjs')).default;
  assert.equal(english['reply.thought'], 'Thought');
  assert.equal(english['reply.branch_from_here'], 'Branch chat from here');
  for (const locale of locales) {
    const messages = (await import(`../extension/lib/locales/${locale}.mjs`)).default;
    for (const key of keys) {
      assert.ok(String(messages[key] || '').trim(), `${locale} ${key}`);
      if (locale !== 'en') assert.notEqual(messages[key], english[key], `${locale} ${key} is translated`);
    }
  }
});

test('reasoning shows bold, code and headings as formatting, never as raw marks or markup', async () => {
  const { JSDOM } = await import('jsdom');
  const { reasoningNodes } = await import('../extension/lib/reply-activity.mjs');
  const { document } = new JSDOM('<div id="box"></div>').window;
  const box = document.getElementById('box');
  box.append(...reasoningNodes(document, '## Planning the release\nCheck **Thursday** and `notes.md`.\n<img src=x onerror=alert(1)> stays text'));
  assert.equal(box.textContent, 'Planning the release\nCheck Thursday and notes.md.\n<img src=x onerror=alert(1)> stays text');
  assert.deepEqual([...box.querySelectorAll('strong')].map((node) => node.textContent), ['Planning the release', 'Thursday']);
  assert.equal(box.querySelector('code').textContent, 'notes.md');
  assert.equal(box.querySelector('img'), null);
  assert.doesNotMatch(box.textContent, /\*\*|`/);
});

test('a reply wears the same picture as the agent button in the top bar', () => {
  const { document } = page();
  const header = reply(document).querySelector('.message-role');
  const painted = [];
  const identity = replyAgentIdentity({ profileName: 'default', row: null, face: { profileName: 'default', name: 'default' } });
  assert.equal(identity.name, 'Hermes');
  assert.equal(identity.mark, false);
  renderReplyAgentHeader(header, {
    document,
    identity,
    renderAvatar: (container, who) => { painted.push([who.avatarProfile, who.avatarName]); container.append(document.createElement('img')); },
  });
  assert.deepEqual(painted, [['default', 'default']]);
  assert.equal(header.querySelector('.reply-agent-mark'), null);
  assert.ok(header.querySelector('.reply-agent-avatar img'));
  renderReplyAgentHeader(header, {
    document,
    identity: replyAgentIdentity({ profileName: 'atlas', row: { profileName: 'atlas' }, displayName: 'Atlas', face: { profileName: 'atlas', name: 'Atlas' } }),
    renderAvatar: (container, who) => { painted.push([who.avatarProfile, who.avatarName]); },
  });
  assert.deepEqual(painted.at(-1), ['atlas', 'Atlas']);
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const now = source.slice(source.indexOf('function replyAgentIdentityNow'), source.indexOf('function replyModelId'));
  assert.match(now, /const face = agentFaceNow\(\);/);
  assert.match(now, /face \}\);/);
  const trigger = source.slice(source.indexOf('function renderAgentMenuTrigger'), source.indexOf('function renderPanelStyleControls'));
  assert.match(trigger, /agentFaceNow\(\)/, 'the top bar and the reply read the same agent');
});
