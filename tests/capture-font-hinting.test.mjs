import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CLEAN_FONT_FLAG, LayoutPage, assertCleanCaptureArgs } from './helpers/layout-guard-harness.mjs';

test('capture browsers refuse to start with font hinting on', () => {
  assert.throws(() => assertCleanCaptureArgs(['--headless=new']), /font-render-hinting=none/);
  assert.throws(() => assertCleanCaptureArgs(['--headless=new', '--font-render-hinting=full']), /font-render-hinting=none/);
  assert.throws(() => assertCleanCaptureArgs([CLEAN_FONT_FLAG, '--font-render-hinting=medium']), /font-render-hinting=none/);
  assert.deepEqual(assertCleanCaptureArgs(['--headless=new', CLEAN_FONT_FLAG]), ['--headless=new', CLEAN_FONT_FLAG]);
});

test('the layout harness launches its browser with font hinting off', () => {
  const source = readFileSync(new URL('./helpers/layout-guard-harness.mjs', import.meta.url), 'utf8');
  const launch = source.slice(source.indexOf('export async function launchLayoutBrowser'));
  assert.match(launch, /assertCleanCaptureArgs\(\[\s*'--headless=new',\s*CLEAN_FONT_FLAG,/);
});

test('a page whose browser has font hinting on refuses to be scaled', async () => {
  const sent = [];
  const cdp = { handlers: new Set(), send: async (method, params) => { sent.push([method, params]); return {}; } };
  const hinted = new LayoutPage(cdp, 's1', 't1');
  await assert.rejects(hinted.setViewport(420, 760, 2), /font hinting on/);
  await hinted.setViewport(420, 760);
  const clean = new LayoutPage(cdp, 's2', 't2', { cleanFonts: true });
  await clean.setViewport(420, 760, 2);
  assert.deepEqual(sent.map(([, params]) => params.deviceScaleFactor), [1, 2]);
});
