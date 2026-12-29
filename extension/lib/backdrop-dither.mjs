import { DITHER_STYLES } from './backdrop.mjs';

export const BAYER4 = Object.freeze([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((value) => (value + 0.5) / 16));
export const DITHER_FPS = 12;
export const STILL_TIME = 4.2;
export const HALFTONE_CELL = 7;
export const HALFTONE_ANGLE = 45;
export const VECTOR_DITHER_STYLES = Object.freeze(['halftone']);

const bayer = (x, y) => BAYER4[(y & 3) * 4 + (x & 3)];
const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const smoothstep01 = (value) => { const x = clamp01(value); return x * x * (3 - 2 * x); };

export function packColor([r, g, b], alpha = 255) {
  return ((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

export function parseRgbTriplet(value, fallback) {
  const parts = String(value || '').match(/-?\d+(\.\d+)?/g);
  if (!parts || parts.length < 3) return fallback;
  return parts.slice(0, 3).map((part) => Math.max(0, Math.min(255, Math.round(Number(part)))));
}

export function ditherPalette(ink, accent) {
  const mid = ink.map((channel, index) => Math.round((channel + accent[index]) / 2));
  return [packColor(ink, 90), packColor(mid, 150), packColor(accent, 215)];
}

function levelOf(value) {
  return value > 0.62 ? 2 : value > 0.34 ? 1 : 0;
}

function hash3(x, y, z) {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function ordered(px, w, h, palette, field) {
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const value = clamp01(field(x, y));
      px[row + x] = value > bayer(x, y) ? palette[levelOf(value)] : 0;
    }
  }
}

let rippleCache = null;

function rippleGeometry(w, h) {
  if (rippleCache?.w === w && rippleCache?.h === h) return rippleCache;
  const aspect = h / Math.max(1, w);
  const reach = 1.5 + aspect * 0.4;
  const distance = new Float64Array(w * h);
  const fade = new Float64Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const dy = (y / h - 1) * aspect;
    for (let x = 0; x < w; x += 1) {
      const dx = x / w - 0.12;
      const d = Math.sqrt(dx * dx + dy * dy);
      distance[y * w + x] = d * 14;
      fade[y * w + x] = clamp01(1 - d / reach);
    }
  }
  rippleCache = { w, h, distance, fade };
  return rippleCache;
}

export function halftoneTone(nx, ny, t) {
  const ramp = 0.1 + 0.62 * ny ** 1.4;
  const swell = 0.5 + 0.5 * Math.sin(nx * 2.4 + ny * 1.6 + t * 0.16) * Math.sin(nx * -1.5 + ny * 3.4 - t * 0.11 + 1.3);
  const drift = 0.5 + 0.5 * Math.sin(nx * 4.2 - ny * 2.1 + t * 0.07 + 0.6);
  const shape = smoothstep01((swell * 0.8 + drift * 0.2 - 0.18) / 0.62);
  return Math.min(0.78, ramp * (0.16 + 1.04 * shape));
}

export function halftoneDotRadius(tone, cell = HALFTONE_CELL) {
  return cell * Math.sqrt(clamp01(tone) / Math.PI);
}

export function halftoneDots(w, h, t, { cell = HALFTONE_CELL, angle = HALFTONE_ANGLE, tone = halftoneTone, minRadius = 0.35 } = {}) {
  const a = (angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => [(x * c + y * s) / cell, (-x * s + y * c) / cell]);
  const i0 = Math.floor(Math.min(...corners.map((p) => p[0]))) - 1;
  const i1 = Math.ceil(Math.max(...corners.map((p) => p[0]))) + 1;
  const j0 = Math.floor(Math.min(...corners.map((p) => p[1]))) - 1;
  const j1 = Math.ceil(Math.max(...corners.map((p) => p[1]))) + 1;
  const dots = [];
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const u = (i + 0.5) * cell;
      const v = (j + 0.5) * cell;
      const x = u * c - v * s;
      const y = u * s + v * c;
      if (x < -cell || y < -cell || x > w + cell || y > h + cell) continue;
      const value = tone(clamp01(x / Math.max(1, w)), clamp01(y / Math.max(1, h)), t);
      const r = halftoneDotRadius(value, cell);
      if (r >= minRadius) dots.push({ x, y, r, tone: value });
    }
  }
  return dots;
}

export function paintHalftone(px, w, h, t, palette, options = {}) {
  px.fill(0);
  const color = palette[1];
  for (const dot of halftoneDots(w, h, t, options)) {
    const r2 = dot.r * dot.r;
    const y0 = Math.max(0, Math.floor(dot.y - dot.r));
    const y1 = Math.min(h - 1, Math.ceil(dot.y + dot.r));
    const x0 = Math.max(0, Math.floor(dot.x - dot.r));
    const x1 = Math.min(w - 1, Math.ceil(dot.x + dot.r));
    for (let y = y0; y <= y1; y += 1) {
      const dy = y + 0.5 - dot.y;
      for (let x = x0; x <= x1; x += 1) {
        const dx = x + 0.5 - dot.x;
        if (dx * dx + dy * dy <= r2) px[y * w + x] = color;
      }
    }
  }
  return px;
}

export function drawHalftone(context, w, h, t, colors, options = {}) {
  const dots = halftoneDots(w, h, t, options);
  context.beginPath();
  for (const dot of dots) {
    context.moveTo(dot.x + dot.r, dot.y);
    context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
  }
  context.fillStyle = colors[1];
  context.fill();
  return dots.length;
}

const PAINTERS = {
  bayer(px, w, h, t, palette) {
    ordered(px, w, h, palette, (x, y) => {
      const nx = x / w;
      const ny = y / h;
      const wave = Math.sin(nx * 6 + t * 0.7) * Math.cos(ny * 4.5 - t * 0.5) * 0.5 + 0.5;
      return (0.1 + 0.5 * ny * ny) * (0.5 + 0.5 * wave);
    });
  },
  halftone(px, w, h, t, palette) {
    paintHalftone(px, w, h, t, palette);
  },
  scanline(px, w, h, t, palette) {
    const band = ((t * 0.12) % 1.3) - 0.15;
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      if (y % 3) {
        px.fill(0, row, row + w);
        continue;
      }
      const ny = y / h;
      const sweep = Math.exp(-(((ny - band) / 0.08) ** 2));
      const value = clamp01(0.05 + 0.2 * ny * ny + 0.62 * sweep);
      for (let x = 0; x < w; x += 1) px[row + x] = value > bayer(x, y >> 2) ? palette[levelOf(value)] : 0;
    }
  },
  grain(px, w, h, t, palette) {
    const frame = Math.floor(t * 3);
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      const ny = y / h;
      const density = 0.008 + 0.07 * ny * ny;
      for (let x = 0; x < w; x += 1) {
        const seed = hash3(x, y, frame);
        px[row + x] = seed < density ? palette[seed < density * 0.18 ? 2 : seed < density * 0.5 ? 1 : 0] : 0;
      }
    }
  },
  aurora(px, w, h, t, palette) {
    const crest = new Float64Array(w);
    const crestB = new Float64Array(w);
    for (let x = 0; x < w; x += 1) {
      const nx = x / w;
      crest[x] = 0.34 + 0.14 * Math.sin(nx * 3.2 + t * 0.4) + 0.06 * Math.sin(nx * 7.1 - t * 0.7);
      crestB[x] = 0.66 + 0.1 * Math.sin(nx * 2.4 - t * 0.33 + 1.7) + 0.05 * Math.sin(nx * 9.3 + t * 0.5);
    }
    ordered(px, w, h, palette, (x, y) => {
      const ny = y / h;
      const a = Math.exp(-(((ny - crest[x]) / 0.07) ** 2));
      const b = Math.exp(-(((ny - crestB[x]) / 0.1) ** 2));
      return a * 0.55 + b * 0.7 + ny * 0.06;
    });
  },
  rain(px, w, h, t, palette) {
    const heads = new Float64Array(w);
    const keep = new Uint8Array(w);
    for (let x = 0; x < w; x += 1) {
      const column = x >> 1;
      const speed = 0.07 + hash3(column, 3, 11) * 0.12;
      heads[x] = ((t * speed + hash3(column, 5, 17)) % 1.3) - 0.15;
      keep[x] = hash3(column, 9, 23) > 0.35 ? 1 : 0;
    }
    ordered(px, w, h, palette, (x, y) => {
      if (!keep[x]) return 0;
      const ny = y / h;
      const behind = heads[x] - ny;
      if (behind < 0 || behind > 0.32) return 0;
      const tip = behind < 0.012 ? 0.85 : 0;
      return Math.max(tip, (1 - behind / 0.32) * 0.5) * (0.5 + 0.5 * ny);
    });
  },
  ripple(px, w, h, t, palette) {
    const rings = rippleGeometry(w, h);
    ordered(px, w, h, palette, (x, y) => {
      const k = y * w + x;
      const fade = rings.fade[k];
      const ring = Math.sin(rings.distance[k] - t * 1.6) * 0.5 + 0.5;
      return ring ** 4 * fade * 0.95 + fade * 0.06;
    });
  },
  stars(px, w, h, t, palette) {
    const drift = Math.floor(t * 1.5);
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const seed = hash3(x + drift, y, 5);
        if (seed > 0.035) {
          px[row + x] = 0;
          continue;
        }
        const twinkle = Math.sin(t * 2.2 + seed * 900) * 0.5 + 0.5;
        px[row + x] = twinkle > 0.25 ? palette[levelOf(twinkle)] : 0;
      }
    }
  },
};

export function paintDither(px, w, h, t, style, palette) {
  const painter = PAINTERS[style] || PAINTERS.bayer;
  painter(px, w, h, t, palette);
  return px;
}

export function hasDitherPainter(style) {
  return DITHER_STYLES.includes(style) && typeof PAINTERS[style] === 'function';
}

export function paletteCss(palette) {
  return palette.map((value) => `rgba(${value & 255}, ${(value >>> 8) & 255}, ${(value >>> 16) & 255}, ${(((value >>> 24) & 255) / 255).toFixed(3)})`);
}

export function readThemePalette(root) {
  const view = root?.ownerDocument?.defaultView || globalThis;
  const computed = view.getComputedStyle?.(root);
  const themeInk = parseRgbTriplet(computed?.getPropertyValue('--hermes-ink-rgb'), [235, 235, 235]);
  const themeAccent = parseRgbTriplet(computed?.getPropertyValue('--hermes-accent-rgb'), themeInk);
  const ink = parseRgbTriplet(computed?.getPropertyValue('--hermes-dither-ink-rgb'), themeInk);
  const accent = parseRgbTriplet(computed?.getPropertyValue('--hermes-dither-accent-rgb'), themeAccent);
  return ditherPalette(ink, accent);
}

export function createDitherLayer({
  canvas,
  root = canvas?.ownerDocument?.documentElement,
  pixel = 3,
  style = 'bayer',
  motion = true,
  enabled = true,
  fps = DITHER_FPS,
  watchVisibility = false,
} = {}) {
  const doc = canvas?.ownerDocument;
  const view = doc?.defaultView || globalThis;
  const reduced = view.matchMedia?.('(prefers-reduced-motion: reduce)');
  const state = { style, motion, enabled, inView: true, frames: 0 };
  let width = 0;
  let height = 0;
  let image = null;
  let palette = null;
  let raf = 0;
  let last = 0;
  let time = STILL_TIME;
  let destroyed = false;

  const reducedMotion = () => Boolean(reduced?.matches);
  const moving = () => Boolean(state.enabled && state.motion && state.inView && !reducedMotion() && !doc?.hidden && !destroyed);

  const vector = () => VECTOR_DITHER_STYLES.includes(state.style);
  let boxWidth = 0;
  let boxHeight = 0;

  function measure() {
    const box = canvas.getBoundingClientRect?.() || { width: canvas.clientWidth, height: canvas.clientHeight };
    boxWidth = Math.max(1, box.width || 0);
    boxHeight = Math.max(1, box.height || 0);
    const scale = vector() ? Math.max(1, view.devicePixelRatio || 1) : 1 / pixel;
    const nextWidth = Math.max(1, Math.ceil(boxWidth * scale));
    const nextHeight = Math.max(1, Math.ceil(boxHeight * scale));
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    canvas.width = width;
    canvas.height = height;
    image = null;
  }

  function paint() {
    if (destroyed || !state.enabled) return false;
    if (!width) measure();
    const context = canvas.getContext?.('2d');
    if (!context) return false;
    palette ||= readThemePalette(root);
    const at = moving() ? time : STILL_TIME;
    if (vector()) {
      context.setTransform?.(1, 0, 0, 1, 0, 0);
      context.clearRect?.(0, 0, width, height);
      context.setTransform?.(width / boxWidth, 0, 0, height / boxHeight, 0, 0);
      drawHalftone(context, boxWidth, boxHeight, at, paletteCss(palette));
      context.setTransform?.(1, 0, 0, 1, 0, 0);
    } else {
      if (!image || image.width !== width || image.height !== height) image = context.createImageData(width, height);
      paintDither(new Uint32Array(image.data.buffer, image.data.byteOffset, width * height), width, height, at, state.style, palette);
      context.putImageData(image, 0, 0);
    }
    state.frames += 1;
    return true;
  }

  function frame(now) {
    raf = 0;
    if (!moving()) return;
    const elapsed = now - last;
    if (elapsed >= 1000 / fps) {
      time += Math.min(elapsed, 250) / 1000;
      last = now;
      paint();
    }
    raf = view.requestAnimationFrame(frame);
  }

  function sync() {
    if (destroyed) return;
    canvas.hidden = !state.enabled;
    if (!state.enabled) {
      stop();
      return;
    }
    paint();
    if (moving() && !raf && view.requestAnimationFrame) {
      last = view.performance?.now?.() ?? Date.now();
      raf = view.requestAnimationFrame(frame);
    }
    if (!moving()) stop();
  }

  function stop() {
    if (raf) view.cancelAnimationFrame?.(raf);
    raf = 0;
  }

  const onVisibility = () => sync();
  const onReduced = () => sync();
  doc?.addEventListener?.('visibilitychange', onVisibility);
  reduced?.addEventListener?.('change', onReduced);
  const themeWatch = view.MutationObserver && root ? new view.MutationObserver(() => {
    palette = null;
    if (state.enabled) paint();
  }) : null;
  themeWatch?.observe(root, { attributes: true, attributeFilter: ['data-hermes-theme', 'data-hermes-mode', 'data-panel-style', 'class'] });
  const resizeWatch = view.ResizeObserver ? new view.ResizeObserver(() => { measure(); if (state.enabled) paint(); }) : null;
  resizeWatch?.observe(canvas);
  const sightWatch = watchVisibility && view.IntersectionObserver ? new view.IntersectionObserver((entries) => {
    state.inView = entries.some((entry) => entry.isIntersecting);
    sync();
  }) : null;
  sightWatch?.observe(canvas);

  sync();

  return {
    update(patch = {}) {
      if (typeof patch.style === 'string') {
        state.style = hasDitherPainter(patch.style) ? patch.style : 'bayer';
        measure();
      }
      if (typeof patch.motion === 'boolean') state.motion = patch.motion;
      if (typeof patch.enabled === 'boolean') state.enabled = patch.enabled;
      sync();
    },
    refreshColors() {
      palette = null;
      if (state.enabled) paint();
    },
    paint,
    get style() { return state.style; },
    get running() { return Boolean(raf); },
    get moving() { return moving(); },
    get frames() { return state.frames; },
    destroy() {
      destroyed = true;
      stop();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      reduced?.removeEventListener?.('change', onReduced);
      themeWatch?.disconnect();
      resizeWatch?.disconnect();
      sightWatch?.disconnect();
    },
  };
}
