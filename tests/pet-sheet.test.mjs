import test from 'node:test';
import assert from 'node:assert/strict';
import { PET_ROWS, PET_STATES, derivePetState, leadingFrames, petFrameAt, petFrameRect, petSheetLayout, petStateFrameLimit, petStateRow } from '../extension/lib/pet-sheet.mjs';
import { containSize, opaqueBounds, resampleArea, unionBounds } from '../extension/lib/pet-pixels.mjs';
import { listZipEntries, readPetSheetFromZip } from '../extension/lib/pet-zip.mjs';
import { readPetSheet } from '../extension/lib/pet-stage.mjs';
import { TEST_PETS, encodePng, encodeZip, testPetFiles, testSheet } from './lib/test-pets.mjs';

function decoded(sheet) {
  return {
    width: sheet.width,
    height: sheet.height,
    pixels({ x, y, w, h }) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row += 1) {
        const from = ((y + row) * sheet.width + x) * 4;
        data.set(sheet.data.subarray(from, from + w * 4), row * w * 4);
      }
      return { data, width: w, height: h };
    },
    close() {},
  };
}

test('both Petdex sheet sizes are read from the sheet itself', () => {
  const one = petSheetLayout({ width: 1536, height: 1872 });
  assert.deepEqual([one.columns, one.rows, one.frameW, one.frameH, one.version], [8, 9, 192, 208, 1]);
  const two = petSheetLayout({ width: 1536, height: 2288 });
  assert.deepEqual([two.columns, two.rows, two.frameW, two.frameH, two.version], [8, 11, 192, 208, 2]);
});

test('scaled sheets keep the grid of the size they were made from', () => {
  for (const scale of [0.25, 0.5, 1.5, 2]) {
    const one = petSheetLayout({ width: 1536 * scale, height: 1872 * scale });
    assert.deepEqual([one.columns, one.rows, one.frameW, one.frameH], [8, 9, 192 * scale, 208 * scale]);
    const two = petSheetLayout({ width: 1536 * scale, height: 2288 * scale });
    assert.deepEqual([two.columns, two.rows], [8, 11]);
  }
  const uneven = petSheetLayout({ width: 1000, height: 1219 });
  assert.deepEqual([uneven.columns, uneven.rows], [8, 9]);
});

test('the version in the Petdex list settles a sheet whose shape is slightly off', () => {
  assert.equal(petSheetLayout({ width: 1536, height: 1960 }).rows, 1);
  assert.equal(petSheetLayout({ width: 1536, height: 1960, version: 1 }).rows, 9);
  assert.equal(petSheetLayout({ width: 1536, height: 2200, version: 2 }).rows, 11);
  assert.equal(petSheetLayout({ width: 1536, height: 1872, version: 2 }).rows, 9);
});

test('older Hermes sheets and plain pictures still give a face', () => {
  const old = petSheetLayout({ width: 1728, height: 1664 });
  assert.deepEqual([old.columns, old.rows, petStateRow(old, 'running'), petStateRow(old, 'jumping'), petStateRow(old, 'waiting')], [9, 8, 2, 5, -1]);
  const plain = petSheetLayout({ width: 400, height: 400 });
  assert.deepEqual([plain.columns, plain.rows, petStateRow(plain, 'idle'), petStateRow(plain, 'failed')], [1, 1, 0, -1]);
  assert.equal(petSheetLayout({ width: 0, height: 10 }), null);
});

test('cells cover the sheet with no gap and no overlap, also when they are not whole pixels', () => {
  for (const [width, height] of [[1536, 1872], [1000, 1219], [777, 947]]) {
    const layout = petSheetLayout({ width, height });
    for (let row = 0; row < layout.rows; row += 1) {
      let x = 0;
      for (let column = 0; column < layout.columns; column += 1) {
        const cell = petFrameRect(layout, row, column);
        assert.equal(cell.x, x);
        x += cell.w;
        assert.ok(cell.y + cell.h <= height);
      }
      assert.equal(x, width);
    }
  }
});

test('states use the Petdex rows and timing', () => {
  const layout = petSheetLayout({ width: 1536, height: 1872 });
  const expected = { idle: [0, 6, 1100], waving: [3, 4, 700], jumping: [4, 5, 840], failed: [5, 8, 1220], waiting: [6, 6, 1010], running: [7, 6, 820], review: [8, 6, 1030] };
  for (const [state, [row, frames, loopMs]] of Object.entries(expected)) {
    assert.equal(petStateRow(layout, state), row, state);
    assert.equal(petStateFrameLimit(layout, state), frames, state);
    assert.equal(PET_STATES[state].loopMs, loopMs, state);
  }
  assert.equal(PET_ROWS.length, 9);
});

test('a row ends at its first empty cell', () => {
  assert.equal(leadingFrames([255, 200, 90, 0, 255]), 3);
  assert.equal(leadingFrames([255, 8, 255]), 1);
  assert.equal(leadingFrames([0, 255]), 0);
  assert.equal(leadingFrames(), 0);
});

test('frames follow the clock and say when the next one is due', () => {
  assert.deepEqual(petFrameAt({ frames: 4, loopMs: 800, elapsed: 0 }), { frame: 0, nextIn: 200 });
  assert.deepEqual(petFrameAt({ frames: 4, loopMs: 800, elapsed: 250 }), { frame: 1, nextIn: 150 });
  assert.deepEqual(petFrameAt({ frames: 4, loopMs: 800, elapsed: 1650 }), { frame: 0, nextIn: 150 });
  assert.deepEqual(petFrameAt({ frames: 1, loopMs: 800, elapsed: 500 }), { frame: 0, nextIn: Infinity });
});

test('what the agent is doing picks the state in the order Hermes uses', () => {
  assert.equal(derivePetState(), 'idle');
  assert.equal(derivePetState({ busy: true }), 'running');
  assert.equal(derivePetState({ busy: true, reasoning: true }), 'review');
  assert.equal(derivePetState({ busy: true, reasoning: true, tool: true }), 'running');
  assert.equal(derivePetState({ busy: true, tool: true, awaiting: true }), 'waiting');
  assert.equal(derivePetState({ awaiting: true, finished: true }), 'waving');
  assert.equal(derivePetState({ finished: true, celebrate: true }), 'jumping');
  assert.equal(derivePetState({ celebrate: true, failed: true }), 'failed');
});

test('every drawn test sheet yields all its states', () => {
  for (const slug of Object.keys(TEST_PETS)) {
    for (const options of [{ scale: 2 }, { scale: 2, version: 2 }, { scale: 1 }]) {
      const facts = readPetSheet(decoded(testSheet(slug, options)));
      assert.equal(facts.layout.rows, options.version === 2 ? 11 : 9);
      assert.deepEqual(Object.fromEntries(Object.entries(facts.states).map(([state, entry]) => [state, entry.frames])), { idle: 6, running: 6, review: 6, waiting: 6, waving: 4, jumping: 5, failed: 8 });
      assert.ok(facts.crop.w <= facts.layout.frameW && facts.crop.h <= facts.layout.frameH);
    }
  }
  const old = readPetSheet(decoded(testSheet('sprout', { scale: 2, legacy: true })));
  assert.equal(old.states.waiting, undefined);
  assert.equal(old.states.running.row, 2);
});

test('an empty sheet is no pet', () => {
  assert.equal(readPetSheet(decoded({ width: 192, height: 234, data: new Uint8ClampedArray(192 * 234 * 4) })), null);
});

test('bounds ignore near transparent dust and a pet stands on the bottom of its box', () => {
  const data = new Uint8ClampedArray(6 * 5 * 4);
  data[(0 * 6 + 0) * 4 + 3] = 8;
  data[(2 * 6 + 1) * 4 + 3] = 255;
  data[(3 * 6 + 4) * 4 + 3] = 40;
  assert.deepEqual(opaqueBounds({ data, width: 6, height: 5 }), { empty: false, maxAlpha: 255, x: 1, y: 2, w: 4, h: 2 });
  assert.deepEqual(unionBounds([{ empty: true }, { x: 1, y: 2, w: 4, h: 2 }, { x: 0, y: 3, w: 2, h: 4 }]), { x: 0, y: 2, w: 5, h: 5 });
  assert.equal(unionBounds([{ empty: true }]), null);
  assert.deepEqual(containSize(192, 208, 28, 28), { w: 26, h: 28, x: 1, y: 0 });
  assert.deepEqual(containSize(200, 100, 28, 28), { w: 28, h: 14, x: 0, y: 14 });
});

test('resizing keeps flat pixel colors exact and never darkens an edge', () => {
  const source = { width: 4, height: 4, data: new Uint8ClampedArray(64) };
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 2; x += 1) source.data.set([200, 40, 10, 255], (y * 4 + x) * 4);
  const up = resampleArea(source, 8, 8);
  assert.deepEqual([...up.data.subarray(0, 4)], [200, 40, 10, 255]);
  assert.deepEqual([...up.data.subarray(4 * 4, 4 * 4 + 4)], [0, 0, 0, 0]);
  const down = resampleArea(source, 1, 1);
  assert.deepEqual([...down.data.subarray(0, 3)], [200, 40, 10]);
  assert.ok(Math.abs(down.data[3] - 127.5) <= 1);
});

test('a pet exported by Hermes is read from its zip, packed or stored', async () => {
  for (const store of [false, true]) {
    const zip = new Uint8Array(encodeZip(testPetFiles('ember', { scale: 1, version: 2 }), { store }));
    assert.deepEqual(listZipEntries(zip).map((entry) => entry.name), ['pet.json', 'spritesheet.png']);
    const blob = await readPetSheetFromZip(zip);
    assert.equal(blob.type, 'image/png');
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array(encodePng(testSheet('ember', { scale: 1, version: 2 }))));
  }
});

test('a zip can name its sheet, and a broken zip gives nothing', async () => {
  const sheet = encodePng(testSheet('drift', { scale: 1 }));
  const named = await readPetSheetFromZip(new Uint8Array(encodeZip([['drift/pet.json', '{"spritesheetPath":"art/look.png"}'], ['drift/look.png', sheet], ['drift/sprite.png', Buffer.from('x')]])));
  assert.equal(named.size, sheet.length);
  assert.equal(await readPetSheetFromZip(new Uint8Array(encodeZip([['readme.txt', 'hi']]))), null);
  assert.equal(await readPetSheetFromZip(new Uint8Array(40)), null);
});
