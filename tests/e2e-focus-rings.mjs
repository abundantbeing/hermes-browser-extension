#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { chromeStubSource, launchLayoutBrowser, serveDirectory, startMockGateway, wait } from './helpers/layout-guard-harness.mjs';
import { gatewayData, pageText, panelStorage, tabs } from './fixtures/layout-guard/mock-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = process.env.LAYOUT_GUARD_DIST ? path.resolve(process.env.LAYOUT_GUARD_DIST) : path.join(ROOT, 'dist');
const list = (name, fallback) => (process.env[name] || fallback).split(',').map((item) => item.trim()).filter(Boolean);
const LOOKS = list('FOCUS_LOOKS', 'new,classic');
const MODES = list('FOCUS_MODES', 'dark,light');
const SETTINGS = ['home', 'appearance', 'connections', 'agents', 'models', 'sessions', 'permissions', 'assist', 'voice', 'about'];
const SCENES = list('FOCUS_SCENES', ['drawer-mouse', 'drawer-script', 'drawer-keyboard', 'chat', 'plus', 'model', 'history', 'agent', ...SETTINGS.map((name) => `settings-${name}`)].join(','));

function scan(scope) {
  const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
  const TYPING = 'textarea, [contenteditable="true"], input:not([type]), input:is([type="text"], [type="search"], [type="url"], [type="email"], [type="password"], [type="number"])';
  const PROPS = ['outlineStyle', 'outlineWidth', 'outlineColor', 'boxShadow', 'backgroundColor', 'borderTopColor', 'borderBottomColor', 'color', 'textDecorationLine', 'opacity', 'filter'];
  const look = (el, pseudo) => {
    if (!el) return '';
    const style = window.getComputedStyle(el, pseudo);
    return PROPS.map((prop) => style[prop]).join('|');
  };
  const around = (el) => [el, el.parentElement, el.nextElementSibling, el.previousElementSibling, el.closest('label')]
    .flatMap((node) => [look(node), look(node, '::before'), look(node, '::after')]).join('#');
  const shown = (el) => {
    if (el.closest('[hidden], [inert], [aria-hidden="true"]') || el.disabled) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = window.getComputedStyle(el);
    return style.visibility === 'visible' && style.display !== 'none';
  };
  const still = document.createElement('style');
  still.textContent = '*, *::before, *::after { transition: none !important; }';
  document.head.append(still);
  const root = scope ? document.querySelector(scope) : document;
  const found = [];
  if (!root) return { missing: scope, found, checked: 0 };
  const items = [...root.querySelectorAll(FOCUSABLE)].filter(shown);
  let checked = 0;
  for (const el of items) {
    document.activeElement?.blur?.();
    const before = around(el);
    el.focus({ preventScroll: true, focusVisible: true });
    if (document.activeElement !== el || !el.matches(':focus-visible')) continue;
    checked += 1;
    const style = window.getComputedStyle(el);
    const after = around(el);
    const name = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}${el.dataset.attach ? `[data-attach=${el.dataset.attach}]` : ''}`;
    if (style.outlineStyle === 'auto') found.push(`${name}: the browser's own focus ring (outline auto)`);
    else if (before === after && !el.matches(TYPING)) found.push(`${name}: nothing changes when it takes keyboard focus`);
    el.blur();
  }
  still.remove();
  return { found, checked };
}

const key = async (page, name, code, keyCode, text) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, text });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
};

const openWithKeyboard = async (page, selector) => {
  await page.evaluate((sel) => document.querySelector(sel)?.focus({ focusVisible: true }), selector);
  await key(page, 'Enter', 'Enter', 13, '\r');
  await wait(500);
};

const SCENE = {
  chat: { scope: 'body', open: async () => {} },
  plus: { scope: '#attachMenu', open: (page) => openWithKeyboard(page, '#attachMenuButton') },
  model: { scope: '#modelMenu', open: (page) => openWithKeyboard(page, '#modelMenuButton') },
  history: { scope: '#historySheet', open: (page) => openWithKeyboard(page, '#historyButton') },
  agent: { scope: '#agentMenu', open: (page) => openWithKeyboard(page, '#agentMenuButton') },
};
for (const name of SETTINGS) {
  SCENE[`settings-${name}`] = {
    scope: '#settingsDialog',
    open: async (page) => {
      await page.click('#settingsButton');
      await wait(600);
      if (name !== 'home') await page.evaluate((category) => document.querySelector(`[data-settings-category="${category}"]`)?.click(), name);
      await wait(700);
    },
  };
}

function drawerFocus() {
  const menu = document.querySelector('#attachMenu');
  const active = document.activeElement;
  const style = window.getComputedStyle(active);
  const probe = document.createElement('i');
  probe.style.color = 'var(--hermes-accent)';
  menu.append(probe);
  const accent = window.getComputedStyle(probe).color;
  probe.remove();
  return {
    open: !menu.hidden,
    inMenu: menu.contains(active),
    first: [...menu.querySelectorAll('button, input')].find((item) => !item.disabled && item.getClientRects().length > 0) === active,
    ringed: [...menu.querySelectorAll('*')].some((item) => item.matches(':focus-visible')),
    outline: style.outlineStyle,
    outlineColor: style.outlineColor,
    accent,
    radius: style.borderTopLeftRadius,
  };
}

async function checkDrawer(page, look, mode, how, failures) {
  const where = `${look}/${mode}/plus drawer opened by ${how}`;
  if (how === 'mouse') await page.click('#attachMenuButton');
  else if (how === 'script') await page.evaluate(() => document.querySelector('#attachMenuButton').click());
  else await openWithKeyboard(page, '#attachMenuButton');
  await wait(500);
  const state = await page.evaluate(drawerFocus);
  if (!state.open) {
    failures.add(`${where}: the drawer did not open`);
    return;
  }
  if (how !== 'keyboard') {
    if (state.inMenu || state.ringed) failures.add(`${where}: a row took focus and shows a ring`);
    return;
  }
  if (!state.first) failures.add(`${where}: the first row did not take focus`);
  if (state.outline !== 'solid' || state.outlineColor !== state.accent) failures.add(`${where}: the first row's ring is ${state.outline} ${state.outlineColor}, not the theme's ${state.accent}`);
  if (look === 'classic' && state.radius !== '0px') failures.add(`${where}: the ring has round corners (${state.radius}) in Classic`);
}

async function main() {
  if (!existsSync(path.join(DIST, 'sidepanel.html'))) throw new Error('dist/ is missing: run npm run build first');
  const messages = JSON.parse(readFileSync(path.join(DIST, '_locales', 'en', 'messages.json'), 'utf8'));
  const server = await serveDirectory(DIST);
  const gateway = await startMockGateway(gatewayData());
  const browser = await launchLayoutBrowser();
  const failures = new Set();
  let checked = 0;
  try {
    for (const look of LOOKS) {
      for (const mode of MODES) {
        for (const scene of SCENES) {
          const storage = panelStorage(gateway.baseUrl, { look, locale: 'en' });
          storage.hermesBrowserSettings = { ...storage.hermesBrowserSettings, colorMode: mode };
          const initScript = chromeStubSource(messages, { local: storage, tabs, pageText, uiLanguage: 'en', look });
          const page = await browser.newPage({ width: 420, height: 860, scheme: mode, initScript });
          try {
            await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
            await page.goto(`${server.origin}/sidepanel.html?panel=global`);
            const ready = await page.waitFor(() => Boolean(document.querySelector('#attachMenuButton') && !document.querySelector('#composer.startup-blocked')), { timeout: 12000 });
            if (!ready) {
              failures.add(`${look}/${mode}/${scene}: the panel did not start`);
              continue;
            }
            await wait(500);
            await page.moveMouse(2, 2);
            if (scene.startsWith('drawer-')) {
              await checkDrawer(page, look, mode, scene.slice('drawer-'.length), failures);
              checked += 1;
              continue;
            }
            await SCENE[scene].open(page);
            const scope = await page.evaluate((scopes) => scopes.split(',').map((item) => item.trim()).find((sel) => {
              const el = document.querySelector(sel);
              return el && el.getBoundingClientRect().height > 0;
            }) || null, SCENE[scene].scope);
            if (!scope) {
              failures.add(`${look}/${mode}/${scene}: the view did not open`);
              continue;
            }
            const result = await page.evaluate(scan, scope);
            checked += result.checked;
            for (const problem of result.found) failures.add(`${look}/${mode}/${scene}: ${problem}`);
          } finally {
            await page.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
    gateway.close();
  }
  if (failures.size) {
    for (const failure of failures) process.stderr.write(`${failure}\n`);
    process.stderr.write(`\nfocus rings: ${failures.size} problem${failures.size === 1 ? '' : 's'} in ${checked} focused controls\n`);
    process.exit(1);
  }
  process.stdout.write(`focus rings OK: ${checked} focused controls\n`);
}

await main();
