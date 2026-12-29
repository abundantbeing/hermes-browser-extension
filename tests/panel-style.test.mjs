import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  NEW_LOOK_INTRO_STORAGE_KEY,
  PANEL_STYLE_STORAGE_KEY,
  applyPanelStyle,
  normalizePanelStyle,
  readPanelStyleHint,
  readPanelStylePreferences,
  savePanelStyle,
  shouldShowNewLookIntro,
  writePanelStyleHint,
} from '../extension/lib/panel-style.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const look = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');

function memoryArea(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
}

test('the panel style is the new look unless Classic was chosen', () => {
  assert.equal(normalizePanelStyle('classic'), 'classic');
  for (const value of ['new', undefined, null, '', 'CLASSIC', 'retro', 7]) assert.equal(normalizePanelStyle(value), 'new');
});

test('the style hint survives a reload and a broken storage falls back to the new look', () => {
  const store = new Map();
  const local = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.equal(readPanelStyleHint(local), 'new');
  assert.equal(writePanelStyleHint('classic', local), true);
  assert.equal(readPanelStyleHint(local), 'classic');
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readPanelStyleHint(broken), 'new');
  assert.equal(writePanelStyleHint('classic', broken), false);
});

test('applying a style marks the document root', () => {
  const root = { dataset: {} };
  assert.equal(applyPanelStyle(root, 'classic'), 'classic');
  assert.equal(root.dataset.panelStyle, 'classic');
  assert.equal(applyPanelStyle(root, 'anything'), 'new');
  assert.equal(root.dataset.panelStyle, 'new');
});

test('the intro shows once, only on the new look, and never during first-run onboarding', () => {
  assert.equal(shouldShowNewLookIntro({ seen: false, style: 'new' }), true);
  assert.equal(shouldShowNewLookIntro({ seen: true, style: 'new' }), false);
  assert.equal(shouldShowNewLookIntro({ seen: false, style: 'classic' }), false);
  assert.equal(shouldShowNewLookIntro({ seen: false, style: 'new', onboarding: true }), false);
});

test('saving a style also records that the intro was answered', async () => {
  const area = memoryArea();
  assert.deepEqual(await readPanelStylePreferences(area), { style: 'new', introSeen: false, existingUser: false, loaded: true });
  await savePanelStyle(area, 'classic');
  assert.deepEqual(area.data, { [PANEL_STYLE_STORAGE_KEY]: 'classic', [NEW_LOOK_INTRO_STORAGE_KEY]: true });
  assert.deepEqual(await readPanelStylePreferences(area), { style: 'classic', introSeen: true, existingUser: false, loaded: true });
  assert.deepEqual(await readPanelStylePreferences({ get() { throw new Error('gone'); } }), { style: 'new', introSeen: false, existingUser: false, loaded: false });
});

test('the page starts in the new look and Settings offers both styles', () => {
  assert.match(html, /<html lang="en" data-panel-style="new">/);
  const grid = html.slice(html.indexOf('id="panelStyleGrid"'), html.indexOf('</div>', html.indexOf('id="panelStyleGrid"')));
  assert.deepEqual([...grid.matchAll(/data-panel-style-choice="([^"]+)"/g)].map((match) => match[1]), ['new', 'classic']);
  assert.match(html, /id="newLookIntro"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /id="newLookKeepButton"/);
  assert.match(html, /id="newLookClassicButton"/);
});

test('every new look rule is scoped to the new look, so Classic is untouched', () => {
  const selectors = look
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    .replace(/@property[^{]+\{[^{}]*\}/g, '')
    .replace(/@media[^{]+\{/g, '')
    .match(/[^{}]+(?=\{)/g)
    .map((selector) => selector.trim())
    .filter(Boolean);
  assert.ok(selectors.length > 20);
  for (const group of selectors) {
    for (const selector of group.split(/,(?![^(]*\))/).map((part) => part.trim())) {
      assert.match(selector, /^html(\[dir="rtl"\])?\[data-panel-style="new"\]/, selector);
    }
  }
});

test('the new look draws no drop shadow on menus and keeps a still rim for reduced motion', () => {
  assert.match(look, /:is\(\.attach-menu, \.model-menu, \.quick-more-menu[^)]*\) \{\s*border-radius: var\(--look-radius\);\s*box-shadow: none;/);
  assert.match(look, /@media \(prefers-reduced-motion: reduce\) \{\s*html\[data-panel-style="new"\] body\.turn-running \.composer::before \{ animation: none; \}/);
});
