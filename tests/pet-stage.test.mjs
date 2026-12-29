import test from 'node:test';
import assert from 'node:assert/strict';
import { PET_FACE_CLASS, PET_REACTION_MS, createPetStage } from '../extension/lib/pet-stage.mjs';
import { testSheet } from './lib/test-pets.mjs';

class FakeCanvas {
  constructor(doc) {
    this.ownerDocument = doc;
    this.dataset = {};
    this.children = [];
    this.isConnected = false;
    this.width = 0;
    this.height = 0;
    this.drawn = [];
    this.context = {
      clearRect: () => {},
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: () => {},
      drawImage: (source, x) => this.drawn.push(x / this.stripWidth(source)),
      imageSmoothingEnabled: true,
    };
  }

  stripWidth(source) {
    return source.width / (this.frames || 6);
  }

  setAttribute() {}

  getContext() {
    return this.context;
  }

  getBoundingClientRect() {
    return { width: 32, height: 32 };
  }
}

function room() {
  const box = { children: [], classes: new Set(), replaceChildren(...nodes) { box.children = nodes; for (const node of nodes) node.isConnected = true; } };
  box.classList = { add: (name) => box.classes.add(name) };
  return box;
}

function stageRoom({ reduced = false, still = false, slugs = {} } = {}) {
  let at = 0;
  let nextId = 0;
  const timers = new Map();
  const listeners = new Map();
  const views = [];
  const sizes = [];
  const loads = [];
  const decodes = [];
  const listen = (name, task) => listeners.set(name, [...(listeners.get(name) || []), task]);
  const motion = { matches: reduced, addEventListener: (_name, task) => listen('motion', task) };
  const doc = { hidden: false, addEventListener: listen, createElement: () => new FakeCanvas(doc) };
  doc.defaultView = {
    devicePixelRatio: 2,
    matchMedia: () => motion,
    addEventListener: listen,
    Image: class { addEventListener() {} },
    IntersectionObserver: class {
      constructor(task) { this.task = task; this.seen = new Set(); views.push(this); }
      observe(node) { this.seen.add(node); }
      unobserve(node) { this.seen.delete(node); }
    },
    ResizeObserver: class {
      constructor(task) { this.task = task; this.seen = new Set(); sizes.push(this); }
      observe(node) { this.seen.add(node); }
      unobserve(node) { this.seen.delete(node); }
    },
  };
  const settings = { still };
  const stage = createPetStage({
    doc,
    animate: () => !settings.still,
    now: () => at,
    setTimer: (task, ms) => { nextId += 1; timers.set(nextId, { task, due: at + ms }); return nextId; },
    clearTimer: (id) => timers.delete(id),
    loadSheet: async (pet) => { loads.push(pet.key); return slugs[pet.key] === null ? null : { key: pet.key }; },
    decode: async (blob) => {
      decodes.push(blob.key);
      const sheet = testSheet(blob.key, slugs[blob.key] || { scale: 2 });
      return {
        width: sheet.width,
        height: sheet.height,
        pixels({ x, y, w, h }) {
          const data = new Uint8ClampedArray(w * h * 4);
          for (let row = 0; row < h; row += 1) data.set(sheet.data.subarray(((y + row) * sheet.width + x) * 4, ((y + row) * sheet.width + x + w) * 4), row * w * 4);
          return { width: w, height: h, data };
        },
        close: () => decodes.push(`closed ${blob.key}`),
      };
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const show = (canvas, seen = true) => views[0].task([{ target: canvas, isIntersecting: seen }]);
  const size = (canvas, width = 32, height = 32) => sizes[0].task([{ target: canvas, contentRect: { width, height } }]);
  const frameTimers = () => [...timers.values()].filter((entry) => entry.due - at < 2_000);
  async function advance(ms) {
    const until = at + ms;
    for (;;) {
      const [id, entry] = [...timers].filter(([, item]) => item.due <= until).sort((left, right) => left[1].due - right[1].due)[0] || [];
      if (!entry) break;
      timers.delete(id);
      at = Math.max(at, entry.due);
      entry.task();
      await settle();
    }
    at = until;
  }
  async function place(pet, options) {
    const container = room();
    const canvas = stage.mount(container, { slug: pet, key: pet, version: 1, icon: '' }, options);
    show(canvas);
    size(canvas);
    await settle();
    await settle();
    return { container, canvas };
  }
  const fire = (name, event) => { for (const task of listeners.get(name) || []) task(event); };
  return { doc, stage, settings, motion, loads, decodes, views, sizes, timers, frameTimers, advance, place, show, size, settle, fire };
}

test('a pet is drawn at the exact pixels of its box and walks through its frames on time', async () => {
  const view = stageRoom();
  const { container, canvas } = await view.place('sprout', { agent: 'a' });
  assert.deepEqual([canvas.width, canvas.height], [64, 64]);
  assert.ok(container.classes.has(PET_FACE_CLASS));
  assert.equal(canvas.context.imageSmoothingEnabled, false);
  assert.equal(canvas.dataset.petState, 'idle');
  await view.advance(1_100);
  assert.deepEqual(canvas.drawn.slice(0, 7).map(Math.round), [0, 1, 2, 3, 4, 5, 0]);
});

test('every pet shares one timer, one sheet and one decode', async () => {
  const view = stageRoom();
  for (let count = 0; count < 12; count += 1) await view.place('sprout', { agent: `a${count}` });
  await view.place('ember', { agent: 'b' });
  assert.deepEqual(view.loads, ['sprout', 'ember']);
  assert.deepEqual(view.decodes, ['sprout', 'ember']);
  assert.equal(view.frameTimers().length, 1);
  await view.advance(3_000);
  assert.equal(view.frameTimers().length, 1);
});

test('the big decoded sheet is let go soon, the small frames stay', async () => {
  const view = stageRoom();
  const { canvas } = await view.place('sprout', { agent: 'a' });
  await view.advance(9_000);
  assert.deepEqual(view.decodes, ['sprout', 'closed sprout']);
  const before = canvas.drawn.length;
  await view.advance(1_100);
  assert.ok(canvas.drawn.length >= before + 5);
  assert.deepEqual(view.decodes, ['sprout', 'closed sprout']);
});

test('nothing runs while the panel is hidden or the pet is out of view', async () => {
  const view = stageRoom();
  const { canvas } = await view.place('sprout', { agent: 'a' });
  assert.equal(view.stage.running(), true);
  view.doc.hidden = true;
  view.fire('visibilitychange');
  assert.equal(view.stage.running(), false);
  view.doc.hidden = false;
  view.fire('visibilitychange');
  assert.equal(view.stage.running(), true);
  view.show(canvas, false);
  assert.equal(view.stage.running(), false);
  view.show(canvas);
  assert.equal(view.stage.running(), true);
});

test('reduced motion and the still setting show the first frame and need no timer', async () => {
  for (const options of [{ reduced: true }, { still: true }]) {
    const view = stageRoom(options);
    const { canvas } = await view.place('sprout', { agent: 'a' });
    view.stage.setActivity('a', { busy: true });
    await view.settle();
    assert.equal(canvas.dataset.petState, 'idle');
    assert.deepEqual([...new Set(canvas.drawn)], [0]);
    assert.equal(view.stage.running(), false);
    view.settings.still = false;
    view.motion.matches = false;
    view.stage.refresh();
    await view.settle();
    assert.equal(view.stage.running(), true);
  }
});

test('a pet follows its own agent through a turn and rests again', async () => {
  const view = stageRoom();
  const { canvas } = await view.place('sprout', { agent: 'a' });
  const other = await view.place('ember', { agent: 'b' });
  const seen = async (flags) => {
    view.stage.setActivity('a', flags);
    await view.settle();
    return canvas.dataset.petState;
  };
  assert.equal(await seen({ busy: true }), 'running');
  assert.equal(await seen({ reasoning: true }), 'review');
  assert.equal(await seen({ tool: true }), 'running');
  assert.equal(await seen({ awaiting: true }), 'waiting');
  assert.equal(await seen({ busy: false }), 'idle');
  assert.equal(other.canvas.dataset.petState, 'idle');
  view.stage.react('a', 'failed');
  await view.settle();
  assert.equal(canvas.dataset.petState, 'failed');
  await view.advance(PET_REACTION_MS + 20);
  assert.equal(canvas.dataset.petState, 'idle');
  view.stage.react('a', 'waving');
  await view.settle();
  assert.equal(canvas.dataset.petState, 'waving');
  assert.equal(await seen({ busy: true }), 'running');
});

test('a pet beside an old reply stays calm while a new turn runs', async () => {
  const view = stageRoom();
  let newest = false;
  const { canvas } = await view.place('sprout', { agent: 'a', follows: () => newest });
  view.stage.setActivity('a', { busy: true });
  await view.settle();
  assert.equal(canvas.dataset.petState, 'idle');
  newest = true;
  view.stage.refresh();
  await view.settle();
  assert.equal(canvas.dataset.petState, 'running');
});

test('drawing the same face again keeps its canvas, another pet replaces it, a removed one is let go', async () => {
  const view = stageRoom();
  const { container, canvas } = await view.place('sprout', { agent: 'a' });
  assert.equal(view.stage.mount(container, { slug: 'sprout', key: 'sprout', version: 1 }, { agent: 'a' }), canvas);
  assert.equal(view.stage.count(), 1);
  canvas.isConnected = false;
  const next = view.stage.mount(container, { slug: 'ember', key: 'ember', version: 1 }, { agent: 'a' });
  assert.notEqual(next, canvas);
  view.stage.refresh();
  assert.equal(view.stage.count(), 1);
  assert.equal(view.views[0].seen.has(canvas), false);
  assert.equal(view.sizes[0].seen.has(canvas), false);
});

test('a sheet that could not be loaded is asked for again later', async () => {
  const slugs = { sprout: null };
  const view = stageRoom({ slugs });
  const { canvas } = await view.place('sprout', { agent: 'a' });
  assert.equal(canvas.dataset.petState, undefined);
  delete slugs.sprout;
  view.stage.retry();
  await view.settle();
  await view.settle();
  assert.equal(canvas.dataset.petState, 'idle');
  assert.deepEqual(view.loads, ['sprout', 'sprout']);
});

test('all pets keep showing when many different ones are on screen at many sizes', async () => {
  const view = stageRoom();
  const faces = [];
  for (let count = 0; count < 40; count += 1) {
    const { canvas } = await view.place(['sprout', 'ember', 'drift'][count % 3], { agent: `a${count}` });
    view.size(canvas, 20 + count, 20 + count);
    faces.push(canvas);
  }
  await view.settle();
  await view.advance(500);
  assert.ok(faces.every((canvas) => canvas.dataset.petState === 'idle'));
  assert.ok(faces.every((canvas) => canvas.drawn.length > 1));
});
