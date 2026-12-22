import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

import * as annotation from '../extension/lib/page-annotation.mjs';
import { PAGE_ANNOTATION_MESSAGES, PAGE_COMMENT_ICON_PATHS, PAGE_COMMENT_MODES } from '../extension/lib/page-annotation-content.mjs';
import english from '../extension/lib/locales/en.mjs';
import { createPopoverLayer } from '../extension/lib/modal-layer.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const js = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function constSource(name) {
  const start = js.indexOf(`const ${name} = `);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n});\n', start) + 4);
}

const pick = (entry, params) => (entry && typeof entry === 'object' ? (params.count === 1 && entry.one) || entry.other : entry);
const t = (key, params = {}) => String(pick(english[key], params) ?? key).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));

function panelHarness({ inject = true, chatOnly = false, response = { ok: true, documentKey: 'doc-a' } } = {}) {
  const { document } = parseHTML(`<!doctype html><html><body>
    <button id="attachMenuButton"></button><section id="attachMenu" hidden></section>
    <button id="pageCommentTrayButton" hidden><span class="attach-tool-label"></span></button>
    <section id="pageCommentTray" class="page-comment-tray" hidden><div id="pageCommentTrayList"></div>
      <button id="pageCommentTrayClear"></button><button id="pageCommentTraySend"><span class="page-comment-send-label"></span></button></section>
  </body></html>`);
  const sentToPage = [];
  const statuses = [];
  const asked = [];
  const tab = { id: 7, url: 'https://example.test/pricing', windowId: 1 };
  const context = {
    document,
    console,
    queueMicrotask,
    Promise,
    t,
    annotation,
    PAGE_ANNOTATION_MESSAGES,
    PAGE_COMMENT_ICON_PATHS,
    PAGE_COMMENT_MODES,
    CONTEXT_SCOPE_MODES: { CHAT_ONLY: 'chat-only' },
    ELEMENT_PICK_MESSAGES: { CANCEL: 'cancel' },
    contextScope: { mode: chatOnly ? 'chat-only' : 'active-tab' },
    settings: {},
    sending: false,
    attachments: [],
    queuedTurn: null,
    els: {},
    sentToPage,
    statuses,
    asked,
    activeTab: async () => tab,
    tabsForCurrentScope: async () => [tab],
    resolveContextTargetTab: ({ activeTab }) => activeTab,
    annotationTargetTab: () => tab,
    isRestrictedUrl: () => false,
    pageContextInjectionDecision: () => (inject ? { inject: true } : { inject: false, reason: 'excluded' }),
    pageContextSkipMessageKey: () => 'status.page_context_capture_blocked',
    elementPickActiveForTab: () => false,
    clearElementPickState: async () => {},
    contentMessageDeliveryOptions: () => ({}),
    browserApi: { tabs: { sendMessage: async (id, message) => { sentToPage.push(message); return {}; }, captureVisibleTab: async () => { throw new Error('no capture in tests'); } } },
    sendContentMessageWithInstallFallback: async (id, message) => {
      sentToPage.push(message);
      return message.type === PAGE_ANNOTATION_MESSAGES.START ? response : { ok: true };
    },
    setStatus: (...args) => statuses.push(args),
    pageCommentThemeFromPanel: () => ({ bg: '#000000' }),
    persistCurrentPageAnnotations: () => {},
    pageAnnotationImages: { put: () => {} },
    captureAnnotationCrop: async () => ({ ok: false, reason: 'annotation_capture_unavailable' }),
    cropAnnotationImage: async () => '',
    viewedSessionIsRunning: () => false,
    askHermes: async (...args) => { asked.push(args); return true; },
    renderQueueNotice: () => {},
    createPopoverLayer,
    fitTwoRows: () => 0,
  };
  context.globalThis = context;
  vm.createContext(context);
  const names = [
    'pageCommentOverlayStrings', 'pageCommentIcon', 'pageCommentIconButton', 'pageCommentReadyPins', 'pageCommentTrayPopover', 'openPageCommentTray',
    'closePageCommentTray', 'pageCommentPillLabel', 'fitPageCommentList', 'renderPageCommentTray', 'renderPageCommentTrayRow', 'commitPageCommentStack', 'focusPageCommentOnPage',
    'clearAllPageComments', 'pageCommentConsentRefusal', 'startPageCommentOverlay', 'enqueuePageCommentPinEvent',
    'capturePageCommentImage', 'handlePageCommentPinEvent', 'sendPageComments', 'syncPageAnnotationPins',
  ];
  const lib = Object.keys(annotation).map((name) => `const ${name} = annotation.${name};`).join('\n');
  const script = [
    lib,
    'let pageAnnotationSession = null;',
    'let pageAnnotationStack = emptyPageAnnotationStack();',
    'let pageAnnotationDraft = null;',
    'let pageCommentEventQueue = Promise.resolve();',
    'let pageCommentCaptureQueue = Promise.resolve();',
    'let pageCommentSendIds = null;',
    "let pageCommentEditingId = '';",
    'let pageCommentTrayLayer = null;',
    'let pageCommentDrawer = null;',
    constSource('PAGE_COMMENT_OVERLAY_STRING_KEYS'),
    ...names.map(functionSource),
    "for (const id of ['attachMenuButton', 'attachMenu', 'pageCommentTrayButton', 'pageCommentTray', 'pageCommentTrayList', 'pageCommentTraySend', 'pageCommentTrayClear']) els[id] = document.getElementById(id);",
    'globalThis.api = { startPageCommentOverlay, enqueuePageCommentPinEvent, sendPageComments, renderPageCommentTray, state: () => ({ session: pageAnnotationSession, stack: pageAnnotationStack, sendIds: pageCommentSendIds }) };',
  ].join('\n');
  vm.runInContext(script, context);
  return { ...context.api, context, document, sentToPage, statuses, asked, tab };
}

function pinMessage(harness, event, extra = {}) {
  const { session } = harness.state();
  return {
    type: PAGE_ANNOTATION_MESSAGES.PIN_EVENT,
    version: 1,
    sessionId: session.sessionId,
    documentKey: 'doc-a',
    pageUrl: harness.tab.url,
    pageTitle: 'Pricing',
    event,
    ...extra,
  };
}

function attach(harness, id, number, note) {
  return pinMessage(harness, 'attach', {
    pin: { id, number, kind: note ? 'comment' : 'element', note, target: { tag: 'button', selector: `button#plan-${number}`, text: `Plan ${number}` }, rect: { x: 10, y: 20, width: 80, height: 30 }, viewport: { width: 1200, height: 800 } },
  });
}

test('the + menu starts the page overlay in comment mode, and pick mode stays reachable from the overlay', () => {
  assert.match(js, /if \(kind === 'pick-element'\) \{[\s\S]*?await startPageCommentOverlay\(PAGE_COMMENT_MODES\.PICK\);/);
  assert.match(js, /if \(kind === 'comment-page'\) \{[\s\S]*?await startPageCommentOverlay\(PAGE_COMMENT_MODES\.COMMENT\);/);
  assert.match(js, /message\?\.type === PAGE_ANNOTATION_MESSAGES\.PIN_EVENT\) \{\s*void enqueuePageCommentPinEvent\(message, sender\);/);
  assert.match(html, /data-attach="comment-page"/);
  assert.doesNotMatch(html, /data-attach="pick-element"/, 'Pick page element left the + menu; Comment on page does both');
});

test('starting sends localized strings, the theme and saved pins to the page', async () => {
  const harness = panelHarness();
  const result = await harness.startPageCommentOverlay(PAGE_COMMENT_MODES.PICK);
  assert.equal(result.ok, true);
  const [start] = harness.sentToPage;
  assert.equal(start.type, PAGE_ANNOTATION_MESSAGES.START);
  assert.equal(start.mode, 'pick');
  assert.equal(start.strings.modeComment, english['page_comments.mode_comment']);
  assert.equal(start.strings.keysHint, english['page_comments.keys_hint']);
  assert.equal(start.strings.done, english['ui.done']);
  assert.deepEqual(start.pins, []);
  assert.equal(harness.state().session.documentKey, 'doc-a');
});

test('starting refuses on an excluded site and in chat only without touching the page', async () => {
  const excluded = panelHarness({ inject: false });
  const refused = await excluded.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT);
  assert.equal(refused.reason, 'page_context_capture_refused');
  assert.deepEqual(excluded.sentToPage, []);
  assert.equal(excluded.statuses.at(-1)[1], english['status.page_comments_unavailable']);

  const chatOnly = panelHarness({ chatOnly: true });
  assert.equal((await chatOnly.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT)).reason, 'chat_only');
  assert.deepEqual(chatOnly.sentToPage, []);
});

test('a page that refuses the overlay reports why', async () => {
  const harness = panelHarness({ response: { ok: false, reason: 'page_context_capture_refused', reasonKey: 'status.page_context_capture_blocked' } });
  const result = await harness.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT);
  assert.equal(result.ok, false);
  assert.equal(harness.statuses.at(-1)[2], english['status.page_context_capture_blocked']);
});

test('pins from the page fill the tray and the tray lists every comment', async () => {
  const harness = panelHarness();
  await harness.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT);
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-1-a', 1, 'Make it bigger'), { tab: harness.tab });
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-2-b', 2, ''), { tab: harness.tab });
  const rows = [...harness.document.querySelectorAll('.page-comment-tray-row')];
  assert.equal(rows.length, 2);
  const tray = harness.document.getElementById('pageCommentTray');
  assert.equal(tray.hidden, false);
  assert.equal(tray.getAttribute('role'), 'dialog');
  assert.equal(harness.document.getElementById(tray.getAttribute('aria-labelledby')).textContent, english['ui.page.comments']);
  assert.equal(rows[0].querySelector('.page-comment-number').textContent, '1');
  assert.equal(rows[0].querySelector('.page-comment-tray-note').textContent, 'Make it bigger');
  assert.equal(rows[1].querySelector('.page-comment-tray-note').textContent, english['page_comments.element_only']);
  assert.equal(harness.document.querySelector('#pageCommentTrayButton .attach-tool-label').textContent, '2 comments');
  for (const button of harness.document.querySelectorAll('.page-comment-icon-button')) {
    assert.ok(button.getAttribute('aria-label'));
    assert.equal(button.title, button.getAttribute('aria-label'));
    assert.ok(button.querySelector('svg path').getAttribute('d'));
  }
  const sync = harness.sentToPage.filter((message) => message.type === PAGE_ANNOTATION_MESSAGES.SYNC).at(-1);
  assert.deepEqual(sync.pins.map((pin) => pin.id), ['pin-1-a', 'pin-2-b']);
  assert.equal(sync.nextNumber, 3);
});

test('editing and removing in the tray reaches the page', async () => {
  const harness = panelHarness();
  await harness.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT);
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-1-a', 1, 'Old note'), { tab: harness.tab });
  harness.document.querySelector('[data-pin-id="pin-1-a"] [data-action="edit"]').click();
  const field = harness.document.querySelector('.page-comment-tray-edit');
  field.value = 'New note';
  const { Event } = parseHTML('');
  const enter = new Event('keydown', { bubbles: true, cancelable: true });
  Object.assign(enter, { key: 'Enter' });
  field.dispatchEvent(enter);
  assert.equal(harness.state().stack.pins[0].note, 'New note');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.sentToPage.filter((message) => message.type === PAGE_ANNOTATION_MESSAGES.SYNC).at(-1).pins[0].note, 'New note');
  harness.document.querySelector('[data-pin-id="pin-1-a"] [data-action="remove"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.state().stack.pins.length, 0);
  assert.deepEqual(harness.sentToPage.filter((message) => message.type === PAGE_ANNOTATION_MESSAGES.SYNC).at(-1).pins, []);
  assert.equal(harness.document.getElementById('pageCommentTray').hidden, true);
});

test('Send on the page sends only the chosen pins to Hermes', async () => {
  const harness = panelHarness();
  await harness.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT);
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-1-a', 1, 'One'), { tab: harness.tab });
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-2-b', 2, 'Two'), { tab: harness.tab });
  let seenIds = null;
  harness.context.askHermes = async () => {
    seenIds = harness.state().sendIds;
    return true;
  };
  await harness.enqueuePageCommentPinEvent(pinMessage(harness, 'send', { ids: ['pin-2-b'] }), { tab: harness.tab });
  assert.deepEqual(seenIds, ['pin-2-b']);
  assert.equal(harness.state().sendIds, null);
});

test('pin events from another tab or for a now excluded site are dropped', async () => {
  const harness = panelHarness();
  await harness.startPageCommentOverlay(PAGE_COMMENT_MODES.COMMENT);
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-1-a', 1, 'One'), { tab: { id: 99 } });
  assert.equal(harness.state().stack.pins.length, 0);
  harness.context.pageContextInjectionDecision = () => ({ inject: false, reason: 'excluded' });
  await harness.enqueuePageCommentPinEvent(attach(harness, 'pin-1-a', 1, 'One'), { tab: harness.tab });
  assert.equal(harness.state().stack.pins.length, 0);
  assert.equal(harness.sentToPage.at(-1).type, PAGE_ANNOTATION_MESSAGES.ABORT);
});

test('the composer sends pending comments only and marks them sent afterwards', () => {
  assert.match(js, /const commentPins = commentPinsThatFit\(pendingPageAnnotations\(pageAnnotationStack, pageCommentSendIds\)\);/);
  assert.match(js, /pageAnnotationStack = markPageAnnotationsSent\(pageAnnotationStack, commentPack\.ids\);/);
  assert.match(js, /if \(!userText && !attachments\.length && !pendingPageAnnotations\(pageAnnotationStack\)\.length\) return;/);
});
