export const PAGE_SNAP_CONTENT_MESSAGES = Object.freeze({
  REGION: 'HERMES_SNAP_REGION',
  MEASURE: 'HERMES_SNAP_MEASURE',
  SCROLL: 'HERMES_SNAP_SCROLL',
  RESTORE: 'HERMES_SNAP_RESTORE',
  CANCEL: 'HERMES_SNAP_CANCEL',
});

const SNAP_HOST_ATTR = 'data-hermes-page-snap';
const SNAP_MIN_EDGE = 8;
const SNAP_FIXED_SCAN_LIMIT = 20000;

function snapColor(value, fallback) {
  const text = String(value || '').trim();
  return /^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\)|hsla?\([0-9.,\s%deg]+\))$/i.test(text) ? text : fallback;
}

function snapFont(value) {
  const text = String(value || '').trim();
  return /^[\w\s"',.-]{1,200}$/.test(text) ? text : 'ui-sans-serif, system-ui, sans-serif';
}

function snapText(value, fallback) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 160) : fallback;
}

function snapFormat(template, values) {
  return String(template || '').replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key]) : match));
}

export function snapSelectionRect(start, end, bounds) {
  const clampX = (value) => Math.max(0, Math.min(bounds.width, value));
  const clampY = (value) => Math.max(0, Math.min(bounds.height, value));
  const x1 = clampX(start.x);
  const y1 = clampY(start.y);
  const x2 = clampX(end.x);
  const y2 = clampY(end.y);
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function snapNextFrames(win, count = 2) {
  return new Promise((resolve) => {
    const raf = typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : (fn) => win.setTimeout(fn, 16);
    let left = count;
    const tick = () => {
      left -= 1;
      if (left <= 0) win.setTimeout(resolve, 30);
      else raf(tick);
    };
    raf(tick);
  });
}

export function snapStyles(theme = {}) {
  const rounded = theme?.look === 'new';
  const accent = snapColor(theme.accent, '#4d7dff');
  const bg = snapColor(theme.bg, '#0b1226');
  const fg = snapColor(theme.fg, '#eef3ff');
  const font = snapFont(theme.font);
  return `
    :host { all: initial; }
    .layer { position: fixed; inset: 0; cursor: crosshair; user-select: none; -webkit-user-select: none; touch-action: none; font-family: ${font}; }
    .scrim { position: absolute; background: rgba(6, 11, 24, 0.52); pointer-events: none; }
    .layer.dragging .scrim { background: rgba(6, 11, 24, 0.6); }
    .guide { position: absolute; background: ${accent}; opacity: 0.32; pointer-events: none; }
    .guide.h { left: 0; right: 0; height: 1px; }
    .guide.v { top: 0; bottom: 0; width: 1px; }
    .sel { position: absolute; box-sizing: border-box; border-radius: ${rounded ? '4px' : '0'}; border: 1.5px solid ${accent}; box-shadow: 0 0 0 3px color-mix(in srgb, ${accent} 34%, transparent); pointer-events: none; }
    .tick { position: absolute; width: 10px; height: 10px; border: 0 solid #fff; }
    .tick.tl { left: -2px; top: -2px; border-left-width: 2.5px; border-top-width: 2.5px; }
    .tick.tr { right: -2px; top: -2px; border-right-width: 2.5px; border-top-width: 2.5px; }
    .tick.bl { left: -2px; bottom: -2px; border-left-width: 2.5px; border-bottom-width: 2.5px; }
    .tick.br { right: -2px; bottom: -2px; border-right-width: 2.5px; border-bottom-width: 2.5px; }
    .pill { position: absolute; padding: 6px 12px; border-radius: ${rounded ? '999px' : '0'}; border: ${rounded ? '1px' : '2px'} solid color-mix(in srgb, ${accent} 76%, transparent); background: color-mix(in srgb, ${bg} 92%, transparent); color: ${fg}; font: 500 12px/1.3 ${font}; white-space: nowrap; pointer-events: none; }
    .pill.hint { top: 14px; left: 50%; transform: translateX(-50%); max-width: calc(100vw - 24px); overflow: hidden; text-overflow: ellipsis; }
    .pill.dims { padding: 4px 8px; font-weight: 600; font-variant-numeric: tabular-nums; }
    [hidden] { display: none !important; }
  `;
}

export function createPageSnapController({ document: doc = globalThis.document, window: win = globalThis.window } = {}) {
  let region = null;
  let scrollState = null;
  let cancelledToken = '';

  function makeEl(tag, className, parent) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    parent?.appendChild(node);
    return node;
  }

  function finishRegion(result) {
    if (!region) return;
    const current = region;
    region = null;
    current.cleanup();
    current.host.remove();
    snapNextFrames(win).then(() => current.resolve(result));
  }

  function cancelRegion(token = '') {
    const id = String(token || '');
    if (!region || (id && region.token && region.token !== id)) {
      if (id) cancelledToken = id;
      return { ok: true, active: false };
    }
    finishRegion({ ok: false, cancelled: true });
    return { ok: true, active: true };
  }

  function selectRegion({ strings = {}, theme = {}, token = '' } = {}) {
    cancelRegion();
    const id = String(token || '');
    if (id && id === cancelledToken) {
      cancelledToken = '';
      return Promise.resolve({ ok: false, cancelled: true });
    }
    const text = {
      hint: snapText(strings.hint, 'Drag to snap region \u00b7 Esc or right-click to cancel'),
      tooSmall: snapText(strings.tooSmall, 'Drag a larger box to snap \u00b7 Esc or right-click to cancel'),
      dims: snapText(strings.dims, '{w} \u00d7 {h}'),
    };
    return new Promise((resolve) => {
      const host = doc.createElement('div');
      host.setAttribute(SNAP_HOST_ATTR, '');
      host.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;';
      const root = host.attachShadow ? host.attachShadow({ mode: 'closed' }) : host;
      const style = makeEl('style', '', root);
      style.textContent = snapStyles(theme);
      const layer = makeEl('div', 'layer', root);
      layer.setAttribute('role', 'application');
      layer.setAttribute('aria-label', text.hint);
      const scrims = ['top', 'bottom', 'left', 'right'].map(() => makeEl('div', 'scrim', layer));
      const guideH = makeEl('div', 'guide h', layer);
      const guideV = makeEl('div', 'guide v', layer);
      const sel = makeEl('div', 'sel', layer);
      for (const corner of ['tl', 'tr', 'bl', 'br']) makeEl('span', `tick ${corner}`, sel);
      const hint = makeEl('div', 'pill hint', layer);
      hint.setAttribute('role', 'status');
      hint.textContent = text.hint;
      const dims = makeEl('div', 'pill dims', layer);
      guideH.hidden = true;
      guideV.hidden = true;
      sel.hidden = true;
      dims.hidden = true;

      const bounds = () => ({
        width: Math.max(1, win.innerWidth || doc.documentElement.clientWidth || 1),
        height: Math.max(1, win.innerHeight || doc.documentElement.clientHeight || 1),
      });
      let start = null;
      let rect = null;

      const paintScrim = (box) => {
        const b = bounds();
        const parts = box
          ? [
            { left: 0, top: 0, width: b.width, height: box.y },
            { left: 0, top: box.y + box.height, width: b.width, height: Math.max(0, b.height - box.y - box.height) },
            { left: 0, top: box.y, width: box.x, height: box.height },
            { left: box.x + box.width, top: box.y, width: Math.max(0, b.width - box.x - box.width), height: box.height },
          ]
          : [{ left: 0, top: 0, width: b.width, height: b.height }, null, null, null];
        scrims.forEach((scrim, index) => {
          const part = parts[index];
          scrim.hidden = !part;
          if (!part) return;
          scrim.style.left = `${part.left}px`;
          scrim.style.top = `${part.top}px`;
          scrim.style.width = `${part.width}px`;
          scrim.style.height = `${part.height}px`;
        });
      };

      const paint = (point) => {
        const dragging = Boolean(start && rect);
        layer.classList.toggle('dragging', dragging);
        paintScrim(dragging ? rect : null);
        guideH.hidden = dragging || !point;
        guideV.hidden = dragging || !point;
        if (point && !dragging) {
          guideH.style.top = `${point.y}px`;
          guideV.style.left = `${point.x}px`;
        }
        hint.hidden = dragging;
        sel.hidden = !dragging;
        dims.hidden = !dragging;
        if (!dragging) return;
        sel.style.left = `${rect.x}px`;
        sel.style.top = `${rect.y}px`;
        sel.style.width = `${rect.width}px`;
        sel.style.height = `${rect.height}px`;
        dims.textContent = snapFormat(text.dims, { w: Math.round(rect.width), h: Math.round(rect.height) });
        const b = bounds();
        const pillHeight = 26;
        const pillWidth = Math.max(60, dims.textContent.length * 8 + 16);
        const left = Math.max(8, Math.min(rect.x, b.width - pillWidth - 8));
        const top = rect.y >= pillHeight + 10 ? rect.y - pillHeight - 8
          : (rect.y + rect.height + pillHeight + 10 <= b.height ? rect.y + rect.height + 8 : Math.max(8, rect.y + 8));
        dims.style.left = `${left}px`;
        dims.style.top = `${top}px`;
      };

      const point = (event) => ({ x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 });
      const stop = (event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      const onDown = (event) => {
        stop(event);
        if (event.button === 2) {
          finishRegion({ ok: false, cancelled: true });
          return;
        }
        if (event.button !== 0) return;
        host.setPointerCapture?.(event.pointerId);
        start = point(event);
        rect = snapSelectionRect(start, start, bounds());
        paint(start);
      };
      const onMove = (event) => {
        stop(event);
        const at = point(event);
        if (start) rect = snapSelectionRect(start, at, bounds());
        paint(at);
      };
      const onUp = (event) => {
        stop(event);
        if (!start) return;
        const box = snapSelectionRect(start, point(event), bounds());
        start = null;
        rect = null;
        if (box.width < SNAP_MIN_EDGE || box.height < SNAP_MIN_EDGE) {
          hint.textContent = text.tooSmall;
          paint(point(event));
          return;
        }
        const b = bounds();
        finishRegion({ ok: true, rect: box, viewport: { width: b.width, height: b.height } });
      };
      const onContext = (event) => {
        stop(event);
        finishRegion({ ok: false, cancelled: true });
      };
      const onKey = (event) => {
        if (event.key !== 'Escape') return;
        stop(event);
        finishRegion({ ok: false, cancelled: true });
      };
      const onBlur = () => finishRegion({ ok: false, cancelled: true });
      const onVisibility = () => {
        if (doc.visibilityState === 'hidden') finishRegion({ ok: false, cancelled: true });
      };
      host.addEventListener('pointerdown', onDown);
      host.addEventListener('pointermove', onMove);
      host.addEventListener('pointerup', onUp);
      host.addEventListener('contextmenu', onContext);
      win.addEventListener('keydown', onKey, true);
      win.addEventListener('blur', onBlur);
      doc.addEventListener('visibilitychange', onVisibility);
      region = {
        host,
        token: id,
        resolve,
        cleanup: () => {
          win.removeEventListener('keydown', onKey, true);
          win.removeEventListener('blur', onBlur);
          doc.removeEventListener('visibilitychange', onVisibility);
        },
      };
      paint(null);
      (doc.body || doc.documentElement).appendChild(host);
      win.focus?.();
    });
  }

  function scrollingElement() {
    return doc.scrollingElement || doc.documentElement;
  }

  function measure() {
    const el = scrollingElement();
    const body = doc.body;
    const scrollHeight = Math.max(el?.scrollHeight || 0, body?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0);
    return {
      ok: true,
      scrollHeight,
      viewportHeight: win.innerHeight || doc.documentElement.clientHeight || 0,
      viewportWidth: win.innerWidth || doc.documentElement.clientWidth || 0,
      clientWidth: doc.documentElement.clientWidth || win.innerWidth || 0,
      scrollY: win.scrollY || el?.scrollTop || 0,
      scrollX: win.scrollX || el?.scrollLeft || 0,
    };
  }

  function isEdgeBar(node, viewportHeight) {
    const box = node.getBoundingClientRect?.();
    if (!box) return false;
    return box.height <= viewportHeight / 2 && box.bottom > 0 && box.top < viewportHeight;
  }

  function fixedElements() {
    const found = [];
    const all = doc.body ? doc.body.getElementsByTagName('*') : [];
    const limit = Math.min(all.length, SNAP_FIXED_SCAN_LIMIT);
    const viewportHeight = win.innerHeight || doc.documentElement.clientHeight || 0;
    for (let index = 0; index < limit; index += 1) {
      const node = all[index];
      if (node.hasAttribute?.(SNAP_HOST_ATTR)) continue;
      const position = win.getComputedStyle(node).position;
      if ((position === 'fixed' || position === 'sticky') && isEdgeBar(node, viewportHeight)) found.push(node);
    }
    return found;
  }

  function beginScroll() {
    if (scrollState) return scrollState;
    const metrics = measure();
    const root = doc.documentElement;
    scrollState = {
      x: metrics.scrollX,
      y: metrics.scrollY,
      behavior: root.style.getPropertyValue('scroll-behavior'),
      behaviorPriority: root.style.getPropertyPriority('scroll-behavior'),
      hidden: null,
    };
    root.style.setProperty('scroll-behavior', 'auto', 'important');
    return scrollState;
  }

  function hideFixed() {
    const state = beginScroll();
    if (state.hidden) return;
    state.hidden = fixedElements().map((node) => {
      const previous = [node.style.getPropertyValue('visibility'), node.style.getPropertyPriority('visibility')];
      node.style.setProperty('visibility', 'hidden', 'important');
      return { node, previous };
    });
  }

  function waitForImages(timeout = 600) {
    const height = win.innerHeight || 0;
    const pending = Array.from(doc.images || []).filter((img) => {
      if (img.complete) return false;
      const box = img.getBoundingClientRect?.();
      return box && box.bottom >= 0 && box.top <= height;
    });
    if (!pending.length) return Promise.resolve();
    return Promise.race([
      Promise.all(pending.map((img) => new Promise((done) => {
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      }))),
      new Promise((done) => win.setTimeout(done, timeout)),
    ]);
  }

  async function scrollTo({ y = 0, hideFixed: hide = false } = {}) {
    beginScroll();
    if (hide) hideFixed();
    win.scrollTo(scrollState.x, Math.max(0, Number(y) || 0));
    await waitForImages();
    await snapNextFrames(win);
    return { ok: true, scrollY: win.scrollY || scrollingElement()?.scrollTop || 0 };
  }

  function restore() {
    if (!scrollState) return { ok: true, restored: false };
    const state = scrollState;
    scrollState = null;
    for (const { node, previous } of state.hidden || []) {
      if (previous[0]) node.style.setProperty('visibility', previous[0], previous[1]);
      else node.style.removeProperty('visibility');
    }
    win.scrollTo(state.x, state.y);
    const root = doc.documentElement;
    if (state.behavior) root.style.setProperty('scroll-behavior', state.behavior, state.behaviorPriority);
    else root.style.removeProperty('scroll-behavior');
    return { ok: true, restored: true };
  }

  return {
    selectRegion,
    cancelRegion,
    measure,
    scrollTo,
    restore,
    get regionActive() {
      return Boolean(region);
    },
  };
}

export const PAGE_SNAP_CONTENT_API = Object.freeze({
  PAGE_SNAP_CONTENT_MESSAGES,
  createPageSnapController,
  snapSelectionRect,
});
