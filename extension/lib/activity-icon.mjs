import {
  SESSION_LOADER_CYCLE,
  SESSION_LOADER_STEP_MS,
  activityKindLabelKey,
  activitySpriteFrames,
  normalizeActivityKind,
  normalizeActivityPack,
  normalizeActivityStyle,
  packHasSprites,
  resolveActivityDisplay,
} from './activity-packs.mjs';
import { classicThinkingFace } from './thinking-faces.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function activeActivityPack(doc = globalThis.document) {
  return normalizeActivityPack(doc?.documentElement?.dataset?.activityPack);
}

export function activeActivityStyle(doc = globalThis.document) {
  return normalizeActivityStyle(doc?.documentElement?.dataset?.activityStyle);
}

export function activityIconsOn(doc = globalThis.document) {
  return activeActivityStyle(doc) === 'packs';
}

function reducedMotion(doc) {
  return Boolean(doc?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

export function restFrameIndex(frames = []) {
  let best = 0;
  let most = -1;
  frames.forEach((frame, index) => {
    const count = frame.join('').replace(/\./g, '').length;
    if (count > most) {
      most = count;
      best = index;
    }
  });
  return best;
}

function drawFrames(doc, svg, pack, kind) {
  const frames = activitySpriteFrames(pack, kind);
  const rest = restFrameIndex(frames);
  const groups = frames.map((frame, index) => {
    const group = doc.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', `activity-frame f${index}${index === rest ? ' rest' : ''}`);
    frame.forEach((row, y) => {
      [...row].forEach((cell, x) => {
        if (cell === '.') return;
        const rect = doc.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('class', `p${cell}`);
        rect.setAttribute('x', String(x));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', '1');
        rect.setAttribute('height', '1');
        group.append(rect);
      });
    });
    return group;
  });
  svg.replaceChildren(...groups);
}

function applyLabel(node, label) {
  if (label) {
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', label);
    node.title = label;
    node.removeAttribute('aria-hidden');
  } else {
    node.removeAttribute('role');
    node.removeAttribute('aria-label');
    node.removeAttribute('title');
    node.setAttribute('aria-hidden', 'true');
  }
}

export function createActivityIcon(doc, { kind = 'thinking', pack = activeActivityPack(doc), size = 16, still = false, label = '', fixedPack = false, always = false } = {}) {
  const resolvedPack = normalizeActivityPack(pack);
  if (!packHasSprites(resolvedPack)) return null;
  if (!fixedPack && !always && !activityIconsOn(doc)) return null;
  const resolvedKind = normalizeActivityKind(kind);
  const node = doc.createElement('span');
  node.className = 'activity-icon';
  node.dataset.activity = resolvedKind;
  node.dataset.pack = resolvedPack;
  if (fixedPack) node.dataset.fixedPack = 'true';
  if (still) node.dataset.still = 'true';
  node.style.setProperty('--activity-size', `${Math.max(9, Number(size) || 16)}px`);
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 9 9');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  drawFrames(doc, svg, resolvedPack, resolvedKind);
  node.append(svg);
  applyLabel(node, label);
  return node;
}

export function setActivityIcon(node, { kind = node?.dataset?.activity, pack = node?.dataset?.pack, still, label } = {}) {
  if (!node?.ownerDocument) return false;
  const doc = node.ownerDocument;
  const resolvedPack = normalizeActivityPack(pack);
  const resolvedKind = normalizeActivityKind(kind);
  if (typeof still === 'boolean') {
    if (still) node.dataset.still = 'true';
    else delete node.dataset.still;
  }
  if (typeof label === 'string') applyLabel(node, label);
  if (!packHasSprites(resolvedPack)) return false;
  if (node.dataset.activity === resolvedKind && node.dataset.pack === resolvedPack) return false;
  node.dataset.activity = resolvedKind;
  node.dataset.pack = resolvedPack;
  const svg = node.querySelector('svg');
  if (svg) drawFrames(doc, svg, resolvedPack, resolvedKind);
  return true;
}

export function refreshActivityIcons(doc, pack) {
  const resolved = normalizeActivityPack(pack);
  let changed = 0;
  for (const node of doc.querySelectorAll('.activity-icon:not([data-fixed-pack])')) {
    if (setActivityIcon(node, { pack: resolved })) changed += 1;
  }
  return changed;
}

export function applyActivityPackToRoot(root, pack) {
  const resolved = normalizeActivityPack(pack);
  if (root?.dataset) root.dataset.activityPack = resolved;
  return resolved;
}

export function applyActivityDisplayToRoot(root, display = {}) {
  const resolved = resolveActivityDisplay(display);
  if (root?.dataset) {
    root.dataset.activityStyle = resolved.style;
    root.dataset.activityPack = resolved.pack;
  }
  return resolved;
}

export function watchActivityVisibility(doc = globalThis.document) {
  const root = doc?.documentElement;
  if (!root) return () => {};
  const sync = () => {
    if (doc.hidden) root.dataset.activityPaused = 'true';
    else delete root.dataset.activityPaused;
  };
  sync();
  doc.addEventListener('visibilitychange', sync);
  return () => doc.removeEventListener('visibilitychange', sync);
}

export function createSessionLoader(doc, { pack = activeActivityPack(doc), title = '', detail = '', t = (key) => key, compact = false, cycle = SESSION_LOADER_CYCLE, stepMs = SESSION_LOADER_STEP_MS } = {}) {
  const resolvedPack = normalizeActivityPack(pack);
  const node = doc.createElement('div');
  node.className = 'session-loader';
  node.dataset.pack = resolvedPack;
  if (compact) node.dataset.compact = 'true';
  const stage = doc.createElement('span');
  stage.className = 'session-loader-stage';
  stage.setAttribute('aria-hidden', 'true');
  let step = 0;
  const kinds = cycle.length ? cycle : SESSION_LOADER_CYCLE;
  const icon = createActivityIcon(doc, { kind: kinds[0], pack: resolvedPack, size: compact ? 40 : 56, always: true });
  const face = icon ? null : doc.createElement('span');
  if (icon) {
    stage.append(icon);
  } else {
    stage.dataset.faces = 'true';
    face.className = 'session-loader-face';
    face.setAttribute('aria-hidden', 'true');
    face.textContent = classicThinkingFace(0);
    stage.append(face);
  }
  const copy = doc.createElement('span');
  copy.className = 'session-loader-copy';
  const heading = doc.createElement('strong');
  heading.className = 'session-loader-title';
  heading.textContent = title;
  heading.hidden = !title;
  const activity = doc.createElement('span');
  activity.className = 'session-loader-activity';
  activity.textContent = t(activityKindLabelKey(kinds[0]));
  copy.append(heading, activity);
  if (detail) {
    const sub = doc.createElement('span');
    sub.className = 'session-loader-detail';
    sub.textContent = detail;
    copy.append(sub);
  }
  node.append(stage, copy);
  const view = doc.defaultView || globalThis;
  let timer = 0;
  const advance = () => {
    step += 1;
    const kind = kinds[step % kinds.length];
    if (icon) setActivityIcon(icon, { kind });
    if (face) face.textContent = classicThinkingFace(step);
    activity.textContent = t(activityKindLabelKey(kind));
    node.dataset.step = String(step);
  };
  const stop = () => {
    if (timer) view.clearInterval(timer);
    timer = 0;
  };
  if (!reducedMotion(doc)) {
    timer = view.setInterval(() => {
      if (!node.isConnected || node.closest('[hidden]')) {
        stop();
        return;
      }
      if (doc.hidden) return;
      advance();
    }, stepMs);
  }
  return { node, stop, advance, get step() { return step; } };
}

export const LOADER_REVEAL_MS = 140;
export const LOADER_HANDOFF_MS = 240;

export function holdLoaderReveal(node, { delayMs = LOADER_REVEAL_MS } = {}) {
  if (!node?.ownerDocument) return () => {};
  const view = node.ownerDocument.defaultView || globalThis;
  node.dataset.loaderPending = 'true';
  const timer = view.setTimeout(() => {
    delete node.dataset.loaderPending;
    node.dataset.loaderShown = 'true';
  }, Math.max(0, Number(delayMs) || 0));
  return () => view.clearTimeout(timer);
}

export function handOffFromLoader(host, { durationMs = LOADER_HANDOFF_MS } = {}) {
  const doc = host?.ownerDocument;
  if (!doc) return false;
  const shown = [...host.querySelectorAll('[data-loader-shown="true"]')].some((node) => node.querySelector('.session-loader'));
  for (const node of host.querySelectorAll('[data-loader-pending], [data-loader-shown]')) {
    delete node.dataset.loaderPending;
    delete node.dataset.loaderShown;
  }
  if (!shown || reducedMotion(doc)) return false;
  const view = doc.defaultView || globalThis;
  host.dataset.loaderHandoff = 'true';
  view.clearTimeout(host.hermesLoaderHandoffTimer);
  host.hermesLoaderHandoffTimer = view.setTimeout(() => { delete host.dataset.loaderHandoff; }, durationMs);
  return true;
}

export function createCompactLoader(doc, { label = '', t = (key) => key, className = '' } = {}) {
  const wrap = doc.createElement('div');
  wrap.className = `compact-loading${className ? ` ${className}` : ''}`;
  wrap.setAttribute('role', 'status');
  if (label) wrap.setAttribute('aria-label', label);
  const loader = createSessionLoader(doc, { compact: true, t, title: label });
  wrap.append(loader.node);
  holdLoaderReveal(wrap);
  wrap.hermesLoader = loader;
  return wrap;
}
