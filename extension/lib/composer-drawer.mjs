const OPEN_ATTR = 'data-drawer-open';
const STATE_ATTR = 'data-drawer-state';
const VIEW_ATTR = 'data-drawer-view';
const PANEL_ATTR = 'data-drawer-panel';
const ACTIVE_ATTR = 'data-drawer-active';
const DEFAULT_TOP_GAP = 64;
const MOTION_FALLBACK_MS = 600;
const hostHolders = new WeakMap();
const SCROLLS_ATTR = 'data-drawer-scrolls';
const ROW_SELECTOR = 'button, p, li, label, input, select, textarea, [role="switch"], [role="option"], [data-drawer-row]';

export function drawerOffsets(hostRect, parentRect, parentBox) {
  const left = hostRect.left - (parentRect.left + parentBox.clientLeft);
  const right = parentRect.left + parentBox.clientLeft + parentBox.clientWidth - hostRect.right;
  const bottom = parentRect.top + parentBox.clientTop + parentBox.clientHeight - hostRect.top;
  return { left: Math.round(left), right: Math.round(right), bottom: Math.round(bottom) };
}

export function drawerSpace(hostTop, viewTop = 0, topGap = DEFAULT_TOP_GAP) {
  return Math.max(96, Math.floor(hostTop - viewTop - topGap));
}

export function fittedHeight(rowBottoms, limit) {
  let best = 0;
  for (const bottom of rowBottoms) {
    if (bottom <= limit + 0.5 && bottom > best) best = bottom;
  }
  return best;
}

function prefersReducedMotion(win) {
  try {
    return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export function createComposerDrawer({ drawer, host, hostFor = null, win = globalThis.window, topGap = DEFAULT_TOP_GAP } = {}) {
  if (!drawer) throw new Error('createComposerDrawer needs a drawer element');
  const doc = drawer.ownerDocument;
  const view = win || doc?.defaultView;
  let currentHost = null;
  let wasOpen = false;
  let closeTimer = 0;
  let heightTimer = 0;
  let lastHeight = 0;
  let measuring = false;
  let destroyed = false;
  const self = { settleClosing };

  drawer.classList.add('composer-drawer');

  function resolveHost() {
    const picked = typeof hostFor === 'function' ? hostFor() : null;
    return picked || host || drawer.offsetParent || drawer.parentElement;
  }

  function isOpen() {
    return !drawer.hidden;
  }

  function place() {
    if (!currentHost) return;
    const parent = drawer.offsetParent || drawer.parentElement;
    if (!parent) return;
    const offsets = drawerOffsets(currentHost.getBoundingClientRect(), parent.getBoundingClientRect(), parent);
    drawer.style.setProperty('--drawer-left', `${offsets.left}px`);
    drawer.style.setProperty('--drawer-right', `${offsets.right}px`);
    drawer.style.setProperty('--drawer-bottom', `${offsets.bottom}px`);
    const space = drawerSpace(currentHost.getBoundingClientRect().top, 0, topGap);
    drawer.style.setProperty('--drawer-space', `${space}px`);
    fitRows();
  }

  function rowBottoms() {
    const box = drawer.getBoundingClientRect();
    const top = box.top + drawer.clientTop - drawer.scrollTop;
    const bottoms = [];
    for (const row of drawer.querySelectorAll(ROW_SELECTOR)) {
      if (row.parentElement?.closest(ROW_SELECTOR) && drawer.contains(row.parentElement.closest(ROW_SELECTOR))) continue;
      const rect = row.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      bottoms.push(rect.bottom - top);
    }
    return bottoms;
  }

  function fitRows() {
    if (!isOpen()) return;
    const height = drawer.style.height;
    drawer.style.removeProperty('height');
    drawer.style.removeProperty('--drawer-fit');
    drawer.removeAttribute(SCROLLS_ATTR);
    drawer.style.removeProperty('--drawer-bar');
    if (drawer.scrollHeight > drawer.clientHeight + 1) {
      drawer.setAttribute(SCROLLS_ATTR, '');
      const edges = view?.getComputedStyle?.(drawer);
      const bar = drawer.offsetWidth - drawer.clientWidth - (parseFloat(edges?.borderLeftWidth) || 0) - (parseFloat(edges?.borderRightWidth) || 0);
      if (bar > 0) drawer.style.setProperty('--drawer-bar', `${bar}px`);
      const pad = parseFloat(view?.getComputedStyle?.(drawer).paddingBottom) || 0;
      const fit = fittedHeight(rowBottoms(), drawer.clientHeight - pad);
      if (fit > 0) drawer.style.setProperty('--drawer-fit', `${Math.floor(fit + pad + drawer.clientTop)}px`);
    }
    if (height) drawer.style.height = height;
  }

  function setHostOpen(target, open) {
    if (!target) return;
    const holders = hostHolders.get(target) || new Set();
    if (open) holders.add(self);
    else holders.delete(self);
    hostHolders.set(target, holders);
    if (holders.size) target.setAttribute(OPEN_ATTR, '');
    else target.removeAttribute(OPEN_ATTR);
  }

  function settleOthers(target) {
    for (const other of hostHolders.get(target) || []) {
      if (other !== self) other.settleClosing();
    }
  }

  function clearHeight() {
    clearTimeout(heightTimer);
    drawer.style.removeProperty('height');
    drawer.classList.remove('is-resizing');
  }

  function settleClosing() {
    if (drawer.getAttribute(STATE_ATTR) === 'closing') finishClose();
  }

  function finishClose() {
    clearTimeout(closeTimer);
    closeTimer = 0;
    drawer.removeAttribute(STATE_ATTR);
    drawer.inert = false;
    if (isOpen()) return;
    clearHeight();
    drawer.style.removeProperty('--drawer-fit');
    drawer.removeAttribute(SCROLLS_ATTR);
    setHostOpen(currentHost, false);
    currentHost = null;
    lastHeight = 0;
  }

  function opened() {
    clearTimeout(closeTimer);
    closeTimer = 0;
    drawer.inert = false;
    const next = resolveHost();
    if (currentHost && currentHost !== next) setHostOpen(currentHost, false);
    currentHost = next;
    settleOthers(currentHost);
    setHostOpen(currentHost, true);
    place();
    clearHeight();
    lastHeight = drawer.offsetHeight;
    if (prefersReducedMotion(view)) {
      drawer.setAttribute(STATE_ATTR, 'open');
      return;
    }
    drawer.setAttribute(STATE_ATTR, 'opening');
    closeTimer = setTimeout(settleOpen, MOTION_FALLBACK_MS);
  }

  function settleOpen() {
    clearTimeout(closeTimer);
    closeTimer = 0;
    if (isOpen() && drawer.getAttribute(STATE_ATTR) === 'opening') drawer.setAttribute(STATE_ATTR, 'open');
  }

  function closed() {
    showView(null);
    if (prefersReducedMotion(view) || !currentHost) {
      finishClose();
      return;
    }
    drawer.inert = true;
    drawer.setAttribute(STATE_ATTR, 'closing');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(finishClose, MOTION_FALLBACK_MS);
  }

  function onAnimationEnd(event) {
    if (event.target !== drawer) return;
    const state = drawer.getAttribute(STATE_ATTR);
    if (state === 'closing') finishClose();
    else if (state === 'opening') settleOpen();
  }

  function onTransitionEnd(event) {
    if (event.target === drawer && event.propertyName === 'height') clearHeight();
  }

  function animateHeight() {
    if (!isOpen() || measuring || prefersReducedMotion(view)) {
      lastHeight = isOpen() ? drawer.offsetHeight : 0;
      return;
    }
    measuring = true;
    const from = lastHeight || drawer.offsetHeight;
    drawer.style.removeProperty('height');
    const to = drawer.offsetHeight;
    lastHeight = to;
    if (!from || Math.abs(from - to) < 2) {
      measuring = false;
      return;
    }
    drawer.classList.add('is-resizing');
    drawer.style.height = `${from}px`;
    void drawer.offsetHeight;
    drawer.style.height = `${to}px`;
    measuring = false;
    clearTimeout(heightTimer);
    heightTimer = setTimeout(clearHeight, MOTION_FALLBACK_MS);
  }

  const observer = view?.MutationObserver ? new view.MutationObserver((records) => {
    if (destroyed) return;
    const selfToggle = records.some((record) => record.target === drawer && record.attributeName === 'hidden');
    if (selfToggle) {
      const open = isOpen();
      if (open !== wasOpen) {
        wasOpen = open;
        if (open) opened();
        else closed();
        return;
      }
    }
    const inner = records.some((record) => (record.target !== drawer || record.type === 'childList' || record.attributeName === VIEW_ATTR) && !(record.target === drawer && record.attributeName === 'class'));
    if (inner && isOpen() && drawer.getAttribute(STATE_ATTR)) {
      fitRows();
      animateHeight();
    }
  }) : null;
  observer?.observe(drawer, { attributes: true, attributeFilter: ['hidden', VIEW_ATTR, ACTIVE_ATTR, 'class'], childList: true, subtree: true });

  drawer.addEventListener('animationend', onAnimationEnd);
  drawer.addEventListener('transitionend', onTransitionEnd);
  const onResize = () => { if (isOpen()) place(); };
  view?.addEventListener?.('resize', onResize);
  const resizeObserver = view?.ResizeObserver ? new view.ResizeObserver(onResize) : null;

  function showView(name = null) {
    const wanted = name ? String(name) : '';
    for (const panel of drawer.querySelectorAll(`[${PANEL_ATTR}]`)) {
      if (panel.getAttribute(PANEL_ATTR) === wanted) panel.setAttribute(ACTIVE_ATTR, '');
      else panel.removeAttribute(ACTIVE_ATTR);
    }
    if (wanted) drawer.setAttribute(VIEW_ATTR, wanted);
    else drawer.removeAttribute(VIEW_ATTR);
  }

  function currentView() {
    return drawer.getAttribute(VIEW_ATTR) || null;
  }

  function followView(name, element, { visible = (el) => !el.hidden } = {}) {
    if (!element || !view?.MutationObserver) return () => {};
    const sync = () => {
      const show = drawer.contains(element) && visible(element);
      if (show && currentView() !== name) showView(name);
      if (!show && currentView() === name) showView(null);
    };
    const watcher = new view.MutationObserver(sync);
    watcher.observe(element, { attributes: true, attributeFilter: ['hidden'] });
    sync();
    return () => watcher.disconnect();
  }

  function open() {
    drawer.hidden = false;
  }

  function close() {
    drawer.hidden = true;
  }

  function toggle(force) {
    const next = typeof force === 'boolean' ? force : !isOpen();
    drawer.hidden = !next;
    return next;
  }

  function observeHost(target) {
    if (target && resizeObserver) resizeObserver.observe(target);
  }

  observeHost(host);
  if (isOpen()) {
    wasOpen = true;
    opened();
  }

  return {
    element: drawer,
    open,
    close,
    toggle,
    isOpen,
    place,
    showView,
    currentView,
    followView,
    observeHost,
    host: () => currentHost,
    destroy() {
      destroyed = true;
      observer?.disconnect();
      resizeObserver?.disconnect();
      view?.removeEventListener?.('resize', onResize);
      drawer.removeEventListener('animationend', onAnimationEnd);
      drawer.removeEventListener('transitionend', onTransitionEnd);
      finishClose();
    },
  };
}
