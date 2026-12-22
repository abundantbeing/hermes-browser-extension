import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APPEARANCE_THEMES,
  INLINE_ASSIST_THEME_TOKENS,
  themePreviewForMode,
} from '../extension/lib/appearance-themes.mjs';
import { resolvePageCommentCardTheme } from '../extension/lib/page-annotation-content.mjs';

const panelCss = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const themesCss = readFileSync(new URL('../extension/sidepanel-themes.css', import.meta.url), 'utf8');

function themeBlocks(css) {
  const blocks = [];
  const pattern = /^html\[data-hermes-theme="([a-z-]+)"\]\[data-hermes-mode="(dark|light)"\] \{([\s\S]*?)\n\}/gm;
  let match;
  while ((match = pattern.exec(css))) blocks.push({ theme: match[1], mode: match[2], body: match[3] });
  return blocks;
}

function tokens(body) {
  return Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}

const hex = (value) => {
  const clean = value.replace('#', '');
  return [0, 2, 4].map((index) => parseInt(clean.slice(index, index + 2), 16));
};
const triplet = (value) => value.split(',').map((part) => Number(part.trim()));
const channel = (value) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (top, alpha, under) => top.map((value, index) => Math.round(value * alpha + under[index] * (1 - alpha)));

const nousDark = tokens(themeBlocks(panelCss).find((block) => block.theme === 'nous' && block.mode === 'dark').body);

test('Nous dark is a deep cobalt navy with cobalt accents', () => {
  assert.equal(nousDark['--hermes-app-bg'], '#020418');
  assert.equal(nousDark['--hermes-paper'], '#0a0f2e');
  assert.equal(nousDark['--hermes-input-bg'], '#060a26');
  assert.equal(nousDark['--hermes-menu-bg'], '#080c2a');
  assert.equal(nousDark['--hermes-fg'], '#eef1ff');
  assert.equal(nousDark['--hermes-ink'], '#e2e8ff');
  assert.equal(nousDark['--hermes-accent'], '#4fa4fb');
  assert.equal(nousDark['--hermes-blue'], '#0e42fb');
  assert.equal(nousDark['--hermes-primary-bg'], '#0e42fb');
  assert.equal(nousDark['--hermes-user-bg'], '#0e42fb');
  assert.equal(nousDark['--hermes-bg-rgb'], '2, 4, 24');
  assert.equal(nousDark['--hermes-paper-rgb'], '10, 15, 46');
  assert.equal(nousDark['--hermes-fg-rgb'], '238, 241, 255');
  assert.equal(nousDark['--hermes-ink-rgb'], '226, 232, 255');
  assert.equal(nousDark['--hermes-accent-rgb'], '79, 164, 251');
  assert.equal(nousDark['--hermes-dither-ink-rgb'], '9, 36, 150');
  assert.equal(nousDark['--hermes-dither-accent-rgb'], '79, 164, 251');
  for (const [name, value] of [['--hermes-fg', '--hermes-fg-rgb'], ['--hermes-ink', '--hermes-ink-rgb'], ['--hermes-accent', '--hermes-accent-rgb'], ['--hermes-paper', '--hermes-paper-rgb'], ['--hermes-app-bg', '--hermes-bg-rgb']]) {
    assert.deepEqual(hex(nousDark[name]), triplet(nousDark[value]), `${name} and ${value} describe the same colour`);
  }
});

test('Nous dark text, controls and focus rings meet WCAG AA on every Nous dark surface', () => {
  const surfaces = ['--hermes-app-bg', '--hermes-paper', '--hermes-input-bg', '--hermes-menu-bg'].map((name) => hex(nousDark[name]));
  const fg = hex(nousDark['--hermes-fg']);
  const ink = triplet(nousDark['--hermes-ink-rgb']);
  const accent = hex(nousDark['--hermes-accent']);
  for (const surface of surfaces) {
    assert.ok(contrast(fg, surface) >= 7, `body text on ${surface}`);
    assert.ok(contrast(over(triplet(nousDark['--hermes-fg-rgb']), 0.6, surface), surface) >= 4.5, `muted text at 60% on ${surface}`);
    assert.ok(contrast(over(ink, 0.68, surface), surface) >= 4.5, `--hermes-muted on ${surface}`);
    assert.ok(contrast(over(ink, 0.48, surface), surface) >= 3.9, `the faintest ink label on ${surface} stays above the old navy`);
    assert.ok(contrast(accent, surface) >= 4.5, `accent text and focus rings on ${surface}`);
    assert.ok(contrast(ink, over(ink, 0.08, surface)) >= 7, `inline code on ${surface}`);
  }
  assert.ok(contrast(hex(nousDark['--hermes-primary-fg']), hex(nousDark['--hermes-primary-bg'])) >= 4.5, 'primary buttons');
  const bubble = over(hex(nousDark['--hermes-user-bg']), 0.32, hex(nousDark['--hermes-app-bg']));
  assert.ok(contrast(hex(nousDark['--hermes-user-fg']), bubble) >= 7, 'user bubble over the art');
});

test('Nous dark tints the background art cobalt, except an uploaded picture', () => {
  assert.match(themesCss, /html\[data-hermes-theme="nous"\]\[data-hermes-mode="dark"\]:not\(\[data-backdrop-source="upload"\]\) \.shell::before \{[^}]*background: color-mix\(in srgb, #4fa4fb 62%, #2773fb\);/);
  assert.doesNotMatch(themesCss, /html\[data-hermes-theme="nous"\]\[data-hermes-mode="dark"\] \.shell::before/);
});

test('Nous light and every other theme keep their palettes and draw the dither from their own ink', () => {
  const nousLight = tokens(themeBlocks(panelCss).find((block) => block.theme === 'nous' && block.mode === 'light').body);
  assert.equal(nousLight['--hermes-app-bg'], '#ffffff');
  assert.equal(nousLight['--hermes-paper'], '#ffffff');
  assert.equal(nousLight['--hermes-ink'], '#0000f2');
  assert.equal(nousLight['--hermes-primary-bg'], '#0000f2');
  assert.equal(nousLight['--hermes-user-bg'], '#0000f2');
  assert.equal(nousLight['--hermes-menu-bg'], '#f6f8ff');
  const papers = {
    'midnight:dark': '#121029', 'ember:dark': '#2a0b02', 'mono:dark': '#171717', 'cyberpunk:dark': '#001b08', 'slate:dark': '#0f1a22',
    'senter-space:dark': '#10221f', 'aurora:dark': '#24111d', 'solstice:dark': '#28231b', 'everforest:dark': '#2d353b', 'classic:dark': '#232335', 'anti-nous:dark': '#101b30',
    'midnight:light': '#ffffff', 'ember:light': '#fffaf6', 'mono:light': '#ffffff', 'cyberpunk:light': '#fbfffc',
  };
  const blocks = [...themeBlocks(panelCss), ...themeBlocks(themesCss)].filter((block) => !(block.theme === 'nous' && block.mode === 'dark'));
  for (const block of blocks) {
    assert.doesNotMatch(block.body, /--hermes-dither-/, `${block.theme} ${block.mode} keeps the ink dither`);
    const paper = tokens(block.body)['--hermes-paper'];
    const expected = papers[`${block.theme}:${block.mode}`];
    if (paper && expected) assert.equal(paper, expected, `${block.theme} ${block.mode} paper`);
  }
  const nous = APPEARANCE_THEMES.find((theme) => theme.value === 'nous');
  assert.deepEqual(themePreviewForMode(nous, 'light'), { bg: '#ffffff', panel: '#eef0ff', text: '#0000f2', muted: '#7a7af7', accent: '#0000f2' });
  assert.deepEqual(themePreviewForMode(APPEARANCE_THEMES.find((theme) => theme.value === 'midnight'), 'dark'), { bg: '#07061a', panel: '#0d0b25', text: '#d9d2ff', muted: '#8e88bd', accent: '#1d1850' });
  assert.deepEqual({ ...INLINE_ASSIST_THEME_TOKENS.nous.light }, { surface: '#0505e8', panel: '#ffffff', ink: '#0505e8', fg: '#f8faff', accent: '#dbe6ff', primary: '#0505e8' });
});

test('the Nous dark theme card, Assist and the page comment card follow the cobalt palette', () => {
  const nous = APPEARANCE_THEMES.find((theme) => theme.value === 'nous');
  assert.deepEqual(themePreviewForMode(nous, 'dark'), { bg: '#020418', panel: '#0a0f2e', text: '#eef1ff', muted: '#aab4e4', accent: '#2773fb' });
  const assist = INLINE_ASSIST_THEME_TOKENS.nous.dark;
  assert.equal(assist.surface, '#020418');
  assert.equal(assist.panel, '#0a0f2e');
  assert.equal(assist.ink, '#e2e8ff');
  assert.ok(contrast(hex(assist.ink), hex(assist.panel)) >= 7, 'Assist text on its panel');
  const card = resolvePageCommentCardTheme({ appearanceTheme: 'nous', colorMode: 'dark' });
  assert.equal(card.bg, '#0a0f2e');
  assert.equal(card.field, '#060a26');
  assert.equal(card.primary, '#0e42fb');
  assert.ok(contrast(hex(card.fg), hex(card.bg)) >= 7);
  assert.ok(contrast(hex(card.primaryFg), hex(card.primary)) >= 4.5);
  assert.deepEqual(resolvePageCommentCardTheme({}), card, 'the default card is Nous dark');
  assert.equal(resolvePageCommentCardTheme({ appearanceTheme: 'midnight', colorMode: 'dark' }).bg, '#0a3572', 'other dark themes keep their card');
  assert.equal(resolvePageCommentCardTheme({ appearanceTheme: 'nous', colorMode: 'light' }).bg, '#fbfcff');
});
