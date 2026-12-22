import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { APPEARANCE_THEMES, themePreviewForMode } from '../extension/lib/appearance-themes.mjs';
import { handleRadioCardKeydown } from '../extension/lib/presentation-previews.mjs';
import { replaceRadioGroupHtml, themeSwatchHtml } from '../extension/lib/theme-swatches.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('extension/sidepanel.css');
const js = read('extension/sidepanel.js');

function functionBody(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start));
}

function settingsGrid(window, state) {
  const grid = window.document.getElementById('themeGrid');
  const render = () => replaceRadioGroupHtml(grid, APPEARANCE_THEMES.map((theme) => themeSwatchHtml(theme, { selected: theme.value === state.theme, mode: state.mode })).join(''));
  grid.addEventListener('keydown', (event) => handleRadioCardKeydown(event, grid));
  grid.addEventListener('click', (event) => {
    const card = event.target.closest('[data-theme]');
    if (!card) return;
    state.theme = card.dataset.theme;
    queueMicrotask(render);
  });
  render();
  return grid;
}

test('Settings lists the themes as small swatches across the width, like setup does', () => {
  assert.match(css, /\.theme-grid \{\s*display: grid;\s*grid-template-columns: repeat\(auto-fill, minmax\(78px, 1fr\)\);\s*gap: 6px;/);
  assert.match(css, /\.theme-card \{[^}]*padding: 5px;/);
  assert.doesNotMatch(css, /\.theme-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  const render = functionBody('renderAppearanceControls');
  assert.match(render, /themeSwatchHtml\(theme, \{/);
  assert.match(render, /replaceRadioGroupHtml\(els\.themeGrid, sanitizeHtml\(/);
  assert.match(js, /els\.themeGrid\?\.addEventListener\('keydown', \(event\) => handleRadioCardKeydown\(event, els\.themeGrid\)\);/);
  assert.match(functionBody('renderCustomThemeCards'), /class="custom-theme-card-select" type="button" data-theme="\$\{escapeHtml\(record\.id\)\}" data-radio-key="\$\{escapeHtml\(`theme:\$\{record\.id\}`\)\}" role="radio" aria-checked="\$\{selected\}" tabindex="\$\{selected \? 0 : -1\}"/);
  assert.match(read('extension/lib/onboarding-flow.mjs'), /themeSwatchHtml\(theme, \{ selected, mode, attribute: 'data-onboarding-theme' \}\)/);
});

test('each swatch carries the theme preview colours for the current mode and one tab stop for the group', () => {
  const { window } = new JSDOM('<div id="themeGrid" role="radiogroup"></div>');
  for (const mode of ['dark', 'light']) {
    const grid = settingsGrid(window, { theme: 'ember', mode });
    const cards = [...grid.querySelectorAll('.theme-card')];
    assert.equal(cards.length, APPEARANCE_THEMES.length);
    for (const [index, card] of cards.entries()) {
      const theme = APPEARANCE_THEMES[index];
      const preview = themePreviewForMode(theme, mode);
      assert.equal(card.dataset.theme, theme.value);
      assert.equal(card.getAttribute('role'), 'radio');
      assert.equal(card.style.getPropertyValue('--preview-bg'), preview.bg);
      assert.equal(card.style.getPropertyValue('--preview-accent'), preview.accent);
      assert.equal(card.querySelector('.theme-card-copy strong').textContent, theme.name);
    }
    assert.deepEqual(cards.filter((card) => card.tabIndex === 0).map((card) => card.dataset.theme), ['ember']);
    assert.deepEqual(cards.filter((card) => card.getAttribute('aria-checked') === 'true').map((card) => card.dataset.theme), ['ember']);
  }
});

test('arrow keys, Home and End pick a theme and keep focus on it after the grid redraws', async () => {
  const { window } = new JSDOM('<div id="themeGrid" role="radiogroup"></div>');
  const state = { theme: APPEARANCE_THEMES[0].value, mode: 'dark' };
  const grid = settingsGrid(window, state);
  const press = async (key) => {
    window.document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  grid.querySelector('[aria-checked="true"]').focus();
  await press('ArrowRight');
  assert.equal(state.theme, APPEARANCE_THEMES[1].value);
  assert.equal(window.document.activeElement.dataset.theme, APPEARANCE_THEMES[1].value);
  assert.equal(window.document.activeElement.getAttribute('aria-checked'), 'true');
  await press('End');
  assert.equal(state.theme, APPEARANCE_THEMES.at(-1).value);
  assert.equal(window.document.activeElement.dataset.theme, APPEARANCE_THEMES.at(-1).value);
  await press('ArrowDown');
  assert.equal(state.theme, APPEARANCE_THEMES[0].value);
  await press('ArrowLeft');
  assert.equal(state.theme, APPEARANCE_THEMES.at(-1).value);
  await press('Home');
  assert.equal(window.document.activeElement.dataset.theme, APPEARANCE_THEMES[0].value);
  assert.equal(grid.querySelectorAll('[tabindex="0"]').length, 1);
});

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`));
  assert.ok(match, `${selector} has a rule`);
  return match[1];
}

test('theme names show their descenders and long names wrap to a second line instead of being cut', () => {
  const name = ruleBody('.theme-card-copy strong');
  const lineHeight = Number(name.match(/line-height: ([\d.]+);/)[1]);
  assert.ok(lineHeight >= 1.2, `line-height ${lineHeight} leaves room for g, y and p`);
  assert.doesNotMatch(name, /white-space: nowrap/);
  assert.doesNotMatch(name, /text-overflow: ellipsis/);
  assert.match(name, /-webkit-line-clamp: 2;/);
  assert.match(name, /overflow-wrap: anywhere;/);
  const card = ruleBody('.theme-card');
  assert.doesNotMatch(card, /aspect-ratio/, 'the card grows with a two-line name instead of squeezing it');
  assert.match(ruleBody('.theme-card > .theme-preview'), /aspect-ratio: 9 \/ 5;/, 'every preview keeps one size');
  const longest = APPEARANCE_THEMES.map((theme) => theme.name).sort((a, b) => b.length - a.length)[0];
  assert.ok(longest.split(' ').every((word) => word.length <= 12), `${longest} breaks between words`);
});
