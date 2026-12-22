#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { chromeStubSource, launchLayoutBrowser, serveDirectory, startMockGateway, wait } from './helpers/layout-guard-harness.mjs';
import { gatewayData, pageText, panelStorage, tabs } from './fixtures/layout-guard/mock-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = process.env.LAYOUT_GUARD_DIST ? path.resolve(process.env.LAYOUT_GUARD_DIST) : path.join(ROOT, 'dist');
const list = (name, fallback) => (process.env[name] || fallback).split(',').map((item) => item.trim()).filter(Boolean);
const LOOKS = list('JUMP_LOOKS', 'new,classic');
const WIDTHS = list('JUMP_WIDTHS', '320,420,700').map(Number);
const LOCALES = list('JUMP_LOCALES', 'en,ar');
const TOLERANCE = 0.5;

function measure() {
  const button = document.querySelector('#jumpToLatestButton');
  const composer = document.querySelector('#composer');
  button.hidden = false;
  button.style.animation = 'none';
  const jump = button.getBoundingClientRect();
  const box = composer.getBoundingClientRect();
  return {
    rtl: window.getComputedStyle(composer).direction === 'rtl',
    jump: { left: jump.left, right: jump.right, bottom: jump.bottom, width: jump.width },
    box: { left: box.left, right: box.right, top: box.top },
  };
}

async function main() {
  if (!existsSync(path.join(DIST, 'sidepanel.html'))) throw new Error('dist/ is missing: run npm run build first');
  const server = await serveDirectory(DIST);
  const gateway = await startMockGateway(gatewayData());
  const browser = await launchLayoutBrowser();
  const failures = [];
  let checked = 0;
  try {
    for (const locale of LOCALES) {
      const messages = JSON.parse(readFileSync(path.join(DIST, '_locales', locale, 'messages.json'), 'utf8'));
      for (const look of LOOKS) {
        for (const width of WIDTHS) {
          const storage = panelStorage(gateway.baseUrl, { look, locale });
          const initScript = chromeStubSource(messages, { local: storage, tabs, pageText, uiLanguage: locale, look });
          const page = await browser.newPage({ width, height: 760, scheme: 'dark', initScript });
          const where = `${look}/${locale}/${width}px`;
          try {
            await page.goto(`${server.origin}/sidepanel.html?panel=global`);
            const ready = await page.waitFor(() => Boolean(document.querySelector('#jumpToLatestButton') && !document.querySelector('#composer.startup-blocked')), { timeout: 12000 });
            if (!ready) {
              failures.push(`${where}: the panel did not start`);
              continue;
            }
            await wait(400);
            const { rtl, jump, box } = await page.evaluate(measure);
            checked += 1;
            if (!jump.width) {
              failures.push(`${where}: Jump to latest did not show`);
              continue;
            }
            const [jumpEdge, boxEdge, side] = rtl ? [jump.left, box.left, 'left'] : [jump.right, box.right, 'right'];
            if (Math.abs(jumpEdge - boxEdge) > TOLERANCE) failures.push(`${where}: Jump to latest's ${side} edge is at ${jumpEdge.toFixed(2)}px, the chat box's at ${boxEdge.toFixed(2)}px (${(jumpEdge - boxEdge).toFixed(2)}px off)`);
            if (jump.bottom > box.top) failures.push(`${where}: Jump to latest overlaps the top of the chat box`);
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
  if (failures.length) {
    for (const failure of failures) process.stderr.write(`${failure}\n`);
    process.stderr.write(`\njump to latest edge: ${failures.length} problem${failures.length === 1 ? '' : 's'} in ${checked} views\n`);
    process.exit(1);
  }
  process.stdout.write(`jump to latest edge OK: ${checked} views\n`);
}

await main();
