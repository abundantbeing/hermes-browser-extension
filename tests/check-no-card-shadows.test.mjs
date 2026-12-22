import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  applyAllowlist,
  boxShadowProblem,
  readAllowlist,
  runCardShadowCheck,
  validateAllowlist,
} from '../scripts/check-no-card-shadows.mjs';

function audit(files, allowlist = []) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'card-shadow-test-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(dir, 'extension', name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    return runCardShadowCheck({ rootDir: dir, allowlist });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const details = (files) => audit(files).findings.map((finding) => `${finding.selector}: ${finding.detail}`);

test('a hard offset shadow behind a card fails', () => {
  assert.deepEqual(details({ 'panel.css': '.card { box-shadow: 4px 4px 0 rgba(0, 0, 0, 0.32); }' }), ['.card: hard offset shadow']);
});

test('a soft shadow behind a menu fails, also next to an allowed inset line', () => {
  assert.deepEqual(details({ 'panel.css': '.menu { box-shadow: inset 0 1px 0 #fff, 0 18px 50px rgba(0,0,0,.4); }' }), ['.menu: soft offset shadow']);
  assert.deepEqual(details({ 'panel.css': '.menu { box-shadow: 0 0 24px #000; }' }), ['.menu: blurred shadow']);
});

test('a shadow hidden in a custom property fails where it is used', () => {
  assert.deepEqual(details({ 'tokens.css': ':root { --lift: 0 8px 24px rgba(0,0,0,.3); }', 'panel.css': '.sheet { box-shadow: var(--lift); }' }), ['.sheet: soft offset shadow']);
  assert.deepEqual(details({ 'panel.css': ':root { --depth: 6px; } .sheet { box-shadow: 0 var(--depth) 0 #000; }' }), ['.sheet: hard offset shadow']);
  assert.deepEqual(details({ 'panel.css': '.sheet { box-shadow: var(--missing, 0 2px 8px #000); }' }), ['.sheet: soft offset shadow']);
  assert.deepEqual(details({ 'panel.css': '.sheet { box-shadow: var(--set-somewhere-else); }' }), ['.sheet: cannot tell what this value draws']);
  assert.deepEqual(details({ 'panel.css': ':root { --lifted: drop-shadow(0 4px 6px #000); } .sheet { filter: var(--lifted); }' }), ['.sheet: drop-shadow: soft offset shadow']);
});

test('one theme that turns a harmless token into a shadow is enough to fail', () => {
  assert.deepEqual(details({ 'panel.css': ':root { --edge: 0 0 0 1px #000; } html[data-theme="x"] { --edge: 0 6px 18px #000; } .card { box-shadow: var(--edge); }' }), ['.card: soft offset shadow']);
});

test('drop-shadow filters, keyframes and media queries are read too', () => {
  assert.deepEqual(details({ 'panel.css': '.face { filter: brightness(1.1) drop-shadow(0 2px 4px rgba(0,0,0,.35)); }' }), ['.face: drop-shadow: soft offset shadow']);
  assert.deepEqual(details({ 'panel.css': '@keyframes pop { to { box-shadow: 2px 2px 0 #000; } }' }), ['@keyframes pop to: hard offset shadow']);
  assert.deepEqual(details({ 'panel.css': '@media (min-width: 700px) { .card { box-shadow: 0 1px 3px #000; } }' }), ['.card: soft offset shadow']);
});

test('styles inside scripts and HTML are read too', () => {
  assert.deepEqual(details({ 'overlay.mjs': "export const css = ['.bar{border:2px solid;box-shadow:4px 4px 0 var(--shadow);}'].join('');" }), ['.bar: hard offset shadow']);
  assert.deepEqual(details({ 'overlay.js': 'root.innerHTML = `<style>.badge { box-shadow: 0 8px 24px rgba(0,0,0,.18); color: ${ink}; }</style>`;' }).map((line) => line.split(': ').pop()), ['soft offset shadow']);
  assert.deepEqual(details({ 'overlay.js': "host.style.cssText = ['position:fixed', 'box-shadow:0 16px 40px #000'].join(';');" }), ['inline style: soft offset shadow']);
  assert.deepEqual(details({ 'overlay.js': "card.style.boxShadow = on ? '0 2px 8px #000' : 'none';" }), ['style.boxShadow: soft offset shadow']);
  assert.deepEqual(details({ 'overlay.js': "card.style.setProperty('box-shadow', '3px 3px 0 #000');" }), ['setProperty: hard offset shadow']);
  assert.deepEqual(details({ 'page.html': '<style>.card { box-shadow: 0 24px 80px #000; }</style><p style="box-shadow: 1px 1px 0 #000">x</p>' }), ['.card: soft offset shadow', '<p>: hard offset shadow']);
});

test('focus rings, inset lines and none pass', () => {
  const css = `
    :root { --ring: rgba(0, 0, 0, 0.3); --width: 3px; }
    .a { box-shadow: none; }
    .b { box-shadow: 0 0 0 2px var(--ring); }
    .c { box-shadow: 0 0 0 2px var(--paper), 0 0 0 3px var(--ring), inset 0 0 0 1px red; }
    .d { box-shadow: inset 3px 0 0 var(--ring); }
    .e { box-shadow: 0 0 0 var(--width) color-mix(in srgb, var(--ring) 40%, transparent) !important; }
    .f { filter: brightness(1.1) saturate(1.2); }
  `;
  assert.deepEqual(details({ 'panel.css': css }), []);
  assert.equal(boxShadowProblem('0 0 0 2px #000'), '');
});

test('an exception needs a reason, matches one selector and may not go stale', () => {
  const files = { 'panel.css': '.loader { box-shadow: 0 0 8px #0af; } .card { box-shadow: 0 0 8px #0af; }' };
  const allowlist = [{ file: 'extension/panel.css', selector: '.loader', reason: 'Loading animation: the dot glows.' }];
  assert.deepEqual(audit(files, allowlist).findings.map((finding) => finding.selector), ['.card']);
  assert.deepEqual(applyAllowlist([], allowlist).stale, allowlist);
  assert.deepEqual(validateAllowlist([{ file: 'a.css', selector: '.x', reason: 'ok' }]), ['entry 0: needs a reason']);
});

test('the extension draws no shadow behind any surface', () => {
  const { findings, stale, problems } = runCardShadowCheck();
  assert.deepEqual(findings, []);
  assert.deepEqual(stale, []);
  assert.deepEqual(problems, []);
  assert.ok(readAllowlist().length <= 10, 'the list of exceptions only shrinks');
});
