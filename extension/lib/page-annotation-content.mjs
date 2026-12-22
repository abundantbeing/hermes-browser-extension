export const PAGE_ANNOTATION_MESSAGES = Object.freeze({
  START: 'HERMES_START_PAGE_ANNOTATION',
  CANCEL: 'HERMES_CANCEL_PAGE_ANNOTATION',
  RESULT: 'HERMES_PAGE_ANNOTATION_RESULT',
  PICKING: 'HERMES_PAGE_ANNOTATION_PICKING',
  CANCELLED: 'HERMES_PAGE_ANNOTATION_CANCELLED',
  SYNC: 'HERMES_PAGE_ANNOTATION_SYNC',
  CAPTURE_BEGIN: 'HERMES_PAGE_ANNOTATION_CAPTURE_BEGIN',
  CAPTURE_END: 'HERMES_PAGE_ANNOTATION_CAPTURE_END',
  PIN_CLICKED: 'HERMES_PAGE_ANNOTATION_PIN_CLICKED',
  ERROR: 'HERMES_PAGE_ANNOTATION_ERROR',
  CARD_SUBMIT: 'HERMES_PAGE_COMMENT_CARD_SUBMIT',
  CARD_CANCEL: 'HERMES_PAGE_COMMENT_CARD_CANCEL',
  ABORT: 'HERMES_ABORT_PAGE_OVERLAYS',
  PIN_EVENT: 'HERMES_PAGE_ANNOTATION_PIN_EVENT',
  FOCUS: 'HERMES_PAGE_ANNOTATION_FOCUS',
});

export const PAGE_ANNOTATION_MODES = Object.freeze({
  ELEMENT: 'element',
  AREA: 'area',
  COMMENT: 'comment',
  PICK: 'pick',
});

export const PAGE_ANNOTATION_SCHEMA_VERSION = 1;
export const ANNOTATION_AREA_THRESHOLD_PX = 8;
export const ANNOTATION_HTML_BUDGET = 600;
export const ANNOTATION_TEXT_BUDGET = 80;
export const ANNOTATION_SELECTOR_BUDGET = 180;
export const ANNOTATION_CSS_VALUE_BUDGET = 80;

const ANNOTATE_CSS_KEYS = [
  'color', 'background-color', 'font-size', 'font-family', 'font-weight', 'line-height',
  'letter-spacing', 'text-align', 'display', 'position', 'width', 'height', 'max-width',
  'padding', 'margin', 'border', 'border-radius', 'box-shadow', 'opacity', 'overflow',
  'z-index', 'transform', 'flex-direction', 'gap', 'grid-template-columns', 'justify-content',
  'align-items',
];

const CONTROLLER_SENTINEL = '__HERMES_PAGE_ANNOTATION_CONTROLLER__';
const DOCUMENT_KEY_BAG = '__HERMES_PAGE_ANNOTATION_DOC_KEYS__';
const HOST_ATTR = 'data-hermes-page-annotation-host';

function clip(value, max) {
  const trimmed = String(value || '').replace(/\s+/g, ' ').trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

function escapeCssIdent(value = '') {
  const raw = String(value || '');
  if (!raw) return '';
  if (typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function') {
    return globalThis.CSS.escape(raw);
  }
  return raw.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

export function buildCssSelector(element) {
  if (!element || element.nodeType !== 1) return '';
  const parts = [];
  let node = element;
  const document = element.ownerDocument;
  while (node && node.nodeType === 1 && node !== document.documentElement) {
    const tag = node.tagName.toLowerCase();
    let part = tag;
    if (node.id) {
      part = `${tag}#${escapeCssIdent(node.id)}`;
      parts.unshift(part);
      break;
    }
    const testId = node.getAttribute?.('data-testid') || node.getAttribute?.('data-test-id');
    if (testId) {
      part = `${tag}[data-testid="${String(testId).replace(/"/g, '\\"')}"]`;
      parts.unshift(part);
      break;
    }
    const parent = node.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
      if (siblings.length > 1) {
        part = `${tag}:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
    }
    parts.unshift(part);
    node = parent;
  }
  return parts.join(' > ');
}

export function normalizeAnnotationRect(rect) {
  const x = Math.round(Number(rect?.x));
  const y = Math.round(Number(rect?.y));
  const width = Math.round(Number(rect?.width));
  const height = Math.round(Number(rect?.height));
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

export function normalizeAnnotationViewport(view = {}, document) {
  const defaultView = document?.defaultView;
  return {
    width: Math.round(Number(view.width || defaultView?.innerWidth || document?.documentElement?.clientWidth || 0)),
    height: Math.round(Number(view.height || defaultView?.innerHeight || document?.documentElement?.clientHeight || 0)),
    devicePixelRatio: Number(view.devicePixelRatio || defaultView?.devicePixelRatio || 1) || 1,
    scrollX: Math.round(Number(view.scrollX || defaultView?.scrollX || 0)),
    scrollY: Math.round(Number(view.scrollY || defaultView?.scrollY || 0)),
  };
}

export function areaGestureRect(start, end) {
  const x1 = Number(start?.x);
  const y1 = Number(start?.y);
  const x2 = Number(end?.x);
  const y2 = Number(end?.y);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (width < ANNOTATION_AREA_THRESHOLD_PX && height < ANNOTATION_AREA_THRESHOLD_PX) return null;
  return normalizeAnnotationRect({
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.max(width, 1),
    height: Math.max(height, 1),
  });
}

export function captureElementSnapshot(element) {
  if (!element || element.nodeType !== 1) return { ok: false, reason: 'not_an_element' };
  const tag = element.tagName.toLowerCase();
  const type = String(element.getAttribute?.('type') || '').toLowerCase();
  const rect = element.getBoundingClientRect?.();
  const attrs = {};
  for (const name of ['id', 'class', 'name', 'type', 'href', 'src', 'role', 'aria-label', 'aria-labelledby', 'data-testid', 'data-test-id']) {
    const value = element.getAttribute?.(name);
    if (value) attrs[name] = String(value).slice(0, 500);
  }
  const css = {};
  const computed = element.ownerDocument?.defaultView?.getComputedStyle?.(element);
  if (computed) {
    for (const key of ANNOTATE_CSS_KEYS) {
      const raw = computed.getPropertyValue?.(key);
      if (raw) css[key] = raw;
    }
  }
  let html = '';
  try {
    html = String(element.outerHTML || '');
  } catch {
    html = '';
  }
  if (type === 'password' || type === 'hidden' || type === 'file' || tag === 'input') {
    html = html.replace(/\svalue="[^"]*"/gi, '');
  }
  return {
    ok: true,
    tag,
    selector: buildCssSelector(element),
    text: clip((element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim(), 2000),
    html,
    className: typeof element.className === 'string' ? element.className.trim().slice(0, 300) : '',
    attributes: attrs,
    css,
    boundingBox: rect ? normalizeAnnotationRect(rect) : null,
  };
}

export function compactAnnotationSnapshot(snapshot = {}) {
  const css = {};
  const source = snapshot.css && typeof snapshot.css === 'object' ? snapshot.css : {};
  for (const key of ANNOTATE_CSS_KEYS) {
    const raw = source[key];
    if (!raw || raw === 'normal' || raw === 'none' || raw === 'auto' || raw === '0px') continue;
    css[key] = clip(raw, ANNOTATION_CSS_VALUE_BUDGET);
  }
  return {
    tag: String(snapshot.tag || 'div').toLowerCase(),
    selector: clip(snapshot.selector || snapshot.tag || 'div', ANNOTATION_SELECTOR_BUDGET),
    text: clip(snapshot.text || '', ANNOTATION_TEXT_BUDGET),
    html: clip(snapshot.html || '', ANNOTATION_HTML_BUDGET),
    css,
  };
}

export function createDocumentKey(doc) {
  const bag = globalThis[DOCUMENT_KEY_BAG] || (globalThis[DOCUMENT_KEY_BAG] = new WeakMap());
  if (bag.has(doc)) return bag.get(doc);
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  bag.set(doc, key);
  return key;
}

function safePageUrl(doc) {
  try {
    const url = new URL(doc.defaultView?.location?.href || doc.URL || '');
    url.username = '';
    url.password = '';
    return url.toString();
  } catch {
    return String(doc.URL || '');
  }
}

export const PAGE_COMMENT_MODES = Object.freeze({
  COMMENT: 'comment',
  PICK: 'pick',
});

export const PAGE_COMMENT_PIN_EVENTS = Object.freeze({
  ATTACH: 'attach',
  UPDATE: 'update',
  REMOVE: 'remove',
  SEND: 'send',
  CLEAR: 'clear',
});

export const PAGE_COMMENT_ICON_PATHS = Object.freeze({
  comment: 'M4 2h16v2H4zm0 14h14v2H4zm2-6h6v2H6zm0-4h12v2H6zM2 4h2v12H2zm18 0h2v18h-2zm-2 14h2v2h-2z',
  pointer: 'M17 9h2v3h-2zm-4-2h2v4h-2zM9 3h2v8H9zM5 3h2v10H5zm14 6h2v2h-2zm-4-2h2v2h-2zm-4 0h2v2h-2zM7 1h2v2H7zM3 11h2v2H3zm-2 2h2v2H1zm0 2h2v2H1zm2 2h2v2H3zm2 2h2v2H5zm2 2h12v2H7zm12-2h2v2h-2zm2-8h2v8h-2zM5 13h2v2H5zm2 2h2v2H7z',
  close: 'M7 19H5V17H7V19ZM19 19H17V17H19V19ZM9 15V17H7V15H9ZM17 17H15V15H17V17ZM11 15H9V13H11V15ZM15 15H13V13H15V15ZM13 13H11V11H13V13ZM11 11H9V9H11V11ZM15 11H13V9H15V11ZM9 9H7V7H9V9ZM17 9H15V7H17V9ZM7 7H5V5H7V7ZM19 7H17V5H19V7Z',
  send: 'M4 19h4v2H2v-8h2v6Zm8 0H8v-2h4v2Zm4-2h-4v-2h4v2Zm4-2h-4v-2h4v2Zm-10-2H4v-2h6v2Zm12 0h-2v-2h2v2ZM8 5H4v6H2V3h6v2Zm12 6h-4V9h4v2Zm-4-2h-4V7h4v2Zm-4-2H8V5h4v2Z',
  check: 'M10 18H8v-2h2v2Zm-2-2H6v-2h2v2Zm4-2v2h-2v-2h2Zm-6 0H4v-2h2v2Zm8 0h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2V8h2v2Zm2-2h-2V6h2v2Z',
  list: 'M10 5h12v2H10zm0 4h8v2h-8zm0 4h12v2H10zm0 4h8v2h-8zm-4-6H4V9h2v2ZM4 9H2V7h2v2Zm4 0H6V7h2v2ZM6 7H4V5h2v2Zm-2 6h2v2H4zm0 4h2v2H4zm-2 0v-2h2v2zm4 0v-2h2v2z',
  trash: 'M18 22H6V20H18V22ZM9 6H15V4H17V6H22V8H20V20H18V8H6V20H4V8H2V6H7V4H9V6ZM15 4H9V2H15V4Z',
  edit: 'M4 16H6V18H8V20H10V22H2V14H4V16ZM12 20H10V18H12V20ZM14 18H12V16H14V18ZM10 16H8V14H10V16ZM16 16H14V14H16V16ZM6 14H4V12H6V14ZM12 14H10V12H12V14ZM18 14H16V12H18V14ZM8 12H6V10H8V12ZM14 12H12V10H14V12ZM20 12H18V10H20V12ZM10 10H8V8H10V10ZM18 10H16V8H18V10ZM22 10H20V8H22V10ZM12 8H10V6H12V8ZM16 8H14V6H16V8ZM20 8H18V6H20V8ZM14 6H12V4H14V6ZM18 6H16V4H18V6ZM16 4H14V2H16V4Z',
  focus: 'M2 2h6v2h-6zM16 2h6v2h-6zM2 4h2v2h-2zM20 4h2v2h-2zM2 6h2v2h-2zM20 6h2v2h-2zM10 10h4v2h-4zM10 12h4v2h-4zM2 16h2v2h-2zM20 16h2v2h-2zM2 18h2v2h-2zM20 18h2v2h-2zM2 20h6v2h-6zM16 20h6v2h-6z',
});

export const DEFAULT_PAGE_COMMENT_STRINGS = Object.freeze({
  toolbar: 'Page comments',
  modeComment: 'Comment',
  modePick: 'Pick',
  modeCommentTitle: 'Comment mode: click or drag on the page to leave a numbered comment',
  modePickTitle: 'Pick mode: click elements to attach them without a note',
  hintComment: 'Click or drag on the page to comment',
  hintPick: 'Click elements to attach them',
  keysHint: 'Arrow up: parent. Arrow down: child. Enter: select. Esc: done.',
  hudComment: 'Comment {n}',
  hudPick: 'Pick {n}',
  hudArea: 'Area {w} × {h}: release to comment',
  showList: 'Show comments',
  hideList: 'Hide comments',
  sendAll: 'Send all ({count})',
  sendAllTitle: 'Send every comment that has not been sent yet',
  done: 'Done',
  doneTitle: 'Close comment mode (Esc)',
  card: 'Comment {n}',
  noteLabel: 'Comment note',
  notePlaceholder: 'Add a note for Hermes, or leave it blank to attach this element',
  cardHint: 'Enter attaches. Shift+Enter adds a line. Esc cancels.',
  attach: 'Attach',
  save: 'Save',
  send: 'Send',
  edit: 'Edit',
  remove: 'Remove',
  close: 'Close',
  clearAll: 'Clear all',
  attached: 'Attached',
  sent: 'Sent',
  elementOnly: 'Attached element',
  emptyNote: 'No note yet. Edit to add one.',
  protectedField: 'Password and payment fields cannot be picked.',
  pinLabel: 'Comment {n}: {note}',
  announceAttached: 'Comment {n} attached',
  announceRemoved: 'Comment {n} removed',
  announceSent: 'Comments sent to Hermes',
  footer: '{count} on this page, {ready} ready to send',
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const OVERLAY_SNAPSHOT_TEXT = 160;
const OVERLAY_SNAPSHOT_HTML = 600;
const OVERLAY_SNAPSHOT_CSS_KEYS = Object.freeze([
  'color', 'background-color', 'font-size', 'font-family', 'font-weight', 'line-height',
  'display', 'position', 'padding', 'margin', 'border', 'border-radius', 'width', 'height',
  'gap', 'z-index',
]);
const CARD_WIDTH = 320;
const CARD_HEIGHT = 208;
const PIN_MARGIN = 28;
const PIN_SIZE = 24;
const SENSITIVE_SELECTOR = 'input[type="password"],input[autocomplete*="password"],input[autocomplete*="one-time-code"],input[autocomplete^="cc-"]';
const LANDMARK_TAGS = new Set(['header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'form', 'dialog']);

export function formatPageCommentString(template = '', params = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
  ));
}

export function resolvePageCommentStrings(strings = {}) {
  const resolved = { ...DEFAULT_PAGE_COMMENT_STRINGS };
  if (!strings || typeof strings !== 'object') return resolved;
  for (const key of Object.keys(DEFAULT_PAGE_COMMENT_STRINGS)) {
    const value = strings[key];
    if (typeof value === 'string' && value.trim()) resolved[key] = value.slice(0, 240);
  }
  return resolved;
}

export function relativePinAnchor(rect, x, y) {
  const left = Number(rect?.left ?? rect?.x) || 0;
  const top = Number(rect?.top ?? rect?.y) || 0;
  const width = Math.max(1, Number(rect?.width) || 0);
  const height = Math.max(1, Number(rect?.height) || 0);
  return {
    rx: Math.max(0, Math.min(1, (Number(x) - left) / width)),
    ry: Math.max(0, Math.min(1, (Number(y) - top) / height)),
  };
}

export function pinAnchorPoint(rect, anchor = {}) {
  const left = Number(rect?.left ?? rect?.x) || 0;
  const top = Number(rect?.top ?? rect?.y) || 0;
  const width = Math.max(1, Number(rect?.width) || 0);
  const height = Math.max(1, Number(rect?.height) || 0);
  return {
    x: Math.round(left + (Number(anchor.rx) || 0) * width),
    y: Math.round(top + (Number(anchor.ry) || 0) * height),
  };
}

export function pinCornerPoint(rect, viewport = {}, size = PIN_SIZE) {
  const left = Number(rect?.left ?? rect?.x) || 0;
  const top = Number(rect?.top ?? rect?.y) || 0;
  const right = left + Math.max(0, Number(rect?.width) || 0);
  const bottom = top + Math.max(0, Number(rect?.height) || 0);
  const half = size / 2;
  const gap = half + 1;
  const width = Number(viewport.width) || 0;
  const height = Number(viewport.height) || 0;
  const fitsRight = !width || right + gap + half <= width;
  const fitsAbove = top - gap - half >= 0;
  const fitsBelow = !height || bottom + gap + half <= height;
  const x = fitsRight ? right + gap : left - gap;
  let y = top - gap;
  if (!fitsAbove) y = fitsBelow ? bottom + gap : top + half;
  return { x: Math.round(x), y: Math.round(y) };
}

export function pinPointVisible(point, viewport = {}, margin = PIN_MARGIN) {
  const width = Number(viewport.width) || 0;
  const height = Number(viewport.height) || 0;
  return point.x >= -margin && point.x <= width + margin && point.y >= -margin && point.y <= height + margin;
}

export function placePageCommentCard(point, viewport = {}, size = {}) {
  const width = Number(size.width) || CARD_WIDTH;
  const height = Number(size.height) || CARD_HEIGHT;
  const viewWidth = Number(viewport.width) || width + 20;
  const viewHeight = Number(viewport.height) || height + 20;
  const x = Number(point?.x) || 0;
  const y = Number(point?.y) || 0;
  const left = x + width + 28 <= viewWidth ? x + 18 : Math.max(10, x - width - 16);
  const top = Math.max(58, Math.min(viewHeight - height - 10, y - 14));
  return { left: Math.round(Math.max(10, Math.min(left, viewWidth - width - 10))), top: Math.round(Math.max(10, top)) };
}

export function highlightBoxForRect(rect) {
  const normalized = normalizeAnnotationRect({
    x: rect?.left ?? rect?.x,
    y: rect?.top ?? rect?.y,
    width: rect?.width,
    height: rect?.height,
  });
  if (!normalized) return null;
  return { left: normalized.x, top: normalized.y, width: normalized.width, height: normalized.height };
}

export function hudPlacement(rect, viewport = {}, size = {}) {
  const viewWidth = Number(viewport.width) || 0;
  const viewHeight = Number(viewport.height) || 0;
  const width = Number(size.width) || 368;
  const height = Number(size.height) || 40;
  const left = Math.max(8, Math.min(viewWidth - width - 8, Number(rect?.left) || 0));
  const top = (Number(rect?.top) || 0) > height + 48
    ? (Number(rect.top) || 0) - height - 6
    : Math.min(viewHeight - height - 12, (Number(rect?.top) || 0) + (Number(rect?.height) || 0) + 6);
  return { left: Math.round(Math.max(8, left)), top: Math.round(Math.max(8, top)) };
}

export function isSensitivePageElement(element) {
  if (!element || element.nodeType !== 1) return false;
  const type = String(element.getAttribute?.('type') || element.type || '').toLowerCase();
  const autocomplete = String(element.getAttribute?.('autocomplete') || '').toLowerCase();
  if (type === 'password') return true;
  if (/current-password|new-password|one-time-code|(^|\s)cc-/.test(autocomplete)) return true;
  try {
    return Boolean(element.querySelector?.(SENSITIVE_SELECTOR));
  } catch {
    return false;
  }
}

export function pageSectionPath(element) {
  const trail = [];
  let node = element?.parentElement || null;
  while (node && node.nodeType === 1 && trail.length < 3) {
    const tag = String(node.tagName || '').toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    const role = String(node.getAttribute?.('role') || '').trim();
    if (LANDMARK_TAGS.has(tag) || role || node.id) {
      let label = `${tag}${node.id ? `#${String(node.id).slice(0, 24)}` : ''}`;
      if (role && role !== tag) label += `[${role.slice(0, 24)}]`;
      let heading = null;
      try {
        heading = node.querySelector?.(':scope > h1, :scope > h2, :scope > h3, :scope > header h1, :scope > header h2') || null;
      } catch {
        heading = null;
      }
      const headingText = clip(heading?.textContent || '', 36);
      if (headingText) label += `("${headingText}")`;
      trail.unshift(label);
    }
    node = node.parentElement;
  }
  return trail.join(' > ').slice(0, 180);
}

function scrubbedOuterHtml(element) {
  let clone = null;
  try {
    clone = element.cloneNode(true);
  } catch {
    return '';
  }
  const scrub = (node) => {
    const tag = String(node?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select') node.removeAttribute?.('value');
    if (tag === 'textarea') node.textContent = '';
  };
  scrub(clone);
  for (const node of Array.from(clone.querySelectorAll?.('input, textarea, select') || [])) scrub(node);
  return clip(String(clone.outerHTML || ''), OVERLAY_SNAPSHOT_HTML);
}

export function pageCommentTargetSnapshot(element, overrideRect = null) {
  if (!element || element.nodeType !== 1) return null;
  const document = element.ownerDocument;
  const view = document?.defaultView;
  const box = element.getBoundingClientRect?.() || {};
  const css = {};
  const computed = view?.getComputedStyle?.(element);
  if (computed) {
    for (const key of OVERLAY_SNAPSHOT_CSS_KEYS) {
      const raw = String(computed.getPropertyValue?.(key) || '').trim();
      if (!raw || raw === 'normal' || raw === 'none' || raw === 'auto' || raw === '0px') continue;
      css[key] = raw.slice(0, 80);
    }
  }
  const link = element.closest?.('a[href]') || null;
  const rect = normalizeAnnotationRect(overrideRect || { x: box.left ?? box.x, y: box.top ?? box.y, width: box.width, height: box.height })
    || { x: Math.round(Number(box.left) || 0), y: Math.round(Number(box.top) || 0), width: 1, height: 1 };
  return {
    tag: String(element.tagName || 'div').toLowerCase(),
    selector: clip(buildCssSelector(element).replace(/^body > /, ''), ANNOTATION_SELECTOR_BUDGET),
    text: clip(element.innerText || element.textContent || element.getAttribute?.('aria-label') || '', OVERLAY_SNAPSHOT_TEXT),
    html: isSensitivePageElement(element) ? '' : scrubbedOuterHtml(element),
    css,
    role: clip(element.getAttribute?.('role') || '', 40),
    ariaLabel: clip(element.getAttribute?.('aria-label') || element.getAttribute?.('title') || element.getAttribute?.('placeholder') || element.getAttribute?.('alt') || '', 120),
    href: clip(link?.getAttribute?.('href') || '', 220),
    ancestors: pageSectionPath(element),
    rect,
    area: Boolean(overrideRect),
  };
}

function svgIcon(document, name, size = 16) {
  const path = PAGE_COMMENT_ICON_PATHS[name];
  if (!path || typeof document.createElementNS !== 'function') return null;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('data-icon', name);
  const shape = document.createElementNS(SVG_NS, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

function overlayStyles() {
  return [
    ':host{all:initial}',
    '.layer{position:fixed;inset:0;pointer-events:none;color:var(--fg);font:12px/1.35 var(--font);-webkit-font-smoothing:none;}',
    '.layer[hidden]{display:none}',
    '.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    '.dither{background-color:color-mix(in srgb,var(--accent) 10%,transparent);background-image:conic-gradient(color-mix(in srgb,var(--accent) 34%,transparent) 25%,transparent 0 50%,color-mix(in srgb,var(--accent) 34%,transparent) 0 75%,transparent 0);background-size:4px 4px;}',
    '.box,.drag{position:fixed;left:0;top:0;box-sizing:border-box;border:2px solid var(--accent);box-shadow:0 0 0 2px var(--bg);pointer-events:none;display:none;}',
    '.drag{border-style:dashed}',
    '.hud{position:fixed;display:none;max-width:min(420px,calc(100vw - 16px));box-sizing:border-box;padding:4px 8px;border:2px solid var(--edge);background:var(--bg);color:var(--fg);pointer-events:none;font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
    '.hud span{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.hud small{display:block;margin-top:1px;color:var(--muted);font-size:10px;white-space:normal;overflow-wrap:anywhere}',
    '.bar{position:fixed;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:6px;max-width:calc(100vw - 24px);border:2px solid var(--edge);background:var(--bg);pointer-events:auto;animation:pop 120ms steps(3,end);}',
    '.bar[hidden]{display:none}',
    '.seg{display:inline-flex;gap:2px;padding:2px;border:2px solid var(--line)}',
    'button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:26px;padding:0 8px;border:2px solid transparent;color:var(--fg);font:700 11px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:0.04em;text-transform:uppercase;cursor:pointer;white-space:nowrap;}',
    'button:hover{background:color-mix(in srgb,var(--fg) 10%,transparent)}',
    'button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}',
    'button[aria-pressed="true"]{background:var(--accent);color:var(--accent-fg)}',
    'button.line{border-color:var(--line)}',
    'button.go{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}',
    'button.icon{width:26px;padding:0}',
    'button.danger:hover{color:var(--danger)}',
    'button[hidden]{display:none}',
    '.hint{color:var(--muted);font-size:11px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.hint[hidden]{display:none}',
    '.drawer{position:fixed;top:60px;left:50%;transform:translateX(-50%);width:min(388px,calc(100vw - 24px));max-height:320px;overflow:auto;border:2px solid var(--edge);background:var(--bg);pointer-events:auto;}',
    '.drawer[hidden]{display:none}',
    '.row{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-bottom:2px solid color-mix(in srgb,var(--line) 40%,transparent)}',
    '.num{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 3px;box-sizing:border-box;background:var(--accent);color:var(--accent-fg);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    '.num.element{background:var(--bg);color:var(--accent);border:2px solid var(--accent)}',
    '.num.sent{box-shadow:0 0 0 2px var(--ok)}',
    '.row-text{flex:1;min-width:0;cursor:pointer}',
    '.row-text b{display:flex;gap:6px;align-items:center;color:var(--muted);font:500 10px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;white-space:nowrap}',
    '.row-text b span{overflow:hidden;text-overflow:ellipsis}',
    '.row-text p{margin:3px 0 0;color:var(--fg);font-size:12px;word-break:break-word}',
    '.row-text p.empty{color:var(--muted)}',
    '.chip{flex:none;padding:1px 5px;border:2px solid var(--line);font:700 9px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;text-transform:uppercase}',
    '.chip.sent{border-color:var(--ok);color:var(--ok)}',
    '.foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;color:var(--muted);font:500 10px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    '.pin{position:fixed;left:0;top:0;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:24px;height:24px;margin:-12px 0 0 -12px;padding:0;min-height:0;border:2px solid var(--bg);background:var(--accent);color:var(--accent-fg);font:700 11px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;pointer-events:auto;animation:pop 150ms steps(3,end);}',
    '.pin:hover{background:var(--accent);filter:brightness(1.12)}',
    '.pin.element{background:var(--bg);color:var(--accent);border-color:var(--accent)}',
    '.pin.sent{outline:2px solid var(--ok);outline-offset:1px}',
    '.pin.passive{opacity:0.88}',
    '.pin.pulse{animation:pulse 420ms steps(6,end)}',
    '.pin[hidden]{display:none}',
    '.tip{position:fixed;display:none;max-width:260px;padding:5px 8px;border:2px solid var(--edge);background:var(--bg);color:var(--fg);pointer-events:none;word-break:break-word;font-size:11px}',
    '.tip b{margin-right:5px;color:var(--accent);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    '.card{position:fixed;width:320px;max-width:calc(100vw - 20px);box-sizing:border-box;border:2px solid var(--edge);background:var(--bg);color:var(--fg);pointer-events:auto;animation:pop 120ms steps(3,end);}',
    '.card-hd{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 8px;border-bottom:2px solid color-mix(in srgb,var(--line) 40%,transparent)}',
    '.card-sel{flex:1;min-width:0;color:var(--muted);font:500 11px/1.25 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.card-bd{padding:8px}',
    'textarea{box-sizing:border-box;width:100%;min-height:60px;max-height:132px;padding:8px;border:2px solid var(--line);border-radius:0;background:var(--field);color:var(--fg);font:13px/1.4 var(--font);resize:none;outline:none;user-select:text}',
    'textarea:focus{border-color:var(--accent)}',
    'textarea::placeholder{color:var(--muted)}',
    '.view-note{white-space:pre-wrap;word-break:break-word;font-size:13px}',
    '.view-note.empty{color:var(--muted);font-size:12px}',
    '.excerpt{margin-top:6px;padding-top:6px;border-top:2px solid color-mix(in srgb,var(--line) 40%,transparent);color:var(--muted);font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.card-ft{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px 8px}',
    '.card-ft div{display:flex;align-items:center;gap:4px}',
    '.card-ft .hint{flex:1 1 180px;min-width:0;max-width:none;font-size:10px;white-space:normal}',
    '.sr{position:fixed;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    'svg{display:block;flex:none;shape-rendering:crispEdges}',
    '@keyframes pop{from{opacity:0;transform:scale(0.6)}to{opacity:1;transform:scale(1)}}',
    '@keyframes pulse{0%{box-shadow:0 0 0 0 var(--accent)}50%,100%{box-shadow:0 0 0 6px transparent}}',
    '.bar,.drawer{animation:none}',
    '.layer[data-look="new"]{-webkit-font-smoothing:auto}',
    '.layer[data-look="new"] :is(.bar,.drawer,.card){border-width:1px;border-radius:12px}',
    '.layer[data-look="new"] .drawer{overflow:auto;scrollbar-width:thin}',
    '.layer[data-look="new"] :is(.hud,.tip){border-width:1px;border-radius:8px;padding:6px 10px}',
    '.layer[data-look="new"] .seg{border-width:1px;border-radius:10px}',
    '.layer[data-look="new"] button{border-width:1px;border-radius:8px;font:600 12px/1 var(--font);letter-spacing:0;text-transform:none}',
    '.layer[data-look="new"] .card-hd,.layer[data-look="new"] .row,.layer[data-look="new"] .excerpt{border-width:1px}',
    '.layer[data-look="new"] textarea{border-width:1px;border-radius:8px}',
    '.layer[data-look="new"] .pin{border-radius:50%;font:700 11px/1 var(--font)}',
    '.layer[data-look="new"] .num{border-radius:6px}',
    '.layer[data-look="new"] .chip{border-width:1px;border-radius:999px}',
    '.layer[data-look="new"] :is(.box,.drag){border-radius:6px}',
    '@media (prefers-reduced-motion: reduce){.pin,.card,.bar{animation:none}}',
  ].join('\n');
}

function themeVariables(theme = {}) {
  const base = resolvePageCommentCardTheme({});
  const merged = { ...base, ...(theme && typeof theme === 'object' ? theme : {}) };
  const safe = (value, fallback) => {
    const text = String(value || '').trim();
    return /^[#(),.%\s\w-]{1,80}$/.test(text) ? text : fallback;
  };
  const safeFont = (value, fallback) => {
    const text = String(value || '').trim();
    return /^[\w\s"',.-]{1,160}$/.test(text) ? text : fallback;
  };
  return {
    '--bg': safe(merged.bg, base.bg),
    '--field': safe(merged.field, base.field),
    '--fg': safe(merged.fg, base.fg),
    '--muted': safe(merged.muted, base.muted),
    '--line': safe(merged.border, base.border),
    '--edge': safe(merged.borderStrong || merged.border, base.border),
    '--accent': safe(merged.accent || merged.primary, base.primary),
    '--accent-fg': safe(merged.accentFg || merged.primaryFg, base.primaryFg),
    '--ok': safe(merged.ok, '#3ccf7a'),
    '--danger': safe(merged.danger, '#ff6b6b'),
    '--font': safeFont(merged.font, base.font),
  };
}

export function overlayLook(theme = {}) {
  return theme && typeof theme === 'object' && theme.look === 'new' ? 'new' : 'classic';
}

function isOverlayEvent(event, host) {
  if (!event) return false;
  if (host && event.target === host) return true;
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  if (host && path.includes(host)) return true;
  return path.some((node) => node?.getAttribute?.(HOST_ATTR) === 'true')
    || Boolean(event.target?.closest?.(`[${HOST_ATTR}]`));
}

export function createPageAnnotationController({ document, sendMessage, isTrustedEvent } = {}) {
  const previous = globalThis[CONTROLLER_SENTINEL];
  if (previous && typeof previous.destroy === 'function') {
    try {
      previous.destroy();
    } catch {
      globalThis[CONTROLLER_SENTINEL] = null;
    }
  }
  const view = document?.defaultView || globalThis;
  const trusted = typeof isTrustedEvent === 'function' ? isTrustedEvent : (event) => event?.isTrusted === true;
  const controller = {
    destroyed: false,
    mode: PAGE_COMMENT_MODES.COMMENT,
    sessionId: '',
    overlayLive: false,
    captureHidden: false,
    root: null,
  };
  let strings = resolvePageCommentStrings({});
  let theme = {};
  let pins = [];
  let nextNumber = 1;
  let host = null;
  let layer = null;
  const ui = {};
  let hovered = null;
  let dragStart = null;
  let dragMoved = false;
  let card = null;
  let drawerOpen = false;
  let swallowPointerUp = false;
  let rafId = 0;
  let previousUserSelect = '';
  let listening = false;

  function str(key, params) {
    return formatPageCommentString(strings[key] || DEFAULT_PAGE_COMMENT_STRINGS[key] || '', params || {});
  }

  function emit(message) {
    try {
      sendMessage?.(message);
    } catch {
      return false;
    }
    return true;
  }

  function viewport() {
    return normalizeAnnotationViewport({}, document);
  }

  function emitPin(event, extra = {}) {
    emit({
      type: PAGE_ANNOTATION_MESSAGES.PIN_EVENT,
      version: PAGE_ANNOTATION_SCHEMA_VERSION,
      sessionId: controller.sessionId,
      documentKey: createDocumentKey(document),
      pageUrl: safePageUrl(document),
      pageTitle: String(document.title || '').slice(0, 240),
      event,
      ...extra,
    });
  }

  function pinDto(pin) {
    return {
      id: pin.id,
      number: pin.number,
      kind: pin.kind,
      area: Boolean(pin.element?.area),
      note: pin.note,
      sent: Boolean(pin.sent),
      target: { ...pin.element },
      rect: pin.element?.rect || null,
      viewport: pin.viewport || viewport(),
    };
  }

  function make(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function makeButton({ className = '', label = '', icon = '', title = '', text = true } = {}) {
    const button = make('button', className);
    button.type = 'button';
    const glyph = icon ? svgIcon(document, icon, 16) : null;
    if (glyph) button.append(glyph);
    if (text && label) button.append(make('span', '', label));
    if (!text) button.classList.add('icon');
    button.setAttribute('aria-label', title || label);
    button.title = title || label;
    return button;
  }

  function announce(message) {
    if (!ui.live) return;
    ui.live.textContent = '';
    ui.live.textContent = String(message || '');
  }

  function applyTheme() {
    if (!layer) return;
    for (const [name, value] of Object.entries(themeVariables(theme))) layer.style.setProperty(name, value);
    layer.dataset.look = overlayLook(theme);
  }

  function ensureOverlay() {
    if (host?.isConnected) return;
    host = document.createElement('div');
    host.setAttribute(HOST_ATTR, 'true');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483645;pointer-events:none;';
    let root = null;
    try {
      root = host.attachShadow?.({ mode: 'closed' }) || null;
    } catch {
      root = null;
    }
    root = root || host;
    controller.root = root;
    const style = make('style');
    style.textContent = overlayStyles();
    layer = make('div', 'layer');
    applyTheme();
    ui.box = make('div', 'box dither');
    ui.drag = make('div', 'drag dither');
    ui.hud = make('div', 'hud');
    ui.tip = make('div', 'tip');
    ui.live = make('div', 'sr');
    ui.live.setAttribute('role', 'status');
    ui.live.setAttribute('aria-live', 'polite');
    buildBar();
    ui.drawer = make('div', 'drawer');
    ui.drawer.id = 'hermes-page-comments-list';
    ui.drawer.setAttribute('role', 'region');
    ui.drawer.hidden = true;
    ui.pins = make('div', 'pins');
    layer.addEventListener('keydown', onLayerKey);
    layer.append(ui.box, ui.drag, ui.pins, ui.hud, ui.tip, ui.bar, ui.drawer, ui.live);
    root.append(style, layer);
    (document.documentElement || document.body)?.appendChild(host);
    view.addEventListener?.('scroll', scheduleReposition, true);
    view.addEventListener?.('resize', scheduleReposition);
  }

  function buildBar() {
    ui.bar = make('div', 'bar');
    ui.bar.setAttribute('role', 'toolbar');
    ui.bar.hidden = true;
    const seg = make('div', 'seg');
    seg.setAttribute('role', 'group');
    ui.modeComment = makeButton({ label: str('modeComment'), icon: 'comment', title: str('modeCommentTitle') });
    ui.modePick = makeButton({ label: str('modePick'), icon: 'pointer', title: str('modePickTitle') });
    ui.modeComment.onclick = () => setMode(PAGE_COMMENT_MODES.COMMENT);
    ui.modePick.onclick = () => setMode(PAGE_COMMENT_MODES.PICK);
    seg.append(ui.modeComment, ui.modePick);
    ui.hint = make('span', 'hint');
    ui.listButton = makeButton({ className: 'line', icon: 'list', label: '0', title: str('showList') });
    ui.listButton.setAttribute('aria-controls', 'hermes-page-comments-list');
    ui.listButton.setAttribute('aria-expanded', 'false');
    ui.listButton.onclick = () => {
      drawerOpen = !drawerOpen;
      if (drawerOpen) setHover(null);
      render();
    };
    ui.sendAll = makeButton({ className: 'go', icon: 'send', label: str('send'), title: str('sendAllTitle') });
    ui.sendAll.onclick = () => sendPins(pins.filter((pin) => !pin.sent));
    ui.done = makeButton({ className: 'line', icon: 'check', label: str('done'), title: str('doneTitle') });
    ui.done.onclick = () => controller.cancel();
    ui.bar.append(seg, ui.hint, ui.listButton, ui.sendAll, ui.done);
  }

  function relabelBar() {
    ui.bar.setAttribute('aria-label', str('toolbar'));
    const relabel = (button, label, title) => {
      const span = button.querySelector('span');
      if (span) span.textContent = label;
      button.title = title;
      button.setAttribute('aria-label', title);
    };
    relabel(ui.modeComment, str('modeComment'), str('modeCommentTitle'));
    relabel(ui.modePick, str('modePick'), str('modePickTitle'));
    relabel(ui.done, str('done'), str('doneTitle'));
    ui.drawer.setAttribute('aria-label', str('toolbar'));
  }

  function setMode(mode) {
    controller.mode = mode === PAGE_COMMENT_MODES.PICK ? PAGE_COMMENT_MODES.PICK : PAGE_COMMENT_MODES.COMMENT;
    dragStart = null;
    dragMoved = false;
    render();
  }

  function pinKindClass(pin) {
    return `${pin.kind === 'element' ? ' element' : ''}${pin.sent ? ' sent' : ''}`;
  }

  function pinNoteLabel(pin) {
    return pin.note || (pin.kind === 'element' ? str('elementOnly') : str('emptyNote'));
  }

  function targetLabel(element = {}) {
    return `<${element.tag || 'div'}> ${element.selector || ''}`.trim();
  }

  function render() {
    if (!layer) return;
    layer.hidden = controller.captureHidden;
    const active = controller.overlayLive;
    ui.bar.hidden = !active;
    ui.modeComment.setAttribute('aria-pressed', String(controller.mode === PAGE_COMMENT_MODES.COMMENT));
    ui.modePick.setAttribute('aria-pressed', String(controller.mode === PAGE_COMMENT_MODES.PICK));
    const unsent = pins.filter((pin) => !pin.sent);
    ui.hint.hidden = pins.length > 0;
    ui.hint.textContent = controller.mode === PAGE_COMMENT_MODES.PICK ? str('hintPick') : str('hintComment');
    ui.hint.title = str('keysHint');
    ui.listButton.hidden = pins.length === 0;
    const listLabel = ui.listButton.querySelector('span');
    if (listLabel) listLabel.textContent = String(pins.length);
    const listTitle = drawerOpen ? str('hideList') : str('showList');
    ui.listButton.title = listTitle;
    ui.listButton.setAttribute('aria-label', `${listTitle} (${pins.length})`);
    ui.listButton.setAttribute('aria-expanded', String(Boolean(drawerOpen && pins.length)));
    ui.sendAll.hidden = unsent.length === 0;
    const sendLabel = ui.sendAll.querySelector('span');
    const sendText = unsent.length > 1 ? str('sendAll', { count: unsent.length }) : str('send');
    if (sendLabel) sendLabel.textContent = sendText;
    ui.sendAll.setAttribute('aria-label', sendText);
    for (const pin of pins) {
      pin.pinEl.classList.toggle('element', pin.kind === 'element');
      pin.pinEl.classList.toggle('sent', Boolean(pin.sent));
      pin.pinEl.classList.toggle('passive', !active);
      pin.pinEl.textContent = String(pin.number);
      pin.pinEl.setAttribute('aria-label', str('pinLabel', { n: pin.number, note: pinNoteLabel(pin) }));
      pin.pinEl.title = str('pinLabel', { n: pin.number, note: pinNoteLabel(pin) });
    }
    renderDrawer();
  }

  function renderDrawer() {
    ui.drawer.replaceChildren();
    const open = Boolean(controller.overlayLive && drawerOpen && pins.length);
    ui.drawer.hidden = !open;
    if (!open) return;
    const list = make('div');
    list.setAttribute('role', 'list');
    for (const pin of pins) {
      const row = make('div', 'row');
      row.setAttribute('role', 'listitem');
      row.dataset.pinId = pin.id;
      const num = make('span', `num${pinKindClass(pin)}`, String(pin.number));
      const text = make('div', 'row-text');
      text.tabIndex = 0;
      const head = make('b');
      head.append(make('span', '', targetLabel(pin.element)), make('span', `chip${pin.sent ? ' sent' : ''}`, pin.sent ? str('sent') : str('attached')));
      const body = make('p', pin.note ? '' : 'empty', pinNoteLabel(pin));
      text.append(head, body);
      const openPin = () => {
        drawerOpen = false;
        render();
        focusPin(pin.id, { edit: true });
      };
      text.onclick = openPin;
      text.onkeydown = (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault?.();
        openPin();
      };
      const remove = makeButton({ className: 'danger', icon: 'trash', title: `${str('remove')} ${pin.number}`, text: false });
      remove.dataset.action = 'remove';
      remove.onclick = () => removePin(pin);
      row.append(num, text, remove);
      list.append(row);
    }
    const foot = make('div', 'foot');
    const ready = pins.filter((pin) => !pin.sent).length;
    const clear = makeButton({ className: 'danger', icon: 'trash', label: str('clearAll'), title: str('clearAll') });
    clear.dataset.action = 'clear';
    clear.onclick = clearAll;
    foot.append(make('span', '', str('footer', { count: pins.length, ready })), clear);
    ui.drawer.append(list, foot);
  }

  function setHover(element) {
    hovered = element || null;
    if (!hovered || card) {
      ui.box.style.display = 'none';
      ui.hud.style.display = 'none';
      return;
    }
    const rect = hovered.getBoundingClientRect?.() || {};
    const box = highlightBoxForRect(rect) || { left: Number(rect.left) || 0, top: Number(rect.top) || 0, width: 1, height: 1 };
    ui.box.style.display = 'block';
    ui.box.style.transform = `translate(${box.left}px, ${box.top}px)`;
    ui.box.style.width = `${box.width}px`;
    ui.box.style.height = `${box.height}px`;
    const prefix = controller.mode === PAGE_COMMENT_MODES.PICK ? str('hudPick', { n: nextNumber }) : str('hudComment', { n: nextNumber });
    ui.hud.replaceChildren(
      make('span', '', `${prefix}: ${clip(buildCssSelector(hovered), 48)} (${box.width}×${box.height})`),
      make('small', '', str('keysHint')),
    );
    ui.hud.style.display = 'block';
    const place = hudPlacement(box, viewport(), { width: ui.hud.offsetWidth, height: ui.hud.offsetHeight });
    ui.hud.style.left = `${place.left}px`;
    ui.hud.style.top = `${place.top}px`;
  }

  function showHudMessage(message) {
    ui.hud.replaceChildren(make('span', '', message));
    ui.hud.style.display = 'block';
    announce(message);
  }

  function pageElementFor(event) {
    const path = typeof event?.composedPath === 'function' ? event.composedPath() : [];
    let target = path.find((node) => node?.nodeType === 1) || event?.target || null;
    if (!target || target.nodeType !== 1) {
      const x = Number(event?.clientX);
      const y = Number(event?.clientY);
      target = Number.isFinite(x) && Number.isFinite(y) ? document.elementFromPoint?.(x, y) || null : null;
    }
    if (!target || target === host) return null;
    if (target === document.documentElement || target === document.body) return null;
    if (target.closest?.(`[${HOST_ATTR}]`)) return null;
    return target;
  }

  function positionPin(pin) {
    let point;
    if (pin.targetEl?.isConnected && !pin.element?.area) {
      point = pinCornerPoint(pin.targetEl.getBoundingClientRect?.() || {}, viewport());
    } else if (pin.targetEl?.isConnected) {
      point = pinAnchorPoint(pin.targetEl.getBoundingClientRect?.() || {}, pin);
    } else {
      point = { x: pin.fx, y: pin.fy };
    }
    pin.curX = point.x;
    pin.curY = point.y;
    pin.pinEl.hidden = !pinPointVisible(point, viewport());
    pin.pinEl.style.transform = `translate(${point.x}px, ${point.y}px)`;
  }

  function repositionAll() {
    rafId = 0;
    for (const pin of pins) positionPin(pin);
  }

  function scheduleReposition() {
    if (rafId) return;
    const raf = view.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    rafId = raf(repositionAll) || 1;
  }

  function pulse(pin) {
    pin.pinEl.classList.remove('pulse');
    void pin.pinEl.offsetWidth;
    pin.pinEl.classList.add('pulse');
  }

  function showTip(pin) {
    if (card) return;
    ui.tip.replaceChildren(make('b', '', `#${pin.number}`), document.createTextNode(pinNoteLabel(pin)));
    ui.tip.style.display = 'block';
    const place = viewport();
    ui.tip.style.left = `${Math.max(8, Math.min(place.width - 272, (pin.curX || pin.fx) + 16))}px`;
    ui.tip.style.top = `${Math.max(8, Math.min(place.height - 48, (pin.curY || pin.fy) - 14))}px`;
  }

  function hideTip() {
    ui.tip.style.display = 'none';
  }

  function createPinEntry({ id, number, kind, note = '', sent = false, element, targetEl = null, anchor = { rx: 0, ry: 0 }, point, acked = false }) {
    const pinEl = make('button', 'pin');
    pinEl.type = 'button';
    pinEl.dataset.pinId = id;
    const entry = {
      id,
      number,
      kind: kind === 'element' ? 'element' : 'comment',
      note: String(note || ''),
      sent: Boolean(sent),
      acked,
      element,
      targetEl,
      rx: anchor.rx,
      ry: anchor.ry,
      fx: point.x,
      fy: point.y,
      curX: point.x,
      curY: point.y,
      viewport: viewport(),
      pinEl,
    };
    pinEl.onmouseenter = () => showTip(entry);
    pinEl.onfocus = () => showTip(entry);
    pinEl.onmouseleave = hideTip;
    pinEl.onblur = hideTip;
    pinEl.onclick = (event) => {
      event?.stopPropagation?.();
      hideTip();
      if (controller.overlayLive) openCard({ edit: entry });
      else openPopover(entry);
    };
    ui.pins.append(pinEl);
    pins.push(entry);
    pins.sort((left, right) => left.number - right.number);
    positionPin(entry);
    return entry;
  }

  function newPinId(number) {
    return `pin-${number}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  function closeCard() {
    if (!card) return;
    card.cleanup?.();
    card.node.remove();
    card = null;
  }

  function cardFrame({ number, element, status = '', kindClass = '', onClose, closeTitle }) {
    const node = make('div', 'card');
    node.setAttribute('role', 'dialog');
    const titleId = `hermes-page-comment-card-${number}`;
    node.setAttribute('aria-labelledby', titleId);
    const head = make('div', 'card-hd');
    const num = make('span', `num${kindClass}`, String(number));
    const label = make('span', 'card-sel', targetLabel(element));
    label.id = titleId;
    label.setAttribute('aria-label', `${str('card', { n: number })}: ${targetLabel(element)}`);
    head.append(num, label);
    if (status) head.append(make('span', `chip${status === 'sent' ? ' sent' : ''}`, status === 'sent' ? str('sent') : str('attached')));
    const close = makeButton({ icon: 'close', title: closeTitle || str('close'), text: false });
    close.dataset.action = 'close';
    close.onclick = onClose;
    head.append(close);
    node.append(head);
    return node;
  }

  function placeNode(node, point) {
    const place = placePageCommentCard(point, viewport());
    node.style.left = `${place.left}px`;
    node.style.top = `${place.top}px`;
  }

  function openCard({ target = null, point = null, area = null, edit = null } = {}) {
    closeCard();
    hideTip();
    drawerOpen = false;
    ui.box.style.display = 'none';
    ui.hud.style.display = 'none';
    const isEdit = Boolean(edit);
    const element = isEdit ? edit.element : pageCommentTargetSnapshot(target, area);
    if (!element) return null;
    const number = isEdit ? edit.number : nextNumber;
    const at = isEdit ? { x: edit.curX ?? edit.fx, y: edit.curY ?? edit.fy } : point;
    let ghost = null;
    if (!isEdit) {
      ghost = make('span', 'pin');
      ghost.textContent = String(number);
      ghost.setAttribute('aria-hidden', 'true');
      const spot = target && !area ? pinCornerPoint(target.getBoundingClientRect?.() || {}, viewport()) : at;
      ghost.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
      ui.pins.append(ghost);
    }
    const cancel = () => {
      ghost?.remove();
      closeCard();
      render();
    };
    const node = cardFrame({
      number,
      element,
      status: isEdit ? (edit.sent ? 'sent' : 'attached') : '',
      kindClass: isEdit ? pinKindClass(edit) : '',
      onClose: cancel,
      closeTitle: `${str('close')} (Esc)`,
    });
    node.setAttribute('aria-label', str('card', { n: number }));
    const body = make('div', 'card-bd');
    const textarea = make('textarea');
    textarea.setAttribute('aria-label', str('noteLabel'));
    textarea.placeholder = str('notePlaceholder');
    textarea.value = isEdit ? edit.note : '';
    const grow = () => {
      textarea.style.height = 'auto';
      textarea.style.height = `${Math.min(132, Math.max(60, Number(textarea.scrollHeight) || 60))}px`;
    };
    textarea.oninput = grow;
    body.append(textarea);
    const foot = make('div', 'card-ft');
    const left = make('div');
    const right = make('div');
    if (isEdit) {
      const remove = makeButton({ className: 'danger', icon: 'trash', label: str('remove'), title: str('remove') });
      remove.dataset.action = 'remove';
      remove.onclick = () => {
        closeCard();
        removePin(edit);
      };
      left.append(remove);
    } else {
      left.append(make('span', 'hint', str('cardHint')));
    }
    const send = makeButton({ className: 'line', icon: 'send', label: str('send'), title: `${str('send')} (Ctrl+Enter)` });
    send.dataset.action = 'send';
    const save = makeButton({ className: 'go', icon: 'check', label: isEdit ? str('save') : str('attach'), title: `${isEdit ? str('save') : str('attach')} (Enter)` });
    save.dataset.action = 'save';
    const commit = (andSend) => {
      const note = String(textarea.value || '').trim();
      const kind = note ? 'comment' : 'element';
      let entry = edit;
      if (isEdit) {
        entry.note = note;
        entry.kind = kind;
        if (andSend) entry.sent = false;
      } else {
        ghost?.remove();
        const box = target?.getBoundingClientRect?.() || { left: at.x, top: at.y, width: 1, height: 1 };
        entry = createPinEntry({
          id: newPinId(number),
          number,
          kind,
          note,
          element,
          targetEl: target,
          anchor: relativePinAnchor(box, at.x, at.y),
          point: at,
        });
        nextNumber = number + 1;
      }
      closeCard();
      pulse(entry);
      emitPin(isEdit ? PAGE_COMMENT_PIN_EVENTS.UPDATE : PAGE_COMMENT_PIN_EVENTS.ATTACH, { pin: pinDto(entry) });
      announce(str('announceAttached', { n: entry.number }));
      if (andSend) sendPins([entry]);
      render();
    };
    save.onclick = () => commit(false);
    send.onclick = () => commit(true);
    textarea.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault?.();
        event.stopPropagation?.();
        commit(true);
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault?.();
        event.stopPropagation?.();
        commit(false);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault?.();
        event.stopPropagation?.();
        cancel();
      }
    };
    right.append(send, save);
    foot.append(left, right);
    node.append(body, foot);
    placeNode(node, at);
    layer.append(node);
    card = { node, edit: isEdit, cancel, commit, textarea };
    grow();
    textarea.focus?.();
    render();
    return card;
  }

  function openPopover(pin) {
    closeCard();
    hideTip();
    const close = () => {
      closeCard();
      pin.pinEl.focus?.();
    };
    const node = cardFrame({
      number: pin.number,
      element: pin.element,
      status: pin.sent ? 'sent' : 'attached',
      kindClass: pinKindClass(pin),
      onClose: close,
    });
    node.setAttribute('aria-label', str('card', { n: pin.number }));
    const body = make('div', 'card-bd');
    body.append(make('div', `view-note${pin.note ? '' : ' empty'}`, pin.note || (pin.kind === 'element' ? str('elementOnly') : str('emptyNote'))));
    if (pin.element?.text) body.append(make('div', 'excerpt', `"${clip(pin.element.text, 90)}"`));
    const foot = make('div', 'card-ft');
    const left = make('div');
    const right = make('div');
    const remove = makeButton({ className: 'danger', icon: 'trash', title: str('remove'), text: false });
    remove.dataset.action = 'remove';
    remove.onclick = () => {
      closeCard();
      removePin(pin);
    };
    left.append(remove);
    if (pins.length > 1) {
      const clear = makeButton({ className: 'danger', label: str('clearAll'), title: str('clearAll') });
      clear.dataset.action = 'clear';
      clear.onclick = () => {
        closeCard();
        clearAll();
      };
      left.append(clear);
    }
    const edit = makeButton({ className: 'line', icon: 'edit', label: str('edit'), title: str('edit') });
    edit.dataset.action = 'edit';
    edit.onclick = () => {
      closeCard();
      openCard({ edit: pin });
    };
    right.append(edit);
    if (!pin.sent) {
      const send = makeButton({ className: 'go', icon: 'send', label: str('send'), title: str('send') });
      send.dataset.action = 'send';
      send.onclick = () => {
        closeCard();
        sendPins([pin]);
      };
      right.append(send);
    }
    foot.append(left, right);
    node.append(body, foot);
    placeNode(node, { x: pin.curX ?? pin.fx, y: pin.curY ?? pin.fy });
    layer.append(node);
    const onOutside = (event) => {
      if (isOverlayEvent(event, host)) return;
      close();
    };
    const timer = setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
    card = {
      node,
      popover: true,
      cancel: close,
      cleanup: () => {
        clearTimeout(timer);
        document.removeEventListener('pointerdown', onOutside, true);
      },
    };
    edit.focus?.();
    return card;
  }

  function removePin(pin, { silent = false } = {}) {
    const index = pins.indexOf(pin);
    if (index < 0) return;
    pin.pinEl.remove();
    pins.splice(index, 1);
    hideTip();
    if (!silent) {
      emitPin(PAGE_COMMENT_PIN_EVENTS.REMOVE, { id: pin.id });
      announce(str('announceRemoved', { n: pin.number }));
    }
    if (!pins.length) drawerOpen = false;
    render();
    releaseIfIdle();
  }

  function clearAll() {
    closeCard();
    for (const pin of [...pins]) pin.pinEl.remove();
    pins = [];
    drawerOpen = false;
    hideTip();
    emitPin(PAGE_COMMENT_PIN_EVENTS.CLEAR, {});
    render();
    releaseIfIdle();
  }

  function sendPins(list = []) {
    const ready = list.filter(Boolean);
    if (!ready.length) return;
    for (const pin of ready) {
      pin.sent = true;
      pulse(pin);
    }
    emitPin(PAGE_COMMENT_PIN_EVENTS.SEND, { ids: ready.map((pin) => pin.id), pins: ready.map(pinDto) });
    announce(str('announceSent'));
    render();
  }

  function attachPicked(target, point) {
    const element = pageCommentTargetSnapshot(target);
    if (!element) return null;
    const number = nextNumber;
    nextNumber += 1;
    const entry = createPinEntry({
      id: newPinId(number),
      number,
      kind: 'element',
      element,
      targetEl: target,
      anchor: relativePinAnchor(target.getBoundingClientRect?.() || {}, point.x, point.y),
      point,
    });
    pulse(entry);
    emitPin(PAGE_COMMENT_PIN_EVENTS.ATTACH, { pin: pinDto(entry) });
    announce(str('announceAttached', { n: number }));
    render();
    return entry;
  }

  function selectTarget(target, point) {
    if (!target) return null;
    if (isSensitivePageElement(target)) {
      showHudMessage(str('protectedField'));
      return null;
    }
    const rect = target.getBoundingClientRect?.() || {};
    const at = point || pinAnchorPoint(rect, { rx: 0.5, ry: 0.5 });
    if (controller.mode === PAGE_COMMENT_MODES.PICK) return attachPicked(target, at);
    return openCard({ target, point: at });
  }

  function onPointerDown(event) {
    if (!controller.overlayLive || isOverlayEvent(event, host)) return;
    if (!trusted(event)) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (card?.popover) closeCard();
    if (drawerOpen) {
      drawerOpen = false;
      swallowPointerUp = true;
      render();
      return;
    }
    if (card || Number(event.button || 0) !== 0) return;
    if (controller.mode === PAGE_COMMENT_MODES.COMMENT) {
      dragStart = { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 };
      dragMoved = false;
    }
  }

  function onPointerMove(event) {
    if (!controller.overlayLive || card || drawerOpen || isOverlayEvent(event, host)) return;
    if (!trusted(event)) return;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    if (dragStart) {
      const area = areaGestureRect(dragStart, { x, y });
      if (area) {
        dragMoved = true;
        ui.box.style.display = 'none';
        ui.drag.style.display = 'block';
        ui.drag.style.left = `${area.x}px`;
        ui.drag.style.top = `${area.y}px`;
        ui.drag.style.width = `${area.width}px`;
        ui.drag.style.height = `${area.height}px`;
        ui.hud.replaceChildren(make('span', '', str('hudArea', { w: area.width, h: area.height })));
        ui.hud.style.display = 'block';
        ui.hud.style.left = `${Math.max(8, area.x)}px`;
        ui.hud.style.top = `${Math.max(58, area.y - 30)}px`;
        return;
      }
    }
    const target = pageElementFor(event);
    if (target && target !== hovered) setHover(target);
  }

  function onPointerUp(event) {
    if (!controller.overlayLive || isOverlayEvent(event, host)) return;
    if (!trusted(event)) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (swallowPointerUp || card || Number(event.button || 0) !== 0) {
      swallowPointerUp = false;
      dragStart = null;
      return;
    }
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    if (controller.mode === PAGE_COMMENT_MODES.COMMENT && dragStart && dragMoved) {
      const area = areaGestureRect(dragStart, { x, y });
      dragStart = null;
      dragMoved = false;
      ui.drag.style.display = 'none';
      if (!area) return;
      const center = document.elementFromPoint?.(area.x + area.width / 2, area.y + area.height / 2) || pageElementFor(event) || document.body;
      if (isSensitivePageElement(center)) {
        showHudMessage(str('protectedField'));
        return;
      }
      openCard({ target: center, point: { x: area.x + area.width, y: area.y }, area });
      return;
    }
    dragStart = null;
    dragMoved = false;
    selectTarget(pageElementFor(event) || hovered, { x, y });
  }

  function suppress(event) {
    if (!controller.overlayLive || isOverlayEvent(event, host)) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
  }

  function onKeyDown(event) {
    if (!controller.overlayLive || isOverlayEvent(event, host)) return;
    if (!trusted(event)) return;
    if (card) {
      if (event.key === 'Escape') {
        event.preventDefault?.();
        event.stopPropagation?.();
        card.cancel();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (drawerOpen) {
        drawerOpen = false;
        render();
        return;
      }
      controller.cancel();
      return;
    }
    if (!hovered && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault?.();
      setHover(keyboardStartElement());
      return;
    }
    if (event.key === 'ArrowLeft' && hovered?.previousElementSibling) {
      event.preventDefault?.();
      setHover(hovered.previousElementSibling);
      return;
    }
    if (event.key === 'ArrowRight' && hovered?.nextElementSibling) {
      event.preventDefault?.();
      setHover(hovered.nextElementSibling);
      return;
    }
    if (event.key === 'ArrowUp' && hovered?.parentElement && hovered.parentElement !== document.body && hovered.parentElement !== document.documentElement) {
      event.preventDefault?.();
      setHover(hovered.parentElement);
      return;
    }
    if (event.key === 'ArrowDown' && hovered?.firstElementChild) {
      event.preventDefault?.();
      setHover(hovered.firstElementChild);
      return;
    }
    if (event.key === 'Enter' && hovered) {
      event.preventDefault?.();
      event.stopPropagation?.();
      selectTarget(hovered, null);
    }
  }

  function keyboardStartElement() {
    const active = document.activeElement;
    if (active && active.nodeType === 1 && active !== document.body && active !== document.documentElement && active !== host) return active;
    return document.querySelector?.('main, [role="main"]') || document.body?.firstElementChild || null;
  }

  function onLayerKey(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (card) {
      card.cancel();
      return;
    }
    if (drawerOpen) {
      drawerOpen = false;
      render();
      ui.listButton.focus?.();
      return;
    }
    if (controller.overlayLive) controller.cancel();
  }

  function listen(on) {
    const method = on ? 'addEventListener' : 'removeEventListener';
    document[method]('pointerdown', onPointerDown, true);
    document[method]('pointermove', onPointerMove, true);
    document[method]('pointerup', onPointerUp, true);
    document[method]('mousedown', suppress, true);
    document[method]('mouseup', suppress, true);
    document[method]('click', suppress, true);
    document[method]('keydown', onKeyDown, true);
    listening = on;
  }

  function releaseIfIdle() {
    if (controller.overlayLive || pins.length || !host) return;
    view.removeEventListener?.('scroll', scheduleReposition, true);
    view.removeEventListener?.('resize', scheduleReposition);
    host.remove();
    host = null;
    layer = null;
    controller.root = null;
  }

  function locateTarget(selector) {
    if (!selector) return null;
    try {
      return document.querySelector(selector);
    } catch {
      return null;
    }
  }

  function syncPins(list = [], { nextNumber: next } = {}) {
    const incoming = Array.isArray(list) ? list.filter((pin) => pin && pin.id) : [];
    const byId = new Map(incoming.map((pin) => [String(pin.id), pin]));
    for (const pin of [...pins]) {
      const update = byId.get(pin.id);
      if (!update) {
        if (pin.acked) removePin(pin, { silent: true });
        continue;
      }
      pin.acked = true;
      pin.note = String(update.note ?? pin.note ?? '');
      pin.kind = update.kind === 'element' ? 'element' : 'comment';
      pin.sent = update.status === 'sent' || update.sent === true;
      if (Number(update.number) > 0) pin.number = Number(update.number);
      byId.delete(pin.id);
    }
    for (const update of byId.values()) {
      if (!layer) ensureOverlay();
      const selector = String(update.selector || update.target?.selector || '');
      const targetEl = update.area ? null : locateTarget(selector);
      const rect = normalizeAnnotationRect(update.rect) || { x: 12, y: 12, width: 1, height: 1 };
      const element = {
        tag: String(update.target?.tag || update.tag || (update.area ? 'div' : 'div')),
        selector,
        text: String(update.target?.text || update.label || ''),
        rect,
        area: Boolean(update.area),
      };
      const box = targetEl?.getBoundingClientRect?.();
      const anchor = targetEl && box ? relativePinAnchor(box, box.left + box.width / 2, box.top + Math.min(12, box.height / 2)) : { rx: 0, ry: 0 };
      createPinEntry({
        id: String(update.id),
        number: Number(update.number) || nextNumber,
        kind: update.kind,
        note: update.note,
        sent: update.status === 'sent' || update.sent === true,
        element,
        targetEl,
        anchor,
        point: { x: rect.x + rect.width, y: rect.y },
        acked: true,
      });
    }
    const highest = pins.reduce((max, pin) => Math.max(max, pin.number), 0);
    nextNumber = Math.max(Number(next) || 1, highest + 1);
    render();
    repositionAll();
    releaseIfIdle();
  }

  function focusPin(id, { edit = false } = {}) {
    const pin = pins.find((entry) => entry.id === String(id || ''));
    if (!pin) return { ok: false, reason: 'pin_not_found' };
    if (pin.targetEl?.isConnected) {
      try {
        pin.targetEl.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      } catch {
        pin.targetEl.scrollIntoView?.();
      }
    }
    const show = () => {
      positionPin(pin);
      pulse(pin);
      if (edit && controller.overlayLive) openCard({ edit: pin });
      else openPopover(pin);
    };
    setTimeout(show, 140);
    return { ok: true };
  }

  controller.start = function start({ sessionId, mode, strings: nextStrings, theme: nextTheme, pins: syncedPins, nextNumber: next } = {}) {
    if (controller.destroyed) return { ok: false, reason: 'destroyed' };
    controller.sessionId = String(sessionId || controller.sessionId || '');
    strings = resolvePageCommentStrings(nextStrings);
    theme = nextTheme && typeof nextTheme === 'object' ? nextTheme : theme;
    ensureOverlay();
    applyTheme();
    relabelBar();
    controller.mode = mode === PAGE_COMMENT_MODES.PICK ? PAGE_COMMENT_MODES.PICK : PAGE_COMMENT_MODES.COMMENT;
    if (!controller.overlayLive) {
      controller.overlayLive = true;
      previousUserSelect = document.documentElement?.style?.userSelect || '';
      if (document.documentElement?.style) document.documentElement.style.userSelect = 'none';
      if (!listening) listen(true);
    }
    if (Array.isArray(syncedPins)) syncPins(syncedPins, { nextNumber: next });
    else if (Number(next) > nextNumber) nextNumber = Number(next);
    closeCard();
    render();
    repositionAll();
    emit({
      type: PAGE_ANNOTATION_MESSAGES.PICKING,
      version: PAGE_ANNOTATION_SCHEMA_VERSION,
      sessionId: controller.sessionId,
      documentKey: createDocumentKey(document),
      mode: controller.mode,
    });
    announce(controller.mode === PAGE_COMMENT_MODES.PICK ? str('hintPick') : str('hintComment'));
    return { ok: true, mode: controller.mode };
  };

  controller.cancel = function cancel() {
    const wasLive = controller.overlayLive;
    controller.overlayLive = false;
    dragStart = null;
    dragMoved = false;
    drawerOpen = false;
    hovered = null;
    closeCard();
    if (listening) listen(false);
    if (document.documentElement?.style) document.documentElement.style.userSelect = previousUserSelect;
    if (layer) {
      ui.box.style.display = 'none';
      ui.drag.style.display = 'none';
      ui.hud.style.display = 'none';
      hideTip();
      render();
    }
    if (wasLive) {
      emit({ type: PAGE_ANNOTATION_MESSAGES.CANCELLED, sessionId: controller.sessionId, documentKey: createDocumentKey(document), hasPins: pins.length > 0 });
    }
    releaseIfIdle();
    return { ok: true };
  };

  controller.sync = function sync(list = [], options = {}) {
    if (controller.destroyed) return { ok: false, reason: 'destroyed' };
    syncPins(list, options);
    return { ok: true, count: pins.length };
  };

  controller.focusPin = function focus(id, options = {}) {
    return focusPin(id, options);
  };

  controller.detach = function detach() {
    controller.cancel();
    for (const pin of [...pins]) pin.pinEl.remove();
    pins = [];
    releaseIfIdle();
    return { ok: true };
  };

  controller.reposition = repositionAll;
  controller.hover = (element) => setHover(element);
  controller.pins = () => pins.map((pin) => ({ ...pinDto(pin), acked: pin.acked, x: pin.curX, y: pin.curY, hidden: Boolean(pin.pinEl.hidden) }));
  controller.cardOpen = () => Boolean(card);
  controller.nextNumber = () => nextNumber;

  controller.beginCapture = function beginCapture() {
    controller.captureHidden = true;
    if (layer) layer.hidden = true;
    return { ok: true };
  };

  controller.endCapture = function endCapture() {
    controller.captureHidden = false;
    if (layer) layer.hidden = false;
    return { ok: true };
  };

  controller.destroy = function destroy() {
    if (controller.destroyed) return;
    if (listening) listen(false);
    closeCard();
    view.removeEventListener?.('scroll', scheduleReposition, true);
    view.removeEventListener?.('resize', scheduleReposition);
    host?.remove?.();
    host = null;
    layer = null;
    pins = [];
    controller.root = null;
    controller.destroyed = true;
    controller.overlayLive = false;
    if (globalThis[CONTROLLER_SENTINEL] === controller) globalThis[CONTROLLER_SENTINEL] = null;
  };

  globalThis[CONTROLLER_SENTINEL] = controller;
  return controller;
}

const COMMENT_CARD_ATTR = 'data-hermes-page-comment-card';

export function hidePageCommentCard(document) {
  document?.querySelector?.(`[${COMMENT_CARD_ATTR}]`)?.remove?.();
}

export function resolvePageCommentCardTheme(settings = {}) {
  const theme = String(settings.appearanceTheme || 'nous').toLowerCase();
  const mode = String(settings.colorMode || 'dark').toLowerCase() === 'light' ? 'light' : 'dark';
  if (theme === 'mono' && mode === 'dark') {
    return { bg: '#171717', field: '#111111', fg: '#f1f1f1', muted: 'rgba(241,241,241,0.62)', border: 'rgba(229,229,229,0.44)', primary: '#e5e5e5', primaryFg: '#111111', font: 'ui-sans-serif, system-ui, sans-serif' };
  }
  if (theme === 'mono' && mode === 'light') {
    return { bg: '#ffffff', field: '#f7f7f7', fg: '#1d1d1d', muted: 'rgba(29,29,29,0.58)', border: 'rgba(32,32,32,0.28)', primary: '#202020', primaryFg: '#ffffff', font: 'ui-sans-serif, system-ui, sans-serif' };
  }
  if (theme === 'cyberpunk' && mode === 'dark') {
    return { bg: '#001b08', field: '#001004', fg: '#36ff7a', muted: 'rgba(54,255,122,0.62)', border: 'rgba(0,255,95,0.46)', primary: '#00ff5f', primaryFg: '#001004', font: 'ui-monospace, SFMono-Regular, Menlo, monospace' };
  }
  if (theme === 'nous' && mode === 'dark') {
    return { bg: '#0a0f2e', field: '#060a26', fg: '#eef1ff', muted: 'rgba(238,241,255,0.66)', border: 'rgba(79,164,251,0.42)', primary: '#0e42fb', primaryFg: '#ffffff', font: 'ui-sans-serif, system-ui, sans-serif' };
  }
  if (mode === 'light') {
    return { bg: '#fbfcff', field: '#ffffff', fg: '#0505e8', muted: 'rgba(5,5,232,0.58)', border: 'rgba(5,5,232,0.34)', primary: '#0505e8', primaryFg: '#ffffff', font: 'ui-sans-serif, system-ui, sans-serif' };
  }
  return { bg: '#0a3572', field: '#062a60', fg: '#f4f8ff', muted: 'rgba(244,248,255,0.62)', border: 'rgba(139,183,255,0.42)', primary: '#0d4a9f', primaryFg: '#f4f8ff', font: 'ui-sans-serif, system-ui, sans-serif' };
}

export function mountPageCommentCard(document, {
  label = '',
  detail = '',
  rect = null,
  theme = null,
  translate = (text) => text,
  onQueue,
  onSend,
  onCancel,
} = {}) {
  hidePageCommentCard(document);
  const colors = theme && typeof theme === 'object' ? { ...resolvePageCommentCardTheme({}), ...theme } : resolvePageCommentCardTheme({});
  const host = document.createElement('div');
  host.setAttribute(COMMENT_CARD_ATTR, 'true');
  const view = document.defaultView;
  const left = Math.max(12, Math.min(Number(rect?.x) || 12, (view?.innerWidth || 360) - 332));
  const top = Math.max(12, Math.min((Number(rect?.y) || 12) + (Number(rect?.height) || 0) + 8, (view?.innerHeight || 640) - 220));
  host.style.cssText = [
    'position:fixed',
    `left:${left}px`,
    `top:${top}px`,
    'z-index:2147483647',
    'width:320px',
    'box-sizing:border-box',
    'padding:10px 12px 12px',
    `background:${colors.bg}`,
    `color:${colors.fg}`,
    `border:1px solid ${colors.borderStrong || colors.border}`,
    `font:13px/1.4 ${colors.font}`,
  ].join(';');
  const handle = document.createElement('div');
  handle.setAttribute('data-comment-drag', 'true');
  handle.style.cssText = `cursor:grab;margin:0 0 8px;user-select:none;font:700 10px/1.2 ${colors.font};letter-spacing:0.14em;text-transform:uppercase;color:${colors.muted}`;
  handle.textContent = translate('Comment');
  const labelEl = document.createElement('p');
  labelEl.setAttribute('data-comment-label', 'true');
  labelEl.textContent = String(label || 'Element');
  if (detail) labelEl.title = String(detail);
  labelEl.style.cssText = `margin:0 0 8px;font-size:11px;color:${colors.muted};word-break:break-word;`;
  const note = document.createElement('textarea');
  note.setAttribute('data-comment-note', 'true');
  note.rows = 4;
  note.placeholder = translate('Write a comment about this element');
  note.style.cssText = `width:100%;box-sizing:border-box;min-height:84px;margin:0 0 10px;padding:8px;border:1px solid ${colors.border};background:${colors.field};color:${colors.fg};font:inherit;resize:vertical;`;
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
  const queue = document.createElement('button');
  queue.type = 'button';
  queue.setAttribute('data-comment-queue', 'true');
  queue.textContent = translate('Queue');
  queue.style.cssText = `min-height:32px;padding:0 10px;border:1px solid ${colors.border};background:transparent;color:${colors.fg};font:700 11px/1 ${colors.font};text-transform:uppercase;letter-spacing:0.08em;`;
  const send = document.createElement('button');
  send.type = 'button';
  send.setAttribute('data-comment-send', 'true');
  send.textContent = translate('Send now');
  send.style.cssText = `min-height:32px;padding:0 10px;border:1px solid ${colors.border};background:${colors.primary};color:${colors.primaryFg};font:700 11px/1 ${colors.font};text-transform:uppercase;letter-spacing:0.08em;`;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.setAttribute('data-comment-cancel', 'true');
  cancel.textContent = translate('Cancel');
  cancel.style.cssText = `min-height:32px;padding:0 10px;border:0;background:transparent;color:${colors.muted};font:700 11px/1 ${colors.font};text-transform:uppercase;letter-spacing:0.08em;`;
  const finish = (action) => {
    const value = note.value || '';
    if (action === 'queue') onQueue?.(value);
    else if (action === 'send') onSend?.(value);
    else onCancel?.();
    hidePageCommentCard(document);
  };
  queue.onclick = () => finish('queue');
  send.onclick = () => finish('send');
  cancel.onclick = () => finish('cancel');
  host.onkeydown = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault?.();
    finish('cancel');
  };
  handle.onmousedown = (event) => {
    if (event.button) return;
    event.preventDefault?.();
    const startX = Number(event.clientX) || 0;
    const startY = Number(event.clientY) || 0;
    const originLeft = Number.parseFloat(host.style.left) || 0;
    const originTop = Number.parseFloat(host.style.top) || 0;
    handle.style.cursor = 'grabbing';
    const move = (next) => {
      host.style.left = `${originLeft + ((Number(next.clientX) || 0) - startX)}px`;
      host.style.top = `${originTop + ((Number(next.clientY) || 0) - startY)}px`;
    };
    const stop = () => {
      handle.style.cursor = 'grab';
      view?.removeEventListener?.('mousemove', move, true);
      view?.removeEventListener?.('mouseup', stop, true);
    };
    view?.addEventListener?.('mousemove', move, true);
    view?.addEventListener?.('mouseup', stop, true);
  };
  actions.append(queue, send, cancel);
  host.append(handle, labelEl, note, actions);
  (document.documentElement || document.body)?.appendChild(host);
  note.focus?.();
  return host;
}

export const PAGE_ANNOTATION_CONTENT_API = Object.freeze({
  PAGE_ANNOTATION_MESSAGES,
  PAGE_ANNOTATION_MODES,
  PAGE_ANNOTATION_SCHEMA_VERSION,
  buildCssSelector,
  captureElementSnapshot,
  createDocumentKey,
  normalizeAnnotationRect,
  normalizeAnnotationViewport,
  areaGestureRect,
  compactAnnotationSnapshot,
  createPageAnnotationController,
  mountPageCommentCard,
  hidePageCommentCard,
  resolvePageCommentCardTheme,
  PAGE_COMMENT_MODES,
  PAGE_COMMENT_PIN_EVENTS,
  PAGE_COMMENT_ICON_PATHS,
  DEFAULT_PAGE_COMMENT_STRINGS,
  pageCommentTargetSnapshot,
  isSensitivePageElement,
});
