import { keepFocusInDialog } from './panel-style.mjs';

const UNTOUCHED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'LINK', 'META']);

export function makeOutsideInert(dialog, { keep = [] } = {}) {
  const body = dialog?.ownerDocument?.body;
  if (!body || dialog === body || !body.contains(dialog)) return () => {};
  const kept = keep.filter(Boolean);
  const changed = [];
  const cover = (element) => {
    if (kept.includes(element) || UNTOUCHED_TAGS.has(element.tagName)) return;
    if (kept.some((item) => element.contains(item))) {
      for (const child of element.children) cover(child);
      return;
    }
    if (element.hasAttribute('inert')) return;
    changed.push({ element, ariaHidden: element.getAttribute('aria-hidden') });
    element.setAttribute('inert', '');
    element.setAttribute('aria-hidden', 'true');
  };
  for (let node = dialog; node && node !== body; node = node.parentElement) {
    for (const sibling of node.parentElement?.children || []) {
      if (sibling !== node) cover(sibling);
    }
  }
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    for (const { element, ariaHidden } of changed.reverse()) {
      element.removeAttribute('inert');
      if (ariaHidden === null) element.removeAttribute('aria-hidden');
      else element.setAttribute('aria-hidden', ariaHidden);
    }
  };
}

export function createModalLayer({
  dialog,
  keep = () => [],
  onEscape = () => {},
  onOutsidePointer = null,
  inertOutside = true,
} = {}) {
  let documentRef = null;
  let restoreOutside = null;
  const keptElements = () => (typeof keep === 'function' ? keep() : keep).filter(Boolean);
  const onKeydown = (event) => {
    if (!dialog || dialog.hidden) return;
    if (event.key === 'Escape') {
      if (event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape(event);
      return;
    }
    keepFocusInDialog(event, dialog);
  };
  const onPointerdown = (event) => {
    if (!dialog || dialog.hidden) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const inside = (element) => path.includes(element) || element.contains(event.target);
    if (inside(dialog) || keptElements().some(inside)) return;
    onOutsidePointer(event);
  };
  const close = () => {
    if (!documentRef) return;
    documentRef.removeEventListener('keydown', onKeydown);
    documentRef.removeEventListener('pointerdown', onPointerdown, true);
    restoreOutside?.();
    restoreOutside = null;
    documentRef = null;
  };
  const open = () => {
    if (!dialog) return;
    close();
    documentRef = dialog.ownerDocument;
    dialog.setAttribute('aria-modal', 'true');
    documentRef.addEventListener('keydown', onKeydown);
    if (typeof onOutsidePointer === 'function') documentRef.addEventListener('pointerdown', onPointerdown, true);
    if (inertOutside) restoreOutside = makeOutsideInert(dialog, { keep: keptElements() });
  };
  return {
    open,
    close,
    get isOpen() { return Boolean(documentRef); },
  };
}
