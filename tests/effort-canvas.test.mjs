import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EFFORT_CANVAS_STYLES,
  drawEffortFrame,
  effortGeometry,
  effortHead,
  effortPalette,
  isEffortCanvasStyle,
  kickEffortMotion,
  parseCssColor,
  stepEffortMotion,
} from '../extension/lib/effort-canvas.mjs';

const palette = effortPalette({ paper: [16, 18, 26], ink: [236, 232, 222], color: [120, 150, 255] });

function frame(kind, pos, extra = {}) {
  const width = 80;
  const height = 15;
  const data = new Uint8ClampedArray(width * height * 4);
  drawEffortFrame(data, width, height, { kind, count: 7, pos, still: true, palette, ...extra });
  return data;
}

const litColumns = (data, width = 80, height = 15) => {
  const columns = new Set();
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3] > 0) columns.add(x);
  return columns;
};

test('the five drawn styles are named and recognised', () => {
  assert.deepEqual(EFFORT_CANVAS_STYLES, ['sparks', 'wave', 'dither', 'bars', 'stars']);
  for (const kind of EFFORT_CANVAS_STYLES) assert.equal(isEffortCanvasStyle(kind), true);
  assert.equal(isEffortCanvasStyle('slider'), false);
  assert.equal(isEffortCanvasStyle('buttons'), false);
});

test('every style draws, and a still frame is the same every time', () => {
  for (const kind of EFFORT_CANVAS_STYLES) {
    const first = frame(kind, 0.5);
    assert.ok(litColumns(first).size > 20, kind);
    assert.deepEqual(frame(kind, 0.5), first, kind);
  }
});

test('more effort lights more of the track', () => {
  for (const kind of EFFORT_CANVAS_STYLES) {
    const low = frame(kind, 0);
    const high = frame(kind, 1);
    assert.notDeepEqual(low, high, kind);
  }
});

test('the head sits where the range input puts its thumb', () => {
  const g = effortGeometry(80, 15, 7);
  assert.equal(effortHead(g, 0), g.m);
  assert.equal(effortHead(g, 1), g.m + g.span);
  assert.equal(effortHead(g, 2), g.m + g.span);
  assert.equal(g.m, 2);
});

test('theme colours are read from hex, rgb and color(srgb) values', () => {
  const fallback = [1, 2, 3];
  assert.deepEqual(parseCssColor('#ff8000', fallback), [255, 128, 0]);
  assert.deepEqual(parseCssColor('#f80', fallback), [255, 136, 0]);
  assert.deepEqual(parseCssColor('rgb(10, 20, 30)', fallback), [10, 20, 30]);
  assert.deepEqual(parseCssColor('rgba(10 20 30 / 0.5)', fallback), [10, 20, 30]);
  assert.deepEqual(parseCssColor('color(srgb 1 0.5 0)', fallback), [255, 128, 0]);
  assert.deepEqual(parseCssColor('', fallback), fallback);
  assert.deepEqual(parseCssColor('var(--x)', fallback), fallback);
});

test('motion springs to the target and settles', () => {
  let motion = { kind: 'wave', pos: 0, target: 1, vel: 0, t: 0, flash: 0, sparks: [], ripples: [], still: false };
  for (let i = 0; i < 240; i += 1) motion = stepEffortMotion(motion, 1 / 60, () => 0.99);
  assert.ok(Math.abs(motion.pos - 1) < 0.01);
  assert.ok(Math.abs(motion.vel) < 0.05);
});

test('a commit throws sparks and a ripple, and reduced motion clears them at once', () => {
  const base = { kind: 'sparks', pos: 1, target: 1, vel: 0, t: 0, flash: 0, sparks: [], ripples: [], still: false };
  const kicked = kickEffortMotion(base, { x: 40, y: 7 }, () => 0.5);
  assert.equal(kicked.sparks.length, 58);
  assert.equal(kicked.ripples.length, 1);
  assert.equal(kicked.flash, 1);
  const still = stepEffortMotion({ ...kicked, still: true }, 1 / 60);
  assert.deepEqual([still.sparks.length, still.ripples.length, still.flash, still.pos], [0, 0, 0, 1]);
  assert.equal(kickEffortMotion({ ...base, still: true }, { x: 1, y: 1 }).sparks.length, 0);
});

test('sparks fade out and are dropped', () => {
  let motion = kickEffortMotion({ kind: 'wave', pos: 0.5, target: 0.5, vel: 0, t: 0, flash: 0, sparks: [], ripples: [], still: false }, { x: 10, y: 5 }, () => 0.5);
  for (let i = 0; i < 60; i += 1) motion = stepEffortMotion(motion, 1 / 60, () => 0.99);
  assert.equal(motion.sparks.length, 0);
  assert.equal(motion.ripples.length, 0);
});
