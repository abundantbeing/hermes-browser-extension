export const EFFORT_CANVAS_STYLES = Object.freeze(['sparks', 'wave', 'dither', 'bars', 'stars']);

const PX = 3;
const EDGE = 7;
const BAYER = Object.freeze([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((value) => (value + 0.5) / 16));
const FALLBACK = Object.freeze({ paper: [16, 18, 26], ink: [236, 232, 222], color: [120, 150, 255] });

const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function isEffortCanvasStyle(value) {
  return EFFORT_CANVAS_STYLES.includes(value);
}

export function parseCssColor(value, fallback) {
  const text = String(value || '').trim();
  if (text.startsWith('#')) {
    const hex = text.length === 4 ? text.slice(1).split('').map((c) => c + c).join('') : text.slice(1, 7);
    const number = Number.parseInt(hex, 16);
    return Number.isFinite(number) && hex.length === 6 ? [(number >> 16) & 255, (number >> 8) & 255, number & 255] : fallback;
  }
  const srgb = text.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255].map((v) => Math.round(clamp(v, 0, 255)));
  const rgb = text.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : fallback;
}

export function effortPalette({ paper = FALLBACK.paper, ink = FALLBACK.ink, color = FALLBACK.color } = {}) {
  const light = (paper[0] * 0.299 + paper[1] * 0.587 + paper[2] * 0.114) / 255 > 0.5;
  return {
    bg: mix(paper, ink, 0.06),
    edge: mix(paper, ink, light ? 0.3 : 0.24),
    a1: mix(color, paper, 0.25),
    a2: color,
    hot: light ? mix(color, ink, 0.6) : mix(color, [255, 255, 255], 0.7),
  };
}

export function effortGeometry(width, height, count) {
  const m = Math.max(1, Math.round(EDGE / PX));
  const span = Math.max(8, width - m * 2);
  const n = Math.max(2, count);
  const gap = 1;
  const cellW = (span - gap * (n - 1)) / n;
  const trackH = Math.max(3, Math.round(height * 0.3));
  const trackTop = Math.round(height * 0.5 - trackH / 2);
  return { w: width, h: height, m, span, n, gap, cellW, trackH, trackTop };
}

export function effortHead(geometry, progress) {
  return geometry.m + geometry.span * clamp(progress);
}

function painter(data, width, height) {
  return (x, y, color, alpha = 255) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    const a = alpha / 255;
    const below = data[i + 3] / 255;
    const out = a + below * (1 - a);
    if (out <= 0) return;
    data[i] = (color[0] * a + data[i] * below * (1 - a)) / out;
    data[i + 1] = (color[1] * a + data[i + 1] * below * (1 - a)) / out;
    data[i + 2] = (color[2] * a + data[i + 2] * below * (1 - a)) / out;
    data[i + 3] = out * 255;
  };
}

function drawWave(put, g, s) {
  const { a1, a2, edge, hot, bg } = s.palette;
  const head = effortHead(g, s.pos);
  const heat = clamp(s.pos);
  const cy = g.h * 0.5;
  const amp = 1.5 + heat * g.h * 0.32;
  const freq = 0.14 + heat * 0.28;
  const speed = s.still ? 0 : s.t * (2.6 + heat * 9);
  for (let x = g.m; x < g.w - g.m; x += 1) {
    const active = x <= head;
    put(x, Math.round(cy), active ? mix(a1, edge, 0.35) : edge, active ? 170 : 95);
  }
  for (let c = 0; c < g.n; c += 1) {
    const tx = Math.round(g.m + (c / (g.n - 1)) * g.span);
    put(tx, Math.round(cy) - 2, tx <= head ? a2 : edge, 180);
    put(tx, Math.round(cy) + 2, tx <= head ? a2 : edge, 180);
  }
  for (let x = g.m; x < g.w - g.m; x += 1) {
    const u = (x - g.m) / Math.max(1, g.span);
    const active = x <= head;
    const envelope = active ? 0.35 + 0.65 * Math.sin(clamp((x - g.m) / Math.max(1, head - g.m)) * Math.PI) : 0.18;
    const localAmp = active ? amp * (0.55 + 0.45 * u) * envelope : 1;
    const y1 = Math.round(cy + Math.sin(x * freq - speed) * localAmp);
    const y2 = Math.round(cy + Math.sin(x * freq * 1.45 + speed * 0.72 + 1.4) * localAmp * 0.68);
    if (!active) {
      put(x, y1, edge, 90);
      continue;
    }
    const tip = Math.max(0, 1 - (head - x) / 14);
    for (let yy = Math.min(y1, y2); yy <= Math.max(y1, y2); yy += 1) {
      if (0.35 + tip * 0.45 > BAYER[(yy & 3) * 4 + (x & 3)]) put(x, yy, a1, 95);
    }
    put(x, y2, mix(a1, a2, clamp(0.4 + tip * 0.5)), 195);
    put(x, y1, s.ramp(clamp(0.3 + u * 0.45 + tip * 0.45 + s.flash * 0.25)), 255);
    if (tip > 0.45) put(x, y1 - 1, hot, Math.round(140 * tip));
  }
  const cx = Math.round(head);
  const rcy = Math.round(cy);
  const r = 4 + (heat > 0.85 ? 1 : 0);
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      const dist = Math.hypot(dx, dy);
      if (dist > r + 0.4) continue;
      if (Math.abs(dist - r) <= 0.7) put(cx + dx, rcy + dy, mix(a2, hot, 0.4 + heat * 0.5), 245);
      else if (dist <= 1.6) put(cx + dx, rcy + dy, hot, 255);
      else put(cx + dx, rcy + dy, mix(bg, a1, 0.55), 185);
    }
  }
}

function drawDither(put, g, s) {
  const { a1, a2, edge, hot, bg } = s.palette;
  const head = effortHead(g, s.pos);
  const heat = clamp(s.pos);
  const top = Math.max(3, Math.round(g.h * 0.2));
  const bot = Math.min(g.h - 3, Math.round(g.h * 0.8));
  const sweepX = s.still ? head : g.m + (((s.t * (22 + heat * 44)) % Math.max(1, head - g.m + 16)) - 8);
  for (let y = top; y < bot; y += 1) {
    for (let x = g.m; x < g.w - g.m; x += 1) {
      const border = y === top || y === bot - 1 || x === g.m || x === g.w - g.m - 1;
      const th = BAYER[(y & 3) * 4 + (x & 3)];
      if (x > head) {
        if (border) put(x, y, edge, 200);
        else put(x, y, th < 0.14 ? mix(bg, edge, 0.5) : bg, th < 0.14 ? 110 : 180);
        continue;
      }
      const u = (x - g.m) / Math.max(1, g.span);
      const middle = 1 - Math.abs(y - (top + bot) * 0.5) / Math.max(1, (bot - top) * 0.5);
      const sweep = Math.max(0, 1 - Math.abs(x - sweepX) / (7 + heat * 8));
      const tip = Math.max(0, 1 - (head - x) / (7 + heat * 10));
      const density = clamp(0.28 + u * 0.42 + middle * 0.2 + sweep * 0.48 + tip * 0.45 + s.flash * 0.35);
      if (density > th) {
        const c = s.ramp(clamp(density * 0.85 + sweep * 0.35 + tip * 0.25));
        put(x, y, border ? mix(c, hot, 0.35) : c, 255);
      } else {
        put(x, y, border ? mix(a1, edge, 0.5) : mix(bg, a1, 0.14), 210);
      }
    }
  }
  const cx = Math.round(head);
  for (let y = top - 2; y <= bot + 1; y += 1) {
    put(cx, y, hot, 255);
    put(cx - 1, y, a2, 220);
    put(cx + 1, y, a1, 180);
  }
  for (const [x, y] of [[cx - 2, top - 2], [cx + 2, top - 2], [cx - 2, bot + 1], [cx + 2, bot + 1]]) put(x, y, a2, 220);
}

function drawBars(put, g, s) {
  const { a2, edge, hot } = s.palette;
  const head = effortHead(g, s.pos);
  const heat = clamp(s.pos);
  const cols = Math.max(g.n * 2, 14);
  const baseBottom = g.h - 4;
  const maxBarH = Math.max(4, g.h - 8);
  for (let i = 0; i < cols; i += 1) {
    const bx = Math.round(g.m + (i / cols) * g.span);
    const bxEnd = Math.max(bx + 1, Math.round(g.m + ((i + 1) / cols) * g.span) - 1);
    const center = (bx + bxEnd) * 0.5;
    const frac = i / Math.max(1, cols - 1);
    const active = center <= head + 1;
    const targetH = Math.max(3, Math.round((0.24 + 0.76 * frac) * maxBarH));
    const breathe = s.still || !active ? 0 : Math.sin(s.t * (3.2 + heat * 6.5) - i * 0.55) * (1.4 + heat * 1.4);
    const topY = baseBottom - clamp(Math.round(targetH + breathe), 3, maxBarH);
    for (let yy = baseBottom - 1; yy >= baseBottom - targetH; yy -= 1) {
      const rowFrac = (baseBottom - yy) / Math.max(1, maxBarH);
      for (let xx = bx; xx < bxEnd; xx += 1) {
        if (active && yy >= topY) {
          const tipBoost = Math.max(0, 1 - Math.abs(center - head) / 14);
          put(xx, yy, s.ramp(clamp(rowFrac * 0.7 + tipBoost * 0.45 + s.flash * 0.25)), 255);
        } else if (yy % 2 === 0) {
          put(xx, yy, edge, active ? 75 : 55);
        }
      }
    }
    if (active) for (let xx = bx; xx < bxEnd; xx += 1) put(xx, Math.max(2, topY - 2), mix(a2, hot, 0.55 + frac * 0.4), 255);
  }
  for (let x = g.m; x < g.w - g.m; x += 1) put(x, baseBottom + 1, x <= head ? a2 : edge, x <= head ? 220 : 120);
  const cx = Math.round(head);
  for (let dx = -2; dx <= 2; dx += 1) put(cx + dx, baseBottom + 1, hot, 255);
  put(cx, baseBottom + 2, a2, 230);
}

function drawStars(put, g, s) {
  const { a1, a2, edge, hot } = s.palette;
  const heat = clamp(s.pos);
  const cy = Math.round(g.h * 0.5);
  const count = g.n;
  const nodeX = (i) => Math.round(g.m + (i / (count - 1)) * g.span);
  const nodeY = (i) => Math.round(cy + Math.sin(i * 1.45 + (s.still ? 0 : s.t * (0.9 + heat * 2.2))) * Math.min(4, g.h * 0.16));
  const activeFloat = heat * (count - 1);
  for (let i = 0; i < count - 1; i += 1) {
    const [x0, y0, x1, y1] = [nodeX(i), nodeY(i), nodeX(i + 1), nodeY(i + 1)];
    const steps = Math.max(1, Math.abs(x1 - x0));
    for (let step = 0; step <= steps; step += 1) {
      const frac = step / steps;
      const px = Math.round(x0 + (x1 - x0) * frac);
      const py = Math.round(y0 + (y1 - y0) * frac);
      if (i < activeFloat) {
        const pulse = s.still ? 0.5 : Math.sin(frac * 6 - s.t * (3 + heat * 6)) * 0.5 + 0.5;
        put(px, py, s.ramp(clamp(0.35 + pulse * 0.5 + s.flash * 0.2)), 235);
        if ((px + py) % 2 === 0) put(px, py - 1, a1, 80);
      } else if (step % 2 === 0) {
        put(px, py, edge, 125);
      }
    }
  }
  for (let i = 0; i < count; i += 1) {
    const nx = nodeX(i);
    const ny = nodeY(i);
    if (Math.round(activeFloat) === i) {
      const orbit = 5 + heat * 1.8;
      for (let o = 0; o < 2; o += 1) {
        const angle = (s.still ? 0.6 : s.t * (2.2 + heat * 5.2)) + o * Math.PI;
        put(Math.round(nx + Math.cos(angle) * orbit), Math.round(ny + Math.sin(angle) * orbit * 0.65), o === 0 ? hot : a2, 240);
      }
      for (let d = -3; d <= 3; d += 1) {
        const c = Math.abs(d) <= 1 ? hot : a2;
        put(nx + d, ny, c, Math.abs(d) === 3 ? 170 : 255);
        put(nx, ny + d, c, Math.abs(d) === 3 ? 170 : 255);
      }
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) put(nx + dx, ny + dy, a2, 220);
    } else if (i <= activeFloat + 0.15) {
      put(nx, ny, hot, 255);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) put(nx + dx, ny + dy, a2, 220);
    } else {
      put(nx, ny, edge, 190);
      put(nx - 1, ny, edge, 90);
      put(nx + 1, ny, edge, 90);
    }
  }
}

function drawSparks(put, g, s) {
  const { a1, a2, edge, hot, bg } = s.palette;
  const head = effortHead(g, s.pos);
  const heat = clamp(s.pos);
  for (let y = 0; y < g.h; y += 1) {
    for (let x = 0; x < g.w; x += 1) {
      const near = 1 - Math.min(1, Math.abs(y - (g.trackTop + g.trackH / 2)) / (g.h * 0.55));
      const glow = Math.max(0, 1 - Math.abs(x - head) / (14 + heat * 26)) * near * (0.35 + heat * 0.65);
      if (glow > BAYER[(y & 3) * 4 + (x & 3)] * 1.25) put(x, y, mix(a1, a2, glow), Math.round(40 + glow * 90));
    }
  }
  for (let c = 0; c < g.n; c += 1) {
    const x0 = Math.round(g.m + c * (g.cellW + g.gap));
    const x1 = Math.round(g.m + c * (g.cellW + g.gap) + g.cellW);
    for (let x = x0; x < x1; x += 1) {
      for (let y = g.trackTop; y < g.trackTop + g.trackH; y += 1) {
        const border = y === g.trackTop || y === g.trackTop + g.trackH - 1 || x === x0 || x === x1 - 1;
        const th = BAYER[(y & 3) * 4 + (x & 3)];
        if (x >= head) {
          put(x, y, border ? edge : th < 0.12 ? mix(bg, a1, 0.18) : bg);
          continue;
        }
        const u = (x - g.m) / g.span;
        const wave = s.still ? 0.5 : Math.sin(x * 0.42 - s.t * (2.2 + heat * 10) + y * 0.9) * 0.5 + 0.5;
        const wave2 = s.still ? 0.5 : Math.sin(x * 0.17 + s.t * (1.3 + heat * 4) - y * 0.5) * 0.5 + 0.5;
        const tip = Math.max(0, 1 - (head - x) / (6 + heat * 10));
        const v = clamp(u * 0.5 + wave * (0.16 + heat * 0.22) + wave2 * 0.12 + tip * 0.55 + s.flash * 0.25);
        const q = Math.min(1, Math.floor(v * 4 + th) / 4);
        put(x, y, border ? mix(s.ramp(q), bg, 0.25) : s.ramp(q));
      }
    }
  }
  for (const ripple of s.ripples) {
    const k = ripple.life / ripple.max;
    const radius = 2 + k * (10 + heat * 10);
    const steps = Math.ceil(radius * 6);
    for (let step = 0; step < steps; step += 1) {
      const angle = (step / steps) * Math.PI * 2;
      put(Math.round(ripple.x + Math.cos(angle) * radius), Math.round(ripple.y + Math.sin(angle) * radius * 0.7), mix(a2, hot, 0.5 * (1 - k)), Math.round(200 * (1 - k)));
    }
  }
  const cx = Math.round(head);
  const cy = g.trackTop + Math.round(g.trackH / 2);
  const orbiters = 2 + Math.round(heat * 6);
  const radius = 6.5 + heat * 2.5;
  for (let o = 0; o < orbiters; o += 1) {
    const angle = (s.still ? 0 : s.t * (1.4 + heat * 5.5)) + (o / orbiters) * Math.PI * 2;
    const front = Math.sin(angle) > 0;
    put(Math.round(cx + Math.cos(angle) * radius), Math.round(cy + Math.sin(angle) * radius * 0.55), front ? mix(a2, hot, 0.6 + heat * 0.4) : mix(a1, bg, 0.2), front ? 255 : 170);
  }
  const pulse = s.still ? 0.5 : Math.sin(s.t * (3 + heat * 7)) * 0.5 + 0.5;
  const size = 4 + (heat > 0.99 ? 1 : 0);
  for (let y = -size - 1; y <= size + 1; y += 1) {
    for (let x = -size - 1; x <= size + 1; x += 1) {
      const dd = Math.abs(x) + Math.abs(y);
      if (dd > size + 1) continue;
      let c;
      if (dd === size + 1) c = mix(bg, a1, 0.25);
      else if (dd === size) c = a1;
      else if (dd >= size - 1) c = a2;
      else if (x < 0 && y < 0 && dd < size - 2) c = mix(a2, hot, 0.85);
      else c = mix(a2, hot, 0.35 + heat * 0.45 + pulse * 0.15);
      put(cx + x, cy + y, c, dd === size + 1 ? 160 : 255);
    }
  }
  for (const spark of s.sparks) {
    const k = 1 - spark.life / spark.max;
    const c = k > 0.65 ? mix(a2, hot, 0.5 + spark.hot * 0.5) : k > 0.3 ? a2 : a1;
    put(Math.round(spark.x), Math.round(spark.y), c, Math.round(255 * clamp(k * 1.6)));
  }
}

const DRAWERS = Object.freeze({ sparks: drawSparks, wave: drawWave, dither: drawDither, bars: drawBars, stars: drawStars });

export function drawEffortFrame(data, width, height, state) {
  const kind = isEffortCanvasStyle(state.kind) ? state.kind : 'sparks';
  const g = effortGeometry(width, height, state.count);
  const heat = clamp(state.pos);
  const { a1, a2, hot } = state.palette;
  const ramp = (v) => (v < 0.5 ? mix(a1, a2, v * 2) : mix(a2, hot, (v - 0.5) * 2 * (0.35 + heat * 0.65)));
  DRAWERS[kind](painter(data, width, height), g, { ripples: [], sparks: [], flash: 0, t: 0, ...state, ramp });
  return data;
}

export function stepEffortMotion(motion, dt, rng = Math.random) {
  const next = { ...motion, sparks: [...(motion.sparks || [])], ripples: [...(motion.ripples || [])] };
  if (next.still) {
    next.pos = next.target;
    next.vel = 0;
    next.sparks = [];
    next.ripples = [];
    next.flash = 0;
    return next;
  }
  const k = 260;
  const damping = 2 * Math.sqrt(k) * 0.55;
  next.vel += (k * (next.target - next.pos) - damping * next.vel) * dt;
  next.pos += next.vel * dt;
  next.t += dt;
  next.flash = Math.max(0, next.flash - dt * 2.2);
  const heat = clamp(next.pos);
  if (next.kind === 'sparks' && next.head && rng() < heat * heat * 1.6) {
    next.sparks.push({ x: next.head.x + (rng() - 0.5) * 6, y: next.head.y - 2, vx: (rng() - 0.5) * 0.5, vy: -0.35 - rng() * (0.5 + heat * 1.1), life: 0, max: 18 + rng() * 24, hot: heat });
  }
  next.sparks = next.sparks
    .map((spark) => ({ ...spark, life: spark.life + 1, x: spark.x + spark.vx, y: spark.y + spark.vy, vy: spark.vy + 0.025, vx: spark.vx * 0.97 }))
    .filter((spark) => spark.life < spark.max);
  next.ripples = next.ripples.map((ripple) => ({ ...ripple, life: ripple.life + 1 })).filter((ripple) => ripple.life < ripple.max);
  return next;
}

export function kickEffortMotion(motion, head, rng = Math.random) {
  if (motion.still) return motion;
  const heat = clamp(motion.target);
  const sparks = [...(motion.sparks || [])];
  const count = 12 + Math.round(heat * 46);
  for (let n = 0; n < count; n += 1) {
    const angle = rng() * Math.PI * 2;
    const speed = 0.35 + rng() * (0.9 + heat * 2.4);
    sparks.push({ x: head.x, y: head.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed * 0.7 - 0.4, life: 0, max: 16 + rng() * 26, hot: heat });
  }
  return { ...motion, flash: 0.6 + heat * 0.4, sparks, ripples: [...(motion.ripples || []), { x: head.x, y: head.y, life: 0, max: 22 + heat * 10 }] };
}

export function createEffortCanvas({ documentRef = globalThis.document, kind = 'sparks', count = 7, index = 2, reducedMotion } = {}) {
  const doc = documentRef;
  const view = doc.defaultView || globalThis;
  const canvas = doc.createElement('canvas');
  canvas.className = 'effort-control-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const stillQuery = typeof view.matchMedia === 'function' ? view.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const isStill = () => (typeof reducedMotion === 'function' ? reducedMotion() : Boolean(stillQuery?.matches));
  let motion = { kind, count, pos: index / Math.max(1, count - 1), target: index / Math.max(1, count - 1), vel: 0, t: 0, flash: 0, sparks: [], ripples: [], still: isStill() };
  let palette = effortPalette();
  let frame = 0;
  let waiting = 0;
  let last = 0;
  let themeObserver = null;
  let sizeObserver = null;
  let shown = true;
  let image = null;
  let measured = false;
  let paletteDirty = true;
  let paletteFrame = 0;

  let paletteKey = '';
  const readPalette = () => {
    paletteDirty = false;
    const probe = (name, fallback) => {
      canvas.style.color = `var(${name})`;
      return parseCssColor(view.getComputedStyle?.(canvas)?.color, fallback);
    };
    const colors = { paper: probe('--effort-paper', FALLBACK.paper), ink: probe('--effort-ink', FALLBACK.ink), color: probe('--effort-color', FALLBACK.color) };
    canvas.style.color = '';
    const key = JSON.stringify(colors);
    if (key === paletteKey) return false;
    paletteKey = key;
    palette = effortPalette(colors);
    return true;
  };
  const size = () => {
    const rect = canvas.getBoundingClientRect?.() || { width: 0, height: 0 };
    const laidOut = rect.width > 0 && rect.height > 0;
    if (!laidOut && measured) return;
    measured = laidOut;
    const width = Math.max(10, Math.round((rect.width || 240) / PX));
    const height = Math.max(8, Math.round((rect.height || 44) / PX));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  };
  const headPoint = () => {
    const g = effortGeometry(canvas.width, canvas.height, motion.count);
    return { x: effortHead(g, motion.pos), y: g.trackTop + g.trackH / 2 };
  };
  const paint = () => {
    const context = canvas.getContext?.('2d');
    if (!context) return;
    if (paletteDirty) readPalette();
    if (!image || image.width !== canvas.width || image.height !== canvas.height) image = context.createImageData(canvas.width, canvas.height);
    else image.data.fill(0);
    drawEffortFrame(image.data, canvas.width, canvas.height, { ...motion, palette });
    context.putImageData(image, 0, 0);
  };
  const pause = () => {
    if (frame) view.cancelAnimationFrame?.(frame);
    if (paletteFrame) view.cancelAnimationFrame?.(paletteFrame);
    frame = 0;
    paletteFrame = 0;
  };
  const stop = () => {
    pause();
    if (waiting) view.cancelAnimationFrame?.(waiting);
    waiting = 0;
    themeObserver?.disconnect();
    themeObserver = null;
    sizeObserver?.disconnect();
    sizeObserver = null;
    shown = true;
    paletteDirty = true;
  };
  const themeChanged = () => {
    paletteDirty = true;
    if (frame || paletteFrame || !shown || !motion.still) return;
    paletteFrame = view.requestAnimationFrame?.(() => {
      paletteFrame = 0;
      if (paletteDirty && shown && canvas.isConnected && readPalette()) paint();
    }) || 0;
  };
  const tick = (time) => {
    frame = 0;
    if (!canvas.isConnected) {
      stop();
      return;
    }
    if (!shown) return;
    const dt = Math.min(0.05, (time - (last || time)) / 1000);
    last = time;
    motion.still = isStill();
    motion = stepEffortMotion({ ...motion, head: headPoint() }, dt);
    if (!doc.hidden) paint();
    if (!motion.still) frame = view.requestAnimationFrame?.(tick) || 0;
  };
  const watch = () => {
    if (!themeObserver && typeof view.MutationObserver === 'function') {
      themeObserver = new view.MutationObserver(themeChanged);
      themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-hermes-theme', 'data-hermes-mode', 'style', 'class'] });
    }
    if (!sizeObserver && typeof view.ResizeObserver === 'function') {
      sizeObserver = new view.ResizeObserver((entries) => {
        const box = entries[entries.length - 1]?.contentRect;
        shown = Boolean(box && box.width > 0 && box.height > 0);
        if (!shown) {
          pause();
          return;
        }
        size();
        if (!frame) start();
      });
      sizeObserver.observe(canvas);
    }
  };
  const start = () => {
    if (!canvas.isConnected) {
      if (!waiting) waiting = view.requestAnimationFrame?.(() => { waiting = 0; if (canvas.isConnected) start(); }) || 0;
      return;
    }
    watch();
    if (!shown) return;
    size();
    if (frame) return;
    paletteDirty = true;
    last = 0;
    motion.still = isStill();
    if (motion.still) {
      motion = stepEffortMotion(motion, 0);
      paint();
      return;
    }
    frame = view.requestAnimationFrame?.(tick) || 0;
  };

  return {
    element: canvas,
    start,
    stop,
    setKind(next) {
      motion = { ...motion, kind: isEffortCanvasStyle(next) ? next : 'sparks', sparks: [], ripples: [] };
      start();
    },
    setIndex(next, { commit = false } = {}) {
      motion = { ...motion, target: clamp(next / Math.max(1, motion.count - 1)) };
      if (commit) motion = kickEffortMotion(motion, headPoint());
      if (motion.still && canvas.isConnected) {
        motion = stepEffortMotion(motion, 0);
        if (shown) paint();
      } else {
        start();
      }
    },
    get state() { return { ...motion }; },
  };
}
