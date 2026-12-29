import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { attachPageRowState, pageContextUnreadable } from '../extension/lib/attach-page-controls.mjs';
import { buildGroupContextReceipt } from '../extension/lib/group-context-receipt.mjs';
import { presentationCardsHtml } from '../extension/lib/presentation-previews.mjs';
import {
  CONTEXT_RECEIPT_DEFAULT,
  contextReceiptShown,
  normalizeContextReceipt,
  responsePresentationFromSettings,
  withResponsePresentationUpdate,
} from '../extension/lib/response-presentation.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

const RECEIPT = Object.freeze({ title: 'What Hermes saw', items: [{ label: 'Active tab', value: 'Docs · example.com' }] });

function panel(initialSettings = {}) {
  const win = new JSDOM(`<!doctype html><html><body><div id="messages"></div><template id="messageTemplate"><div class="message-row"><article class="message"><div class="message-role"></div><div class="message-content"></div></article></div></template></body></html>`).window;
  const doc = win.document;
  const saved = [];
  const context = vm.createContext({
    document: doc,
    translateUiText: (text) => text,
    Node: win.Node,
    Date,
    Number,
    Array,
    String,
    Boolean,
    settings: initialSettings,
    messages: [],
    els: { messages: doc.getElementById('messages'), template: doc.getElementById('messageTemplate') },
    panelMessageThread: { reset() {} },
    activeGroupProjection: null,
    contextReceiptShown,
    normalizeMessageTimestamp: (value) => (Number.isFinite(value) ? value : null),
    resolveMessageResponseStyle: () => 'rich',
    responsePresentationFromSettings,
    explicitResponseStyle: () => '',
    containsAdaptiveBlocks: () => false,
    isSteerMessage: () => false,
    t: (key) => key,
    assistantMessageRoleLabel: () => 'Hermes',
    renderMessageContentElement: (element, text) => { element.textContent = text; },
    messageDisplayText: (role, text) => text,
    appendUserImageAttachments() {},
    appendUserFileAttachments() {},
    openGeneratedImageLightbox() {},
    openUserFilePreview: async () => {},
    downloadUserFileAttachment: async () => {},
    setStatus() {},
    ensureReadAloudReplyId() {},
    applyRoomMessageIdentity() {},
    applySoloBotIdentity() {},
    applyReplyAgentIdentity() {},
    replyAgentIdentityNow: () => null,
    messageThreadUi: () => ({ attach() {} }),
    isMessageStreamNearBottom: () => true,
    setRailCopyEnabled() {},
    noteMessageBelow() {},
    scrollMessageStreamToBottom() {},
    trimAndSaveMessages: () => { saved.push(context.messages.length); },
  });
  vm.runInContext(['addMessage', 'appendContextReceipt', 'syncContextReceipts'].map(functionSource).join('\n'), context);
  return { context, doc, saved };
}

const receipts = (doc) => doc.querySelectorAll('.context-receipt').length;

test('the receipt is off by default, also for settings saved before the option existed', () => {
  assert.equal(CONTEXT_RECEIPT_DEFAULT, 'off');
  assert.equal(responsePresentationFromSettings({}).contextReceipt, 'off');
  assert.equal(responsePresentationFromSettings({ responseStyle: 'vivid', messageLayout: 'bubbles' }).contextReceipt, 'off');
  assert.equal(contextReceiptShown({ responseStyle: 'rich' }), false);
  assert.equal(contextReceiptShown({ contextReceipt: 'on' }), true);
  assert.equal(normalizeContextReceipt(true), 'on');
  assert.equal(normalizeContextReceipt('nonsense'), 'off');
  const next = withResponsePresentationUpdate({ responseStyle: 'plain', other: 1 }, { contextReceipt: 'on' });
  assert.deepEqual(next, { responseStyle: 'plain', other: 1, contextReceipt: 'on' });
});

test('Settings shows the receipt choice as two visual cards right below Chat layout, Off selected', () => {
  const layoutAt = html.indexOf('id="messageLayoutChoices"');
  const receiptAt = html.indexOf('id="contextReceiptChoices"');
  assert.ok(layoutAt > 0 && receiptAt > layoutAt, 'the receipt cards follow the chat layout cards');
  assert.equal(html.slice(layoutAt, receiptAt).match(/class="presentation-setting/g)?.length, 1, 'nothing sits between the two settings');
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  doc.body.innerHTML = presentationCardsHtml('receipt', { selected: responsePresentationFromSettings({}).contextReceipt, attribute: 'data-context-receipt', translate: (key) => key });
  const cards = [...doc.querySelectorAll('.presentation-card')];
  assert.deepEqual(cards.map((card) => card.dataset.contextReceipt), ['off', 'on']);
  assert.deepEqual(cards.map((card) => card.getAttribute('aria-checked')), ['true', 'false']);
  assert.equal(cards[0].querySelector('.pv-receipt'), null, 'the Off card draws a message without the list');
  assert.ok(cards[1].querySelector('.pv-receipt'), 'the On card draws a message with the list');
  assert.equal(doc.querySelector('.presentation-selected-hint').textContent, 'responses.receipt.off_hint');
});

test('with the receipt off a sent message keeps it on the record but draws nothing, and no divider is left', () => {
  const { context, doc } = panel({});
  vm.runInContext('globalThis.sent = addMessage("user", "Summarize this", { contextReceipt: receipt })', Object.assign(context, { receipt: RECEIPT }));
  assert.equal(receipts(doc), 0);
  assert.deepEqual(context.messages.at(-1).contextReceipt, RECEIPT, 'the record still carries the receipt');
  assert.equal(context.sent.node.lastElementChild.className, 'message-content', 'nothing follows the message text');
});

test('turning the receipt on brings it back on earlier messages without a reload, and off removes it again', () => {
  const { context, doc } = panel({});
  context.receipt = RECEIPT;
  vm.runInContext('addMessage("user", "First", { contextReceipt: receipt }); addMessage("assistant", "Reply"); addMessage("user", "Second", { contextReceipt: receipt })', context);
  assert.equal(receipts(doc), 0);
  context.settings = { contextReceipt: 'on' };
  vm.runInContext('syncContextReceipts()', context);
  assert.equal(receipts(doc), 2);
  assert.equal(doc.documentElement.dataset.contextReceipt, 'on');
  vm.runInContext('syncContextReceipts()', context);
  assert.equal(receipts(doc), 2, 'never twice on one message');
  context.settings = { contextReceipt: 'off' };
  vm.runInContext('syncContextReceipts()', context);
  assert.equal(receipts(doc), 0);
  for (const node of doc.querySelectorAll('.message')) assert.equal(node.lastElementChild.className, 'message-content');
});

test('the setting is followed with it on, for a restored session and a group chat turn', () => {
  const { context, doc } = panel({ contextReceipt: 'on' });
  const restored = { role: 'user', content: 'From history', contextReceipt: RECEIPT };
  context.restored = restored;
  context.messages = [restored];
  vm.runInContext('addMessage(restored.role, restored.content, { persist: false, scroll: false, contextReceipt: restored.contextReceipt || null, sourceRecord: restored })', context);
  assert.equal(receipts(doc), 1, 'a restored message shows it when on');
  const groupReceipt = buildGroupContextReceipt({ browserContext: { enabled: true, activeTab: { title: 'Docs', url: 'https://example.com/a' }, pageContext: { text: 'hello' } }, screenshots: [], members: [{ name: 'scout' }] });
  assert.ok(groupReceipt?.items?.length, 'a group turn builds a receipt');
  const groupTurn = { role: 'user', roleLabel: 'You', content: '@scout look', thread: 't1', contextReceipt: groupReceipt };
  context.groupTurn = groupTurn;
  vm.runInContext('addMessage(groupTurn.role, groupTurn.content, { persist: false, contextReceipt: groupTurn.contextReceipt, thread: groupTurn.thread, sourceRecord: groupTurn })', context);
  assert.equal(receipts(doc), 2);
  context.settings = {};
  vm.runInContext('syncContextReceipts()', context);
  assert.equal(receipts(doc), 0, 'group and restored receipts hide with the setting off');
  assert.deepEqual(groupTurn.contextReceipt, groupReceipt);
});

test('the panel wires the cards, follows other windows and checks the setting when drawing', () => {
  assert.match(source, /syncPresentationCards\(els\.contextReceiptChoices, 'receipt'/);
  assert.match(source, /setResponsePresentation\(\{ contextReceipt: choice\.dataset\.contextReceipt \}\)/);
  assert.match(functionSource('adoptStoredResponsePresentation'), /before\.contextReceipt === after\.contextReceipt/);
  assert.match(functionSource('applyResponsePresentation'), /syncContextReceipts\(\)/);
});

test('a page that could not be read still shows in the + menu Page row and the Classic row', () => {
  for (const pc of [{ restricted: true }, { skipped: true }, { ok: false }, { meta: { siteAdapter: { suppressed: true } } }]) {
    assert.equal(pageContextUnreadable(pc), true, JSON.stringify(pc));
  }
  assert.equal(pageContextUnreadable({ ok: true, text: 'hi' }), false);
  const row = attachPageRowState({ pageTitle: 'Settings', chipLabel: 'Restricted page', restricted: pageContextUnreadable({ skipped: true }) });
  assert.deepEqual(row, { detail: 'Settings · Restricted page', restricted: true });
  assert.match(functionSource('renderAttachPageControls'), /restricted: pageContextUnreadable\(pc\)/);
  assert.match(source, /restricted: chipBlocked \|\| pageContextUnreadable\(pc\)/);
});
