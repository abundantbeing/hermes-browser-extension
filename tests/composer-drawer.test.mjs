import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createComposerDrawer, drawerOffsets, drawerSpace } from '../extension/lib/composer-drawer.mjs';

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
