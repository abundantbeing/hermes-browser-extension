import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { attachPageRowState, attachTabsRowState, placeContextControls } from '../extension/lib/attach-page-controls.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../extension/lib/panel-layout.css', import.meta.url), 'utf8');
const panelCss = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');

const composer = html.slice(html.indexOf('<form id="composer"'), html.indexOf('</form>', html.indexOf('<form id="composer"')) + 7);

function functionSource(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function composerDom() {
  const dom = new JSDOM(`<!doctype html><html data-panel-style="new"><body>${composer}</body></html>`);
  const { document } = dom.window;
  const $ = (id) => document.getElementById(id);
  return {
    dom,
    document,
    preview: $('contextPreview'),
    scopeMenu: $('contextScopeMenu'),
    previewSlot: $('attachPreviewSlot'),
    scopeView: $('attachScopeView'),
    anchor: $('explicitSiteCaptureWrap'),
    attachMenu: $('attachMenu'),
    composerForm: $('composer'),
  };
}

test('the + menu opens with the page Hermes reads and the tab choice', () => {
  const { attachMenu } = composerDom();
  const first = attachMenu.firstElementChild;
  assert.equal(first.id, 'attachPageSection');
  assert.equal(first.getAttribute('role'), 'group');
  const page = attachMenu.querySelector('#attachPageRow');
  assert.equal(page.getAttribute('aria-controls'), 'contextPreview');
  assert.equal(page.getAttribute('aria-expanded'), 'false');
  assert.ok(page.querySelector('svg[data-icon="globe"]'), 'the page row uses the pixel globe');
  const tabs = attachMenu.querySelector('#attachTabsRow');
  assert.equal(tabs.getAttribute('aria-controls'), 'contextScopeMenu');
  assert.equal(tabs.getAttribute('aria-haspopup'), 'true');
  assert.ok(tabs.querySelector('svg[data-icon="tab"]'), 'the tab row uses the pixel tab icon');
  const back = attachMenu.querySelector('#attachScopeBack');
  assert.equal(back.dataset.i18nAriaLabel, 'projects.back');
  assert.equal(back.dataset.i18nTip, 'projects.back');
  assert.ok(attachMenu.querySelector('#chatOnlyToggle'), 'Chat only stays in the same menu');
});

test('every label in the new rows is translated in all locales', () => {
  const { attachMenu } = composerDom();
  const keys = new Set();
  for (const node of attachMenu.querySelectorAll('#attachPageSection [data-i18n], #attachScopeView [data-i18n], #attachScopeView [data-i18n-aria-label], #attachScopeView [data-i18n-tip]')) {
    for (const attr of ['i18n', 'i18nAriaLabel', 'i18nTip']) if (node.dataset[attr]) keys.add(node.dataset[attr]);
  }
  assert.ok(keys.size >= 5);
  const dir = new URL('../extension/lib/locales/', import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith('.mjs'));
  assert.equal(files.length, 21);
  for (const file of files) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    for (const key of keys) assert.match(source, new RegExp(`"${key.replaceAll('.', '\\.')}":\\s*"[^"]+"`), `${file} has ${key}`);
  }
});

test('the new look moves the preview and the tab menu into the + menu, and Classic puts them back', () => {
  const parts = composerDom();
  const { preview, scopeMenu, previewSlot, scopeView, anchor, attachMenu } = parts;
  const originalOrder = [...anchor.parentElement.children].map((node) => node.id);
  preview.hidden = false;
  scopeMenu.hidden = false;
  assert.equal(placeContextControls({ ...parts, style: 'new' }), 'menu');
  assert.equal(preview.parentElement, previewSlot);
  assert.equal(scopeMenu.parentElement, scopeView);
  assert.ok(attachMenu.contains(preview) && attachMenu.contains(scopeMenu));
  assert.equal(preview.hidden, true, 'nothing opens by itself after a switch');
  assert.equal(scopeMenu.hidden, true);
  assert.equal(placeContextControls({ ...parts, style: 'classic' }), 'row');
  assert.deepEqual([...anchor.parentElement.children].map((node) => node.id), originalOrder);
  assert.equal(preview.nextElementSibling, anchor);
  assert.equal(anchor.nextElementSibling, scopeMenu);
  placeContextControls({ ...parts, style: 'new' });
  placeContextControls({ ...parts, style: 'new' });
  assert.equal(previewSlot.children.length, 1, 'switching twice does not duplicate anything');
});

test('a folded Classic row cannot hide the new look menu contents', () => {
  const { composerForm } = composerDom();
  composerForm.classList.add('status-stack-collapsed');
  for (const line of panelCss.split('\n').filter((row) => row.includes('.status-stack-collapsed #context'))) {
    assert.match(line, /^html:not\(\[data-panel-style="new"\]\) /, line);
  }
  assert.match(js, /placeContextControls\(\{\n {4}style: currentPanelStyle,/);
  assert.match(functionSource('setPanelStyle'), /applyContextControlPlacement\(\);/);
});

test('the tab view replaces the menu while it is open and only in the new look', () => {
  assert.match(layout, /html\[data-panel-style="classic"\] :is\(\.attach-page-row, \.attach-preview-slot, \.attach-tabs-row, \.attach-scope-view\) \{ display: none; \}/);
  assert.match(html, /id="attachScopeView" class="attach-scope-view" data-drawer-panel="tabs"/);
});

test('the + menu holds Page, then Files, Folder, Images and Comment on page, then Tools, in both looks', () => {
  const { document } = composerDom();
  const section = document.getElementById('attachPageSection');
  assert.equal(section.querySelector('.attach-menu-heading').dataset.i18n, 'ui.page');
  assert.deepEqual([...section.querySelectorAll('button')].map((button) => button.id), ['attachPageRow', 'attachTabsRow']);
  const menu = document.getElementById('attachMenu');
  const shown = [...menu.querySelectorAll('[data-attach]')].filter((button) => button.dataset.attach !== 'clear-pick').map((button) => button.dataset.attach);
  assert.deepEqual(shown, ['files', 'folder', 'images', 'comment-page']);
  for (const gone of ['paste-image', 'url', 'pick-element', 'tab-screenshot']) assert.equal(menu.querySelector(`[data-attach="${gone}"]`), null, gone);
  assert.equal(menu.querySelector('[data-snippet]'), null);
  const comment = document.getElementById('commentPageAttachButton');
  assert.equal(comment.querySelector('.attach-tool-label').dataset.i18n, 'ui.comment.on.page');
  assert.equal(comment.querySelector('.attach-row-detail').dataset.i18n, 'attach_menu.comment_hint');
  const order = [...menu.querySelectorAll('#attachPageSection, [data-attach="images"], #commentPageAttachButton, .attach-tools, #chatOnlyToggle')].map((el) => el.id || el.dataset.attach || el.className);
  assert.deepEqual(order, ['attachPageSection', 'images', 'commentPageAttachButton', 'attach-tools', 'chatOnlyToggle']);
  assert.match(layout, /html\[data-panel-style="classic"\] \.attach-page-section \{ display: none; \}/);
  assert.doesNotMatch(js, /pasteClipboardImage|function attachUrl|data-snippet/);
  for (const dir of readdirSync(new URL('../extension/_locales/', import.meta.url))) {
    const messages = JSON.parse(readFileSync(new URL(`../extension/_locales/${dir}/messages.json`, import.meta.url), 'utf8'));
    assert.ok(messages.runtime_attach_menu_comment_hint?.message, `${dir} comment hint`);
    for (const key of ['runtime_attach_menu_page_tools', 'runtime_ui_paste_image', 'runtime_ui_url', 'runtime_ui_prompt_snippets']) assert.equal(messages[key], undefined, `${dir} ${key}`);
  }
});

test('the page row shows the page title, a restricted state or Chat only', () => {
  assert.deepEqual(attachPageRowState({ pageTitle: 'Release notes', chipLabel: 'DOM · 90 chars' }), { detail: 'Release notes', restricted: false });
  assert.deepEqual(attachPageRowState({ chipLabel: 'DOM · 90 chars' }), { detail: 'DOM · 90 chars', restricted: false });
  assert.deepEqual(attachPageRowState({ pageTitle: 'Settings', chipLabel: 'Off for this site', restricted: true }), { detail: 'Settings · Off for this site', restricted: true });
  assert.deepEqual(attachPageRowState({ gateAllowed: false, blockedText: 'Page context approval required' }), { detail: 'Page context approval required', restricted: true });
  assert.deepEqual(attachPageRowState({ chatOnly: true, chatOnlyText: 'Chat only is on', pageTitle: 'Release notes' }), { detail: 'Chat only is on', restricted: false });
});

test('the tab row shows the scope and how many tabs go in the prompt, and steps aside in Chat only', () => {
  assert.deepEqual(attachTabsRowState({ label: 'Follow active tab', detail: 'Tabs in prompt', inPrompt: 1, total: 4 }), { hidden: false, label: 'Follow active tab', detail: 'Tabs in prompt', count: '1/4' });
  assert.equal(attachTabsRowState({ total: 0 }).count, '');
  assert.equal(attachTabsRowState({ chatOnly: true, total: 3 }).hidden, true);
});

function keyboardHarness(style = 'new') {
  const { document, dom } = composerDom();
  const $ = (id) => document.getElementById(id);
  const els = {
    attachMenu: $('attachMenu'),
    attachMenuButton: document.createElement('button'),
    contextScopeMenu: $('contextScopeMenu'),
    attachTabsRow: $('attachTabsRow'),
  };
  document.body.append(els.attachMenuButton);
  if (style === 'new') els.attachMenu.append(els.contextScopeMenu);
  els.attachMenu.hidden = false;
  for (const node of document.querySelectorAll('button, input')) node.getClientRects = () => [1];
  const context = vm.createContext({ els, document, currentPanelStyle: style, renderContextScopeControls: () => {} });
  vm.runInContext([functionSource('closeAttachScopeView'), functionSource('visibleAttachMenuItems'), functionSource('handleAttachMenuKeydown')].join('\n'), context);
  const press = (key, target = document.body) => {
    const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    let stopped = false;
    event.stopPropagation = () => { stopped = true; };
    Object.defineProperty(event, 'target', { value: target });
    context.handleAttachMenuKeydown(event);
    return { stopped, prevented: event.defaultPrevented };
  };
  return { document, els, press };
}

test('Escape steps back from the tab view to the tab row, then closes the menu on the + button', () => {
  const { document, els, press } = keyboardHarness();
  els.contextScopeMenu.hidden = false;
  const first = press('Escape');
  assert.ok(first.stopped, 'the panel-wide Escape does not also close the menu');
  assert.equal(els.contextScopeMenu.hidden, true);
  assert.equal(els.attachMenu.hidden, false);
  assert.equal(document.activeElement, els.attachTabsRow);
  press('Escape');
  assert.equal(els.attachMenu.hidden, true);
  assert.equal(els.attachMenuButton.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, els.attachMenuButton);
});

test('the arrow keys move through the menu rows in the new look', () => {
  const { document, els, press } = keyboardHarness();
  els.contextScopeMenu.hidden = true;
  press('ArrowDown');
  assert.equal(document.activeElement.id, 'attachPageRow');
  press('ArrowDown');
  assert.equal(document.activeElement.id, 'attachTabsRow');
  press('ArrowUp');
  press('ArrowUp');
  assert.ok(els.attachMenu.contains(document.activeElement), 'moving up from the first row wraps inside the menu');
});

test('the Classic drawer takes Escape and the arrow keys too, and leaves its own tab menu alone', () => {
  const { document, els, press } = keyboardHarness('classic');
  els.contextScopeMenu.hidden = false;
  press('ArrowDown');
  assert.ok(els.attachMenu.contains(document.activeElement), 'the arrow keys move inside the drawer');
  const result = press('Escape');
  assert.equal(result.stopped, true);
  assert.equal(els.contextScopeMenu.hidden, false, 'the tab menu above the chat box is not the drawer\'s');
  assert.equal(els.attachMenu.hidden, true);
  assert.equal(document.activeElement, els.attachMenuButton);
});

test('opening the + menu starts on the main view with the preview shut', () => {
  const opener = js.slice(js.indexOf("els.attachMenuButton.addEventListener('click'"), js.indexOf("els.attachMenu.addEventListener('keydown'"));
  assert.match(opener, /if \(!nextHidden && currentPanelStyle === 'new'\) \{\s*if \(els\.contextScopeMenu\) els\.contextScopeMenu\.hidden = true;\s*if \(els\.contextPreview\) els\.contextPreview\.hidden = true;/);
});
