import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';
import { EFFORT_PICKER_CHOICES } from '../extension/lib/effort-control.mjs';
import { EFFORT_CANVAS_STYLES } from '../extension/lib/effort-canvas.mjs';
import {
  EFFORT_PREVIEW_STEP_MS,
  effortPreviewMode,
  mountEffortPickerPreviews,
  nextEffortPreviewStep,
} from '../extension/lib/effort-picker-preview.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

function pickerGrid() {
  const pane = html.slice(html.indexOf('id="settingsPane-models"'), html.indexOf('id="settingsPane-sessions"'));
  const start = pane.indexOf('<div class="settings-choice-grid models-effort-picker-grid">');
  const end = pane.indexOf('<p id="settingsEffortPickerStatus"');
  return pane.slice(start, end);
}

function settingsGrid({ reduced = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body><div class="settings-dialog">${pickerGrid()}</div></body></html>`, { pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const { window } = dom;
  const frames = new Map();
  const timers = new Map();
  const observers = [];
  let nextId = 0;
  const paints = { count: 0 };
  window.HTMLCanvasElement.prototype.getContext = () => ({
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: () => { paints.count += 1; },
  });
  window.requestAnimationFrame = (callback) => { nextId += 1; frames.set(nextId, callback); return nextId; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  window.setInterval = (callback, ms) => { nextId += 1; timers.set(nextId, { callback, ms }); return nextId; };
  window.clearInterval = (id) => { timers.delete(id); };
  window.matchMedia = (query) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} });
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() {}
  };
  const document = window.document;
  const grid = document.querySelector('.models-effort-picker-grid');
  const controller = mountEffortPickerPreviews(grid, { documentRef: document, effortLabel: (option) => option.label });
  const card = (choice) => document.querySelector(`[data-effort-picker="${choice}"]`);
  const preview = (choice) => controller.previews.get(card(choice));
  const intersect = (visible, choices = EFFORT_PICKER_CHOICES) => {
    for (const observer of observers) {
      observer.callback(observer.targets.filter((target) => choices.includes(target.dataset.effortPreview)).map((target) => ({ target, isIntersecting: visible })));
    }
  };
  const runFrames = (n = 1) => {
    for (let i = 0; i < n; i += 1) {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(16 * (i + 1));
    }
  };
  const tick = () => { for (const { callback } of [...timers.values()]) callback(); };
  const fire = (target, type) => target.dispatchEvent(new window.Event(type));
  return { window, document, grid, controller, card, preview, intersect, frames, timers, runFrames, tick, fire, paints };
}

test('every effort picker card shows a preview of its own style', () => {
  const view = settingsGrid();
  assert.deepEqual([...view.grid.querySelectorAll('.effort-picker-preview')].map((node) => node.dataset.effortPreview), EFFORT_PICKER_CHOICES);
  for (const choice of EFFORT_PICKER_CHOICES) {
    const card = view.card(choice);
    const element = card.firstElementChild;
    assert.ok(element.classList.contains('effort-picker-preview'), choice);
    assert.equal(element.getAttribute('aria-hidden'), 'true');
    assert.equal(element.querySelector('button, input, a, [tabindex]'), null);
    assert.equal(card.querySelector('.settings-choice-copy strong').closest('.effort-picker-preview'), null);
  }
  for (const style of EFFORT_CANVAS_STYLES) {
    const element = view.card(style).querySelector('.effort-picker-preview');
    assert.equal(element.dataset.effortStyle, style);
    assert.ok(element.querySelector('canvas.effort-control-canvas'), style);
    assert.equal(view.preview(style).drawn.state.kind, style);
  }
  const line = view.card('line').querySelector('.effort-picker-preview');
  assert.equal(line.dataset.effortStyle, 'line');
  assert.equal(line.querySelector('canvas'), null);
  assert.equal(line.querySelectorAll('.effort-control-stop').length, 7);
  assert.deepEqual([...line.querySelectorAll('.effort-control-stop')].map((stop) => stop.dataset.reached), ['true', 'true', 'true', 'true', 'false', 'false', 'false']);
  assert.ok(line.querySelector('.effort-picker-preview-thumb'));
  const buttons = view.card('buttons').querySelector('.effort-picker-preview');
  assert.equal(buttons.dataset.effortPresentation, 'buttons');
  assert.equal(buttons.querySelector('canvas, .effort-control-lane'), null);
  assert.deepEqual([...buttons.querySelectorAll('.model-effort-option')].map((item) => item.firstChild.textContent), ['Minimal', 'Low', 'Medium', 'High', 'Extra High', 'Max', 'Ultra']);
  assert.deepEqual([...buttons.querySelectorAll('.model-effort-option.selected')].map((item) => item.dataset.effort), ['high']);
});

test('mounting twice keeps one preview per card', () => {
  const view = settingsGrid();
  assert.equal(mountEffortPickerPreviews(view.grid, { documentRef: view.document }), view.controller);
  assert.equal(view.grid.querySelectorAll('.effort-picker-preview').length, EFFORT_PICKER_CHOICES.length);
});

test('the chosen card plays, the others hold a still frame at the sample level', () => {
  const view = settingsGrid();
  view.intersect(true);
  view.controller.sync('wave');
  assert.equal(view.preview('wave').mode, 'live');
  assert.equal(view.preview('wave').playing, true);
  assert.equal(view.card('wave').querySelector('.effort-picker-preview').dataset.effortPlaying, 'live');
  for (const choice of EFFORT_PICKER_CHOICES.filter((value) => value !== 'wave')) {
    assert.equal(view.preview(choice).playing, false, choice);
    assert.equal(view.card(choice).querySelector('.effort-picker-preview').dataset.effortPlaying, undefined, choice);
  }
  assert.ok(view.frames.size > 0);
  const painted = view.paints.count;
  view.runFrames(3);
  assert.ok(view.paints.count >= painted + 3);
  assert.ok(view.frames.size > 0);
  view.controller.sync('dither');
  view.runFrames(2);
  assert.equal(view.preview('wave').playing, false);
  assert.equal(view.preview('dither').playing, true);
  assert.equal(view.timers.size, 0);
});

test('hovering or focusing a card steps its preview through the levels, and leaving puts it back', () => {
  const view = settingsGrid();
  view.intersect(true);
  view.controller.sync('line');
  view.fire(view.card('bars'), 'pointerenter');
  assert.equal(view.preview('bars').mode, 'demo');
  assert.equal(view.timers.size, 1);
  assert.equal([...view.timers.values()][0].ms, EFFORT_PREVIEW_STEP_MS);
  const sample = view.preview('bars').index;
  view.tick();
  assert.equal(view.preview('bars').index, sample + 1);
  assert.ok(view.preview('bars').drawn.state.flash > 0);
  view.fire(view.card('bars'), 'pointerleave');
  assert.equal(view.preview('bars').mode, 'still');
  assert.equal(view.preview('bars').index, sample);
  assert.equal(view.timers.size, 0);
  view.fire(view.card('buttons'), 'focus');
  view.tick();
  const buttons = view.card('buttons').querySelector('.effort-picker-preview');
  assert.deepEqual([...buttons.querySelectorAll('.model-effort-option.selected')].map((item) => item.dataset.effort), ['xhigh']);
  view.fire(view.card('buttons'), 'blur');
  assert.deepEqual([...buttons.querySelectorAll('.model-effort-option.selected')].map((item) => item.dataset.effort), ['high']);
  assert.equal(view.timers.size, 0);
});

test('previews pause when Settings is hidden or the card scrolls off screen', () => {
  const view = settingsGrid();
  view.controller.sync('sparks');
  assert.equal(view.preview('sparks').playing, false);
  assert.equal(view.frames.size, 0);
  view.intersect(true);
  assert.equal(view.preview('sparks').playing, true);
  view.fire(view.card('stars'), 'pointerenter');
  assert.equal(view.timers.size, 1);
  view.intersect(false);
  assert.equal(view.preview('sparks').playing, false);
  assert.equal(view.preview('stars').playing, false);
  assert.equal(view.timers.size, 0);
  view.runFrames(2);
  assert.equal(view.frames.size, 0);
  const paints = view.paints.count;
  view.runFrames(5);
  assert.equal(view.paints.count, paints);
  view.intersect(true, ['stars']);
  assert.equal(view.preview('stars').playing, true);
  assert.equal(view.preview('sparks').playing, false);
  assert.equal(view.timers.size, 1);
});

test('reduced motion keeps every preview still, hovered or chosen', () => {
  const view = settingsGrid({ reduced: true });
  view.intersect(true);
  view.controller.sync('wave');
  view.fire(view.card('dither'), 'pointerenter');
  assert.equal(view.preview('wave').playing, false);
  assert.equal(view.preview('dither').playing, false);
  assert.equal(view.timers.size, 0);
  view.runFrames(3);
  assert.equal(view.frames.size, 0);
  assert.equal(view.preview('dither').drawn.state.still, true);
  assert.equal(view.preview('dither').index, 3);
  assert.equal(view.grid.querySelector('[data-effort-playing]'), null);
});

test('the preview walks up to Ultra, back down to Minimal, and up again', () => {
  const walk = [];
  let at = { index: 3, direction: 1 };
  for (let n = 0; n < 12; n += 1) {
    at = nextEffortPreviewStep(at.index, at.direction, 7);
    walk.push(at.index);
  }
  assert.deepEqual(walk, [4, 5, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3]);
  assert.equal(effortPreviewMode({ chosen: true }), 'live');
  assert.equal(effortPreviewMode({ chosen: true, engaged: true }), 'demo');
  assert.equal(effortPreviewMode({}), 'still');
});

test('the preview level label sits at the high end of the left-to-right track in every text direction', () => {
  const css = readFileSync(new URL('../extension/lib/effort-control.css', import.meta.url), 'utf8');
  const { document } = new JSDOM(`<!doctype html><html dir="rtl"><head><style>${css}</style></head><body></body></html>`).window;
  const rules = [...document.styleSheets[0].cssRules].filter((rule) => rule.selectorText === '.effort-picker-preview-level');
  assert.equal(rules.length, 1);
  assert.equal(rules[0].style.getPropertyValue('justify-self'), 'right');
  const track = [...document.styleSheets[0].cssRules].find((rule) => rule.selectorText === '.effort-control-track');
  assert.equal(track.style.getPropertyValue('direction'), 'ltr');
});
