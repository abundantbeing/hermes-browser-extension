import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { arrowStep } from '../extension/lib/arrow-step.mjs';
import { mountSelectCards } from '../extension/lib/select-cards.mjs';
import { createActivityPackPicker } from '../extension/lib/activity-pack-settings.mjs';
import { ACTIVITY_PACK_STORAGE_KEY, ACTIVITY_PACKS, ACTIVITY_STYLE_STORAGE_KEY } from '../extension/lib/activity-packs.mjs';

function page(dir = 'ltr') {
  const window = new JSDOM(`<!doctype html><html dir="${dir}"><body></body></html>`, { pretendToBeVisual: true }).window;
  window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
  return window;
}

function press(window, target, key) {
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

test('left and right follow the reading direction, up and down never flip', () => {
  const ltr = page('ltr').document;
  const rtl = page('rtl').document;
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Enter'].map((key) => arrowStep(key, ltr)), [1, -1, 1, -1, 0]);
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Enter'].map((key) => arrowStep(key, rtl)), [-1, 1, 1, -1, 0]);
});

test('in a right-to-left panel, ArrowLeft moves to the next visual card', () => {
  const window = page('rtl');
  const doc = window.document;
  doc.body.innerHTML = '<select id="choice"><option value="a">A</option><option value="b">B</option><option value="c">C</option></select><span id="cards"></span>';
  const select = doc.getElementById('choice');
  mountSelectCards({ select, container: doc.getElementById('cards') });
  const cards = [...doc.querySelectorAll('[data-select-card]')];
  cards[0].focus();
  press(window, cards[0], 'ArrowLeft');
  assert.equal(doc.activeElement, cards[1]);
  assert.equal(select.value, 'b');
  press(window, cards[1], 'ArrowRight');
  assert.equal(doc.activeElement, cards[0]);
  assert.equal(select.value, 'a');
});

test('in a right-to-left panel, ArrowLeft moves to the next activity pack', async (t) => {
  const window = page('rtl');
  const doc = window.document;
  const styleContainer = doc.createElement('div');
  const section = doc.createElement('div');
  const container = doc.createElement('div');
  section.append(container);
  doc.body.append(styleContainer, section);
  const data = { [ACTIVITY_PACK_STORAGE_KEY]: ACTIVITY_PACKS[0], [ACTIVITY_STYLE_STORAGE_KEY]: 'packs' };
  const storage = {
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
  const picker = createActivityPackPicker({ doc, container, styleContainer, packSection: section, storage });
  t.after(() => picker.stop());
  await picker.init();
  const cards = [...container.querySelectorAll('[data-activity-pack-choice]')];
  cards[0].focus();
  press(window, cards[0], 'ArrowLeft');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(doc.activeElement, cards[1]);
  assert.equal(data[ACTIVITY_PACK_STORAGE_KEY], ACTIVITY_PACKS[1]);
});
