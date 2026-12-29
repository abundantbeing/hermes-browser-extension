import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { artifactActionPlan } from '../extension/lib/artifact-actions.mjs';
import { FILE_PREVIEW_MEDIA_LIMIT, FILE_PREVIEW_TEXT_LIMIT, createFilePreview } from '../extension/lib/file-preview.mjs';

const nodeBlob = globalThis.Blob;
test.afterEach(() => { globalThis.Blob = nodeBlob; });

function setup(path, { content = 'hello', size = 5, actions } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><button id="opener">Preview</button></body></html>');
  const { document, Blob } = dom.window;
  globalThis.Blob = Blob;
  const opener = document.getElementById('opener');
  opener.focus();
  const urls = { made: [], revoked: [] };
  const closed = [];
  const preview = createFilePreview({
    documentRef: document,
    plan: artifactActionPlan(path, { readable: true }),
    size,
    load: async () => ({ blob: new Blob([content], { type: 'application/octet-stream' }) }),
    renderMarkdown: (value) => `<h1>${value.replace(/^# /, '')}</h1>`,
    sanitizeHtml: (value) => value.replace(/<script[\s\S]*?<\/script>/g, ''),
    createObjectUrl: () => { urls.made.push('blob:x'); return 'blob:x'; },
    revokeObjectUrl: (url) => urls.revoked.push(url),
    actions: actions || { openTab: async () => {}, split: async () => {}, openOnComputer: async () => {}, save: async () => {} },
    onClose: () => closed.push(true),
  });
  document.body.append(preview.element);
  preview.focus();
  return { dom, document, preview, opener, urls, closed };
}

test('a Markdown file renders in the panel as formatted text', async () => {
  const ctx = setup('/tmp/notes.md', { content: '# Plan' });
  assert.equal(await ctx.preview.ready, 'ready');
  assert.equal(ctx.preview.element.querySelector('.file-preview-markdown h1').textContent, 'Plan');
  assert.equal(ctx.preview.element.getAttribute('role'), 'dialog');
  assert.deepEqual([...ctx.preview.element.querySelectorAll('[data-preview-action]')].map((b) => b.dataset.previewAction), ['open-tab', 'split', 'open-on-computer', 'save']);
});

test('an HTML file renders without its scripts', async () => {
  const ctx = setup('/tmp/page.html', { content: '<p>Hi</p><script>alert(1)</script>' });
  assert.equal(await ctx.preview.ready, 'ready');
  const host = ctx.preview.element.querySelector('.file-preview-page');
  const root = host.shadowRoot || host;
  assert.equal(root.querySelector('p').textContent, 'Hi');
  assert.equal(root.querySelector('script'), null);
});

test('a spreadsheet says it has no preview and offers no new tab or split view', async () => {
  const ctx = setup('/tmp/book.xlsx');
  assert.equal(await ctx.preview.ready, 'details');
  assert.match(ctx.preview.element.querySelector('.file-preview-status').textContent, /no preview/);
  assert.deepEqual([...ctx.preview.element.querySelectorAll('[data-preview-action]')].map((b) => b.dataset.previewAction), ['open-on-computer', 'save']);
});

test('Escape closes the preview, frees the image and puts focus back on Preview', async () => {
  const ctx = setup('/tmp/photo.png');
  assert.equal(await ctx.preview.ready, 'ready');
  assert.equal(ctx.preview.element.querySelector('img').getAttribute('src'), 'blob:x');
  ctx.preview.element.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(ctx.preview.element.isConnected, false);
  assert.deepEqual(ctx.urls.revoked, ['blob:x']);
  assert.equal(ctx.document.activeElement, ctx.opener);
  assert.deepEqual(ctx.closed, [true]);
});

test('a failed read says so instead of leaving a spinner', async () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/tmp/a.txt', { readable: true }),
    load: async () => { throw new Error('Hermes could not read the file.'); },
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'failed');
  assert.equal(preview.element.querySelector('.file-preview-status').textContent, 'Hermes could not read the file.');
});

test('a PDF opens in the panel in a frame, typed as a PDF', async () => {
  const ctx = setup('/tmp/report.pdf');
  assert.equal(await ctx.preview.ready, 'ready');
  const frame = ctx.preview.element.querySelector('iframe.file-preview-frame');
  assert.equal(frame.getAttribute('src'), 'blob:x');
  assert.equal(frame.title, 'report.pdf');
});

test('a note that comes with the loaded file shows above it', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const { document, Blob } = dom.window;
  globalThis.Blob = Blob;
  const preview = createFilePreview({
    documentRef: document,
    plan: artifactActionPlan('/tmp/notes.txt', { readable: true }),
    mode: 'text',
    load: async () => ({ blob: new Blob(['the saved part']), notice: 'The original file is no longer on this device.' }),
  });
  document.body.append(preview.element);
  assert.equal(await preview.ready, 'ready');
  const body = preview.element.querySelector('.file-preview-body');
  assert.equal(body.querySelector('.file-preview-note').textContent, 'The original file is no longer on this device.');
  assert.ok(body.querySelector('.file-preview-note').compareDocumentPosition(body.querySelector('.file-preview-text')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(body.querySelector('.file-preview-text').textContent, 'the saved part');
});

test('a large text file in the panel reads only the part it shows', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const blob = new Blob(['z'.repeat(FILE_PREVIEW_TEXT_LIMIT * 6)]);
  let wholeReads = 0;
  const wholeText = blob.text.bind(blob);
  blob.text = () => { wholeReads += 1; return wholeText(); };
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/tmp/log.txt', { readable: true }),
    load: async () => ({ blob }),
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'ready');
  assert.equal(wholeReads, 0);
  assert.equal(preview.element.querySelector('.file-preview-text').textContent.length, FILE_PREVIEW_TEXT_LIMIT);
  assert.match(preview.element.querySelector('.file-preview-note').textContent, /Showing the first/);
});

test('links in a previewed HTML file open in a new tab and never move the panel itself', async () => {
  const ctx = setup('/tmp/page.html', { content: '<a id="out" href="https://example.com/docs">docs</a><a id="rel" href="other.html">other</a><a id="frag" href="#part">part</a><a id="mail" href="mailto:team@example.com">mail</a>' });
  assert.equal(await ctx.preview.ready, 'ready');
  const host = ctx.preview.element.querySelector('.file-preview-page');
  const root = host.shadowRoot || host;
  const click = (id) => {
    const event = new ctx.dom.window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
    root.querySelector(`#${id}`).dispatchEvent(event);
    return event.defaultPrevented;
  };
  const out = root.querySelector('#out');
  assert.equal(out.getAttribute('target'), '_blank');
  assert.equal(out.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(root.querySelector('#mail').getAttribute('target'), '_blank');
  assert.equal(click('out'), false);
  assert.equal(click('rel'), true);
  assert.equal(click('frag'), true);
  assert.equal(ctx.dom.window.location.href, 'about:blank');
});

test('Escape still closes the preview after focus has left it, and Tab brings focus back in', async () => {
  const ctx = setup('/tmp/notes.txt');
  assert.equal(await ctx.preview.ready, 'ready');
  ctx.document.activeElement.blur();
  assert.equal(ctx.document.activeElement, ctx.document.body);
  const tab = new ctx.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  ctx.document.body.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.ok(ctx.preview.element.contains(ctx.document.activeElement));
  ctx.opener.focus();
  ctx.opener.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(ctx.preview.element.isConnected, false);
  assert.deepEqual(ctx.closed, [true]);
  const later = new ctx.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  ctx.document.body.dispatchEvent(later);
  assert.equal(later.defaultPrevented, false);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('the sheet shows its loading state while the file is still being checked, then takes the size and buttons it learns', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const check = deferred();
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/tmp/notes.txt', { readable: true }),
    prepare: () => check.promise,
    load: async () => ({ blob: new Blob(['hello']) }),
  });
  dom.window.document.body.append(preview.element);
  assert.equal(preview.element.dataset.previewState, 'loading');
  assert.equal(preview.element.querySelector('.file-preview-status').textContent, 'Loading preview…');
  assert.equal(preview.element.querySelectorAll('[data-preview-action]').length, 0);
  check.resolve({ size: 2048, actions: { save: async () => {} } });
  assert.equal(await preview.ready, 'ready');
  assert.match(preview.element.querySelector('.file-preview-meta').textContent, /2/);
  assert.deepEqual([...preview.element.querySelectorAll('[data-preview-action]')].map((b) => b.dataset.previewAction), ['save']);
});

test('a size check that finds the file too large stops before the file is read', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  let loads = 0;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/tmp/notes.txt', { readable: true }),
    prepare: async () => ({ size: 26 * 1024 * 1024 }),
    load: async () => { loads += 1; return { blob: new Blob(['x']) }; },
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'details');
  assert.equal(loads, 0);
  assert.match(preview.element.querySelector('.file-preview-status').textContent, /too large/);
});

test('a saved excerpt of a file too large to preview still shows, with its notice', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  let loads = 0;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/notes.txt', { readable: true }),
    size: 30 * 1024 * 1024,
    prepare: async () => ({ mode: 'text', excerpt: true, actions: {} }),
    load: async () => { loads += 1; return { blob: new dom.window.Blob(['the saved part']), notice: 'The original file is no longer on this device.' }; },
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'ready');
  assert.equal(loads, 1);
  assert.equal(preview.element.querySelector('.file-preview-text').textContent, 'the saved part');
  assert.equal(preview.element.querySelector('.file-preview-note').textContent, 'The original file is no longer on this device.');
});

test('closing the sheet during the size check never reads the file', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const check = deferred();
  let loads = 0;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/tmp/notes.txt', { readable: true }),
    prepare: () => check.promise,
    load: async () => { loads += 1; return { blob: new Blob(['x']) }; },
  });
  dom.window.document.body.append(preview.element);
  preview.close();
  check.resolve({ size: 1 });
  assert.equal(await preview.ready, 'closed');
  assert.equal(loads, 0);
});

test('closing the sheet while the file loads makes no blob URL and draws nothing', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  const bytes = deferred();
  const made = [];
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/tmp/photo.png', { readable: true }),
    load: () => bytes.promise,
    createObjectUrl: () => { made.push('blob:y'); return 'blob:y'; },
    revokeObjectUrl: () => {},
  });
  dom.window.document.body.append(preview.element);
  preview.close();
  bytes.resolve({ blob: new dom.window.Blob(['png'], { type: 'image/png' }) });
  assert.equal(await preview.ready, 'closed');
  assert.deepEqual(made, []);
  assert.equal(preview.element.querySelector('img'), null);
});

test('closing a PDF frees the blob URL the frame was showing', async () => {
  const ctx = setup('/tmp/report.pdf');
  assert.equal(await ctx.preview.ready, 'ready');
  assert.deepEqual(ctx.urls.made, ['blob:x']);
  ctx.preview.element.querySelector('.file-preview-close').click();
  assert.deepEqual(ctx.urls.revoked, ['blob:x']);
  assert.equal(ctx.preview.element.isConnected, false);
});

test('a video plays in the panel with its controls, typed as a video, and its URL is freed on close', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  const made = [];
  const revoked = [];
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/clip.mp4', { readable: true }),
    size: 40 * 1024 * 1024,
    load: async () => ({ blob: new dom.window.Blob(['frames'], { type: 'application/octet-stream' }) }),
    createObjectUrl: (blob) => { made.push(blob.type); return 'blob:clip'; },
    revokeObjectUrl: (url) => revoked.push(url),
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'ready');
  const video = preview.element.querySelector('video.file-preview-media');
  assert.ok(video);
  assert.equal(video.controls, true);
  assert.equal(video.getAttribute('src'), 'blob:clip');
  assert.deepEqual(made, ['video/mp4']);
  preview.close();
  assert.deepEqual(revoked, ['blob:clip']);
});

test('an audio file plays in the panel, and one the browser cannot play says so', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/memo.mp3', { readable: true }),
    load: async () => ({ blob: new dom.window.Blob(['sound'], { type: 'audio/mpeg' }) }),
    createObjectUrl: () => 'blob:memo',
    revokeObjectUrl: () => {},
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'ready');
  const audio = preview.element.querySelector('audio.file-preview-media');
  assert.equal(audio.controls, true);
  audio.dispatchEvent(new dom.window.Event('error'));
  assert.equal(preview.element.dataset.previewState, 'failed');
  assert.equal(preview.element.querySelector('.file-preview-status').textContent, 'Could not show this file.');
});

test('Tab from the last link in a previewed HTML file wraps back to the top of the sheet', async () => {
  const ctx = setup('/tmp/page.html', { content: '<p>Read <a id="one" href="https://example.com/a">one</a> and <a id="two" href="https://example.com/b">two</a>.</p>' });
  assert.equal(await ctx.preview.ready, 'ready');
  const host = ctx.preview.element.querySelector('.file-preview-page');
  const last = host.shadowRoot.querySelector('#two');
  last.focus();
  assert.equal(host.shadowRoot.activeElement, last);
  const tab = new ctx.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, composed: true });
  last.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(ctx.document.activeElement, ctx.preview.element.querySelector('[data-preview-action="open-tab"]'));
  const back = new ctx.dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true, composed: true });
  ctx.document.activeElement.dispatchEvent(back);
  assert.equal(back.defaultPrevented, true);
  assert.equal(host.shadowRoot.activeElement, last);
});

test('the rest of the panel is inert while the sheet is open and comes back when it closes', async () => {
  const ctx = setup('/tmp/notes.txt');
  assert.equal(await ctx.preview.ready, 'ready');
  assert.equal(ctx.opener.hasAttribute('inert'), true);
  assert.equal(ctx.preview.element.hasAttribute('inert'), false);
  ctx.preview.close();
  assert.equal(ctx.opener.hasAttribute('inert'), false);
  assert.equal(ctx.document.activeElement, ctx.opener);
});

test('a video past the media cap is never read into the panel and offers its buttons instead', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  let loads = 0;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/long.mp4', { readable: true }),
    prepare: async () => ({ size: FILE_PREVIEW_MEDIA_LIMIT + 1 }),
    load: async () => { loads += 1; return { blob: new dom.window.Blob(['frames']) }; },
    actions: { openTab: async () => {}, split: async () => {}, save: async () => {} },
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'details');
  assert.equal(loads, 0);
  assert.equal(preview.element.querySelector('video'), null);
  assert.equal(preview.element.querySelector('.file-preview-status').textContent, 'This file is too large to preview in the panel.');
  assert.deepEqual([...preview.element.querySelectorAll('[data-preview-action]')].map((b) => b.dataset.previewAction), ['open-tab', 'split', 'save']);
});

test('a video of unknown size that turns out past the media cap is not played', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  const made = [];
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/long.mp4', { readable: true }),
    load: async () => ({ blob: { size: FILE_PREVIEW_MEDIA_LIMIT + 1, type: 'video/mp4' } }),
    createObjectUrl: () => { made.push('blob:long'); return 'blob:long'; },
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'details');
  assert.deepEqual(made, []);
  assert.equal(preview.element.querySelector('video'), null);
});

test('a link to a part of the same previewed page scrolls the preview there without moving the panel', async () => {
  const ctx = setup('/tmp/page.html', { content: '<a id="jump" href="#part%20two">jump</a><a id="old" href="#legacy">old</a><a id="none" href="#missing">none</a><h2 id="part two">Part two</h2><a name="legacy">Legacy</a>' });
  assert.equal(await ctx.preview.ready, 'ready');
  const root = ctx.preview.element.querySelector('.file-preview-page').shadowRoot;
  const scrolled = [];
  ctx.dom.window.Element.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.textContent); };
  const click = (id) => {
    const event = new ctx.dom.window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
    root.querySelector(`#${id}`).dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(click('jump'), true);
  assert.equal(click('old'), true);
  assert.equal(click('none'), true);
  assert.deepEqual(scrolled, ['Part two', 'Legacy']);
  assert.equal(ctx.dom.window.location.href, 'about:blank');
});

test('closing the sheet while the file loads stops the read it started', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  let signal = null;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/big.txt', { readable: true }),
    load: (plan, options) => {
      signal = options.signal;
      return new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    },
  });
  dom.window.document.body.append(preview.element);
  await Promise.resolve();
  assert.equal(signal.aborted, false);
  preview.close();
  assert.equal(signal.aborted, true);
  assert.equal(await preview.ready, 'closed');
});

test('a video of unknown size is read with the media cap, and a read stopped at the cap offers its buttons instead', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  const asked = [];
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/long.mp4', { readable: true }),
    load: async (plan, options) => { asked.push(options.maxBytes); return { tooLarge: true }; },
    actions: { openTab: async () => {}, split: async () => {}, save: async () => {} },
  });
  dom.window.document.body.append(preview.element);
  assert.equal(await preview.ready, 'details');
  assert.deepEqual(asked, [FILE_PREVIEW_MEDIA_LIMIT]);
  assert.equal(preview.element.querySelector('video'), null);
  assert.equal(preview.element.querySelector('.file-preview-status').textContent, 'This file is too large to preview in the panel.');
  assert.deepEqual([...preview.element.querySelectorAll('[data-preview-action]')].map((b) => b.dataset.previewAction), ['open-tab', 'split', 'save']);
});

test('closing the sheet during the size check stops that check too', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  let signal = null;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan('/home/example/notes.txt', { readable: true }),
    prepare: (plan, options) => {
      signal = options.signal;
      return new Promise((resolve) => { signal.addEventListener('abort', () => resolve({ size: null })); });
    },
    load: async () => ({ blob: new Blob(['x']) }),
  });
  dom.window.document.body.append(preview.element);
  assert.equal(signal.aborted, false);
  preview.close();
  assert.equal(signal.aborted, true);
  assert.equal(await preview.ready, 'closed');
});

test('an HTML file cannot draw outside its preview: its own styles only reach the host inside a contained box', async () => {
  const ctx = setup('/tmp/page.html', { content: '<style>:host{position:fixed!important;inset:0!important}</style><p>Hi</p>' });
  assert.equal(await ctx.preview.ready, 'ready');
  const host = ctx.preview.element.querySelector('.file-preview-page');
  assert.equal(host.parentElement.className, 'file-preview-page-frame');
  const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  assert.match(css, /\.file-preview-page-frame \{[^}]*contain: layout paint;/);
  // A wide table must stay scrollable inside the box.
  assert.match(css, /\.file-preview-page-frame \{[^}]*overflow: auto;/);
});

test('an HTML file gets no way into the browser top layer, which no containing box can hold', async () => {
  const content = '<button popovertarget="a">one</button><button command="show-modal" commandfor="b">two</button>'
    + '<div id="a" popover popovertargetaction="show">more</div><dialog id="b">dialog</dialog>'
    + '<select><option> First </option><option>Second</option></select>';
  const ctx = setup('/tmp/page.html', { content });
  assert.equal(await ctx.preview.ready, 'ready');
  const root = ctx.preview.element.querySelector('.file-preview-page').shadowRoot;
  assert.equal(root.querySelector('[popover], [popovertarget], [popovertargetaction], [command], [commandfor]'), null);
  assert.equal(root.querySelector('select'), null);
  assert.match(root.textContent, /First \/ Second/);
});
