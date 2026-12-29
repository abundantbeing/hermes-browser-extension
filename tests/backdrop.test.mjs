import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  BACKDROP_DEFAULTS,
  BACKDROP_STORAGE_KEY,
  BACKDROP_UPLOAD_MAX_BYTES,
  DITHER_STYLES,
  createBackdropUploadStore,
  ditherIsMoving,
  readBackdropChoices,
  resolveBackdrop,
  saveBackdropChoices,
  validateBackdropUpload,
} from '../extension/lib/backdrop.mjs';
import {
  HALFTONE_ANGLE,
  HALFTONE_CELL,
  STILL_TIME,
  createDitherLayer,
  ditherPalette,
  halftoneDotRadius,
  halftoneDots,
  halftoneTone,
  hasDitherPainter,
  paintDither,
  paintHalftone,
  paletteCss,
  parseRgbTriplet,
  readThemePalette,
} from '../extension/lib/backdrop-dither.mjs';
import { createBackdropController } from '../extension/lib/backdrop-panel.mjs';
import { BACKGROUND_ART, createBackgroundArtRotation } from '../extension/lib/background-art.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import english from '../extension/lib/locales/en.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const panelSource = read('extension/lib/backdrop-panel.mjs');

function memoryArea(initial = {}) {
  const data = { ...initial };
  const writes = [];
  return {
    data,
    writes,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { writes.push(values); Object.assign(data, values); },
  };
}

function memoryBackend() {
  let record;
  return {
    async get() { return record; },
    async put(value) { record = value; },
    async delete() { record = undefined; },
    get record() { return record; },
  };
}

const PALETTE = ditherPalette([230, 230, 230], [255, 120, 40]);

function fakeCanvasWorld({ reduce = false, width = 90, height = 60, props = { '--hermes-ink-rgb': '230,230,230', '--hermes-accent-rgb': '255, 120, 40' } } = {}) {
  const docListeners = new Map();
  const frames = [];
  const doc = {
    hidden: false,
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type) { docListeners.delete(type); },
  };
  const view = {
    matchMedia: () => ({ matches: reduce, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame(fn) { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: (name) => props[name] ?? '' }),
    performance: { now: () => 0 },
  };
  doc.defaultView = view;
  const root = { ownerDocument: doc };
  doc.documentElement = root;
  const puts = [];
  const context = {
    createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData(image) { puts.push(new Uint32Array(image.data.buffer.slice(0))); },
    arcs: [],
    fills: [],
    beginPath() {},
    moveTo() {},
    arc(x, y, r) { this.arcs.push({ x, y, r }); },
    fill() { this.fills.push(this.fillStyle); },
    clearRect() { this.arcs.length = 0; this.fills.length = 0; },
    setTransform() {},
  };
  const canvas = {
    ownerDocument: doc,
    hidden: false,
    width: 0,
    height: 0,
    getBoundingClientRect: () => ({ width, height }),
    getContext: () => context,
  };
  return { doc, view, root, canvas, frames, puts, docListeners, context };
}

test('the new look defaults to the image on shuffle with a moving Bayer dither; Classic keeps the dither off', () => {
  assert.deepEqual(resolveBackdrop({}, 'new'), { enabled: true, image: true, source: 'shuffle', art: '', dither: true, style: 'bayer', motion: true });
  assert.equal(resolveBackdrop({}, 'classic').dither, false);
  assert.equal(resolveBackdrop({}, 'classic').image, true);
  assert.equal(resolveBackdrop({}, 'classic').source, 'shuffle');
  assert.equal(resolveBackdrop(undefined, 'something-else').dither, BACKDROP_DEFAULTS.new.dither);
});

test('choices persist in storage and override the look defaults; bad values are dropped', async () => {
  const area = memoryArea();
  await saveBackdropChoices(area, { dither: false, style: 'halftone' });
  await saveBackdropChoices(area, { motion: false });
  assert.deepEqual(area.data[BACKDROP_STORAGE_KEY], { dither: false, style: 'halftone', motion: false });
  const settings = resolveBackdrop(await readBackdropChoices(area), 'new');
  assert.equal(settings.dither, false);
  assert.equal(settings.style, 'halftone');
  assert.equal(settings.motion, false);
  const messy = memoryArea({ [BACKDROP_STORAGE_KEY]: { image: 'yes', style: 'feather', source: 'web', art: 'https://example.com/x.png', motion: 0 } });
  assert.deepEqual(await readBackdropChoices(messy), {});
  assert.equal(resolveBackdrop({ source: 'builtin' }, 'new').source, 'shuffle');
  assert.deepEqual(resolveBackdrop({ source: 'builtin', art: BACKGROUND_ART[2] }, 'new').art, BACKGROUND_ART[2]);
  assert.equal(resolveBackdrop({ source: 'upload' }, 'new').source, 'shuffle');
  assert.equal(resolveBackdrop({ source: 'upload' }, 'new', { hasUpload: true }).source, 'upload');
  assert.deepEqual(await readBackdropChoices({ async get() { throw new Error('down'); } }), {});
});

test('uploads accept PNG, JPG, WebP and GIF up to 8 MB and nothing else', () => {
  assert.deepEqual(validateBackdropUpload({ type: 'image/png', size: 1200 }), { ok: true });
  assert.deepEqual(validateBackdropUpload({ type: 'IMAGE/JPEG', size: 1200 }), { ok: true });
  assert.deepEqual(validateBackdropUpload({ type: 'image/webp', size: BACKDROP_UPLOAD_MAX_BYTES }), { ok: true });
  assert.deepEqual(validateBackdropUpload({ type: 'image/gif', size: 10 }), { ok: true });
  assert.deepEqual(validateBackdropUpload({ type: 'image/svg+xml', size: 10 }), { ok: false, reason: 'type' });
  assert.deepEqual(validateBackdropUpload({ type: 'text/plain', size: 10 }), { ok: false, reason: 'type' });
  assert.deepEqual(validateBackdropUpload({ type: 'image/png', size: 0 }), { ok: false, reason: 'type' });
  assert.deepEqual(validateBackdropUpload({ type: 'image/png', size: BACKDROP_UPLOAD_MAX_BYTES + 1 }), { ok: false, reason: 'size' });
  assert.deepEqual(validateBackdropUpload(null), { ok: false, reason: 'type' });
});

test('the upload store keeps one image locally and removes it', async () => {
  const backend = memoryBackend();
  const store = createBackdropUploadStore({ backend });
  assert.equal(await store.load(), null);
  const file = { type: 'image/png', size: 2048, name: 'notes.png' };
  await store.save(file);
  assert.equal((await store.load()).blob, file);
  await assert.rejects(store.save({ type: 'image/svg+xml', size: 20 }), (error) => error.reason === 'type');
  await assert.rejects(store.save({ type: 'image/png', size: BACKDROP_UPLOAD_MAX_BYTES * 2 }), (error) => error.reason === 'size');
  assert.equal((await store.load()).blob, file);
  assert.equal(await store.remove(), true);
  assert.equal(await store.load(), null);
  const broken = createBackdropUploadStore({ backend: { async put() { throw new Error('quota'); }, async get() { throw new Error('x'); }, async delete() {} } });
  await assert.rejects(broken.save(file), (error) => error.reason === 'save');
  assert.equal(await broken.load(), null);
});

test('every dither style has its own renderer and draws a different pattern', () => {
  const w = 48;
  const h = 32;
  const seen = new Set();
  for (const style of DITHER_STYLES) {
    assert.ok(hasDitherPainter(style), style);
    const px = paintDither(new Uint32Array(w * h), w, h, 2.5, style, PALETTE);
    const lit = px.filter((value) => value !== 0).length;
    assert.ok(lit > 0 && lit < w * h, `${style} lights some pixels and leaves others clear (${lit})`);
    assert.ok([...px].every((value) => value === 0 || PALETTE.includes(value)), `${style} only uses theme colors`);
    seen.add(px.join(','));
  }
  assert.equal(seen.size, DITHER_STYLES.length);
  assert.equal(hasDitherPainter('feather'), false);
  assert.deepEqual(
    [...paintDither(new Uint32Array(w * h), w, h, 1, 'feather', PALETTE)],
    [...paintDither(new Uint32Array(w * h), w, h, 1, 'bayer', PALETTE)],
  );
});

test('halftone dots grow with the tone: each dot covers the share of its cell the tone asks for', () => {
  assert.equal(halftoneDotRadius(0), 0);
  for (const tone of [0.05, 0.2, 0.4, 0.7]) {
    const r = halftoneDotRadius(tone);
    assert.ok(Math.abs((Math.PI * r * r) / (HALFTONE_CELL * HALFTONE_CELL) - tone) < 1e-9, `area follows tone ${tone}`);
  }
  const split = (nx) => (nx < 0.5 ? 0.08 : 0.6);
  const dots = halftoneDots(240, 160, 0, { tone: split });
  const left = dots.filter((dot) => dot.x < 100);
  const right = dots.filter((dot) => dot.x > 140);
  assert.ok(left.length > 20 && right.length > 20);
  assert.ok(Math.max(...left.map((dot) => dot.r)) < Math.min(...right.map((dot) => dot.r)), 'brighter areas get bigger dots');
  const w = 240;
  const h = 160;
  const px = paintHalftone(new Uint32Array(w * h), w, h, 0, PALETTE, { tone: split });
  const coverage = (x0, x1) => {
    let lit = 0;
    for (let y = 20; y < h - 20; y += 1) for (let x = x0; x < x1; x += 1) if (px[y * w + x]) lit += 1;
    return lit / ((x1 - x0) * (h - 40));
  };
  assert.ok(Math.abs(coverage(10, 100) - 0.08) < 0.03, `dark side inks about 8% (${coverage(10, 100)})`);
  assert.ok(Math.abs(coverage(140, 230) - 0.6) < 0.06, `bright side inks about 60% (${coverage(140, 230)})`);
});

test('halftone dots sit on a screen turned to the print angle, and the tone stays calm behind text', () => {
  const a = (HALFTONE_ANGLE * Math.PI) / 180;
  for (const dot of halftoneDots(200, 300, STILL_TIME)) {
    const u = (dot.x * Math.cos(a) + dot.y * Math.sin(a)) / HALFTONE_CELL - 0.5;
    const v = (-dot.x * Math.sin(a) + dot.y * Math.cos(a)) / HALFTONE_CELL - 0.5;
    assert.ok(Math.abs(u - Math.round(u)) < 1e-6 && Math.abs(v - Math.round(v)) < 1e-6);
  }
  assert.equal(HALFTONE_ANGLE % 90 !== 0, true);
  let top = 0;
  let bottom = 0;
  for (let i = 0; i <= 20; i += 1) {
    top += halftoneTone(i / 20, 0.1, STILL_TIME);
    bottom += halftoneTone(i / 20, 0.95, STILL_TIME);
    for (let j = 0; j <= 20; j += 1) assert.ok(halftoneTone(i / 20, j / 20, STILL_TIME) <= 0.78, 'dots never merge into a solid fill');
  }
  assert.ok(top / 21 < 0.12, 'the top of the panel stays light');
  assert.ok(bottom > top * 2.5, 'the screen deepens toward the foot');
  const still = halftoneDots(120, 90, STILL_TIME).map((dot) => dot.r).join(',');
  assert.equal(halftoneDots(120, 90, STILL_TIME).map((dot) => dot.r).join(','), still);
  assert.notEqual(halftoneDots(120, 90, STILL_TIME + 4).map((dot) => dot.r).join(','), still);
});

test('motion changes the frame over time; the palette follows the theme tokens', () => {
  const a = paintDither(new Uint32Array(40 * 30), 40, 30, 1, 'ripple', PALETTE).join(',');
  const b = paintDither(new Uint32Array(40 * 30), 40, 30, 3, 'ripple', PALETTE).join(',');
  assert.notEqual(a, b);
  assert.deepEqual(parseRgbTriplet('12, 34, 56'), [12, 34, 56]);
  assert.deepEqual(parseRgbTriplet('', [1, 2, 3]), [1, 2, 3]);
  const light = ditherPalette([20, 20, 20], [0, 90, 200]);
  assert.notDeepEqual(light, PALETTE);
});

test('a theme can give the dither its own colours, and themes that do not keep their ink and accent', () => {
  const rootWith = (props) => ({ ownerDocument: { defaultView: { getComputedStyle: () => ({ getPropertyValue: (name) => props[name] ?? '' }) } } });
  const plain = { '--hermes-ink-rgb': '230,230,230', '--hermes-accent-rgb': '255, 120, 40' };
  assert.deepEqual(readThemePalette(rootWith(plain)), PALETTE);
  const own = { ...plain, '--hermes-dither-ink-rgb': '9, 36, 150', '--hermes-dither-accent-rgb': '79, 164, 251' };
  assert.deepEqual(readThemePalette(rootWith(own)), ditherPalette([9, 36, 150], [79, 164, 251]));
  const inkOnly = { ...plain, '--hermes-dither-ink-rgb': '9, 36, 150' };
  assert.deepEqual(readThemePalette(rootWith(inkOnly)), ditherPalette([9, 36, 150], [255, 120, 40]));
  const world = fakeCanvasWorld({ props: own });
  createDitherLayer({ canvas: world.canvas, root: world.root, pixel: 3, style: 'scanline', motion: false }).destroy();
  const expected = paintDither(new Uint32Array(30 * 20), 30, 20, STILL_TIME, 'scanline', ditherPalette([9, 36, 150], [79, 164, 251]));
  assert.deepEqual([...world.puts.at(-1)], [...expected]);
});

test('the layer paints the chosen style at the canvas resolution divided by the pixel size', () => {
  const world = fakeCanvasWorld();
  const layer = createDitherLayer({ canvas: world.canvas, root: world.root, pixel: 3, style: 'bayer', motion: false });
  assert.equal(world.canvas.width, 30);
  assert.equal(world.canvas.height, 20);
  layer.update({ style: 'scanline' });
  assert.equal(layer.style, 'scanline');
  const expected = paintDither(new Uint32Array(30 * 20), 30, 20, STILL_TIME, 'scanline', PALETTE);
  assert.deepEqual([...world.puts.at(-1)], [...expected]);
  const rasterFrames = world.puts.length;
  layer.update({ style: 'halftone' });
  assert.equal(world.canvas.width, 90);
  assert.equal(world.canvas.height, 60);
  assert.equal(world.puts.length, rasterFrames);
  assert.deepEqual(world.context.arcs, halftoneDots(90, 60, STILL_TIME).map(({ x, y, r }) => ({ x, y, r })));
  assert.deepEqual(world.context.fills, [paletteCss(PALETTE)[1]]);
  layer.update({ style: 'nonsense' });
  assert.equal(layer.style, 'bayer');
  assert.equal(world.canvas.width, 30);
  layer.destroy();
});

test('reduced motion forces one still frame and no animation loop', () => {
  const world = fakeCanvasWorld({ reduce: true });
  const layer = createDitherLayer({ canvas: world.canvas, root: world.root, style: 'rain', motion: true });
  assert.equal(layer.moving, false);
  assert.equal(layer.running, false);
  assert.equal(world.frames.length, 0);
  assert.ok(layer.frames >= 1);
  assert.equal(ditherIsMoving({ dither: true, motion: true }, { reducedMotion: true }), false);
  assert.equal(ditherIsMoving({ dither: true, motion: true }, { reducedMotion: false }), true);
  assert.equal(ditherIsMoving({ dither: false, motion: true }), false);
  layer.destroy();
});

test('motion runs a loop that stops while the panel is hidden and when switched to still', () => {
  const world = fakeCanvasWorld();
  const layer = createDitherLayer({ canvas: world.canvas, root: world.root, style: 'aurora', motion: true });
  assert.equal(layer.running, true);
  world.doc.hidden = true;
  world.docListeners.get('visibilitychange')();
  assert.equal(layer.running, false);
  world.doc.hidden = false;
  world.docListeners.get('visibilitychange')();
  assert.equal(layer.running, true);
  layer.update({ motion: false });
  assert.equal(layer.running, false);
  layer.update({ enabled: false });
  assert.equal(world.canvas.hidden, true);
  layer.destroy();
});

function settingsDom() {
  const start = html.indexOf('<div id="backdropSetting"');
  const end = html.indexOf('<div class="appearance-control-stack text-zoom-setting">');
  assert.ok(start > 0 && end > start);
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
  const shown = [];
  const rotation = {
    current: BACKGROUND_ART[1],
    async show(entry) { shown.push(entry); this.current = entry; return entry; },
    async reshuffle() { shown.push('reshuffle'); return this.current; },
  };
  return { dom, doc: dom.window.document, layers, createLayer, rotation, shown };
}

test('Settings shows every image, Shuffle, Upload and a live preview tile for each dither style', async () => {
  const world = settingsDom();
  const controller = createBackdropController({
    doc: world.doc,
    storage: memoryArea(),
    uploadStore: createBackdropUploadStore({ backend: memoryBackend() }),
    rotation: world.rotation,
    t: (key, params = {}) => `${key}${params.n ? `#${params.n}` : ''}`,
    createLayer: world.createLayer,
    createUrl: () => 'blob:example',
    revokeUrl: () => {},
  });
  await controller.init();
  const doc = world.doc;
  const root = doc.documentElement;
  assert.equal(root.dataset.backdropImage, 'on');
  assert.equal(root.dataset.backdropDither, 'bayer');
  assert.equal(root.dataset.backdropSource, 'shuffle');
  const art = [...doc.querySelectorAll('#backdropArtGrid [data-backdrop-art]')];
  assert.equal(art.length, BACKGROUND_ART.length);
  assert.equal(art[0].getAttribute('aria-label'), 'backdrop.art_item#1');
  assert.ok(art[0].querySelector('.backdrop-art-thumb').style.getPropertyValue('--backdrop-thumb').includes(BACKGROUND_ART[0]));
  assert.equal(doc.querySelector('[data-backdrop-choice="shuffle"]').getAttribute('aria-checked'), 'true');
  const styles = [...doc.querySelectorAll('#backdropStyleGrid [data-backdrop-style]')];
  assert.deepEqual(styles.map((node) => node.dataset.backdropStyle), [...DITHER_STYLES]);
  for (const node of styles) {
    assert.ok(node.querySelector('canvas'), 'each style has its own live canvas');
    assert.equal(node.querySelector('small').textContent, `backdrop.style_${node.dataset.backdropStyle}_hint`);
  }
  assert.equal(world.layers.filter((layer) => layer.options.watchVisibility).length, DITHER_STYLES.length + 3);
  assert.ok(doc.getElementById('backdropPreviewArt').style.getPropertyValue('--backdrop-thumb').includes(BACKGROUND_ART[1]));
});

test('Settings clicks save each choice and drive the panel and the shell dither', async () => {
  const world = settingsDom();
  const storage = memoryArea();
  const controller = createBackdropController({
    doc: world.doc,
    storage,
    uploadStore: createBackdropUploadStore({ backend: memoryBackend() }),
    rotation: world.rotation,
    createLayer: world.createLayer,
    createUrl: () => 'blob:example',
    revokeUrl: () => {},
  });
  await controller.init();
  const doc = world.doc;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const shell = world.layers.find((layer) => layer.options.canvas.id === 'backdropDither');
  doc.getElementById('backdropImageToggle').click();
  await settle();
  assert.equal(doc.documentElement.dataset.backdropImage, 'off');
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].image, false);
  assert.equal(doc.querySelector('[data-backdrop-art]').disabled, true);
  doc.getElementById('backdropImageToggle').click();
  await settle();
  doc.querySelectorAll('[data-backdrop-art]')[3].click();
  await settle();
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].source, 'builtin');
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].art, BACKGROUND_ART[3]);
  assert.ok(world.shown.includes(BACKGROUND_ART[3]));
  assert.equal(doc.querySelectorAll('[data-backdrop-art]')[3].getAttribute('aria-checked'), 'true');
  doc.querySelector('[data-backdrop-choice="shuffle"]').click();
  await settle();
  assert.equal(world.shown.at(-1), 'reshuffle');
  doc.querySelector('[data-backdrop-style="ripple"]').click();
  await settle();
  assert.equal(shell.state.style, 'ripple');
  assert.equal(doc.documentElement.dataset.backdropDither, 'ripple');
  doc.querySelector('[data-backdrop-motion="still"]').click();
  await settle();
  assert.equal(shell.state.motion, false);
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].motion, false);
  doc.getElementById('backdropDitherToggle').click();
  await settle();
  assert.equal(shell.state.enabled, false);
  assert.equal(doc.documentElement.dataset.backdropDither, 'off');
  assert.equal(doc.querySelector('[data-backdrop-style="ripple"]').disabled, true);
});

test('switching to Classic turns the default dither off but keeps a choice the user made', async () => {
  const world = settingsDom();
  const storage = memoryArea();
  const controller = createBackdropController({ doc: world.doc, storage, uploadStore: createBackdropUploadStore({ backend: memoryBackend() }), rotation: world.rotation, createLayer: world.createLayer });
  await controller.init();
  assert.equal(controller.setLook('classic').dither, false);
  assert.equal(world.doc.documentElement.dataset.backdropDither, 'off');
  assert.equal(controller.setLook('new').dither, true);
  await controller.choose({ dither: true });
  assert.equal(controller.setLook('classic').dither, true);
});

test('an upload becomes the background, a bad file is refused with a message, and removing it goes back to Shuffle', async () => {
  const world = settingsDom();
  const storage = memoryArea();
  const backend = memoryBackend();
  const revoked = [];
  const controller = createBackdropController({
    doc: world.doc,
    storage,
    uploadStore: createBackdropUploadStore({ backend }),
    rotation: world.rotation,
    t: (key) => `t:${key}`,
    createLayer: world.createLayer,
    createUrl: () => 'blob:mine',
    revokeUrl: (url) => revoked.push(url),
  });
  await controller.init();
  const doc = world.doc;
  const root = doc.documentElement;
  assert.equal(doc.getElementById('backdropUploadCell').hidden, true);
  assert.equal(await controller.takeUpload({ type: 'application/pdf', size: 30 }), false);
  assert.equal(doc.getElementById('backdropStatus').textContent, 't:backdrop.upload_type_error');
  assert.equal(await controller.takeUpload({ type: 'image/png', size: BACKDROP_UPLOAD_MAX_BYTES + 5 }), false);
  assert.equal(doc.getElementById('backdropStatus').textContent, 't:backdrop.upload_size_error');
  assert.equal(backend.record, undefined);
  assert.equal(await controller.takeUpload({ type: 'image/webp', size: 4000 }), true);
  assert.equal(root.dataset.backdropSource, 'upload');
  assert.equal(root.style.getPropertyValue('--backdrop-upload'), 'url("blob:mine")');
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].source, 'upload');
  assert.equal(doc.getElementById('backdropUploadCell').hidden, false);
  assert.equal(doc.getElementById('backdropUploadChoice').getAttribute('aria-checked'), 'true');
  assert.equal(doc.getElementById('backdropStatus').textContent, 't:backdrop.upload_saved');
  doc.getElementById('backdropUploadRemove').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(backend.record, undefined);
  assert.equal(root.dataset.backdropSource, 'shuffle');
  assert.equal(root.style.getPropertyValue('--backdrop-upload'), '');
  assert.equal(storage.data[BACKDROP_STORAGE_KEY].source, 'shuffle');
  assert.equal(doc.getElementById('backdropUploadCell').hidden, true);
  assert.deepEqual(revoked, ['blob:mine']);
});

test('a chosen built-in image is shown from the first paint instead of a shuffled one', async () => {
  const values = new Map();
  const root = { style: { setProperty(name, value) { values.set(name, value); } }, dataset: {} };
  const rotation = createBackgroundArtRotation({ root, storage: memoryArea(), random: () => 0, locks: null, preferred: async () => BACKGROUND_ART[6] });
  assert.equal(await rotation.ready, BACKGROUND_ART[6]);
  assert.equal(values.get('--background-art'), `url("${BACKGROUND_ART[6]}")`);
  await rotation.show(BACKGROUND_ART[2]);
  assert.equal(rotation.current, BACKGROUND_ART[2]);
  await rotation.show('https://example.com/not-ours.png');
  assert.equal(rotation.current, BACKGROUND_ART[2]);
  assert.notEqual(await rotation.reshuffle(), BACKGROUND_ART[2]);
  const shuffled = createBackgroundArtRotation({ root, storage: memoryArea(), random: () => 0, locks: null, preferred: async () => 'not-a-picture' });
  assert.ok(BACKGROUND_ART.includes(await shuffled.ready));
});

test('every Background string the panel shows is translated in all 21 locales', async () => {
  const keys = new Set([
    ...[...html.matchAll(/data-i18n(?:-title|-aria-label)?="(backdrop\.[^"]+)"/g)].map((match) => match[1]),
    ...[...panelSource.matchAll(/'(backdrop\.[a-z_]+)'/g)].map((match) => match[1]),
    'backdrop.art_item',
    ...DITHER_STYLES.flatMap((style) => [`backdrop.style_${style}`, `backdrop.style_${style}_hint`]),
  ]);
  assert.ok(keys.size >= 35, `found ${keys.size} keys`);
  assert.equal(SUPPORTED_LOCALES.length, 21);
  for (const key of keys) assert.equal(typeof english[key], 'string', `en has ${key}`);
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    for (const key of keys) {
      assert.equal(typeof messages[key], 'string', `${locale.id} has ${key}`);
      assert.ok(messages[key].trim(), `${locale.id} ${key} is not empty`);
    }
    if (locale.id !== 'en') {
      for (const key of ['backdrop.title', 'backdrop.dither', 'backdrop.style_halftone_hint', 'backdrop.reduced_motion']) {
        assert.notEqual(messages[key], english[key], `${locale.id} translates ${key}`);
      }
    }
    assert.match(messages['backdrop.art_item'], /\{n\}/);
  }
});

test('no dither style is a feather', () => {
  assert.ok(!DITHER_STYLES.some((style) => /feather|wing/i.test(style)));
  assert.doesNotMatch(read('extension/lib/backdrop-dither.mjs'), /feather/i);
});

test('the panel wires the Background controller into the look switch, storage and locale changes', () => {
  const panel = read('extension/sidepanel.js');
  const setPanelStyle = panel.slice(panel.indexOf('async function setPanelStyle('), panel.indexOf('\n}\n', panel.indexOf('async function setPanelStyle(')));
  assert.match(setPanelStyle, /backdropController\.setLook\(currentPanelStyle\)/);
  assert.match(panel, /preferred: async \(\) => \{\s*const choices = await readBackdropChoices/);
  assert.match(panel, /storage\?\.onChanged\?\.addListener\?\.\(\(changes, area\) => backdropController\.storageChanged\(changes, area\)\)/);
  assert.match(panel, /subscribeLocale\(\(\) => backdropController\.renderText\(\)\)/);
  assert.match(html, /<main class="shell">\s*<canvas id="backdropDither" class="backdrop-dither" aria-hidden="true" hidden><\/canvas>/);
  assert.match(html, /<link rel="stylesheet" href="lib\/backdrop\.css" \/>/);
});
