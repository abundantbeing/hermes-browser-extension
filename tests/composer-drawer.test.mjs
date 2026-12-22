import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createComposerDrawer, drawerOffsets, drawerSpace, fittedHeight } from '../extension/lib/composer-drawer.mjs';

const css = readFileSync(new URL('../extension/lib/composer-drawer.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../extension/lib/panel-layout.css', import.meta.url), 'utf8');

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setup({ reduced = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html data-panel-style="new"><body>
    <form id="box"><div id="wrap">
      <section id="drawer" hidden>
        <div id="root"><button id="first" type="button">Files</button></div>
        <div id="tabsView" data-drawer-panel="tabs"><div id="tabsList" hidden></div></div>
        <div id="shotView" data-drawer-panel="screenshot"></div>
      </section>
      <textarea id="field"></textarea>
    </div></form></body></html>`);
  const { window } = dom;
  window.matchMedia = () => ({ matches: reduced });
  const $ = (id) => window.document.getElementById(id);
  const drawer = createComposerDrawer({ drawer: $('drawer'), host: $('box'), win: window });
  return { window, $, drawer };
}

test('the drawer lines up with the box it grows out of', () => {
  const offsets = drawerOffsets(
    { left: 8, right: 412, top: 700 },
    { left: 18, top: 744 },
    { clientLeft: 1, clientTop: 1, clientWidth: 382, clientHeight: 64 },
  );
  assert.deepEqual(offsets, { left: -11, right: -11, bottom: 109 });
  assert.equal(drawerSpace(700, 0, 64), 636);
  assert.equal(drawerSpace(40, 0, 64), 96, 'a very short panel still leaves a scrollable drawer');
});

test('opening marks the box as joined and closing slides back before it lets go', async () => {
  const { window, $, drawer } = setup();
  drawer.open();
  await tick();
  assert.equal($('box').hasAttribute('data-drawer-open'), true);
  assert.equal($('drawer').getAttribute('data-drawer-state'), 'opening');
  $('drawer').dispatchEvent(new window.Event('animationend'));
  assert.equal($('drawer').getAttribute('data-drawer-state'), 'open');
  assert.equal($('drawer').classList.contains('composer-drawer'), true);
  drawer.close();
  await tick();
  assert.equal($('drawer').hidden, true);
  assert.equal($('drawer').getAttribute('data-drawer-state'), 'closing', 'still drawn while it slides back');
  assert.equal($('drawer').inert, true, 'nothing in a closing drawer takes focus');
  assert.equal($('box').hasAttribute('data-drawer-open'), true);
  $('drawer').dispatchEvent(new window.Event('animationend'));
  assert.equal($('drawer').hasAttribute('data-drawer-state'), false, 'the end of the slide lets go');
  assert.equal($('box').hasAttribute('data-drawer-open'), false);
  assert.equal($('drawer').inert, false);
});

test('code that only flips hidden gets the same motion, and a lost animation end still lets go', async () => {
  const { $ } = setup();
  $('drawer').hidden = false;
  await tick();
  assert.equal($('box').hasAttribute('data-drawer-open'), true);
  $('drawer').hidden = true;
  await tick();
  assert.equal($('drawer').getAttribute('data-drawer-state'), 'closing');
  await wait(650);
  assert.equal($('drawer').hasAttribute('data-drawer-state'), false);
  assert.equal($('box').hasAttribute('data-drawer-open'), false);
});

test('with reduced motion the drawer opens and closes at once', async () => {
  const { $, drawer } = setup({ reduced: true });
  drawer.open();
  await tick();
  assert.equal($('drawer').getAttribute('data-drawer-state'), 'open');
  drawer.close();
  await tick();
  assert.equal($('drawer').hasAttribute('data-drawer-state'), false);
  assert.equal($('box').hasAttribute('data-drawer-open'), false);
});

test('sub-views are generic: one panel shows at a time and closing returns to the root', async () => {
  const { $, drawer } = setup();
  drawer.open();
  await tick();
  drawer.showView('screenshot');
  assert.equal(drawer.currentView(), 'screenshot');
  assert.equal($('shotView').hasAttribute('data-drawer-active'), true);
  assert.equal($('tabsView').hasAttribute('data-drawer-active'), false);
  drawer.showView('tabs');
  assert.equal($('shotView').hasAttribute('data-drawer-active'), false);
  assert.equal($('tabsView').hasAttribute('data-drawer-active'), true);
  drawer.close();
  await tick();
  assert.equal(drawer.currentView(), null);
  assert.equal($('tabsView').hasAttribute('data-drawer-active'), false);
});

test('a view can follow an element that other code shows and hides', async () => {
  const { $, drawer } = setup();
  drawer.open();
  drawer.followView('tabs', $('tabsList'));
  await tick();
  assert.equal(drawer.currentView(), null);
  $('tabsList').hidden = false;
  await tick();
  assert.equal(drawer.currentView(), 'tabs');
  $('tabsList').hidden = true;
  await tick();
  assert.equal(drawer.currentView(), null);
});

test('the drawer has no drop shadow, a reduced motion fallback and generic view rules', () => {
  for (const match of css.matchAll(/box-shadow:\s*([^;]+);/g)) assert.equal(match[1].trim(), 'none');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none;[\s\S]*transition: none;/);
  assert.match(css, /\.composer-drawer\[hidden\]\[data-drawer-state="closing"\] \{\s*display: block !important;/);
  assert.match(css, /\.composer-drawer > \[data-drawer-panel\]:not\(\[data-drawer-active\]\) \{ display: none !important; \}/);
  assert.match(css, /\.composer-drawer\[data-drawer-view\] > :not\(\[data-drawer-panel\]\[data-drawer-active\]\) \{ display: none !important; \}/);
  assert.match(css, /border-bottom: 0;/);
});

test('the + menu is the drawer of the chat box in both looks', () => {
  assert.match(html, /<link rel="stylesheet" href="lib\/composer-drawer\.css" \/>/);
  assert.match(html, /id="attachScopeView" class="attach-scope-view" data-drawer-panel="tabs"/);
  assert.match(js, /createComposerDrawer\(\{ drawer: els\.attachMenu, host: els\.composer \}\)/);
  assert.match(js, /attachDrawer\.followView\('tabs', els\.contextScopeMenu\)/);
  assert.doesNotMatch(layout, /\.attach-menu:has\(#contextScopeMenu/);
  assert.match(js, /if \(!nextHidden && event\.detail === 0\) requestAnimationFrame\(\(\) => visibleAttachMenuItems\(\)\[0\]\?\.focus/);
  assert.match(js, /els\.attachMenuButton\.addEventListener\('keydown', \(event\) => \{\n {4}if \(els\.attachMenu\.hidden \|\| \(event\.key !== 'ArrowDown' && event\.key !== 'ArrowUp'\)\) return;/);
  assert.match(css, /html\[data-panel-style="new"\] body \.composer\[data-drawer-open\]::before \{ opacity: 0; animation: none; \}/);
});

test('a drawer that must scroll stops at the end of a whole row, never halfway through one', () => {
  assert.equal(fittedHeight([30, 58, 86, 114, 150], 100), 86);
  assert.equal(fittedHeight([30, 58, 86], 400), 86);
  assert.equal(fittedHeight([120], 100), 0);
});

test('the open drawer measures its rows and caps its height on the last whole one', async () => {
  const dom = new JSDOM(`<!doctype html><html data-panel-style="new"><body><form id="box"><section id="drawer" hidden>
    <p id="head">Attach</p><button id="a" type="button"><span>Files</span></button><button id="b" type="button">Folder</button><hr id="rule" /><button id="c" type="button">Commands</button>
  </section></form></body></html>`);
  const { window } = dom;
  window.matchMedia = () => ({ matches: true });
  const $ = (id) => window.document.getElementById(id);
  const rows = { head: [8, 30], a: [30, 58], b: [58, 86], rule: [90, 91], c: [96, 124] };
  const drawerEl = $('drawer');
  for (const [id, [top, bottom]] of Object.entries(rows)) $(id).getBoundingClientRect = () => ({ top: 500 + top, bottom: 500 + bottom, left: 0, right: 300, width: 300, height: bottom - top });
  drawerEl.querySelector('span').getBoundingClientRect = () => ({ top: 540, bottom: 600, left: 0, right: 100, width: 100, height: 60 });
  drawerEl.getBoundingClientRect = () => ({ top: 500, bottom: 600, left: 0, right: 300, width: 300, height: 100 });
  Object.defineProperty(drawerEl, 'clientHeight', { configurable: true, get: () => 100 });
  Object.defineProperty(drawerEl, 'scrollHeight', { configurable: true, get: () => 130 });
  Object.defineProperty(drawerEl, 'clientTop', { configurable: true, get: () => 1 });
  const drawer = createComposerDrawer({ drawer: drawerEl, host: $('box'), win: window });
  drawer.open();
  await tick();
  assert.equal(drawerEl.hasAttribute('data-drawer-scrolls'), true);
  assert.equal(drawerEl.style.getPropertyValue('--drawer-fit'), '86px', 'cut after Folder, not through Commands, and a span inside a row is not a row');
  Object.defineProperty(drawerEl, 'scrollHeight', { configurable: true, get: () => 100 });
  drawer.place();
  assert.equal(drawerEl.hasAttribute('data-drawer-scrolls'), false);
  assert.equal(drawerEl.style.getPropertyValue('--drawer-fit'), '', 'a menu that fits keeps its natural height');
  drawer.close();
  await tick();
  assert.equal(drawerEl.style.getPropertyValue('--drawer-fit'), '');
});

test('dividers keep the same inset on both sides and headings start where the row icons start', () => {
  assert.match(css, /html\[data-panel-style\] \.composer-drawer hr \{ margin: 5px 0; \}/);
  assert.match(css, /html\[data-panel-style="new"\] \.composer-drawer hr \{ margin: 5px 10px; \}/);
  assert.match(css, /html\[data-panel-style="new"\] \.composer-drawer \.attach-menu-heading \{ padding-inline: 14px; \}/);
  assert.match(css, /\.composer-drawer\[data-drawer-scrolls\] \{ padding-inline-start: var\(--drawer-bar, 0px\); \}/, 'a scrolling drawer mirrors its bar on the other side without keeping an empty strip');
  assert.doesNotMatch(css, /scrollbar-gutter/);
  assert.match(css, /max-height: var\(--drawer-fit, /);
  assert.match(css, /html\[data-panel-style="classic"\] \.composer-drawer \{\s*--drawer-border: var\(--composer-edge, /);
});

test('two drawers on one chat box: opening one settles the other at once, and the box stays joined while either is open', async () => {
  const dom = new JSDOM(`<!doctype html><html data-panel-style="classic"><body>
    <form id="box"><div id="wrap"><section id="plus" hidden><button type="button">Files</button></section><section id="notes" hidden><button type="button">Close</button></section></div></form></body></html>`);
  const { window } = dom;
  window.matchMedia = () => ({ matches: false });
  const $ = (id) => window.document.getElementById(id);
  const plus = createComposerDrawer({ drawer: $('plus'), host: $('box'), win: window });
  const notes = createComposerDrawer({ drawer: $('notes'), host: $('box'), win: window });
  plus.open();
  await tick();
  $('plus').dispatchEvent(new window.Event('animationend'));
  plus.close();
  notes.open();
  await tick();
  assert.equal($('plus').hasAttribute('data-drawer-state'), false, 'the closing drawer is not left drawn under the one opening');
  assert.equal($('notes').getAttribute('data-drawer-state'), 'opening');
  assert.equal($('box').hasAttribute('data-drawer-open'), true);
  await wait(650);
  assert.equal($('box').hasAttribute('data-drawer-open'), true, 'a late timer of the first drawer does not let go of the box');
  notes.close();
  await tick();
  $('notes').dispatchEvent(new window.Event('animationend'));
  assert.equal($('box').hasAttribute('data-drawer-open'), false);
});
