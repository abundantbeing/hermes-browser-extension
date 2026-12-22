import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import * as annotation from '../extension/lib/page-annotation.mjs';
import { PAGE_COMMENT_ICON_PATHS } from '../extension/lib/page-annotation-content.mjs';
import { createI18nRuntime } from '../extension/lib/i18n.mjs';
import { loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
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

const PINS = [
  { id: 'pin-1', number: 1, kind: 'comment', note: 'Make the heading bigger', status: 'saved', target: { tag: 'h1', text: 'Plans' } },
  { id: 'pin-2', number: 2, kind: 'element', note: '', status: 'saved', target: { tag: 'button', text: 'Buy' } },
];

async function harness() {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const { window } = dom;
  const { document } = window;
  document.getElementById('promptInput').disabled = false;
  const i18n = createI18nRuntime({ documentRef: document, storageArea: null, storageEvents: null, loadMessages: loadLocaleMessages });
  await i18n.setLocale('en');
  const ids = ['attachMenuButton', 'attachMenu', 'pageCommentTrayButton', 'pageCommentTray', 'pageCommentTrayList', 'pageCommentTraySend', 'pageCommentTrayClear'];
  const context = vm.createContext({
    document,
    queueMicrotask,
    t: i18n.t,
    annotation,
    PAGE_COMMENT_ICON_PATHS,
    PAGE_COMMENT_MODES: { COMMENT: 'comment' },
    createPopoverLayer,
    fitTwoRows: () => 0,
    els: { input: document.getElementById('promptInput'), ...Object.fromEntries(ids.map((id) => [id, document.getElementById(id)])) },
    setStatus: () => {},
    startPageCommentOverlay: async () => {},
    focusPageCommentOnPage: async () => {},
    persistCurrentPageAnnotations: () => {},
    syncPageAnnotationPins: async () => {},
  });
  const names = [
    'pageCommentIcon', 'pageCommentIconButton', 'pageCommentReadyPins', 'pageCommentTrayPopover', 'openPageCommentTray',
    'closePageCommentTray', 'pageCommentPillLabel', 'fitPageCommentList', 'renderPageCommentTray', 'pageCommentTrayFocusSpot', 'pageCommentTrayFocusTarget', 'renderPageCommentTrayInNewLanguage', 'renderPageCommentTrayRow', 'commitPageCommentStack',
  ];
  const lib = Object.keys(annotation).map((name) => `const ${name} = annotation.${name};`).join('\n');
  vm.runInContext([
    lib,
    `let pageAnnotationStack = ${JSON.stringify({ sessionId: 'session-a', pins: PINS })};`,
    "let pageCommentEditingId = '';",
    'let pageCommentTrayLayer = null;',
    'let pageCommentDrawer = null;',
    ...names.map(functionSource),
    `this.api = { ${names.join(', ')}, layer: () => pageCommentTrayLayer, editing: (id) => { pageCommentEditingId = id; } };`,
  ].join('\n'), context);
  i18n.subscribe(() => context.api.renderPageCommentTrayInNewLanguage());
  context.api.renderPageCommentTray();
  return { window, document, els: context.els, api: context.api, i18n };
}

function keydown(window, target, init) {
  const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

test('the tray opened from its button is a non-modal popover: the panel stays reachable and Escape closes it', async () => {
  const { window, document, els, api } = await harness();
  api.openPageCommentTray({ focus: true });
  assert.equal(els.pageCommentTray.getAttribute('role'), 'dialog');
  assert.equal(els.pageCommentTray.getAttribute('aria-modal'), 'false', 'the tray does not claim to be modal');
  assert.ok(els.pageCommentTray.contains(document.activeElement), 'focus moves into the tray');
  for (const element of document.querySelectorAll('body *')) {
    assert.equal(element.hasAttribute('inert'), false, 'nothing behind the tray is put out of reach');
  }
  els.pageCommentTraySend.focus();
  assert.equal(keydown(window, els.pageCommentTraySend, { key: 'Tab' }).defaultPrevented, false, 'Tab is not trapped in the tray');
  els.input.focus();
  assert.equal(keydown(window, els.input, { key: 'Tab' }).defaultPrevented, false, 'Tab from the composer is left alone');
  assert.equal(document.activeElement, els.input);
  const escape = keydown(window, els.input, { key: 'Escape' });
  assert.equal(escape.defaultPrevented, true);
  assert.equal(els.pageCommentTray.hidden, true, 'Escape closes the open tray');
  assert.equal(document.activeElement, els.input, 'focus stays in the composer the person moved to');
  assert.equal(api.layer().isOpen, false);
});

test('Escape with focus inside the tray closes it and sends focus back to the comments pill', async () => {
  const { window, document, els, api } = await harness();
  api.openPageCommentTray({ focus: true });
  els.pageCommentTraySend.focus();
  keydown(window, els.pageCommentTraySend, { key: 'Escape' });
  assert.equal(els.pageCommentTray.hidden, true);
  assert.equal(document.activeElement, els.pageCommentTrayButton);
});

test('opening the comments drawer shuts the + drawer, so only one drawer is open', async () => {
  const { els, api } = await harness();
  els.attachMenu.hidden = false;
  els.attachMenuButton.setAttribute('aria-expanded', 'true');
  api.openPageCommentTray({ focus: true });
  assert.equal(els.attachMenu.hidden, true);
  assert.equal(els.attachMenuButton.getAttribute('aria-expanded'), 'false');
  assert.equal(els.pageCommentTray.hidden, false);
});

test('the pill above the chat box counts the comments in words', async () => {
  const { els, api, i18n } = await harness();
  const label = () => els.pageCommentTrayButton.querySelector('.attach-tool-label').textContent;
  assert.equal(label(), '2 comments');
  assert.equal(els.pageCommentTrayButton.hidden, false);
  assert.equal(api.pageCommentPillLabel(1), '1 comment');
  await i18n.setLocale('ru');
  assert.equal(api.pageCommentPillLabel(5), '5 комментариев');
});

test('a press outside the tray closes it; a press on its own button is left to the button', async () => {
  const { window, els, api } = await harness();
  const press = (target) => target.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  api.openPageCommentTray({ focus: true });
  press(els.pageCommentTrayButton);
  press(els.pageCommentTraySend);
  assert.equal(els.pageCommentTray.hidden, false);
  press(els.input);
  assert.equal(els.pageCommentTray.hidden, true);
});

test('the tray that pops up when a comment lands on the page does not claim to be modal', async () => {
  const { document, els, api } = await harness();
  els.input.focus();
  api.openPageCommentTray();
  assert.equal(els.pageCommentTray.hidden, false);
  assert.equal(els.pageCommentTray.getAttribute('aria-modal'), 'false');
  assert.equal(api.layer()?.isOpen ?? false, false);
  assert.equal(document.activeElement, els.input, 'focus stays where the person was typing');
  api.openPageCommentTray({ focus: true });
  api.openPageCommentTray();
  assert.equal(api.layer().isOpen, true, 'a later comment keeps the tray opened from its button dismissable');
  assert.equal(els.pageCommentTray.getAttribute('aria-modal'), 'false');
});

test('Escape while editing a comment cancels the edit and keeps the tray open', async () => {
  const { window, els, api } = await harness();
  api.openPageCommentTray({ focus: true });
  api.editing('pin-1');
  api.renderPageCommentTray();
  const field = els.pageCommentTray.querySelector('.page-comment-tray-edit');
  assert.ok(field);
  keydown(window, field, { key: 'Escape' });
  assert.equal(els.pageCommentTray.hidden, false);
  assert.equal(els.pageCommentTray.querySelector('.page-comment-tray-edit'), null);
});

test('switching language keeps the tray button and Send label on their live counts', async () => {
  const { document, els, api, i18n } = await harness();
  api.openPageCommentTray({ focus: true });
  const trayLabel = () => els.pageCommentTrayButton.querySelector('.attach-tool-label').textContent;
  const sendLabel = () => els.pageCommentTraySend.querySelector('.page-comment-send-label').textContent;
  assert.equal(trayLabel(), '2 comments');
  assert.equal(sendLabel(), 'Send all (2)');
  await i18n.setLocale('de');
  assert.equal(trayLabel(), i18n.t('page_comments.pill', { count: 2 }));
  assert.equal(sendLabel(), i18n.t('page_comments.send_all', { count: 2 }));
  assert.equal(document.getElementById('pageCommentTrayTitle').textContent, i18n.t('ui.page.comments'));
  assert.notEqual(trayLabel(), '2 comments');
  assert.equal(els.pageCommentTrayButton.querySelector('[data-i18n]'), null, 'no catalog marker overwrites the live count');
  assert.equal(els.pageCommentTraySend.querySelector('[data-i18n]'), null);
});

test('a language switch while a comment is being edited keeps what was typed', async () => {
  const { els, api, i18n } = await harness();
  api.openPageCommentTray({ focus: true });
  api.editing('pin-1');
  api.renderPageCommentTray();
  els.pageCommentTray.querySelector('.page-comment-tray-edit').value = 'Half written note';
  await i18n.setLocale('fr');
  assert.equal(els.pageCommentTray.querySelector('.page-comment-tray-edit').value, 'Half written note');
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const rowControl = (els, pinId, action) => [...els.pageCommentTray.querySelectorAll('[data-pin-id]')]
  .find((row) => row.dataset.pinId === pinId)
  ?.querySelector(`[data-action="${action}"]`);

test('a language switch keeps keyboard focus on the same row action and on the tray header buttons', async () => {
  const { document, els, api, i18n } = await harness();
  api.openPageCommentTray({ focus: true });
  const before = rowControl(els, 'pin-2', 'remove');
  before.focus();
  await i18n.setLocale('de');
  await settle();
  assert.equal(before.isConnected, false, 'the row was rebuilt in the new language');
  assert.equal(document.activeElement, rowControl(els, 'pin-2', 'remove'), 'focus lands on the rebuilt remove button of the same comment');
  assert.equal(document.activeElement.getAttribute('aria-label'), i18n.t('page_comments.remove_comment', { n: 2 }));
  els.pageCommentTray.querySelector('.page-comment-tray-head [data-action="close"]').focus();
  await i18n.setLocale('fr');
  await settle();
  assert.equal(document.activeElement, els.pageCommentTray.querySelector('.page-comment-tray-head [data-action="close"]'));
});

test('a language switch with a comment being edited keeps focus where it was, not on the draft', async () => {
  const { document, els, api, i18n } = await harness();
  api.openPageCommentTray({ focus: true });
  api.editing('pin-1');
  api.renderPageCommentTray();
  await settle();
  els.pageCommentTray.querySelector('.page-comment-tray-edit').value = 'Half written note';
  rowControl(els, 'pin-2', 'edit').focus();
  await i18n.setLocale('es');
  await settle();
  assert.equal(document.activeElement, rowControl(els, 'pin-2', 'edit'), 'focus stays on the other comment\'s edit button');
  assert.equal(els.pageCommentTray.querySelector('.page-comment-tray-edit').value, 'Half written note');
});

test('a language switch while typing in a comment keeps focus and the caret in the draft', async () => {
  const { document, els, api, i18n } = await harness();
  api.openPageCommentTray({ focus: true });
  api.editing('pin-1');
  api.renderPageCommentTray();
  await settle();
  const field = els.pageCommentTray.querySelector('.page-comment-tray-edit');
  field.value = 'Half written note';
  field.focus();
  field.setSelectionRange(5, 12);
  await i18n.setLocale('it');
  await settle();
  const rebuilt = els.pageCommentTray.querySelector('.page-comment-tray-edit');
  assert.notEqual(rebuilt, field);
  assert.equal(document.activeElement, rebuilt);
  assert.equal(rebuilt.value, 'Half written note');
  assert.deepEqual([rebuilt.selectionStart, rebuilt.selectionEnd], [5, 12]);
});
