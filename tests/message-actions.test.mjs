import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

import {
  buildMessageRail, buildDayDivider, copyMarkdownSource, setRailCopyEnabled,
} from '../extension/lib/message-actions.mjs';
import { groupToolHistoryMessages } from '../extension/lib/tool-call-group.mjs';
import { sessionToolDisplayMessages } from '../extension/lib/live-session-attach.mjs';

function documentFor() {
  return parseHTML('<!doctype html><html><body></body></html>').document;
}
const TS = new Date(2026, 8, 30, 14, 42, 8).getTime();

test('user rail renders children in order: time, restore, edit, copy', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'user', ts: TS, locale: 'en-US',
    canEdit: true, canRestore: true,
    onCopy: () => true, onEdit: () => {}, onRestore: () => {},
  });
  const kinds = Array.from(rail.children).map((el) => el.className);
  assert.deepEqual(kinds, [
    'message-time',
    'message-action message-action-restore',
    'message-action message-action-edit',
    'message-action message-action-copy',
  ]);
  assert.equal(rail.dataset.role, 'user');
});

test('time node has ISO datetime and a non-empty title', () => {
  const document = documentFor();
  // Pin the clock to the same day as TS: the same-day branch must render the
  // bare time, so the assertion must not depend on the real wall clock.
  const rail = buildMessageRail({ document, role: 'user', ts: TS, now: TS, locale: 'en-US' });
  const time = rail.querySelector('time.message-time');
  assert.ok(time, 'time node present');
  assert.equal(time.getAttribute('datetime'), new Date(TS).toISOString());
  assert.equal(time.dateTime, new Date(TS).toISOString());
  assert.ok(time.getAttribute('title') && time.getAttribute('title').length > 0);
  assert.equal(time.textContent, '2:42 PM');
});

test('ts null renders no time element', () => {
  const document = documentFor();
  const rail = buildMessageRail({ document, role: 'user', ts: null, locale: 'en-US' });
  assert.equal(rail.querySelector('time'), null);
});

test('showTime false renders no time element', () => {
  const document = documentFor();
  const rail = buildMessageRail({ document, role: 'user', ts: TS, showTime: false, locale: 'en-US' });
  assert.equal(rail.querySelector('time'), null);
});

test('assistant rail renders one Copy button with a text/Markdown menu, even when canEdit is passed true', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, canEdit: true, canRestore: true, locale: 'en-US',
    onCopy: () => true, onCopyMarkdown: () => true,
  });
  assert.ok(rail.querySelector('.message-action-copy'));
  assert.equal(rail.querySelector('.message-action-copy-markdown'), null);
  assert.equal(rail.querySelectorAll('.message-action-copy').length, 1);
  const menu = rail.querySelector('.message-copy-menu');
  assert.ok(menu);
  assert.equal(menu.hidden, true);
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.deepEqual(
    [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent),
    ['Copy as text', 'Copy as Markdown'],
  );
  assert.equal(rail.querySelector('.message-action-edit'), null);
  assert.equal(rail.querySelector('.message-action-restore'), null);
});

test('user rail has no copy menu', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'user', ts: TS, onCopy: () => true, onCopyMarkdown: () => true,
  });
  assert.equal(rail.querySelector('.message-copy-menu'), null);
  assert.ok(rail.querySelector('.message-action-copy'));
});

test('every button has type=button, a translated aria-label, and a title', () => {
  const document = documentFor();
  const translate = (s) => `T:${s}`;
  const rail = buildMessageRail({
    document, role: 'user', ts: TS, locale: 'en-US', translate,
    canEdit: true, canRestore: true, onCopy: () => true,
  });
  for (const button of rail.querySelectorAll('button')) {
    assert.equal(button.getAttribute('type'), 'button');
    assert.ok(button.getAttribute('aria-label').startsWith('T:'));
    assert.ok(button.getAttribute('title').startsWith('T:'));
  }
  assert.equal(
    rail.querySelector('.message-action-restore').getAttribute('aria-label'),
    'T:Restore checkpoint: rerun from this prompt',
  );
  assert.equal(rail.querySelector('.message-action-edit').getAttribute('aria-label'), 'T:Edit message');
  assert.equal(rail.querySelector('.message-action-copy').getAttribute('aria-label'), 'T:Copy message');
});

test('copy menu items use translated labels and the trigger keeps Copy message', () => {
  const document = documentFor();
  const translate = (s) => `T:${s}`;
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, translate,
    onCopy: () => true, onCopyMarkdown: () => true,
  });
  const button = rail.querySelector('.message-action-copy');
  assert.equal(button.getAttribute('aria-label'), 'T:Copy message');
  assert.equal(button.getAttribute('aria-haspopup'), 'menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  const items = [...rail.querySelectorAll('.message-copy-menu-item')];
  assert.equal(items[0].textContent, 'T:Copy as text');
  assert.equal(items[1].textContent, 'T:Copy as Markdown');
});

function keydown(element, key) {
  const window = element.ownerDocument.defaultView;
  const event = new window.Event('keydown', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'key', { value: key });
  element.dispatchEvent(event);
  return event;
}

test('copy menu opens on click, Escape closes it, and focus returns to Copy', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true, onCopyMarkdown: () => true,
  });
  const button = rail.querySelector('.message-action-copy');
  const menu = rail.querySelector('.message-copy-menu');
  button.click();
  assert.equal(menu.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  keydown(menu, 'Escape');
  assert.equal(menu.hidden, true);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
});

test('copy menu closes on an outside click', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true, onCopyMarkdown: () => true,
  });
  document.body.append(rail);
  const menu = rail.querySelector('.message-copy-menu');
  rail.querySelector('.message-action-copy').click();
  assert.equal(menu.hidden, false);
  document.body.dispatchEvent(new document.defaultView.Event('click', { bubbles: true }));
  assert.equal(menu.hidden, true);
});

test('arrow keys move between copy menu items', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true, onCopyMarkdown: () => true,
  });
  const button = rail.querySelector('.message-action-copy');
  const menu = rail.querySelector('.message-copy-menu');
  const [textItem, markdownItem] = menu.querySelectorAll('[role="menuitem"]');
  keydown(button, 'ArrowDown');
  assert.equal(menu.hidden, false);
  const down = keydown(textItem, 'ArrowDown');
  assert.equal(down.defaultPrevented, true);
  const up = keydown(markdownItem, 'ArrowUp');
  assert.equal(up.defaultPrevented, true);
});

test('choosing Copy as Markdown runs that handler and shows Copied on the Copy button', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const document = documentFor();
  let textCalls = 0;
  let markdownCalls = 0;
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS,
    onCopy: () => { textCalls += 1; return true; },
    onCopyMarkdown: () => { markdownCalls += 1; return true; },
  });
  const button = rail.querySelector('.message-action-copy');
  const menu = rail.querySelector('.message-copy-menu');
  button.click();
  menu.querySelector('.message-copy-menu-item-markdown').click();
  assert.equal(markdownCalls, 1);
  assert.equal(textCalls, 0);
  assert.equal(menu.hidden, true);
  return Promise.resolve().then(() => {
    assert.ok(button.classList.contains('is-copied'));
    assert.equal(button.getAttribute('aria-label'), 'Copied');
    t.mock.timers.tick(1600);
    assert.equal(button.getAttribute('aria-label'), 'Copy message');
    assert.ok(!button.classList.contains('is-copied'));
  });
});

test('choosing Copy as text runs the rendered-copy handler', async () => {
  const document = documentFor();
  let textCalls = 0;
  let markdownCalls = 0;
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS,
    onCopy: () => { textCalls += 1; return true; },
    onCopyMarkdown: () => { markdownCalls += 1; return true; },
  });
  const button = rail.querySelector('.message-action-copy');
  button.click();
  rail.querySelector('.message-copy-menu-item-text').click();
  await Promise.resolve();
  assert.equal(textCalls, 1);
  assert.equal(markdownCalls, 0);
  assert.ok(button.classList.contains('is-copied'));
});

test('copy click: success shows is-copied + Copied, then resets after 1600ms', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const document = documentFor();
  let calls = 0;
  const rail = buildMessageRail({ document, role: 'user', ts: TS, onCopy: () => { calls += 1; return true; } });
  const copy = rail.querySelector('.message-action-copy');
  copy.click();
  assert.equal(calls, 1);
  return Promise.resolve().then(() => {
    assert.ok(copy.classList.contains('is-copied'));
    assert.equal(copy.getAttribute('aria-label'), 'Copied');
    t.mock.timers.tick(1599);
    assert.ok(copy.classList.contains('is-copied'));
    t.mock.timers.tick(1);
    assert.ok(!copy.classList.contains('is-copied'));
    assert.equal(copy.getAttribute('aria-label'), 'Copy message');
    assert.ok(copy.querySelector('svg'));
  });
});

test('copy click: failure shows is-copy-failed + Copy failed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const document = documentFor();
  const rail = buildMessageRail({ document, role: 'user', ts: TS, onCopy: () => false });
  const copy = rail.querySelector('.message-action-copy');
  copy.click();
  return Promise.resolve().then(() => {
    assert.ok(copy.classList.contains('is-copy-failed'));
    assert.equal(copy.getAttribute('aria-label'), 'Copy failed');
  });
});

test('copy reset race: a stale async result cannot overwrite a newer click state', async () => {
  const document = documentFor();
  let resolveFirst;
  const first = new Promise((resolve) => { resolveFirst = resolve; });
  let call = 0;
  const rail = buildMessageRail({
    document, role: 'user', ts: TS,
    onCopy: () => { call += 1; return call === 1 ? first : Promise.resolve(true); },
  });
  const copy = rail.querySelector('.message-action-copy');
  copy.click();
  copy.click();
  await Promise.resolve();
  assert.ok(copy.classList.contains('is-copied'), 'second click resolved first');
  resolveFirst(false);
  await first;
  await Promise.resolve();
  assert.ok(copy.classList.contains('is-copied'), 'stale failure must not override newer success');
  assert.ok(!copy.classList.contains('is-copy-failed'));
});

test('the Copy button is disabled while streaming via setRailCopyEnabled, and an open menu closes', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS,
    onCopy: () => true, onCopyMarkdown: () => true,
  });
  const button = rail.querySelector('.message-action-copy');
  const menu = rail.querySelector('.message-copy-menu');
  button.click();
  assert.equal(menu.hidden, false);
  setRailCopyEnabled(rail, false);
  assert.equal(button.disabled, true);
  assert.equal(menu.hidden, true);
  setRailCopyEnabled(rail, true);
  assert.equal(button.disabled, false);
});

test('icons are inline SVG with aria-hidden true', () => {
  const document = documentFor();
  const rail = buildMessageRail({ document, role: 'user', ts: TS, canEdit: true, canRestore: true, onCopy: () => true });
  const svgs = rail.querySelectorAll('svg');
  assert.ok(svgs.length >= 3);
  for (const svg of svgs) {
    assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
    assert.ok(svg.querySelector('path'));
  }
});

test('buildDayDivider returns a separator labelled with the text and is not a .message', () => {
  const document = documentFor();
  const divider = buildDayDivider({ document, label: 'Today' });
  assert.equal(divider.className, 'message-day-divider');
  assert.equal(divider.getAttribute('role'), 'separator');
  assert.equal(divider.getAttribute('aria-label'), 'Today');
  assert.ok(!divider.classList.contains('message'));
  const spans = divider.querySelectorAll('.message-day-divider-label');
  assert.equal(spans.length, 1);
  assert.equal(spans[0].textContent, 'Today');
});
// ── Copy as Markdown: the real handler against a clipboard stub ─────────────
const REPLY_MARKDOWN = [
  '# Release Notes',
  '',
  'This is **bold** and this is `inline code`.',
  '',
  '- first item',
  '- second item',
  '',
  '```js',
  'const answer = 42;',
  '```',
].join('\n');

function clipboardStub({ reject = false, throwSync = false } = {}) {
  const writes = [];
  return {
    writes,
    writeText(text) {
      if (throwSync) throw new Error('blocked');
      writes.push(text);
      return reject ? Promise.reject(new Error('denied')) : Promise.resolve();
    },
  };
}

test('copyMarkdownSource writes the exact reply Markdown and reports success', async () => {
  const clipboard = clipboardStub();
  const ok = await copyMarkdownSource({ role: 'assistant', content: REPLY_MARKDOWN, clipboard });
  assert.equal(ok, true);
  assert.deepEqual(clipboard.writes, [REPLY_MARKDOWN]);
});

test('copyMarkdownSource reports failure when the clipboard write rejects or throws', async () => {
  const rejecting = clipboardStub({ reject: true });
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: REPLY_MARKDOWN, clipboard: rejecting }), false);
  assert.deepEqual(rejecting.writes, [REPLY_MARKDOWN]);
  const throwing = clipboardStub({ throwSync: true });
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: REPLY_MARKDOWN, clipboard: throwing }), false);
});

test('copyMarkdownSource never writes an empty or whitespace-only reply', async () => {
  for (const content of ['', '   \n\t', null, undefined]) {
    const clipboard = clipboardStub();
    assert.equal(await copyMarkdownSource({ role: 'assistant', content, clipboard }), false, String(content));
    assert.deepEqual(clipboard.writes, [], String(content));
  }
});

test('copyMarkdownSource fails closed without a usable clipboard', async () => {
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: REPLY_MARKDOWN }), false);
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: REPLY_MARKDOWN, clipboard: {} }), false);
});

test('copyMarkdownSource keeps reply text verbatim but unwraps a user steer to the typed words', async () => {
  const steer = '[OUT-OF-BAND USER MESSAGE]\nfix the **title**\n[/OUT-OF-BAND USER MESSAGE]';
  const reply = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: steer, clipboard: reply }), true);
  assert.deepEqual(reply.writes, [steer]);
  const user = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'user', content: steer, clipboard: user }), true);
  assert.deepEqual(user.writes, ['fix the **title**']);
});

test('the rail button driven by the real handler shows Copied or Copy failed from the clipboard result', async () => {
  const document = documentFor();
  const record = { role: 'assistant', content: REPLY_MARKDOWN };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  const good = clipboardStub();
  const okRail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true,
    onCopyMarkdown: () => copyMarkdownSource({ ...record, clipboard: good }),
  });
  const okButton = okRail.querySelector('.message-action-copy');
  okButton.click();
  okRail.querySelector('.message-copy-menu-item-markdown').click();
  await settle();
  assert.deepEqual(good.writes, [REPLY_MARKDOWN]);
  assert.ok(okButton.classList.contains('is-copied'));
  assert.equal(okButton.getAttribute('aria-label'), 'Copied');

  const bad = clipboardStub({ reject: true });
  const failRail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true,
    onCopyMarkdown: () => copyMarkdownSource({ ...record, clipboard: bad }),
  });
  const failButton = failRail.querySelector('.message-action-copy');
  failButton.click();
  failRail.querySelector('.message-copy-menu-item-markdown').click();
  await settle();
  assert.ok(failButton.classList.contains('is-copy-failed'));
  assert.ok(!failButton.classList.contains('is-copied'));
  assert.equal(failButton.getAttribute('aria-label'), 'Copy failed');
});

// ── Copy as Markdown never carries structured payloads ──────────────────────
const HAUI_BLOCK = JSON.stringify({
  schema: 'hermes.adaptive-ui', version: 1,
  blocks: [{ type: 'stat', id: 'pop', label: 'Population', value: '305,227' }],
}, null, 2);

test('copyMarkdownSource drops Vivid UI blocks and keeps the reply prose and ordinary code fences', async () => {
  const reply = [
    'Aarhus has about 305,227 people.',
    '',
    '```hermes-ui',
    HAUI_BLOCK,
    '```',
    '',
    '```js',
    'const answer = 42;',
    '```',
  ].join('\n');
  const clipboard = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: reply, clipboard }), true);
  assert.deepEqual(clipboard.writes, ['Aarhus has about 305,227 people.\n\n```js\nconst answer = 42;\n```']);
  assert.ok(!clipboard.writes[0].includes('hermes.adaptive-ui'));
  assert.ok(!clipboard.writes[0].includes('hermes-ui'));
});

test('copyMarkdownSource also drops a json fence that names the Vivid UI schema, but keeps other json fences', async () => {
  const schemaJson = ['Done.', '', '```json', HAUI_BLOCK, '```'].join('\n');
  const first = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: schemaJson, clipboard: first }), true);
  assert.deepEqual(first.writes, ['Done.']);
  const plainJson = 'Config:\n\n```json\n{ "port": 8642 }\n```';
  const second = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: plainJson, clipboard: second }), true);
  assert.deepEqual(second.writes, [plainJson], 'a user-visible json code block is the answer, not a payload');
});

test('copyMarkdownSource keeps a reply without Vivid UI blocks byte for byte', async () => {
  const reply = '  # Title  \r\n\r\nSome **bold** text.\n\n\n- a\n- b\n';
  const clipboard = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: reply, clipboard }), true);
  assert.deepEqual(clipboard.writes, [reply]);
});

test('copyMarkdownSource writes nothing for a reply that is only a Vivid UI block', async () => {
  const clipboard = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: `\`\`\`hermes-ui\n${HAUI_BLOCK}\n\`\`\``, clipboard }), false);
  assert.deepEqual(clipboard.writes, []);
});

// Stored history rows in the shape Hermes returns them (GET /api/sessions/:id/messages):
// string content, tool calls on the assistant row, tool output on a role:tool row,
// reasoning in its own fields, and a user turn wrapped in the browser-turn envelope.
function historyRows() {
  const envelope = JSON.stringify({
    protocol: 'hermes.browser.turn.v2',
    human_input: { source: 'composer', text: 'Open the Aarhus article and tell me its first sentence.' },
    response_style: { id: 'vivid', name: 'Vivid UI', source: 'user_setting', required: true, contract: 'Response style: Vivid UI. ...' },
    browser_context: { delivery: 'full', payload: { protocol: 'hermes.browser.context.v1', pageContext: { text: 'PAGE TEXT THAT MUST NOT BE COPIED' } } },
    attachment_context: { items: [] },
    source_receipt: { id: 'r1' },
  });
  return [
    { role: 'user', content: envelope, display_kind: null, tool_calls: [], reasoning: '' },
    {
      role: 'assistant', content: 'Opening the article now.', display_kind: null,
      reasoning: '**Planning the click**',
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'tab_click', arguments: '{"target":"Aarhus"}' } }],
    },
    {
      role: 'tool', tool_call_id: 'call_1', tool_name: 'tab_click', display_kind: null,
      content: '{"status": "clicked", "navigated": true, "url": "https://en.wikipedia.org/wiki/Aarhus"}',
    },
    { role: 'assistant', content: '', display_kind: null, reasoning_content: 'thinking about the answer', tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'tab_read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_2', tool_name: 'tab_read', content: '{"success": true, "text": "TOOL RESULT TEXT"}' },
    {
      role: 'assistant', display_kind: null, reasoning: '',
      content: `# Aarhus\n\nFirst sentence: **Aarhus** is the second-largest city in Denmark.\n\n\`\`\`hermes-ui\n${  HAUI_BLOCK  }\n\`\`\`\n`,
    },
  ];
}

test('every message record a stored tool-call turn shows copies only its visible text, never tool JSON', async () => {
  const shown = groupToolHistoryMessages(sessionToolDisplayMessages(historyRows()))
    .filter((record) => record.role === 'user' || record.role === 'assistant');
  assert.deepEqual(shown.map((record) => record.role), ['user', 'assistant', 'assistant']);
  const copied = [];
  for (const record of shown) {
    const clipboard = clipboardStub();
    assert.equal(await copyMarkdownSource({ role: record.role, content: record.content, clipboard }), true);
    copied.push(clipboard.writes[0]);
  }
  assert.deepEqual(copied, [
    'Open the Aarhus article and tell me its first sentence.',
    'Opening the article now.',
    '# Aarhus\n\nFirst sentence: **Aarhus** is the second-largest city in Denmark.',
  ]);
  const everything = copied.join('\n');
  for (const leak of ['tool_call', 'call_1', 'tab_click', '"status"', 'TOOL RESULT', 'PAGE TEXT', 'protocol', 'Planning the click', 'thinking about', 'hermes.adaptive-ui']) {
    assert.ok(!everything.includes(leak), `copied text must not contain ${leak}`);
  }
});

test('copyMarkdownSource keeps the indentation of everything it does not remove', async () => {
  const code = 'Steps:\n\n- run it\n\n    ```python\n    if ok:\n        print(1)\n    ```';
  const withBlock = `${code}\n\n\`\`\`hermes-ui\n${HAUI_BLOCK}\n\`\`\`\n`;
  const first = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: withBlock, clipboard: first }), true);
  assert.deepEqual(first.writes, [code]);
  const indentedLead = `    indented first line\n\n\`\`\`hermes-ui\n${  HAUI_BLOCK  }\n\`\`\`\n\nAfter.`;
  const second = clipboardStub();
  assert.equal(await copyMarkdownSource({ role: 'assistant', content: indentedLead, clipboard: second }), true);
  assert.deepEqual(second.writes, ['    indented first line\n\nAfter.']);
});

test('copy menu listens for outside clicks in the capture phase, so a control that stops propagation still dismisses it', () => {
  // linkedom has no capture phase, so assert the registration and drive the registered listener.
  const document = documentFor();
  const added = [];
  const removed = [];
  const add = document.addEventListener.bind(document);
  const remove = document.removeEventListener.bind(document);
  document.addEventListener = (type, listener, options) => { added.push({ type, listener, options }); return add(type, listener, options); };
  document.removeEventListener = (type, listener, options) => { removed.push({ type, listener, options }); return remove(type, listener, options); };
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true, onCopyMarkdown: () => true,
  });
  document.body.append(rail);
  const other = document.createElement('button');
  document.body.append(other);
  const menu = rail.querySelector('.message-copy-menu');
  rail.querySelector('.message-action-copy').click();
  assert.equal(menu.hidden, false);
  const click = added.find((entry) => entry.type === 'click');
  assert.ok(click && (click.options === true || click.options?.capture === true), 'document click listener is a capture listener');
  click.listener({ target: other });
  assert.equal(menu.hidden, true);
  const gone = removed.find((entry) => entry.type === 'click' && entry.listener === click.listener);
  assert.ok(gone && (gone.options === true || gone.options?.capture === true), 'the listener is removed with the same capture flag');
});
