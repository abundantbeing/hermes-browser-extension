import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import {
  attachmentPreviewSrc,
  fitTwoRows,
  fitWholeItems,
  heldLast,
  focusAfterRemoval,
  galleryStep,
  hiddenPastEdge,
  imageGallery,
  planRows,
  renderAttachmentPill,
  revealItem,
  updateOverflowBadges,
} from '../extension/lib/composer-float-row.mjs';
import { ATTACHMENT_HOLD_REASONS, ATTACHMENT_ROUTES, planAttachments } from '../extension/lib/attachment-limits.mjs';
import { createI18nRuntime } from '../extension/lib/i18n.mjs';
import { loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import { pasteArtifactShortening } from '../extension/lib/paste-artifact.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const js = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');
const css = read('extension/lib/composer-float-row.css');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';
const images = (count) => Array.from({ length: count }, (_, index) => ({ id: `image-${index}`, kind: 'image', label: `shot-${index}.png`, dataUrl: IMAGE }));
const files = [
  { id: 'file-a', kind: 'file', label: 'notes.txt' },
  { id: 'folder-a', kind: 'folder', label: 'project' },
  { id: 'url-a', kind: 'url', label: 'https://example.com/plan' },
  { id: 'text-a', kind: 'text', label: 'pasted-text.txt' },
];

function dom() {
  const { window } = new JSDOM('<!doctype html><html><body><div id="track"></div><span id="before"></span><span id="after"></span><textarea id="input"></textarea></body></html>');
  return window;
}

function boxes(window, track, { width = 200, item = 28, gap = 4, scroll = 0 } = {}) {
  const rect = (left, w) => ({ left, right: left + w, top: 0, bottom: 24, width: w, height: 24, x: left, y: 0 });
  track.getBoundingClientRect = () => rect(0, width);
  [...track.children].forEach((child, index) => {
    child.getBoundingClientRect = () => rect(index * (item + gap) - scroll, item);
  });
}

test('every attachment sits in one line: images as thumbnails, everything else as an icon chip with its name', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const items = [...images(12), ...files];
  renderAttachmentPill({ track, items, iconFor: () => window.document.createElement('svg') });
  assert.equal(track.getAttribute('role'), 'list');
  assert.equal(track.children.length, 16);
  assert.equal(track.querySelectorAll('.is-image img.attachment-float-thumb').length, 12);
  const chips = [...track.querySelectorAll('.attachment-float-item:not(.is-image)')];
  assert.deepEqual(chips.map((chip) => chip.dataset.kind), ['file', 'folder', 'url', 'text']);
  assert.deepEqual(chips.map((chip) => chip.querySelector('.attachment-float-name').textContent), files.map((item) => item.label));
  for (const open of track.querySelectorAll('.attachment-float-open')) {
    const name = open.getAttribute('aria-label');
    assert.ok(name, 'every item is named for screen readers');
    assert.equal(open.title, name, 'and shows its name as a tooltip');
  }
  assert.ok(/\.attachment-float-track \{[^}]*overflow-x: auto;/.test(css), 'the line scrolls sideways instead of wrapping');
  assert.doesNotMatch(css.match(/\.attachment-float-track \{[^}]*\}/)[0], /flex-wrap: wrap/);
});

test('a very long file name stays in its chip and in the tooltip', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const label = 'Quarterly pricing review notes for the analytics platform migration, final draft v7 (shared).txt';
  renderAttachmentPill({ track, items: [{ id: 'long', kind: 'file', label }] });
  const open = track.querySelector('.attachment-float-open');
  assert.equal(open.title, label);
  assert.equal(open.getAttribute('aria-label'), label);
  assert.match(css, /\.attachment-float-name \{[^}]*max-width: 72px;[^}]*text-overflow: ellipsis;/);
});

test('each item has its own remove button that works from a click and from Delete on the item', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const removed = [];
  const opened = [];
  const items = [...images(2), files[0]];
  renderAttachmentPill({
    track,
    items,
    labels: { remove: (name) => `Remove ${name}` },
    onOpen: (item) => opened.push(item.id),
    onRemove: (item, how) => removed.push([item.id, how.viaKeyboard]),
  });
  const removes = track.querySelectorAll('.attachment-float-remove');
  assert.equal(removes.length, 3);
  assert.equal(removes[2].getAttribute('aria-label'), 'Remove notes.txt');
  assert.equal(removes[2].title, 'Remove notes.txt');
  assert.equal(removes[0].parentElement, track.children[0], 'the button lives inside its own item');
  removes[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }));
  track.querySelectorAll('.attachment-float-open')[2].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
  track.querySelectorAll('.attachment-float-open')[0].click();
  assert.deepEqual(removed, [['image-1', false], ['file-a', true]]);
  assert.deepEqual(opened, ['image-0']);
  assert.match(css, /html body \.attachment-float-remove \{[^}]*position: absolute;/, 'the remove button overlays the item instead of widening it');
  assert.match(css, /\.attachment-float-item:focus-within \.attachment-float-remove \{ opacity: 1; \}/, 'keyboard focus shows it');
  assert.match(css, /@media \(hover: none\) and \(pointer: coarse\) \{\s*html body \.attachment-float-remove \{ opacity: 1; \}/, 'touch screens always show it');
});

test('focus moves to the next item after a keyboard removal, or back to the message field', () => {
  const window = dom();
  const { document } = window;
  const track = document.getElementById('track');
  renderAttachmentPill({ track, items: images(3) });
  focusAfterRemoval(track, 1, document.getElementById('input'));
  assert.equal(document.activeElement, track.querySelectorAll('.attachment-float-open')[1]);
  track.replaceChildren();
  focusAfterRemoval(track, 0, document.getElementById('input'));
  assert.equal(document.activeElement, document.getElementById('input'));
});

test('items the send plan holds back are marked and carry the reason, never dropped', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const items = images(3);
  const plan = { rows: [{ id: 'image-0', goes: true }, { id: 'image-1', goes: true }, { id: 'image-2', goes: false, reason: 'count', text: 'Over the 10 images Hermes takes in one message.' }], going: 2, held: 1, summary: '1 image waits for the next message.' };
  renderAttachmentPill({ track, items, plan });
  const held = track.querySelector('.is-held');
  assert.equal(held.dataset.attachmentId, 'image-2');
  assert.equal(held.dataset.heldReason, 'count');
  assert.match(held.querySelector('.attachment-float-open').title, /Over the 10 images/);
  assert.match(held.querySelector('.attachment-float-open').getAttribute('aria-label'), /Over the 10 images/);
  assert.equal(track.children.length, 3);
  assert.deepEqual(planRows(null, items).map((row) => row.goes), [true, true, true]);
});

test('new items are reported so the pill can scroll them into view', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const first = renderAttachmentPill({ track, items: images(2) });
  assert.equal(first.added.length, 2);
  const again = renderAttachmentPill({ track, items: images(3), previousIds: new Set(['image-0', 'image-1']) });
  assert.deepEqual(again.added.map((entry) => entry.dataset.attachmentId), ['image-2']);
  boxes(window, track, { width: 60 });
  let scrolled = 0;
  track.scrollBy = ({ left }) => { scrolled += left; };
  revealItem(track, again.added[0]);
  assert.equal(scrolled, 64 + 28 - 60 + 4);
});

test('a count shows how many items sit past each edge', () => {
  const window = dom();
  const { document } = window;
  const track = document.getElementById('track');
  renderAttachmentPill({ track, items: [...images(12), ...files] });
  boxes(window, track, { width: 200 });
  assert.deepEqual(hiddenPastEdge(track), { before: 0, after: 10 });
  const before = document.getElementById('before');
  const after = document.getElementById('after');
  updateOverflowBadges(track, { before, after }, (count) => `${count} more`);
  assert.equal(after.hidden, false);
  assert.equal(after.textContent, '+10');
  assert.equal(after.getAttribute('aria-label'), '10 more');
  assert.equal(before.hidden, true);
  assert.equal(track.dataset.overflow, 'end');
  boxes(window, track, { width: 200, scroll: 200 });
  updateOverflowBadges(track, { before, after });
  assert.equal(before.textContent, '+7');
  assert.equal(after.textContent, '+4');
  assert.equal(track.dataset.overflow, 'start end');
  boxes(window, track, { width: 1000 });
  updateOverflowBadges(track, { before, after });
  assert.equal(after.hidden, true);
  assert.equal(track.dataset.overflow, undefined);
});

test('the viewer gallery holds only attached pictures and wraps at both ends', () => {
  const gallery = imageGallery([...images(2), files[0], { id: 'noData', kind: 'image', label: 'gone.png' }]);
  assert.deepEqual(gallery.map((entry) => entry.name), ['shot-0.png', 'shot-1.png']);
  assert.equal(galleryStep(0, 3, -1), 2);
  assert.equal(galleryStep(2, 3, 1), 0);
  assert.equal(galleryStep(1, 3, 1), 2);
  assert.equal(galleryStep(0, 0, 1), 0);
});

test('the comment list is cut to two comments and scrolls for the rest', () => {
  const window = dom();
  const list = window.document.createElement('ol');
  const heights = [60, 90, 70, 50, 40];
  let top = 4;
  for (const height of heights) {
    const row = window.document.createElement('li');
    const start = top;
    row.getBoundingClientRect = () => ({ top: start, bottom: start + height, height, width: 100, left: 0, right: 100 });
    top += height;
    list.append(row);
  }
  list.style.paddingTop = '4px';
  list.style.paddingBottom = '4px';
  assert.equal(fitTwoRows(list), 158);
  assert.equal(list.style.maxHeight, '158px');
  for (const row of [...list.children].slice(2)) row.remove();
  assert.equal(fitTwoRows(list), 0);
  assert.equal(list.style.maxHeight, '');
});

async function panelHarness(look, plan = null) {
  const window = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '')).window;
  const { document } = window;
  const i18n = createI18nRuntime({ documentRef: document, storageArea: null, storageEvents: null, loadMessages: loadLocaleMessages });
  await i18n.setLocale('en');
  const $ = (selector) => document.querySelector(selector);
  const els = {
    input: $('#promptInput'),
    attachmentList: $('#attachmentList'),
    composerFloatRow: $('#composerFloatRow'),
    attachmentFloat: $('#attachmentFloat'),
    attachmentFloatTrack: $('#attachmentFloatTrack'),
    attachmentFloatMore: $('#attachmentFloatMore'),
    attachmentFloatBefore: $('#attachmentFloatBefore'),
    attachmentFloatNotes: $('#attachmentFloatNotes'),
    pageCommentTrayButton: $('#pageCommentTrayButton'),
  };
  const opened = [];
  const context = vm.createContext({
    document,
    window,
    els,
    t: i18n.t,
    currentPanelStyle: look,
    planOverride: plan,
    route: ATTACHMENT_ROUTES.SOCKET,
    ATTACHMENT_ROUTES,
    ATTACHMENT_HOLD_REASONS,
    planAttachments,
    formatBytes: (bytes) => `${bytes} B`,
    planRows,
    heldLast,
    attachmentPreviewSrc,
    fitWholeItems,
    imageGallery,
    renderAttachmentPill,
    revealItem,
    updateOverflowBadges,
    focusAfterRemoval,
    pasteArtifactShortening,
    attachmentIcon: () => document.createElement('i'),
    pixelUiIcon: () => document.createElement('i'),
    setPixelIconButton: (button, { label }) => { button.setAttribute('aria-label', label); button.dataset.tip = label; },
    openImageGallery: (gallery, index) => opened.push(['image', gallery.map((entry) => entry.name), index]),
    openUserFilePreview: async (item) => { opened.push(['file', item.label]); },
    setStatus: () => {},
    removeAttachment: () => {},
    updateComposerBusyState: () => {},
    globalThis: {},
  });
  const names = ['currentAttachmentPlan', 'limitSizeLabel', 'attachmentHoldText', 'attachmentSendPlan', 'openAttachment', 'removeAttachmentFromPill', 'keptAttachmentIds', 'attachmentNotes', 'renderClassicAttachmentRow', 'refreshAttachmentOverflow', 'fitAttachmentTrack', 'onAttachmentTrackScroll', 'renderFloatingAttachments', 'updateComposerFloatRow', 'renderAttachments'];
  vm.runInContext([
    'let attachments = [];',
    'let floatAttachmentIds = new Set();',
    'let floatOverflowObserver = null;',
    'let floatSettleTimer = 0;',
    'let heldAttachmentIds = new Set();',
    'const pendingCommentPictures = () => [];',
    'const currentAttachmentRoute = () => route;',
    ...names.map(functionSource),
    'if (planOverride) attachmentSendPlan = () => planOverride;',
    'this.api = { set: (items) => { attachments = items; }, keep: (ids) => { heldAttachmentIds = new Set(ids); }, renderAttachments, attachmentSendPlan };',
  ].join('\n'), context);
  return { window, document, els, api: context.api, opened };
}

const longPaste = { id: 'paste-1', kind: 'text', label: 'pasted-text.txt', text: 'x'.repeat(20000), source: 'paste', truncated: false, sizeBytes: 20000, lineCount: 1 };

test('new look: attachments leave the chat box for the pill above it, and the long-paste notice stays visible', async () => {
  const { els, api, opened } = await panelHarness('new');
  api.set([...images(12), ...files, longPaste]);
  api.renderAttachments();
  assert.equal(els.composerFloatRow.hidden, false);
  assert.equal(els.attachmentFloat.hidden, false);
  assert.equal(els.attachmentFloatTrack.children.length, 17);
  assert.equal(els.attachmentList.hidden, true, 'nothing sits under the message field');
  assert.equal(els.attachmentList.children.length, 0);
  const notice = els.attachmentFloatNotes.querySelector('.attachment-excerpt-notice');
  assert.ok(pasteArtifactShortening(longPaste));
  assert.ok(notice, 'the shortened-paste sentence (issue #94) shows above the chat box');
  assert.equal(els.attachmentFloatNotes.hidden, false);
  els.attachmentFloatTrack.querySelectorAll('.attachment-float-open')[3].click();
  [...els.attachmentFloatTrack.querySelectorAll('.attachment-float-open')].find((open) => open.getAttribute('aria-label').startsWith('notes.txt')).click();
  assert.deepEqual(opened[0], ['image', images(12).map((item) => item.label), 3]);
  assert.deepEqual(opened[1], ['file', 'notes.txt']);
  api.set([]);
  api.renderAttachments();
  assert.equal(els.composerFloatRow.hidden, true, 'the row goes away when there is nothing in it');
});

test('Classic keeps its row in the chat box, and a click opens the picture or file there too', async () => {
  const { els, api, opened } = await panelHarness('classic');
  api.set([...images(3), files[1]]);
  api.renderAttachments();
  assert.equal(els.attachmentFloat.hidden, true);
  assert.equal(els.attachmentList.hidden, false);
  assert.equal(els.attachmentList.querySelectorAll('.attachment-pill').length, 4);
  els.attachmentList.querySelectorAll('.attachment-thumb')[1].click();
  els.attachmentList.querySelectorAll('.attachment-open')[3].click();
  assert.deepEqual(opened, [['image', ['shot-0.png', 'shot-1.png', 'shot-2.png'], 1], ['file', 'project']]);
});

test('the pill reads its rows from attachmentSendPlan and says which items will not go before sending', async () => {
  assert.match(functionSource('renderAttachments'), /attachmentSendPlan\(attachments\)/);
  assert.doesNotMatch(functionSource('renderFloatingAttachments'), /\b\d{2,}\b/, 'the pill holds no limit of its own');
  const plan = { rows: [{ id: 'image-0', goes: true }, { id: 'image-1', goes: false, reason: 'size', text: 'Bigger than Hermes takes.' }], going: 1, held: 1, summary: '1 image will not go with this message.' };
  for (const look of ['new', 'classic']) {
    const { els, api } = await panelHarness(look, plan);
    api.set(images(2));
    api.renderAttachments();
    const scope = look === 'new' ? els.composerFloatRow : els.attachmentList;
    assert.equal(scope.querySelector('.attachment-held-notice').textContent, `${plan.summary} Bigger than Hermes takes.`, `${look}: the summary and the reason show`);
    assert.equal(scope.querySelector('.attachment-held-notice').getAttribute('role'), 'status');
    assert.equal(scope.querySelectorAll('.is-held').length, 1, `${look}: the held item is marked and still listed`);
  }
});

async function viewerHarness() {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  const { document } = window;
  const viewer = await import('../extension/lib/image-viewer.mjs');
  const i18n = createI18nRuntime({ documentRef: document, storageArea: null, storageEvents: null, loadMessages: loadLocaleMessages });
  await i18n.setLocale('en');
  const context = vm.createContext({
    document,
    window,
    t: i18n.t,
    translateUiText: (text) => text,
    setPixelIconButton: (button, { label }) => { button.setAttribute('aria-label', label); button.dataset.tip = label; },
    createImageViewerState: viewer.createImageViewerState,
    imageViewerReducer: viewer.imageViewerReducer,
    galleryStep,
  });
  const names = ['closeGeneratedImageLightbox', 'trapLightboxFocus', 'generatedImageDownloadName', 'attachmentDownloadName', 'openSentImage', 'openImageGallery', 'openGeneratedImageLightbox'];
  vm.runInContext([...names.map(functionSource), `this.api = { ${names.join(', ')} };`].join('\n'), context);
  return { window, document, api: context.api };
}

test('an attached picture opens large in the panel with its own name, and previous and next walk the pictures', async () => {
  const { window, document, api } = await viewerHarness();
  const gallery = [
    { src: 'data:image/png;base64,AAA', name: 'checkout step 1.png' },
    { src: 'data:image/png;base64,BBB', name: 'checkout step 2.png' },
    { src: 'data:image/png;base64,CCC', name: 'checkout/step 3.png' },
  ];
  api.openImageGallery(gallery, 1);
  const dialog = document.querySelector('.generated-image-lightbox');
  assert.equal(dialog.getAttribute('aria-label'), 'checkout step 2.png');
  assert.equal(dialog.querySelector('.generated-image-lightbox-name').textContent, 'checkout step 2.png');
  assert.equal(dialog.querySelector('.generated-image-lightbox-count').textContent, '2 / 3');
  assert.equal(dialog.querySelector('.generated-image-lightbox-download').download, 'checkout step 2.png');
  const [previous, next] = dialog.querySelectorAll('.generated-image-lightbox-step');
  assert.equal(previous.getAttribute('aria-label'), 'Previous');
  assert.equal(next.getAttribute('aria-label'), 'Next');
  next.click();
  assert.equal(dialog.querySelector('img').getAttribute('src'), 'data:image/png;base64,CCC');
  assert.equal(dialog.querySelector('.generated-image-lightbox-download').download, 'checkout-step 3.png');
  dialog.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(dialog.querySelector('.generated-image-lightbox-count').textContent, '1 / 3');
  dialog.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(dialog.querySelector('.generated-image-lightbox-count').textContent, '3 / 3');
  api.closeGeneratedImageLightbox();
  assert.equal(document.querySelector('.generated-image-lightbox'), null);
});

test('the picture viewer closes on Escape, keeps Tab inside and gives focus back to what opened it', async () => {
  const { window, document, api } = await viewerHarness();
  const opener = document.createElement('button');
  opener.textContent = 'open';
  document.body.append(opener);
  opener.focus();
  api.openImageGallery([{ src: 'data:image/png;base64,AAA', name: 'a.png' }, { src: 'data:image/png;base64,BBB', name: 'b.png' }], 0);
  const dialog = document.querySelector('.generated-image-lightbox');
  const focusable = [...dialog.querySelectorAll('button, a[href]')].filter((node) => !node.disabled);
  const first = focusable[0];
  const last = focusable.at(-1);
  last.focus();
  const tab = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  last.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(document.activeElement, first, 'Tab from the last control wraps to the first');
  const back = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  first.dispatchEvent(back);
  assert.equal(document.activeElement, last, 'Shift+Tab from the first control wraps to the last');
  const seen = [];
  document.addEventListener('keydown', (event) => seen.push(event.key));
  last.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(document.querySelector('.generated-image-lightbox'), null, 'Escape closes the viewer');
  assert.deepEqual(seen, [], 'Escape stops at the viewer, so nothing under it closes too');
  assert.equal(document.activeElement, opener, 'focus goes back to what opened it');
  api.openImageGallery([{ src: 'data:image/png;base64,AAA', name: 'a.png' }], 0);
  document.querySelector('.generated-image-lightbox-close').click();
  assert.equal(document.activeElement, opener, 'the Close button gives focus back too');
});

test('a single picture opens without previous and next, and pictures in a sent message open the same viewer', async () => {
  const { document, api } = await viewerHarness();
  api.openImageGallery([{ src: 'data:image/png;base64,AAA', name: 'only.png' }], 0);
  assert.equal(document.querySelectorAll('.generated-image-lightbox-step').length, 0);
  api.closeGeneratedImageLightbox();
  const group = document.createElement('div');
  group.className = 'user-message-images multiple';
  for (const name of ['a.png', 'b.png']) {
    const img = document.createElement('img');
    img.src = `data:image/png;base64,${name}`;
    img.alt = name;
    group.append(img);
  }
  document.body.append(group);
  api.openSentImage(group.querySelectorAll('img')[1]);
  assert.equal(document.querySelector('.generated-image-lightbox-count').textContent, '2 / 2');
  assert.equal(document.querySelector('.generated-image-lightbox-name').textContent, 'b.png');
  assert.ok(js.includes("appendUserImageAttachments(node.querySelector('.message-content'), attachments, {\n      onOpen: (image) => openSentImage(image),"));
});

function scroller(window, track, widths, { width, scroll = 0, gap = 4 }) {
  let left = scroll;
  const starts = [];
  let at = 0;
  for (const w of widths) { starts.push(at); at += w + gap; }
  const total = at - gap;
  Object.defineProperty(track, 'clientWidth', { configurable: true, get: () => parseFloat(track.style.maxWidth) || width });
  Object.defineProperty(track, 'scrollWidth', { configurable: true, get: () => total });
  Object.defineProperty(track, 'scrollLeft', { configurable: true, get: () => left, set: (value) => { left = Math.max(0, Math.min(value, total - track.clientWidth)); } });
  track.getBoundingClientRect = () => ({ left: 0, right: track.clientWidth, width: track.clientWidth, top: 0, bottom: 24, height: 24 });
  [...track.children].forEach((child, index) => {
    child.getBoundingClientRect = () => ({ left: starts[index] - left, right: starts[index] - left + widths[index], width: widths[index], top: 0, bottom: 24, height: 24 });
  });
}

test('the line ends on whole items before each count, from the end when it shows the last items', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  renderAttachmentPill({ track, items: [...images(3), ...files] });
  const widths = [24, 24, 24, 90, 70, 100, 80];
  scroller(window, track, widths, { width: 200, scroll: 9999 });
  const fitted = fitWholeItems(track);
  assert.equal(track.dataset.fitEnd, 'true');
  assert.equal(fitted, 184, 'the url and text chips fit; the folder chip that would be cut goes past the edge');
  assert.equal(track.style.maxWidth, '184px');
  assert.equal(track.scrollLeft, 252, 'the line starts on the first whole item');
  for (const child of track.children) {
    const rect = child.getBoundingClientRect();
    const inside = rect.left >= 0 && rect.right <= fitted;
    const outside = rect.right <= 0 || rect.left >= fitted;
    assert.ok(inside || outside, `${child.dataset.attachmentId} is either fully shown or fully hidden`);
  }
  fitWholeItems(track, { anchor: 'auto' });
  assert.equal(track.dataset.fitEnd, 'true', 'a later fit keeps the end in view');
});

test('from the start the line also stops on a whole item, and a short line is left alone', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  renderAttachmentPill({ track, items: [...images(3), ...files] });
  scroller(window, track, [24, 24, 24, 90, 70, 100, 80], { width: 200, scroll: 0 });
  assert.equal(fitWholeItems(track, { anchor: 'start' }), 174);
  assert.equal(track.scrollLeft, 0);
  assert.equal(track.dataset.fitEnd, 'false');
  const short = dom().document.getElementById('track');
  renderAttachmentPill({ track: short, items: images(2) });
  scroller(window, short, [24, 24], { width: 200 });
  assert.equal(fitWholeItems(short), 0);
  assert.equal(short.style.maxWidth, '');
  assert.match(css, /\.attachment-float-track\[data-fitted\] \{ -webkit-mask-image: none; mask-image: none; \}/, 'no fade eats into a whole item');
});

test('held items move to the end of the pill behind a divider, and kept items are marked', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const items = [...images(3), files[0]];
  const plan = { rows: [{ id: 'image-0', goes: true }, { id: 'image-1', goes: false, reason: 'count', text: 'x' }, { id: 'image-2', goes: false, reason: 'count', text: 'x' }, { id: 'file-a', goes: true }], going: 2, held: 2, summary: 's' };
  const ordered = heldLast(items, plan);
  assert.deepEqual(ordered.map((item) => item.id), ['image-0', 'file-a', 'image-1', 'image-2']);
  renderAttachmentPill({ track, items: ordered, plan, keptIds: new Set(['image-0']) });
  assert.deepEqual([...track.querySelectorAll('.is-first-held')].map((el) => el.dataset.attachmentId), ['image-1']);
  assert.deepEqual([...track.querySelectorAll('.is-kept')].map((el) => el.dataset.attachmentId), ['image-0']);
  assert.match(css, /\.attachment-float-item\.is-first-held \{[^}]*border-inline-start: 1px solid/);
});

test('the tiny picture uses the small thumbnail when there is one, and the viewer keeps the original', () => {
  const window = dom();
  const track = window.document.getElementById('track');
  const item = { id: 'pic', kind: 'image', label: 'pic.png', dataUrl: 'data:image/png;base64,ORIGINAL', thumbUrl: 'data:image/png;base64,THUMB' };
  renderAttachmentPill({ track, items: [item] });
  assert.equal(track.querySelector('img').getAttribute('src'), item.thumbUrl);
  assert.equal(attachmentPreviewSrc({ ...item, thumbUrl: '' }), item.dataUrl);
  assert.equal(attachmentPreviewSrc({ kind: 'file', dataUrl: 'x' }), '');
  assert.equal(imageGallery([item])[0].src, item.dataUrl);
});

test('with 12 images and 4 files on a dashboard chat, 2 pictures wait: the pill shows them and says why before sending', async () => {
  const { els, api } = await panelHarness('new');
  const four = [{ id: 'f1', kind: 'file', label: 'notes.txt' }, { id: 'f2', kind: 'file', label: 'budget.csv' }, { id: 'f3', kind: 'file', label: 'launch-plan.md' }, { id: 'f4', kind: 'file', label: 'store-listing-draft.txt' }];
  api.set([...images(12), ...four]);
  const plan = api.attachmentSendPlan();
  assert.equal(plan.going, 14);
  assert.equal(plan.held, 2);
  api.renderAttachments();
  const held = [...els.attachmentFloatTrack.querySelectorAll('.is-held')].map((el) => el.dataset.attachmentId);
  assert.deepEqual(held, ['image-10', 'image-11']);
  assert.equal(els.attachmentFloatTrack.lastElementChild.dataset.attachmentId, 'image-11', 'the waiting pictures sit at the end of the line');
  const notice = els.attachmentFloatNotes.querySelector('.attachment-held-notice');
  assert.match(notice.textContent, /Sending 14 of 16\. Staying in the chat box: 2\./);
  assert.match(notice.textContent, /Hermes takes up to 10 images in one message\./);
  api.set(images(12).slice(10));
  api.keep(['image-10', 'image-11']);
  api.renderAttachments();
  assert.equal(els.attachmentFloatTrack.querySelectorAll('.is-kept').length, 2, 'after sending, the two that waited stay in the pill');
  assert.match(els.attachmentFloatNotes.querySelector('.attachment-kept-notice').textContent, /Left from your last message: 2\./);
});

test('Classic lists the waiting items last, under a reason that stays in view', async () => {
  const { els, api } = await panelHarness('classic');
  api.set([...images(12), files[0]]);
  api.renderAttachments();
  const pills = [...els.attachmentList.querySelectorAll('.attachment-pill')];
  assert.deepEqual(pills.slice(-2).map((pill) => pill.classList.contains('is-held')), [true, true]);
  assert.match(els.attachmentList.querySelector('.attachment-held-notice').textContent, /Hermes takes up to 10 images/);
  assert.match(css, /html\[data-panel-style="classic"\] \.attachment-list > :is\(\.attachment-held-notice, \.attachment-kept-notice\) \{[^}]*position: sticky;/);
});

test('the float pills pad by reading direction, and touch screens get a larger remove target', () => {
  const rule = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, selector);
    return css.slice(start, css.indexOf('}', start));
  };
  assert.match(rule('html body .attachment-float-open'), /padding-inline: 5px 8px;/);
  assert.doesNotMatch(css, /padding: \d+px \d+px \d+px \d+px;/, 'no asymmetric physical padding in the float row');
  const touch = css.slice(css.indexOf('@media (hover: none) and (pointer: coarse) {'));
  const inset = Number(/html body \.attachment-float-remove::before \{[^}]*inset: -(\d+)px;/.exec(touch)?.[1]);
  const size = Number(/min-width: (\d+)px;/.exec(rule('html body .attachment-float-remove'))?.[1]);
  assert.ok(size + inset * 2 >= 30, `the touch target is ${size + inset * 2}px`);
});
