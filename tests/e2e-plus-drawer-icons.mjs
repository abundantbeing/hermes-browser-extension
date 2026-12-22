#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { chromeStubSource, launchLayoutBrowser, serveDirectory, startMockGateway, wait } from './helpers/layout-guard-harness.mjs';
import { gatewayData, pageText, panelStorage, tabs } from './fixtures/layout-guard/mock-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = process.env.LAYOUT_GUARD_DIST ? path.resolve(process.env.LAYOUT_GUARD_DIST) : path.join(ROOT, 'dist');
const LATER_ROW_STYLE = '.attach-snap-option > svg.attach-menu-icon { color: var(--hermes-accent); }';

function read() {
  const menu = document.querySelector('#attachMenu');
  const later = document.createElement('button');
  later.type = 'button';
  later.className = 'attach-snap-option';
  later.dataset.probe = 'later-row';
  later.innerHTML = '<svg class="attach-menu-icon" viewBox="0 0 24 24" width="16" height="16"></svg><span>Later row</span>';
  menu.append(later);
  const style = document.createElement('style');
  style.textContent = globalThis.__laterRowStyle;
  document.head.append(style);
  const on = (row) => row.matches('[aria-pressed="true"], [aria-checked="true"], .is-active');
  const rows = [...menu.querySelectorAll('.attach-menu-icon')].map((icon) => icon.parentElement).filter((row) => {
    const rect = row.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && !row.closest('[hidden]') && !row.classList.contains('is-restricted');
  });
  const result = rows.map((row) => ({
    name: (row.dataset.probe || row.id || row.dataset.attach || row.className || '').trim(),
    icon: window.getComputedStyle(row.querySelector(':scope > .attach-menu-icon')).color,
    text: window.getComputedStyle(row).color,
    on: on(row),
  }));
  later.remove();
  style.remove();
  return { rows: result, accent: window.getComputedStyle(menu).getPropertyValue('--hermes-accent').trim() };
}

async function main() {
  if (!existsSync(path.join(DIST, 'sidepanel.html'))) throw new Error('dist/ is missing: run npm run build first');
  const messages = JSON.parse(readFileSync(path.join(DIST, '_locales', 'en', 'messages.json'), 'utf8'));
  const server = await serveDirectory(DIST);
  const gateway = await startMockGateway(gatewayData());
  const browser = await launchLayoutBrowser();
  const failures = [];
  let checked = 0;
  try {
    for (const look of ['new', 'classic']) {
      for (const mode of ['dark', 'light']) {
        const storage = panelStorage(gateway.baseUrl, { look, locale: 'en' });
        storage.hermesBrowserSettings = { ...storage.hermesBrowserSettings, colorMode: mode };
        const initScript = `globalThis.__laterRowStyle = ${JSON.stringify(LATER_ROW_STYLE)};\n${chromeStubSource(messages, { local: storage, tabs, pageText, uiLanguage: 'en', look })}`;
        const page = await browser.newPage({ width: 420, height: 860, scheme: mode, initScript });
        try {
          await page.goto(`${server.origin}/sidepanel.html?panel=global`);
          await page.waitFor(() => Boolean(document.querySelector('#attachMenuButton') && !document.querySelector('#composer.startup-blocked')), { timeout: 12000 });
          await wait(500);
          await page.click('#attachMenuButton');
          await page.waitFor(() => Boolean(document.querySelector('#attachMenu:not([hidden])')));
          await wait(400);
          const { rows } = await page.evaluate(read);
          if (rows.length < 5) failures.push(`${look}/${mode}: only ${rows.length} rows with icons showed`);
          if (!rows.some((row) => row.name === 'later-row')) failures.push(`${look}/${mode}: the added row did not show`);
          for (const row of rows) {
            checked += 1;
            if (!row.on && row.icon !== row.text) failures.push(`${look}/${mode}: the ${row.name} icon is ${row.icon}, not the row's ${row.text}`);
          }
          const off = new Set(rows.filter((row) => !row.on).map((row) => row.icon));
          if (off.size > 1) failures.push(`${look}/${mode}: row icons use ${off.size} colors: ${[...off].join(', ')}`);
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
    gateway.close();
  }
  if (failures.length) {
    for (const failure of failures) process.stderr.write(`${failure}\n`);
    process.exit(1);
  }
  process.stdout.write(`plus drawer icons OK: ${checked} row icons in 4 views\n`);
}

await main();
