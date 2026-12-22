#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { chromeStubSource, launchLayoutBrowser, serveDirectory, startMockGateway, wait } from './helpers/layout-guard-harness.mjs';
import { gatewayData, pageText, panelStorage, tabs } from './fixtures/layout-guard/mock-data.mjs';
import { APPEARANCE_THEMES } from '../extension/lib/appearance-themes.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = process.env.LAYOUT_GUARD_DIST ? path.resolve(process.env.LAYOUT_GUARD_DIST) : path.join(ROOT, 'dist');
const list = (name, fallback) => (process.env[name] || fallback).split(',').map((item) => item.trim()).filter(Boolean);
const THEMES = list('CONTRAST_THEMES', APPEARANCE_THEMES.map((theme) => theme.value).join(','));
const MODES = list('CONTRAST_MODES', 'light,dark');
const LOOKS = list('CONTRAST_LOOKS', 'new,classic');
const MINIMUM = 3;
const THICK_MINIMUM = 4.5;

function measure() {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const paintOn = (base, colors) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 1, 1);
    for (const color of colors) {
      ctx.fillStyle = base;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    }
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const paint = (...colors) => paintOn('#ffffff', colors);
  const opaque = (color) => paintOn('#000000', [color]).join() === paintOn('#ffffff', [color]).join();
  const layers = (el) => {
    const stack = [];
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const bg = window.getComputedStyle(node).backgroundColor;
      stack.unshift(bg);
      if (opaque(bg)) break;
    }
    return stack;
  };
  const luminance = ([r, g, b]) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const composer = document.querySelector('#composer, .composer');
  const outside = layers(composer.parentElement);
  const inside = layers(composer);
  const against = (color) => Math.min(ratio(paint(...outside, color), paint(...outside)), ratio(paint(...inside, color), paint(...inside)));
  const style = window.getComputedStyle(composer);
  const toggle = composer.querySelector(':scope > .status-stack-toggle');
  const handleShown = Boolean(toggle && toggle.getBoundingClientRect().width && window.getComputedStyle(toggle).display !== 'none');
  const outlineWidth = parseFloat(style.outlineWidth) || 0;
  const outlineOn = style.outlineStyle !== 'none' && outlineWidth > 0 && !/transparent|rgba\(.*,\s*0\)$/.test(style.outlineColor);
  const borderWidth = parseFloat(style.borderTopWidth) || 0;
  const edge = outlineOn && outlineWidth >= borderWidth ? style.outlineColor : style.borderTopColor;
  const before = handleShown ? window.getComputedStyle(toggle, '::before') : null;
  return {
    border: against(edge),
    handle: handleShown ? against(window.getComputedStyle(toggle).color) : null,
    band: borderWidth + (outlineOn ? outlineWidth : 0),
    rim: Number(window.getComputedStyle(composer, '::before').opacity) || 0,
    handleHeight: before ? parseFloat(before.height) || 0 : 0,
  };
}

async function main() {
  if (!existsSync(path.join(DIST, 'sidepanel.html'))) throw new Error('dist/ is missing: run npm run build first');
  const messages = JSON.parse(readFileSync(path.join(DIST, '_locales', 'en', 'messages.json'), 'utf8'));
  const server = await serveDirectory(DIST);
  const gateway = await startMockGateway(gatewayData());
  const browser = await launchLayoutBrowser();
  const failures = [];
  const rows = [];
  try {
    for (const look of LOOKS) {
      for (const mode of MODES) {
        for (const theme of THEMES) {
          const storage = panelStorage(gateway.baseUrl, { look, locale: 'en' });
          storage.hermesBrowserSettings = { ...storage.hermesBrowserSettings, appearanceTheme: theme, colorMode: mode };
          const initScript = chromeStubSource(messages, { local: storage, tabs, pageText, uiLanguage: 'en', look });
          const page = await browser.newPage({ width: 420, height: 760, scheme: mode, initScript });
          try {
            await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
            await page.goto(`${server.origin}/sidepanel.html?panel=global`);
            const ready = await page.waitFor(() => Boolean(document.querySelector('#promptInput') && !document.querySelector('#composer.startup-blocked')), { timeout: 12000 });
            if (!ready) {
              failures.push(`${look}/${mode}/${theme}: the panel did not start`);
              continue;
            }
            await wait(500);
            await page.evaluate(() => document.activeElement?.blur?.());
            await page.moveMouse(2, 2);
            await wait(250);
            const rest = await page.evaluate(measure);
            await page.evaluate(() => {
              const input = document.querySelector('#promptInput');
              input.focus();
              input.value = 'Draft the launch note';
              input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            await wait(350);
            const focus = await page.evaluate(measure);
            rows.push({ look, mode, theme, rest, focus });
            const where = `${look}/${mode}/${theme}`;
            const weaker = (focused, resting) => {
              if (focused + 0.01 >= resting) return false;
              if (mode === 'light') return true;
              return !(focus.band >= rest.band * 2 && focused >= THICK_MINIMUM);
            };
            if (look === 'new') {
              if (focus.border + 0.01 < rest.border) failures.push(`${where}: the chat box border gets paler while typing (${rest.border.toFixed(2)}:1 -> ${focus.border.toFixed(2)}:1)`);
              if (focus.rim <= rest.rim) failures.push(`${where}: no focus rim shows while typing`);
              continue;
            }
            if (focus.border < MINIMUM) failures.push(`${where}: focused chat box border is ${focus.border.toFixed(2)}:1, below ${MINIMUM}:1`);
            if (weaker(focus.border, rest.border)) failures.push(`${where}: focused border ${focus.border.toFixed(2)}:1 reads weaker than at rest ${rest.border.toFixed(2)}:1`);
            if (focus.handle !== null) {
              if (focus.handle < MINIMUM) failures.push(`${where}: handle while typing is ${focus.handle.toFixed(2)}:1, below ${MINIMUM}:1`);
              if (rest.handle !== null && weaker(focus.handle, rest.handle)) failures.push(`${where}: handle while typing ${focus.handle.toFixed(2)}:1 reads weaker than at rest ${rest.handle.toFixed(2)}:1`);
              if (focus.handleHeight <= focus.band) failures.push(`${where}: handle ${focus.handleHeight}px is not taller than the ${focus.band}px focused border, so it disappears in it`);
            }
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
  if (process.env.CONTRAST_VERBOSE === '1') {
    for (const row of rows) {
      const handle = row.rest.handle === null ? '' : ` handle ${row.rest.handle.toFixed(2)} -> ${row.focus.handle.toFixed(2)} (${row.focus.handleHeight}px over ${row.focus.band}px)`;
      process.stdout.write(`${row.look.padEnd(7)} ${row.mode.padEnd(5)} ${row.theme.padEnd(13)} border ${row.rest.border.toFixed(2)} -> ${row.focus.border.toFixed(2)}${handle}\n`);
    }
  }
  if (failures.length) {
    for (const failure of failures) process.stderr.write(`${failure}\n`);
    process.stderr.write(`\nfocus contrast: ${failures.length} problem${failures.length === 1 ? '' : 's'} in ${rows.length} views\n`);
    process.exit(1);
  }
  process.stdout.write(`focus contrast OK: ${rows.length} views\n`);
}

await main();
