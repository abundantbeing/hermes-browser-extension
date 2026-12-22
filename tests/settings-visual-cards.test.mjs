import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { mountSelectCards } from '../extension/lib/select-cards.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');

function appearancePane() {
  const start = html.indexOf('<section id="settingsPane-appearance"');
  const end = html.indexOf('<section id="settingsPane-connections"');
  assert.ok(start > 0 && end > start);
  return new JSDOM(`<!doctype html><body>${html.slice(start, end)}</body>`).window.document;
}

test('a select shown as cards keeps the select as the value and moves both ways', () => {
  const dom = new JSDOM('<!doctype html><body><select id="density" aria-label="Roster density"><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select><div id="cards"></div></body>');
  const doc = dom.window.document;
  const select = doc.getElementById('density');
  const changes = [];
  select.addEventListener('change', () => changes.push(select.value));
  const cards = mountSelectCards({
    select,
    container: doc.getElementById('cards'),
    cardClass: 'density-card',
    preview: (value) => {
      const node = doc.createElement('span');
      node.className = 'density-preview';
      node.dataset.density = value;
      return node;
    },
  });
  const container = doc.getElementById('cards');
  assert.equal(select.hidden, true);
  assert.equal(container.getAttribute('role'), 'radiogroup');
  assert.equal(container.getAttribute('aria-label'), 'Roster density');
  const buttons = [...container.querySelectorAll('[data-select-card]')];
  assert.deepEqual(buttons.map((button) => button.querySelector('.density-preview').dataset.density), ['comfortable', 'compact']);
  assert.deepEqual(buttons.map((button) => button.querySelector('.density-card-name').textContent), ['Comfortable', 'Compact']);
  assert.equal(buttons[0].getAttribute('aria-checked'), 'true');
  buttons[1].click();
  assert.equal(select.value, 'compact');
  assert.deepEqual(changes, ['compact']);
  assert.equal(buttons[1].getAttribute('aria-checked'), 'true');
  buttons[1].click();
  assert.deepEqual(changes, ['compact'], 'picking the same card again changes nothing');
  select.value = 'comfortable';
  cards.sync();
  assert.equal(buttons[0].getAttribute('aria-checked'), 'true');
  buttons[0].focus();
  buttons[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(select.value, 'compact');
  assert.equal(doc.activeElement, buttons[1]);
});

test('every choice in Appearance that changes how the panel looks shows a picture of it', () => {
  const doc = appearancePane();
  const visual = '.mode-choice-swatch, .panel-style-swatch, .backdrop-master-swatch, .backdrop-art-thumb, canvas, .text-zoom-sample, svg';
  const staticGroups = ['#panelStyleGrid', '#backdropMasterGrid', '#backdropArtGrid', '#backdropMotionChoices', '#textZoomPresetGrid', '.mode-switch'];
  for (const selector of staticGroups) {
    const group = doc.querySelector(selector);
    assert.ok(group, selector);
    const choices = [...group.querySelectorAll('[role="radio"]')];
    assert.ok(choices.length >= 2, `${selector} has choices`);
    for (const choice of choices) assert.ok(choice.querySelector(visual), `${selector} choice ${choice.outerHTML.slice(0, 80)} has a picture`);
  }
  for (const id of ['activityPackGrid', 'backdropStyleGrid', 'themeGrid', 'responseStyleChoices', 'messageLayoutChoices']) {
    assert.equal(doc.getElementById(id)?.getAttribute('role'), 'radiogroup', `${id} is filled with visual cards at run time`);
  }
  for (const mode of ['light', 'dark', 'system']) {
    assert.ok(doc.querySelector(`[data-color-mode="${mode}"] .mode-choice-swatch-${mode}`), mode);
  }
  for (const button of doc.querySelectorAll('[data-text-zoom-percent]')) {
    assert.equal(button.querySelector('.text-zoom-value').textContent, `${button.dataset.textZoomPercent}%`);
  }
  const css = read('extension/lib/settings-visual-cards.css');
  assert.match(css, /#textZoomPresetGrid \[data-text-zoom-percent="175"\] \.text-zoom-sample \{ font-size: 22\.75px; \}/);
});

test('roster density is picked from cards that show the spacing', () => {
  assert.match(html, /<select id="botModeDisplayDensity"[^>]*>[\s\S]*?<\/select><span id="botModeDensityCards" class="density-cards"><\/span><\/label>/);
  const source = read('extension/sidepanel.js');
  assert.match(source, /mountSelectCards\(\{\s*select: els\.botModeDisplayDensity,\s*container: document\.getElementById\('botModeDensityCards'\)/);
  assert.match(source, /els\.botModeDisplayDensity\.value = [^\n]+\n\s*densityCards\?\.sync\(\);/);
});

test('the design rules ask for visual cards on any setting that changes how things look, and the contributor guide links them', () => {
  assert.match(read('DESIGN.md'), /Any setting that changes how something looks is a row of visual cards/);
  assert.match(read('CONTRIBUTING.md'), /\[DESIGN\.md\]\(DESIGN\.md\)/);
});
