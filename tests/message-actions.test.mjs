import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

import {
  buildMessageRail, buildDayDivider, copyMarkdownSource, setRailCopyEnabled,
} from '../extension/lib/message-actions.mjs';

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

test('assistant rail renders copy and copy-as-markdown, even when canEdit is passed true', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, canEdit: true, canRestore: true, locale: 'en-US',
    onCopy: () => true, onCopyMarkdown: () => true,
  });
  assert.equal(rail.querySelectorAll('button').length, 2);
  assert.ok(rail.querySelector('.message-action-copy'));
  assert.ok(rail.querySelector('.message-action-copy-markdown'));
  assert.equal(rail.querySelector('.message-action-edit'), null);
  assert.equal(rail.querySelector('.message-action-restore'), null);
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

test('copy-as-markdown has its own translated label and idle icon', () => {
  const document = documentFor();
  const translate = (s) => `T:${s}`;
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS, translate,
    onCopy: () => true, onCopyMarkdown: () => true,
  });
  const button = rail.querySelector('.message-action-copy-markdown');
  assert.ok(button);
  assert.equal(button.getAttribute('aria-label'), 'T:Copy as Markdown');
  assert.equal(button.getAttribute('title'), 'T:Copy as Markdown');
  assert.ok(button.querySelector('svg path'));
});

test('copy-as-markdown click uses its own handler and resets to its own label', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const document = documentFor();
  let calls = 0;
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS,
    onCopy: () => true,
    onCopyMarkdown: () => { calls += 1; return true; },
  });
  const button = rail.querySelector('.message-action-copy-markdown');
  button.click();
  assert.equal(calls, 1);
  return Promise.resolve().then(() => {
    assert.ok(button.classList.contains('is-copied'));
    assert.equal(button.getAttribute('aria-label'), 'Copied');
    t.mock.timers.tick(1600);
    assert.equal(button.getAttribute('aria-label'), 'Copy as Markdown');
    assert.ok(button.querySelector('svg'));
  });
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

test('both copy buttons are disabled while streaming via setRailCopyEnabled', () => {
  const document = documentFor();
  const rail = buildMessageRail({
    document, role: 'assistant', ts: TS,
    onCopy: () => true, onCopyMarkdown: () => true,
  });
  setRailCopyEnabled(rail, false);
  assert.equal(rail.querySelector('.message-action-copy').disabled, true);
  assert.equal(rail.querySelector('.message-action-copy-markdown').disabled, true);
  setRailCopyEnabled(rail, true);
  assert.equal(rail.querySelector('.message-action-copy').disabled, false);
  assert.equal(rail.querySelector('.message-action-copy-markdown').disabled, false);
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
  const okButton = okRail.querySelector('.message-action-copy-markdown');
  okButton.click();
  await settle();
  assert.deepEqual(good.writes, [REPLY_MARKDOWN]);
  assert.ok(okButton.classList.contains('is-copied'));
  assert.equal(okButton.getAttribute('aria-label'), 'Copied');

  const bad = clipboardStub({ reject: true });
  const failRail = buildMessageRail({
    document, role: 'assistant', ts: TS, onCopy: () => true,
    onCopyMarkdown: () => copyMarkdownSource({ ...record, clipboard: bad }),
  });
  const failButton = failRail.querySelector('.message-action-copy-markdown');
  failButton.click();
  await settle();
  assert.ok(failButton.classList.contains('is-copy-failed'));
  assert.ok(!failButton.classList.contains('is-copied'));
  assert.equal(failButton.getAttribute('aria-label'), 'Copy failed');
});
