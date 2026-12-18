import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { artifactActionPlan } from '../extension/lib/artifact-actions.mjs';
import { FILE_PREVIEW_TEXT_LIMIT, createFilePreview } from '../extension/lib/file-preview.mjs';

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
