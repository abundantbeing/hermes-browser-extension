import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { contextChipRowState } from '../extension/lib/attach-page-controls.mjs';
import { PIXEL_UI_ICONS } from '../extension/lib/pixel-icon-button.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const css = read('extension/sidepanel.css');
const js = read('extension/sidepanel.js');

function panel() {
  return new JSDOM(html).window.document;
}

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `${selector} has a rule`);
  return match[1];
}

function pathOf(markup) {
  return [...String(markup).matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join('|');
}

test('the Classic page chip lays every child out on one row', () => {
  const chip = panel().getElementById('contextChip');
  const children = chip.children.length;
  assert.ok(children >= 3, 'icon, words and Preview');
  const body = ruleBody('.context-chip');
  const display = body.match(/display:\s*([a-z-]+)/)[1];
  if (display === 'grid') {
    const tracks = body.match(/grid-template-columns:\s*([^;]+);/)[1].trim().split(/\s+(?![^(]*\))/);
    assert.ok(tracks.length >= children, `grid has ${tracks.length} columns for ${children} children`);
  } else {
    assert.equal(display, 'flex');
    assert.doesNotMatch(body, /flex-wrap:\s*wrap/);
  }
  assert.match(css, /\.context-chip span \{[^}]*white-space:\s*nowrap;/);
});

test('the page chip names the page with a page icon, not a paperclip', () => {
  const document = panel();
  const chip = document.getElementById('contextChip');
  assert.equal(chip.querySelector('.context-chip-icon svg')?.getAttribute('data-icon'), 'globe');
  assert.equal(pathOf(chip.querySelector('.context-chip-icon').innerHTML), pathOf(PIXEL_UI_ICONS.globe));
  assert.equal(chip.querySelector('[data-icon="attachment"]'), null);
  const title = document.getElementById('contextChipTitle');
  assert.ok(title, 'the chip has a place for the page title');
  assert.equal(title.getAttribute('dir'), 'auto');
  assert.ok(title.compareDocumentPosition(document.getElementById('contextChipLabel')) & 4, 'the title comes before the size');
  assert.match(js, /contextChipTitle:\s*\$\('#contextChipTitle'\)/);
  assert.match(js, /els\.contextChipTitle\.textContent = chipRow\.title;/);
  assert.match(js, /els\.contextChipTitle\.hidden = !chipRow\.title;/);
});

test('the chip row state keeps the title on one line and marks pages Hermes cannot read', () => {
  assert.deepEqual(contextChipRowState({ pageTitle: '  Release\n checklist   · Docs ', chipLabel: 'DOM · 93 chars · ~24 tok' }), { title: 'Release checklist · Docs', stats: 'DOM · 93 chars · ~24 tok', restricted: false });
  assert.deepEqual(contextChipRowState({ pageTitle: 'Extensions', chipLabel: 'Restricted · N/A', restricted: true }), { title: 'Extensions', stats: 'Restricted · N/A', restricted: true });
  assert.deepEqual(contextChipRowState({ chipLabel: 'Loading...' }), { title: '', stats: 'Loading...', restricted: false });
});

test('on a narrow chip the size and Preview give way, but a restricted page still says so', () => {
  assert.match(css, /\.context-chip \{[^}]*container:\s*context-chip \/ inline-size;/);
  const narrow = css.match(/@container context-chip \(max-width: 359px\) \{([\s\S]*?)\n\}/)[1];
  assert.match(narrow, /\.context-chip:not\(\.is-restricted\) \.context-chip-title:not\(\[hidden\]\) \+ \.context-chip-stats \{ display: none; \}/);
  const tiny = css.match(/@container context-chip \(max-width: 200px\) \{([\s\S]*?)\n\}/)[1];
  assert.match(tiny, /\.context-chip strong/);
  assert.match(tiny, /\.context-chip\.is-restricted \.context-chip-title/);
  assert.match(js, /els\.contextChip\?\.classList\.toggle\('is-restricted', chipRow\.restricted\);/);
});

test('the attach button is a plus sign in both looks and keeps its translated name and tooltip', () => {
  const button = panel().getElementById('attachMenuButton');
  const svg = button.querySelector('svg');
  assert.equal(svg.getAttribute('data-icon'), 'plus-bold');
  assert.equal(pathOf(button.innerHTML), pathOf(read('extension/assets/icons/pixel/drawn/plus-bold.svg')));
  assert.notEqual(pathOf(button.innerHTML), pathOf(PIXEL_UI_ICONS.plus));
  assert.equal(button.querySelector('[data-icon="attachment"]'), null);
  assert.equal(button.dataset.i18nAriaLabel, 'ui.attach.context');
  assert.equal(button.dataset.i18nTitle, 'ui.attach.context');
  assert.doesNotMatch(css, /\[data-panel-style="new"\][^{]*#attachMenuButton[^{]*\{[^}]*content:/);
  const locales = readdirSync(new URL('../extension/_locales/', import.meta.url));
  assert.equal(locales.length, 21);
  for (const locale of locales) {
    const messages = JSON.parse(read(`extension/_locales/${locale}/messages.json`));
    assert.ok(messages.runtime_ui_attach_context?.message?.trim(), `${locale} names the attach button`);
  }
});

test('when page context waits for approval the chip says so instead of naming what it would read', () => {
  const start = js.indexOf('const chipGate = effectiveContextGate(contextScope);');
  assert.ok(start > 0, 'the chip reads the consent gate');
  const block = js.slice(start, js.indexOf('els.contextChipLabel.textContent = chipRow.stats;', start));
  assert.match(block, /chipGate\.allowed === false/);
  assert.match(block, /'Verify this connection first' : 'Page context approval required'/);
  assert.match(block, /restricted: chipBlocked \|\|/);
});
