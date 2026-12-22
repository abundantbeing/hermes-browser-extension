export const WING_FLAP_MS = 900;
export const WING_DUST_MS = 1600;
export const WING_SHOULDER = Object.freeze({ x: 0.06, y: 0.9 });

export const WING_FLAP_KEYS = Object.freeze([
  Object.freeze({ at: 0, rotate: 0, scaleY: 1 }),
  Object.freeze({ at: 0.24, rotate: -9, scaleY: 1.06 }),
  Object.freeze({ at: 0.36, rotate: 7, scaleY: 0.7 }),
  Object.freeze({ at: 0.52, rotate: 0, scaleY: 0.96 }),
  Object.freeze({ at: 0.72, rotate: -7, scaleY: 1.04 }),
  Object.freeze({ at: 0.83, rotate: 5, scaleY: 0.78 }),
  Object.freeze({ at: 1, rotate: 0, scaleY: 1 }),
]);

export const WING_DOWNSTROKES = Object.freeze([
  Object.freeze({ from: 0.24, to: 0.36 }),
  Object.freeze({ from: 0.72, to: 0.83 }),
]);

const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const smooth = (value) => { const x = clamp01(value); return x * x * (3 - 2 * x); };

export function seededRandom(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function flapPoseAt(ms, duration = WING_FLAP_MS) {
  const p = clamp01(ms / duration);
  let index = 1;
  while (index < WING_FLAP_KEYS.length - 1 && WING_FLAP_KEYS[index].at < p) index += 1;
  const from = WING_FLAP_KEYS[index - 1];
  const to = WING_FLAP_KEYS[index];
  const k = smooth((p - from.at) / Math.max(1e-6, to.at - from.at));
  return {
    rotate: from.rotate + (to.rotate - from.rotate) * k,
    scaleY: from.scaleY + (to.scaleY - from.scaleY) * k,
  };
}

export function poseTransform(pose) {
  return `rotate(${pose.rotate.toFixed(2)}deg) scaleY(${pose.scaleY.toFixed(3)})`;
}

export function posePoint(x, y, pose, origin) {
  const dx = x - origin.x;
  const dy = (y - origin.y) * pose.scaleY;
  const a = (pose.rotate * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: origin.x + dx * c - dy * s, y: origin.y + dx * s + dy * c };
}

export function wingTopEdge(alpha, width, height, threshold = 96) {
  const edge = new Int16Array(width).fill(-1);
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      if (alpha[(y * width + x) * 4 + 3] >= threshold) {
        edge[x] = y;
        break;
      }
    }
  }
  return edge;
}

export function fallbackTopEdge(width, height) {
  const edge = new Int16Array(width);
  for (let x = 0; x < width; x += 1) {
    const u = x / Math.max(1, width - 1);
    edge[x] = Math.round(height * (0.86 - 0.8 * Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.5)));
  }
  return edge;
}

function edgeColumns(edge) {
  const columns = [];
  for (let x = 0; x < edge.length; x += 1) if (edge[x] >= 0) columns.push(x);
  return columns;
}

function spawnTime(random) {
  if (random() < 0.3) return 60 + random() * (WING_FLAP_MS - 160);
  const stroke = WING_DOWNSTROKES[random() < 0.55 ? 0 : 1];
  return (stroke.from + (stroke.to - stroke.from) * random()) * WING_FLAP_MS;
}

export function planWingDust(edge, { width, height, count = 90, seed = 7 } = {}) {
  const random = seededRandom(seed);
  const columns = edgeColumns(edge);
  if (!columns.length) return [];
  const origin = { x: WING_SHOULDER.x * width, y: WING_SHOULDER.y * height };
  const first = columns[0];
  const span = Math.max(1, columns[columns.length - 1] - first);
  const particles = [];
  for (let i = 0; i < count; i += 1) {
    const reach = 1 - (1 - random()) ** 2;
    const column = columns[Math.min(columns.length - 1, Math.round((0.18 + 0.82 * reach) * (columns.length - 1)))];
    const born = spawnTime(random);
    const rest = { x: column + 0.5, y: edge[column] };
    const at = posePoint(rest.x, rest.y, flapPoseAt(born), origin);
    const outer = (column - first) / span;
    particles.push({
      x: at.x,
      y: at.y,
      born,
      life: Math.min(520 + random() * 560, WING_DUST_MS - born),
      vx: 0.004 + 0.012 * random() + 0.008 * outer,
      ax: 0.000008 + 0.000012 * random(),
      vy: -(0.012 + 0.02 * random()),
      flutter: 0.6 + 1.2 * random(),
      freq: 0.004 + 0.006 * random(),
      phase: random() * Math.PI * 2,
      threshold: 0.06 + 0.88 * random(),
    });
  }
  return particles;
}

export function dustAt(particle, ms) {
  const age = ms - particle.born;
  if (age < 0 || age >= particle.life) return null;
  const ph = age / particle.life;
  const fade = (1 - smooth(ph)) * Math.min(1, ph / 0.1);
  if (fade <= particle.threshold) return null;
  const rise = Math.min(1, age / 120);
  return {
    x: particle.x + particle.vx * age + 0.5 * particle.ax * age * age,
    y: particle.y + particle.vy * age + particle.flutter * Math.sin(particle.freq * age + particle.phase) * rise,
  };
}

function markColor(mark) {
  const view = mark?.ownerDocument?.defaultView || globalThis;
  return view.getComputedStyle?.(mark)?.backgroundColor || 'currentColor';
}

const edgeCache = new Map();

function loadEdge(doc, width, height, src) {
  const key = `${src}|${width}x${height}`;
  if (edgeCache.has(key)) return edgeCache.get(key);
  const pending = new Promise((resolve) => {
    const view = doc?.defaultView || globalThis;
    const Image = view.Image;
    const canvas = doc?.createElement?.('canvas');
    const context = canvas?.getContext?.('2d', { willReadFrequently: true });
    if (!Image || !context || !src) {
      resolve(fallbackTopEdge(width, height));
      return;
    }
    const image = new Image();
    image.onload = () => {
      try {
        canvas.width = width;
        canvas.height = height;
        const iw = image.naturalWidth || width;
        const ih = image.naturalHeight || height;
        const scale = Math.min(width / iw, height / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        context.drawImage(image, 0, (height - dh) / 2, dw, dh);
        const edge = wingTopEdge(context.getImageData(0, 0, width, height).data, width, height);
        resolve(edge.some((y) => y >= 0) ? edge : fallbackTopEdge(width, height));
      } catch {
        resolve(fallbackTopEdge(width, height));
      }
    };
    image.onerror = () => resolve(fallbackTopEdge(width, height));
    image.src = src;
  });
  edgeCache.set(key, pending);
  return pending;
}

export function createWingFlap({ button, mark, layer, src = 'assets/img/hermes-wing-mark.svg', seed = Date.now() } = {}) {
  const doc = button?.ownerDocument;
  const view = doc?.defaultView || globalThis;
  let raf = 0;
  let run = 0;
  let canvas = null;

  function stop() {
    if (raf) view.cancelAnimationFrame?.(raf);
    raf = 0;
    if (mark) mark.style.transform = '';
    if (canvas) {
      canvas.getContext?.('2d')?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = true;
    }
    button?.classList.remove('is-flapping');
  }

  function ensureCanvas() {
    if (canvas || !layer) return canvas;
    canvas = doc.createElement('canvas');
    canvas.className = 'brand-mini-dust';
    canvas.setAttribute('aria-hidden', 'true');
    layer.append(canvas);
    return canvas;
  }

  async function play() {
    if (!button || !mark) return;
    stop();
    run += 1;
    const current = run;
    button.classList.add('is-flapping');
    const box = mark.getBoundingClientRect();
    const markWidth = Math.max(1, Math.round(box.width));
    const markHeight = Math.max(1, Math.round(box.height));
    const dust = ensureCanvas();
    const scale = Math.max(1, Math.round(view.devicePixelRatio || 1));
    let particles = [];
    let offset = { x: 0, y: 0 };
    let context = null;
    let dot = 2;
    const color = markColor(mark);
    if (dust) {
      dust.hidden = false;
      const area = dust.getBoundingClientRect();
      dust.width = Math.max(1, Math.round(area.width * scale));
      dust.height = Math.max(1, Math.round(area.height * scale));
      offset = { x: box.left - area.left, y: box.top - area.top };
      context = dust.getContext?.('2d') || null;
      dot = Math.max(2, Math.round(scale));
    }
    const started = view.performance?.now?.() ?? Date.now();
    const frame = (now) => {
      raf = 0;
      if (current !== run) return;
      const elapsed = now - started;
      mark.style.transform = elapsed < WING_FLAP_MS ? poseTransform(flapPoseAt(elapsed)) : '';
      if (context) {
        context.clearRect(0, 0, dust.width, dust.height);
        context.fillStyle = color;
        for (const particle of particles) {
          const at = dustAt(particle, elapsed);
          if (!at) continue;
          const x = Math.round((offset.x + at.x) * scale);
          const y = Math.round((offset.y + at.y) * scale);
          context.fillRect(x - (x % dot), y - (y % dot), dot, dot);
        }
      }
      if (elapsed >= WING_DUST_MS) {
        stop();
        if (button.matches?.(':hover')) button.classList.add('has-flapped');
        return;
      }
      raf = view.requestAnimationFrame(frame);
    };
    raf = view.requestAnimationFrame(frame);
    if (context) {
      const edge = await loadEdge(doc, markWidth, markHeight, src);
      if (current === run) particles = planWingDust(edge, { width: markWidth, height: markHeight, seed });
    }
  }

  return {
    play,
    stop,
    get running() { return Boolean(raf); },
  };
}
