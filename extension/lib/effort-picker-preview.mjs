import { MODEL_REASONING_EFFORTS } from './model-runtime-options.mjs';
import { createEffortCanvas, isEffortCanvasStyle } from './effort-canvas.mjs';

export const EFFORT_PREVIEW_SAMPLE = 'high';
export const EFFORT_PREVIEW_STEP_MS = 950;
const SPARK_COUNT = 24;
const mounted = new WeakMap();

export function effortPreviewMode({ chosen = false, engaged = false } = {}) {
  if (engaged) return 'demo';
  return chosen ? 'live' : 'still';
}

export function nextEffortPreviewStep(index, direction, count) {
  const last = Math.max(0, count - 1);
  let step = direction >= 0 ? 1 : -1;
  if (index + step > last || index + step < 0) step = -step;
  return { index: Math.max(0, Math.min(last, index + step)), direction: step };
}

export function createEffortPickerPreview({
  documentRef = globalThis.document,
  choice = 'line',
  levels = MODEL_REASONING_EFFORTS,
  sample = EFFORT_PREVIEW_SAMPLE,
  effortLabel = (option) => option.label,
  reducedMotion,
} = {}) {
  const doc = documentRef;
  const view = doc.defaultView || globalThis;
  const options = Array.isArray(levels) && levels.length > 1 ? levels : MODEL_REASONING_EFFORTS;
  const make = (tag, className) => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    return element;
  };
  const sampleIndex = Math.max(0, options.findIndex((option) => option.value === sample));
  const motionQuery = typeof view.matchMedia === 'function' ? view.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const prefersStill = () => (typeof reducedMotion === 'function' ? Boolean(reducedMotion()) : Boolean(motionQuery?.matches));
  let mode = 'still';
  let visible = typeof view.IntersectionObserver !== 'function';
  let index = sampleIndex;
  let direction = 1;
  let timer = 0;
  const moving = () => mode !== 'still' && visible && !prefersStill();

  const root = make('span', 'effort-control effort-picker-preview');
  root.setAttribute('aria-hidden', 'true');
  root.dataset.effortSurface = 'settings';
  root.dataset.effortPreview = choice;
  const kind = choice === 'buttons' ? 'buttons' : isEffortCanvasStyle(choice) ? choice : 'line';
  root.dataset.effortPresentation = kind === 'buttons' ? 'buttons' : 'slider';
  if (kind !== 'buttons') root.dataset.effortStyle = kind;
  const level = make('span', 'effort-picker-preview-level');
  let drawn = null;
  let items = [];
  let stops = [];
  if (kind === 'buttons') {
    const list = make('span', 'model-effort-list effort-picker-preview-list');
    items = options.map((option) => {
      const item = make('span', 'model-effort-option');
      item.dataset.effort = option.value;
      item.append(make('span'), make('strong'));
      list.append(item);
      return item;
    });
    root.append(list);
  } else {
    root.append(level);
    const track = make('span', 'effort-control-track effort-picker-preview-track');
    if (kind === 'line') {
      const lane = make('span', 'effort-control-lane');
      lane.append(make('span', 'effort-control-fill'));
      stops = options.map((_, position) => {
        const stop = make('i', 'effort-control-stop');
        stop.style.setProperty('--effort-stop', `${position / (options.length - 1) * 100}%`);
        lane.append(stop);
        return stop;
      });
      const sparks = make('span', 'effort-control-sparks');
      for (let n = 0; n < SPARK_COUNT; n += 1) {
        const spark = make('i', 'effort-control-spark');
        spark.style.setProperty('--spark-x', `${6 + n * 29 % 89}%`);
        spark.style.setProperty('--spark-delay', `${n * 137 % 1700}ms`);
        spark.style.setProperty('--spark-drift', `${n % 2 ? 13 : -9}px`);
        spark.style.setProperty('--spark-rise', `${10 + n % 3 * 5}px`);
        sparks.append(spark);
      }
      track.append(lane, make('span', 'effort-picker-preview-thumb'), sparks);
    } else {
      drawn = createEffortCanvas({ documentRef: doc, kind, count: options.length, index: sampleIndex, reducedMotion: () => !moving() });
      track.append(drawn.element);
    }
    root.append(track);
  }

  const show = (next, { commit = false, draw = true } = {}) => {
    index = Math.max(0, Math.min(options.length - 1, next));
    const option = options[index];
    root.style.setProperty('--effort-progress', String(index / (options.length - 1)));
    root.dataset.effortValue = option.value;
    root.dataset.effortCharge = option.value === 'ultra' || option.value === 'max' ? option.value : 'standard';
    level.textContent = effortLabel(option);
    for (const [position, stop] of stops.entries()) stop.dataset.reached = String(position <= index);
    for (const [position, item] of items.entries()) {
      const selected = position === index;
      item.classList.toggle('selected', selected);
      item.firstChild.textContent = effortLabel(options[position]);
      item.lastChild.textContent = selected ? '\u2713' : '';
    }
    if (draw) drawn?.setIndex(index, { commit });
  };
  const clearTimer = () => {
    if (timer) view.clearInterval?.(timer);
    timer = 0;
  };
  const step = () => {
    if (!root.isConnected) {
      clearTimer();
      return;
    }
    if (doc.hidden) return;
    const next = nextEffortPreviewStep(index, direction, options.length);
    direction = next.direction;
    show(next.index, { commit: true });
  };
  const refresh = () => {
    const live = moving();
    if (live) root.dataset.effortPlaying = mode;
    else delete root.dataset.effortPlaying;
    if (live && mode === 'demo') {
      if (!timer) timer = view.setInterval?.(step, EFFORT_PREVIEW_STEP_MS) || 0;
      if (drawn) drawn.start();
      return;
    }
    clearTimer();
    direction = 1;
    if (index !== sampleIndex) show(sampleIndex);
    drawn?.start();
  };

  show(sampleIndex, { draw: false });
  return {
    element: root,
    choice,
    setMode(next) {
      const value = next === 'demo' || next === 'live' ? next : 'still';
      if (value === mode) return;
      mode = value;
      refresh();
    },
    setVisible(next) {
      const value = Boolean(next);
      if (value === visible) return;
      visible = value;
      refresh();
    },
    refresh,
    relabel() { show(index); },
    stop() {
      clearTimer();
      drawn?.stop();
    },
    get mode() { return mode; },
    get playing() { return moving(); },
    get index() { return index; },
    get drawn() { return drawn; },
  };
}

export function mountEffortPickerPreviews(root, {
  documentRef = root?.ownerDocument || globalThis.document,
  levels = MODEL_REASONING_EFFORTS,
  effortLabel,
  reducedMotion,
} = {}) {
  if (!root) return null;
  if (mounted.has(root)) return mounted.get(root);
  const doc = documentRef;
  const view = doc.defaultView || globalThis;
  const previews = new Map();
  const state = new Map();
  let chosen = '';
  const apply = (card) => {
    const preview = previews.get(card);
    const flags = state.get(card);
    preview?.setMode(effortPreviewMode({ chosen: card.dataset.effortPicker === chosen, engaged: flags.hover || flags.focus }));
  };
  const observer = typeof view.IntersectionObserver === 'function'
    ? new view.IntersectionObserver((entries) => {
      for (const entry of entries) {
        const card = entry.target.closest('[data-effort-picker]');
        previews.get(card)?.setVisible(entry.isIntersecting);
      }
    })
    : null;
  for (const card of root.querySelectorAll('[data-effort-picker]')) {
    const preview = createEffortPickerPreview({ documentRef: doc, choice: card.dataset.effortPicker, levels, effortLabel, reducedMotion });
    card.prepend(preview.element);
    previews.set(card, preview);
    state.set(card, { hover: false, focus: false });
    const flag = (key, value) => () => {
      state.get(card)[key] = value;
      apply(card);
    };
    card.addEventListener('pointerenter', flag('hover', true));
    card.addEventListener('pointerleave', flag('hover', false));
    card.addEventListener('focus', flag('focus', true));
    card.addEventListener('blur', flag('focus', false));
    observer?.observe(preview.element);
  }
  const motionQuery = typeof view.matchMedia === 'function' ? view.matchMedia('(prefers-reduced-motion: reduce)') : null;
  motionQuery?.addEventListener?.('change', () => { for (const preview of previews.values()) preview.refresh(); });
  const controller = {
    previews,
    sync(choice) {
      chosen = choice;
      for (const [card, preview] of previews) {
        preview.relabel();
        apply(card);
      }
    },
    relabel() {
      for (const preview of previews.values()) preview.relabel();
    },
  };
  mounted.set(root, controller);
  return controller;
}

