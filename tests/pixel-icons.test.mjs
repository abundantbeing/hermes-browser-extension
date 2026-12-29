import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { CODE_COPIED_ICON, CODE_COPY_ICON } from '../extension/lib/markdown-code-copy.mjs';
import { SUBAGENT_STEER_ICON } from '../extension/lib/subagent-stack.mjs';
import { ONBOARDING_ICONS } from '../extension/lib/onboarding-flow.mjs';
import { HISTORY_SHEET_ICONS } from '../extension/lib/history-sheet.mjs';
import { CHAT_CONTEXT_ICONS } from '../extension/lib/chat-context-header.mjs';
import { PIXEL_UI_ICONS } from '../extension/lib/pixel-icon-button.mjs';
import { DRAWN_FILE_ACTION_GLYPHS, FILE_ACTION_GLYPHS, fileActionIconMarkup } from '../extension/lib/file-action-icons.mjs';

// UI icons come from pixelarticons 2.4.2, the set hermes-agent.nousresearch.com
// uses. The vendored SVGs are the source of truth for every inlined copy.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PIXEL_DIR = 'extension/assets/icons/pixel';
const innerOf = (svg) => svg.trim().replace(/^<svg[^>]*>|<\/svg>$/g, '').replace(/>\s+</g, '><').trim();
const svgsIn = (source) => source.match(/<svg\b[\s\S]*?<\/svg>/g) || [];

const svgFilesIn = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url))
  .filter((name) => name.endsWith('.svg'))
  .map((name) => [innerOf(read(`${dir}/${name}`)), name.replace(/\.svg$/, '')]);
const vendored = new Map([...svgFilesIn(PIXEL_DIR), ...svgFilesIn(`${PIXEL_DIR}/drawn`)]);

// Wordmarks (role="img") are brand art, not UI icons.
const PAGES = ['extension/sidepanel.html', 'extension/voice-dictation.html'];
const pageIcons = PAGES
  .flatMap((path) => svgsIn(read(path)).filter((svg) => !/^<svg[^>]*\brole="img"/.test(svg)).map((svg) => [path, svg]));
const scriptIcons = [
  ...[...read('extension/sidepanel.js').matchAll(/innerHTML = '(<svg[^']*<\/svg>)'/g)].map((match) => ['extension/sidepanel.js', match[1]]),
  ['AGENT_MENU_MORE_ICON', read('extension/sidepanel.js').match(/const AGENT_MENU_MORE_ICON = '(<svg[^']*<\/svg>)'/)[1]],
  ['SUBAGENT_STEER_ICON', SUBAGENT_STEER_ICON],
  ['CODE_COPY_ICON', CODE_COPY_ICON],
  ['CODE_COPIED_ICON', CODE_COPIED_ICON],
];
const onboardingIcons = Object.entries(ONBOARDING_ICONS).map(([name, svg]) => [`ONBOARDING_ICONS.${name}`, svg]);
const moduleIcons = [
  ...Object.entries(HISTORY_SHEET_ICONS).map(([name, svg]) => [`HISTORY_SHEET_ICONS.${name}`, svg]),
  ...Object.entries(CHAT_CONTEXT_ICONS).map(([name, svg]) => [`CHAT_CONTEXT_ICONS.${name}`, svg]),
  ...Object.entries(PIXEL_UI_ICONS).map(([name, svg]) => [`PIXEL_UI_ICONS.${name}`, svg]),
  ...Object.keys(FILE_ACTION_GLYPHS).map((action) => [`FILE_ACTION_GLYPHS.${action}`, fileActionIconMarkup(action)]),
];
const allIcons = [...pageIcons, ...scriptIcons, ...onboardingIcons, ...moduleIcons];

test('pixelarticons ship vendored with their MIT license', () => {
  const license = read(`${PIXEL_DIR}/pixelarticons-2.4.2.LICENSE`);
  assert.match(license, /MIT License/);
  assert.match(license, /Gerrit Halfmann/);
  assert.ok(vendored.size > 0, 'vendored icon set must not be empty');
});

test('every UI icon is an unmodified 16px fill-based pixelarticons glyph named by data-icon', () => {
  assert.ok(pageIcons.length >= 50, `expected the panel, web and voice icons, found ${pageIcons.length}`);
  assert.equal(scriptIcons.length, 5, 'group settings, agent menu more, steer, copy and copied icons');
  for (const [where, svg] of allIcons) {
    const head = svg.match(/^<svg[^>]*>/)[0];
    for (const attribute of ['viewBox="0 0 24 24"', 'width="16"', 'height="16"', 'fill="currentColor"', 'aria-hidden="true"']) {
      assert.ok(head.includes(attribute), `${where}: ${head} is missing ${attribute}`);
    }
    assert.doesNotMatch(svg, /stroke/, `${where}: pixel icons are filled, never stroked`);
    assert.ok(vendored.has(innerOf(svg)), `${where}: ${head} must match a vendored pixelarticons SVG`);
    assert.equal(head.match(/\bdata-icon="([^"]+)"/)?.[1], vendored.get(innerOf(svg)), `${where}: data-icon must name the vendored glyph`);
  }
});

test('icons drawn for this panel sit on the same 24 by 24 grid in whole 2px cells, with names of their own', () => {
  const drawn = svgFilesIn(`${PIXEL_DIR}/drawn`).filter(([, name]) => !DRAWN_FILE_ACTION_GLYPHS.includes(name));
  assert.ok(drawn.length >= 2);
  const shipped = new Set(svgFilesIn(PIXEL_DIR).map(([, name]) => name));
  for (const [inner, name] of drawn) {
    assert.ok(!shipped.has(name), `${name} does not shadow a pixelarticons glyph`);
    const path = inner.match(/<path d="([^"]+)"\/>/)?.[1] || '';
    assert.ok(path, `${name} is one filled path`);
    for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v2h-\3z/g)) {
      for (const value of [x, y, w]) assert.equal(Number(value) % 2, 0, `${name} keeps to whole cells`);
      assert.ok(Number(x) + Number(w) <= 24 && Number(y) + 2 <= 24, `${name} stays inside the grid`);
    }
    assert.equal(path.replace(/M\d+ \d+h(\d+)v2h-\1z/g, ''), '', `${name} is drawn only from whole cell runs`);
  }
});

test('pixel icons snap to device pixels on every surface that shows them', () => {
  const css = read('extension/lib/pixel-icons.css');
  assert.match(css, /svg\[data-icon\]\s*\{\s*shape-rendering:\s*crispEdges;\s*\}/);
  for (const page of PAGES) assert.match(read(page), /<link rel="stylesheet" href="lib\/pixel-icons\.css" \/>/, `${page} must load the pixel icon styles`);
  const glyphs = new Set(vendored.values());
  for (const [, name] of css.matchAll(/data-icon="([^"]+)"/g)) assert.ok(glyphs.has(name), `pixel-icons.css tunes unknown glyph ${name}`);
});

test('every vendored pixel icon is in use', () => {
  const used = new Set(allIcons.map(([, svg]) => vendored.get(innerOf(svg))));
  for (const name of vendored.values()) assert.ok(used.has(name), `${name}.svg is vendored but unused`);
});

test('first-run setup draws only unmodified vendored pixelarticons glyphs', () => {
  const icons = Object.entries(ONBOARDING_ICONS);
  assert.ok(icons.length >= 5);
  for (const [name, svg] of icons) {
    const head = svg.match(/^<svg[^>]*>/)[0];
    for (const attribute of ['viewBox="0 0 24 24"', 'width="16"', 'height="16"', 'fill="currentColor"', 'aria-hidden="true"']) {
      assert.ok(head.includes(attribute), `${name}: ${head} is missing ${attribute}`);
    }
    assert.ok(vendored.has(innerOf(svg)), `${name} must match a vendored pixelarticons SVG`);
    assert.equal(head.match(/\bdata-icon="([^"]+)"/)?.[1], vendored.get(innerOf(svg)), `${name}: data-icon must name the vendored glyph`);
  }
});
