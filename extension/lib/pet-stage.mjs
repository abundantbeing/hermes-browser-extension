import { containSize, opaqueBounds, resampleArea, unionBounds } from './pet-pixels.mjs';
import { PET_STATES, derivePetState, leadingFrames, petFrameAt, petFrameRect, petSheetLayout, petStateFrameLimit, petStateRow } from './pet-sheet.mjs';

const DECODED_IDLE_MS = 8_000;
const UNATTACHED_MS = 10_000;
const STRIP_LIMIT = 96;
const MIN_WAIT_MS = 16;
export const PET_REACTION_MS = 1_600;
export const PET_FACE_CLASS = 'has-pet';

export async function decodePetSheet(blob, { doc = globalThis.document, createBitmap = globalThis.createImageBitmap?.bind(globalThis) } = {}) {
  const bitmap = await createBitmap(blob);
  const scratch = doc.createElement('canvas');
  return {
    width: bitmap.width,
    height: bitmap.height,
    pixels({ x, y, w, h }) {
      if (scratch.width !== w) scratch.width = w;
      if (scratch.height !== h) scratch.height = h;
      const context = scratch.getContext('2d', { willReadFrequently: true });
      context.clearRect(0, 0, w, h);
      context.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
      return context.getImageData(0, 0, w, h);
    },
    close() {
      bitmap.close?.();
    },
  };
}

export function paintPetPicture(canvas, picture, width, height) {
  const doc = canvas.ownerDocument;
  const ratio = doc.defaultView?.devicePixelRatio || 1;
  const boxW = Math.round(width * ratio);
  const boxH = Math.round(height * ratio);
  const pixels = pictureCut(doc, picture);
  if (!pixels) return false;
  canvas.width = boxW;
  canvas.height = boxH;
  putFitted(canvas.getContext('2d'), pixels, boxW, boxH);
  return true;
}

function pictureCut(doc, picture) {
  if (!picture?.complete || !picture.naturalWidth) return null;
  const canvas = doc.createElement('canvas');
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(picture, 0, 0);
  const bounds = opaqueBounds(context.getImageData(0, 0, canvas.width, canvas.height));
  return bounds.empty ? null : context.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
}

function putFitted(context, pixels, boxW, boxH) {
  const fit = containSize(pixels.width, pixels.height, boxW, boxH);
  const image = context.createImageData(fit.w, fit.h);
  image.data.set(resampleArea(pixels, fit.w, fit.h).data);
  context.putImageData(image, fit.x, fit.y);
}

export function readPetSheet(decoded, { version = 0 } = {}) {
  const layout = petSheetLayout({ width: decoded.width, height: decoded.height, version });
  if (!layout) return null;
  const states = {};
  const boxes = [];
  for (const state of Object.keys(PET_STATES)) {
    const row = petStateRow(layout, state);
    if (row < 0) continue;
    const alphas = [];
    for (let column = 0; column < petStateFrameLimit(layout, state); column += 1) {
      const bounds = opaqueBounds(decoded.pixels(petFrameRect(layout, row, column)));
      alphas.push(bounds.maxAlpha);
      if (bounds.empty) break;
      boxes.push(bounds);
    }
    const frames = leadingFrames(alphas);
    if (frames) states[state] = { row, frames, loopMs: PET_STATES[state].loopMs };
  }
  return states.idle ? { layout, states, crop: unionBounds(boxes) } : null;
}

export function createPetStage({
  doc = globalThis.document,
  loadSheet = async () => null,
  decode = (blob) => decodePetSheet(blob, { doc }),
  animate = () => true,
  now = () => performance.now(),
  setTimer = (task, ms) => globalThis.setTimeout(task, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) {
  const win = doc.defaultView || globalThis;
  const sheets = new Map();
  const sprites = new Map();
  const activity = new Map();
  let timer = 0;
  let views = null;
  let sizes = null;

  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const moving = () => animate() === true && reduced?.matches !== true;

  function spriteState(sprite) {
    if (sprite.pose) return { state: sprite.pose, since: sprite.poseSince };
    const current = activity.get(sprite.agent);
    if (!current || sprite.follows?.() === false) return { state: 'idle', since: 0 };
    return { state: current.state, since: current.since };
  }

  function sheetFor(pet) {
    const known = sheets.get(pet.key);
    if (known) return known;
    const sheet = { key: pet.key, version: pet.version || 0, facts: null, blob: null, decoded: null, closeTimer: 0, strips: new Map(), pending: new Set(), ready: null };
    sheet.ready = (async () => {
      sheet.blob = await loadSheet(pet);
      if (!sheet.blob) return false;
      const decoded = await openDecoded(sheet);
      sheet.facts = readPetSheet(decoded, { version: sheet.version });
      return Boolean(sheet.facts);
    })().catch(() => false).then((ok) => {
      if (!ok && sheets.get(pet.key) === sheet) sheets.delete(pet.key);
      return ok;
    });
    sheets.set(pet.key, sheet);
    return sheet;
  }

  async function openDecoded(sheet) {
    clearTimer(sheet.closeTimer);
    sheet.decoded ||= decode(sheet.blob);
    const job = sheet.decoded;
    const decoded = await job;
    clearTimer(sheet.closeTimer);
    sheet.closeTimer = setTimer(() => {
      if (sheet.decoded !== job) return;
      sheet.decoded = null;
      decoded.close();
    }, DECODED_IDLE_MS);
    return decoded;
  }

  function trimStrips() {
    let total = 0;
    for (const sheet of sheets.values()) total += sheet.strips.size;
    if (total <= STRIP_LIMIT) return;
    const used = new Set([...sprites.values()].map((sprite) => sprite.strip));
    for (const sheet of sheets.values()) {
      for (const [key, strip] of sheet.strips) {
        if (total <= STRIP_LIMIT) return;
        if (used.has(strip)) continue;
        sheet.strips.delete(key);
        total -= 1;
      }
    }
  }

  function bakeStrip(sheet, decoded, state, boxW, boxH) {
    const { layout, states, crop } = sheet.facts;
    const entry = states[state];
    const fit = containSize(crop.w, crop.h, boxW, boxH);
    const canvas = doc.createElement('canvas');
    canvas.width = fit.w * entry.frames;
    canvas.height = fit.h;
    const context = canvas.getContext('2d');
    for (let frame = 0; frame < entry.frames; frame += 1) {
      const cell = petFrameRect(layout, entry.row, frame);
      const cut = decoded.pixels({ x: cell.x + crop.x, y: cell.y + crop.y, w: crop.w, h: crop.h });
      const small = resampleArea(cut, fit.w, fit.h);
      const image = context.createImageData(fit.w, fit.h);
      image.data.set(small.data);
      context.putImageData(image, frame * fit.w, 0);
    }
    return { canvas, frames: entry.frames, loopMs: entry.loopMs, state, ...fit };
  }

  function stripFor(sheet, state, boxW, boxH) {
    const shown = sheet.facts.states[state] ? state : 'idle';
    const key = `${shown}|${boxW}x${boxH}`;
    const strip = sheet.strips.get(key);
    if (strip) return strip;
    if (!sheet.pending.has(key)) {
      sheet.pending.add(key);
      void openDecoded(sheet).then((decoded) => {
        sheet.strips.set(key, bakeStrip(sheet, decoded, shown, boxW, boxH));
        run();
        trimStrips();
      }).catch(() => undefined).finally(() => sheet.pending.delete(key));
    }
    return null;
  }

  function clearSprite(sprite) {
    sprite.context ||= sprite.canvas.getContext('2d');
    sprite.context.imageSmoothingEnabled = false;
    sprite.context.clearRect(0, 0, sprite.width, sprite.height);
    return sprite.context;
  }

  function paintStill(sprite) {
    if (sprite.strip || !sprite.width) return;
    sprite.stillPixels ||= pictureCut(doc, sprite.still);
    if (sprite.stillPixels) putFitted(clearSprite(sprite), sprite.stillPixels, sprite.width, sprite.height);
  }

  function paint(sprite, at) {
    const { sheet } = sprite;
    if (!sheet?.facts || !sprite.width || !sprite.height) return Infinity;
    const live = moving();
    const { state, since } = live ? spriteState(sprite) : { state: 'idle', since: 0 };
    const strip = stripFor(sheet, state, sprite.width, sprite.height) || sprite.strip;
    if (!strip) return Infinity;
    const { frame, nextIn } = live ? petFrameAt({ frames: strip.frames, loopMs: strip.loopMs, elapsed: at - since }) : { frame: 0, nextIn: Infinity };
    if (sprite.strip !== strip || sprite.frame !== frame || sprite.stale) {
      clearSprite(sprite).drawImage(strip.canvas, frame * strip.w, 0, strip.w, strip.h, strip.x, strip.y, strip.w, strip.h);
      sprite.strip = strip;
      sprite.frame = frame;
      sprite.stale = false;
      sprite.canvas.dataset.petState = strip.state;
    }
    return nextIn;
  }

  function settleReactions(at) {
    let next = Infinity;
    for (const [agent, current] of activity) {
      if (!current.reaction) continue;
      const left = current.until - at;
      if (left > 0) next = Math.min(next, left);
      else {
        current.reaction = '';
        applyState(agent, current, at);
      }
    }
    return next;
  }

  function prune(at) {
    for (const [canvas, sprite] of sprites) {
      if (canvas.isConnected) sprite.attached = true;
      else if (sprite.attached || at - sprite.mountedAt > UNATTACHED_MS) release(canvas);
    }
  }

  function run() {
    clearTimer(timer);
    timer = 0;
    if (doc.hidden) return;
    const at = now();
    prune(at);
    let next = settleReactions(at);
    for (const sprite of sprites.values()) {
      if (sprite.visible) next = Math.min(next, paint(sprite, at));
    }
    if (Number.isFinite(next)) timer = setTimer(run, Math.max(MIN_WAIT_MS, next));
  }

  function measure(sprite, width, height) {
    const ratio = win.devicePixelRatio || 1;
    const nextW = Math.round(width * ratio);
    const nextH = Math.round(height * ratio);
    if (!nextW || !nextH || (nextW === sprite.width && nextH === sprite.height)) return;
    sprite.width = nextW;
    sprite.height = nextH;
    sprite.canvas.width = nextW;
    sprite.canvas.height = nextH;
    sprite.strip = null;
    sprite.stale = true;
    paintStill(sprite);
    paint(sprite, now());
    run();
  }

  function watch(canvas, sprite) {
    if (typeof win.IntersectionObserver === 'function') {
      sprite.visible = false;
      views ||= new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          const seen = sprites.get(entry.target);
          if (seen) seen.visible = entry.isIntersecting;
        }
        run();
      });
      views.observe(canvas);
    }
    if (typeof win.ResizeObserver === 'function') {
      sizes ||= new win.ResizeObserver((entries) => {
        for (const entry of entries) {
          const seen = sprites.get(entry.target);
          if (seen) measure(seen, entry.contentRect.width, entry.contentRect.height);
        }
      });
      sizes.observe(canvas);
    }
  }

  function release(canvas) {
    views?.unobserve(canvas);
    sizes?.unobserve(canvas);
    sprites.delete(canvas);
  }

  function mount(container, pet, { agent = '', follows = null, pose = '', className = '' } = {}) {
    const held = [...container.children].find((child) => sprites.has(child));
    if (held && container.children.length === 1) {
      const sprite = sprites.get(held);
      if (sprite.pet.key === pet.key && sprite.agent === agent && sprite.pose === pose) {
        sprite.follows = follows;
        return held;
      }
    }
    const canvas = doc.createElement('canvas');
    canvas.className = `pet-sprite${className ? ` ${className}` : ''}`;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.dataset.pet = pet.slug || '';
    const sprite = { canvas, pet, agent, follows, pose, poseSince: now(), mountedAt: now(), visible: true, width: 0, height: 0, sheet: null, strip: null, frame: -1, stale: true, still: null, stillPixels: null, context: null, attached: false };
    sprites.set(canvas, sprite);
    if (typeof pet.icon === 'string' && /^(data:image\/|blob:)/.test(pet.icon)) {
      sprite.still = new win.Image();
      sprite.still.addEventListener('load', () => paintStill(sprite), { once: true });
      sprite.still.src = pet.icon;
    }
    container.replaceChildren(canvas);
    container.classList.add(PET_FACE_CLASS);
    watch(canvas, sprite);
    attach(sprite);
    return canvas;
  }

  function attach(sprite) {
    const sheet = sheetFor(sprite.pet);
    if (sheet.facts) {
      sprite.sheet = sheet;
      return;
    }
    void sheet.ready.then((ok) => {
      if (!ok || !sprites.has(sprite.canvas)) return;
      sprite.sheet = sheet;
      sprite.stillPixels = null;
      sprite.still = null;
      run();
    });
  }

  function retry() {
    for (const sprite of sprites.values()) if (!sprite.sheet) attach(sprite);
  }

  function applyState(agent, current, at) {
    const state = current.reaction || derivePetState(current.flags);
    if (state === current.state) return;
    current.state = state;
    current.since = at;
  }

  function setActivity(agent, flags = {}) {
    if (!agent) return;
    const at = now();
    const current = activity.get(agent) || { flags: {}, reaction: '', until: 0, state: 'idle', since: 0 };
    current.flags = { ...current.flags, ...flags };
    if (flags.busy === true && current.reaction) current.reaction = '';
    if (flags.busy === false) current.flags = { ...current.flags, tool: false, reasoning: false, awaiting: false };
    activity.set(agent, current);
    const before = current.state;
    applyState(agent, current, at);
    if (before !== current.state) run();
  }

  function react(agent, state, ms = PET_REACTION_MS) {
    if (!agent || !PET_STATES[state]) return;
    const at = now();
    const current = activity.get(agent) || { flags: {}, reaction: '', until: 0, state: 'idle', since: 0 };
    current.reaction = state;
    current.until = at + ms;
    activity.set(agent, current);
    applyState(agent, current, at);
    run();
  }

  function refresh() {
    for (const sprite of sprites.values()) sprite.stale = true;
    run();
  }

  function setPose(canvas, pose) {
    const sprite = sprites.get(canvas);
    if (!sprite || sprite.pose === pose) return;
    sprite.pose = pose;
    sprite.poseSince = now();
    run();
  }

  function remeasure() {
    for (const sprite of sprites.values()) {
      const box = sprite.canvas.getBoundingClientRect();
      measure(sprite, box.width, box.height);
    }
  }

  doc.addEventListener('visibilitychange', run);
  reduced?.addEventListener?.('change', refresh);
  win.addEventListener?.('resize', remeasure);

  return {
    mount,
    setActivity,
    react,
    refresh,
    retry,
    setPose,
    stateOf: (agent) => activity.get(agent)?.state || 'idle',
    count: () => sprites.size,
    running: () => timer !== 0,
  };
}
