import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import {
  BACKDROP_OFF_HINT_KEY,
  BACKDROP_STORAGE_KEY,
  backdropShowsDither,
  backdropShowsImage,
  createBackdropUploadStore,
  ditherIsMoving,
  normalizeBackdropChoices,
  readBackdropOffHint,
  resolveBackdrop,
} from '../extension/lib/backdrop.mjs';
import { createBackdropController } from '../extension/lib/backdrop-panel.mjs';
import { BACKGROUND_ART } from '../extension/lib/background-art.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');

function memoryArea(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
}

function memoryHints() {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

function settingsWorld() {
  const start = html.indexOf('<div id="backdropSetting"');
  const end = html.indexOf('<div class="appearance-control-stack text-zoom-setting">');
  const dom = new JSDOM(`<!doctype html><html data-panel-style="new"><body><main class="shell"><canvas id="backdropDither" hidden></canvas></main><div class="settings-dialog">${html.slice(start, end)}</div></body></html>`);
  const layers = [];
  const createLayer = (options) => {
    const layer = {
      options,
      state: { style: options.style, motion: options.motion, enabled: options.enabled },
      update(patch) { Object.assign(this.state, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))); },
    };
    layers.push(layer);
    return layer;
  };
  const rotation = { current: BACKGROUND_ART[0], async show() {}, async reshuffle() {} };
  return { doc: dom.window.document, layers, createLayer, rotation };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('backgrounds are on by default and the off switch wins over the image and dither choices', () => {
  assert.equal(resolveBackdrop({}, 'new').enabled, true);
  assert.equal(resolveBackdrop({}, 'classic').enabled, true);
  assert.deepEqual(normalizeBackdropChoices({ enabled: false, image: true }), { enabled: false, image: true });
  assert.deepEqual(normalizeBackdropChoices({ enabled: 'no' }), {});
  const off = resolveBackdrop({ enabled: false }, 'new');
  assert.equal(off.image, true, 'the image choice is kept for when backgrounds come back');
  assert.equal(backdropShowsImage(off), false);
  assert.equal(backdropShowsDither(off), false);
  assert.equal(ditherIsMoving(off), false);
  assert.equal(backdropShowsImage(resolveBackdrop({}, 'new')), true);
});

test('choosing No background clears the art and the dither in both looks, remembers it, and hides the rest of the controls', async () => {
  const world = settingsWorld();
  const storage = memoryArea();
  const hints = memoryHints();
  const controller = createBackdropController({
    doc: world.doc,
    storage,
    uploadStore: createBackdropUploadStore({ backend: { async get() {}, async put() {}, async delete() {} } }),
    rotation: world.rotation,
    createLayer: world.createLayer,
    hintStorage: hints,
  });
  await controller.init();
  const doc = world.doc;
  const root = doc.documentElement;
  const cards = [...doc.querySelectorAll('#backdropMasterGrid [data-backdrop-enabled]')];
  assert.deepEqual(cards.map((card) => card.dataset.backdropEnabled), ['on', 'off']);
  assert.ok(cards.every((card) => card.querySelector('.backdrop-master-swatch')), 'each choice is a picture of the panel');
  assert.equal(cards[0].getAttribute('aria-checked'), 'true');
  assert.equal(root.dataset.backdrop, 'on');
  const shell = world.layers.find((layer) => layer.options.canvas.id === 'backdropDither');
  assert.equal(shell.state.enabled, true);

  cards[1].click();
  await flush();
  assert.equal(root.dataset.backdrop, 'off');
  assert.equal(root.dataset.backdropImage, 'off');
  assert.equal(root.dataset.backdropDither, 'off');
  assert.equal(shell.state.enabled, false);
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].enabled, false);
  assert.equal(hints.getItem(BACKDROP_OFF_HINT_KEY), 'true');
  assert.equal(readBackdropOffHint(hints), true);
  assert.equal(cards[1].getAttribute('aria-checked'), 'true');
  assert.equal(doc.getElementById('backdropSetting').dataset.backdropOff, 'true');

  controller.setLook('classic');
  assert.equal(root.dataset.backdrop, 'off', 'Classic stays plain too');
  assert.equal(root.dataset.backdropImage, 'off');

  cards[0].click();
  await flush();
  assert.equal(root.dataset.backdrop, 'on');
  assert.equal(root.dataset.backdropImage, 'on');
  assert.equal(hints.getItem(BACKDROP_OFF_HINT_KEY), null);
  assert.equal(doc.getElementById('backdropSetting').dataset.backdropOff, 'false');
});

test('the boot script hides the art before the first paint when backgrounds are off', () => {
  const boot = read('extension/panel-style-boot.js');
  const run = (stored) => {
    const root = { dataset: {} };
    const storage = { getItem: (key) => stored[key] ?? null };
    vm.runInNewContext(boot, { globalThis: { localStorage: storage }, document: { documentElement: root } });
    return root.dataset;
  };
  assert.deepEqual(run({ [BACKDROP_OFF_HINT_KEY]: 'true', hermesBrowserPanelStyle: 'classic' }), { panelStyle: 'classic', backdrop: 'off', backdropImage: 'off' });
  assert.deepEqual(run({}), { panelStyle: 'new' });
  const css = read('extension/lib/backdrop.css');
  assert.match(css, /html\[data-backdrop="off"\] \.shell::before,\s*html\[data-backdrop="off"\] \.shell::after,\s*html\[data-backdrop="off"\] \.startup-screen::before,\s*html\[data-backdrop="off"\] \.backdrop-dither \{ display: none; \}/);
});
