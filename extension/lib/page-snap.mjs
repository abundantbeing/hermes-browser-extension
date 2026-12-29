import { isRestrictedUrl } from './browser-context-protocol.mjs';
import { MAX_INLINE_SCREENSHOT_CHARS } from './screenshot-limits.mjs';

export const SNAP_AREAS = Object.freeze({
  REGION: 'region',
  VISIBLE: 'visible',
  FULL: 'full',
});

export const PAGE_SNAP_MESSAGES = Object.freeze({
  REGION: 'HERMES_SNAP_REGION',
  MEASURE: 'HERMES_SNAP_MEASURE',
  SCROLL: 'HERMES_SNAP_SCROLL',
  RESTORE: 'HERMES_SNAP_RESTORE',
  CANCEL: 'HERMES_SNAP_CANCEL',
});

export const SNAP_FULL_PAGE_MAX_CSS_HEIGHT = 16384;
export const SNAP_MIN_REGION_EDGE = 8;
export const SNAP_MAX_OUTPUT_WIDTH = 1600;
export const SNAP_PART_MAX_HEIGHT = 4096;
export const SNAP_CAPTURE_INTERVAL_MS = 550;
export const SNAP_FULL_MAX_PARTS = 4;
export const SNAP_FULL_MAX_CHARS = 4_500_000;

const STORE_HOSTS = Object.freeze([
  'chromewebstore.google.com',
  'microsoftedge.microsoft.com',
  'addons.mozilla.org',
  'addons.opera.com',
]);

function parsedUrl(url = '') {
  try {
    return new URL(String(url || ''));
  } catch {
    return null;
  }
}

export function isExtensionStoreUrl(url = '') {
  const parsed = parsedUrl(url);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  if (STORE_HOSTS.includes(host)) return true;
  return host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore');
}

export function isPdfViewerUrl(url = '') {
  const parsed = parsedUrl(url);
  if (!parsed) return false;
  return /\.pdf$/i.test(parsed.pathname);
}

export function snapUnavailableReason(url = '', { area = SNAP_AREAS.VISIBLE, allowLocalDocuments = false, hostDecision = null } = {}) {
  if (isRestrictedUrl(url, { allowLocalDocuments })) return 'restricted';
  if (isExtensionStoreUrl(url)) return 'store';
  if (hostDecision && hostDecision.inject === false) return hostDecision.reason || 'excluded-origin';
  if (area !== SNAP_AREAS.VISIBLE && isPdfViewerUrl(url)) return 'pdf';
  return '';
}

export function snapReasonMessageKey(reason = '') {
  if (reason === 'restricted' || reason === 'store' || reason === 'restricted-url') return 'screenshot.restricted';
  if (reason === 'pdf' || reason === 'no-page-script') return 'screenshot.needs_web_page';
  if (reason === 'tab-changed') return 'screenshot.tab_changed';
  if (reason === 'firefox-permission') return 'screenshot.firefox_permission';
  if (reason === 'too-small') return 'screenshot.too_small';
  if (reason === 'too-large') return 'screenshot.too_large';
  if (reason === 'not-visible') return 'screenshot.not_visible';
  return 'screenshot.failed_detail';
}

export function cropRectForCapture(rect = {}, { viewportWidth = 0, viewportHeight = 0, imageWidth = 0, imageHeight = 0 } = {}) {
  const vw = Number(viewportWidth) || 0;
  const vh = Number(viewportHeight) || 0;
  const iw = Number(imageWidth) || 0;
  const ih = Number(imageHeight) || 0;
  if (vw <= 0 || vh <= 0 || iw <= 0 || ih <= 0) return null;
  const sx = iw / vw;
  const sy = ih / vh;
  const left = Math.max(0, Math.min(vw, Number(rect.x) || 0));
  const top = Math.max(0, Math.min(vh, Number(rect.y) || 0));
  const right = Math.max(left, Math.min(vw, left + (Number(rect.width) || 0)));
  const bottom = Math.max(top, Math.min(vh, top + (Number(rect.height) || 0)));
  const x = Math.floor(left * sx);
  const y = Math.floor(top * sy);
  const width = Math.min(iw - x, Math.ceil(right * sx) - x);
  const height = Math.min(ih - y, Math.ceil(bottom * sy) - y);
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

export function fullPageHeight(metrics = {}, maxHeight = SNAP_FULL_PAGE_MAX_CSS_HEIGHT) {
  const total = Math.max(0, Math.round(Number(metrics.scrollHeight) || 0));
  const viewport = Math.max(1, Math.round(Number(metrics.viewportHeight) || 0));
  const height = Math.max(viewport, Math.min(total, maxHeight));
  return { height, truncated: total > maxHeight };
}

export function nextScrollTarget(covered = 0, { height = 0, viewportHeight = 0 } = {}) {
  const vh = Math.max(1, Number(viewportHeight) || 0);
  if (covered >= height) return null;
  return Math.max(0, Math.min(covered, height - vh));
}

export function stitchSlice(covered = 0, actualScrollY = 0, { height = 0, viewportHeight = 0 } = {}) {
  const vh = Math.max(1, Number(viewportHeight) || 0);
  const top = Math.max(0, Number(actualScrollY) || 0);
  if (top > covered) return null;
  const start = covered;
  const end = Math.min(height, top + vh);
  if (end <= start) return null;
  return { srcY: start - top, destY: start, height: end - start };
}

export function fullPageOutputPlan({ cssWidth = 0, cssHeight = 0, pixelRatio = 1, maxParts = SNAP_FULL_MAX_PARTS, maxWidth = SNAP_MAX_OUTPUT_WIDTH, partMaxHeight = SNAP_PART_MAX_HEIGHT } = {}) {
  const width = Math.max(1, Number(cssWidth) || 1);
  const height = Math.max(1, Number(cssHeight) || 1);
  const partLimit = Math.max(1, Math.min(SNAP_FULL_MAX_PARTS, Number(maxParts) || 1));
  let scale = Math.min(Math.max(0.1, Number(pixelRatio) || 1), maxWidth / width);
  let parts = Math.ceil((height * scale) / partMaxHeight);
  let scaledDown = scale < (Number(pixelRatio) || 1);
  if (parts > partLimit) {
    scale = (partLimit * partMaxHeight) / height;
    parts = partLimit;
    scaledDown = true;
  }
  const partCss = Math.ceil(height / parts);
  const list = [];
  for (let top = 0; top < height; top += partCss) {
    list.push({ cssTop: top, cssHeight: Math.min(partCss, height - top) });
  }
  return {
    scale,
    outputWidth: Math.max(1, Math.round(width * scale)),
    parts: list,
    scaledDown,
  };
}

export async function encodeWithinBudget(encode, { maxChars = MAX_INLINE_SCREENSHOT_CHARS, preferPng = false, qualities = [0.88, 0.76, 0.62], minScale = 0.35 } = {}) {
  if (preferPng) {
    const png = await encode({ type: 'image/png', scale: 1 });
    if (png && png.length <= maxChars) return { dataUrl: png, scale: 1, type: 'image/png' };
  }
  let scale = 1;
  while (scale >= minScale) {
    for (const quality of qualities) {
      const jpeg = await encode({ type: 'image/jpeg', quality, scale });
      if (jpeg && jpeg.length <= maxChars) return { dataUrl: jpeg, scale, type: 'image/jpeg' };
    }
    scale = Math.round(scale * 0.8 * 1000) / 1000;
  }
  return null;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

export function snapFileName(date = new Date(), { type = 'image/png', part = 0, parts = 1 } = {}) {
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const suffix = parts > 1 ? ` (${part + 1} of ${parts})` : '';
  const ext = type === 'image/jpeg' ? 'jpg' : 'png';
  return `Screenshot ${stamp}${suffix}.${ext}`;
}

export function snapAttachment({ dataUrl, tab = {}, area = SNAP_AREAS.VISIBLE, browserContext = true, date = new Date(), type = 'image/png', part = 0, parts = 1, title = '' } = {}) {
  const name = snapFileName(date, { type, part, parts });
  const base = {
    id: `page-snap-${area}-${date.getTime()}-${part}`,
    kind: 'image',
    label: name,
    name,
    detail: title || tab.title || name,
    dataUrl,
    pageSnap: true,
    snapArea: area,
  };
  if (!browserContext) return base;
  return { ...base, browserTabScreenshot: true, tabId: tab.id, tabUrl: tab.url };
}

export function snapTabStillCurrent(original = {}, latest = null, visible = null) {
  if (!latest || !visible) return false;
  return Boolean(latest.active) && latest.url === original.url && visible.id === original.id;
}

export class PageSnapError extends Error {
  constructor(reason, message = '') {
    super(message || reason);
    this.reason = reason;
  }
}

async function ensureCurrent(deps, tab) {
  const [latest, visible] = await Promise.all([
    Promise.resolve(deps.getTab(tab.id)).catch(() => null),
    Promise.resolve(deps.activeTabIn(tab.windowId)).catch(() => null),
  ]);
  if (!snapTabStillCurrent(tab, latest, visible)) throw new PageSnapError('tab-changed');
}

const captureClock = { lastCapture: null };

async function captureFrame(deps, tab, state = captureClock) {
  if (state.lastCapture !== null) {
    const elapsed = deps.now() - state.lastCapture;
    if (elapsed >= 0 && elapsed < SNAP_CAPTURE_INTERVAL_MS) await deps.sleep(SNAP_CAPTURE_INTERVAL_MS - elapsed);
  }
  await ensureCurrent(deps, tab);
  const dataUrl = await deps.captureVisible(tab.windowId);
  state.lastCapture = deps.now();
  await ensureCurrent(deps, tab);
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) throw new PageSnapError('capture-failed');
  return deps.loadImage(dataUrl);
}

function releaseSurface(surface) {
  surface?.release?.();
}

function encodeCrop(deps, image, crop, budget) {
  return encodeWithinBudget(async ({ type, quality, scale }) => {
    const width = Math.max(1, Math.round(crop.width * scale));
    const height = Math.max(1, Math.round(crop.height * scale));
    const surface = deps.createSurface(width, height);
    try {
      surface.draw(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
      return surface.encode(type, quality);
    } finally {
      releaseSurface(surface);
    }
  }, budget);
}

async function snapRegion(deps, tab, options) {
  const response = await Promise.resolve(deps.sendToTab({
    type: PAGE_SNAP_MESSAGES.REGION,
    strings: options.strings || {},
    theme: options.theme || {},
    token: options.token || '',
  })).catch(() => null);
  if (!response) throw new PageSnapError('no-page-script');
  if (response.cancelled) throw new PageSnapError('cancelled');
  if (!response.ok || !response.rect || !response.viewport) throw new PageSnapError(response.reason || 'capture-failed');
  const image = await captureFrame(deps, tab);
  const crop = cropRectForCapture(response.rect, {
    viewportWidth: response.viewport.width,
    viewportHeight: response.viewport.height,
    imageWidth: image.width,
    imageHeight: image.height,
  });
  if (!crop) throw new PageSnapError('too-small');
  const encoded = await encodeCrop(deps, image, crop, { maxChars: options.maxChars, preferPng: true });
  if (!encoded) throw new PageSnapError('too-large');
  return { shots: [{ dataUrl: encoded.dataUrl, type: encoded.type }], truncated: false };
}

async function snapVisible(deps, tab, options) {
  const image = await captureFrame(deps, tab);
  const crop = { x: 0, y: 0, width: image.width, height: image.height };
  const encoded = await encodeCrop(deps, image, crop, { maxChars: options.maxChars, preferPng: true });
  if (!encoded) throw new PageSnapError('too-large');
  return { shots: [{ dataUrl: encoded.dataUrl, type: encoded.type }], truncated: false };
}

function scaleStrip(deps, image, slice, { clientWidth, imageScale, scale }) {
  const width = Math.max(1, Math.round(clientWidth * scale));
  const height = Math.max(1, Math.round(slice.height * scale));
  const surface = deps.createSurface(width, height);
  surface.draw(image, 0, slice.srcY * imageScale, clientWidth * imageScale, slice.height * imageScale, 0, 0, width, height);
  return { surface, slice, width, height };
}

async function snapFull(deps, tab, options) {
  const metrics = await Promise.resolve(deps.sendToTab({ type: PAGE_SNAP_MESSAGES.MEASURE })).catch(() => null);
  if (!metrics?.ok) throw new PageSnapError(metrics ? (metrics.reason || 'capture-failed') : 'no-page-script');
  const viewportHeight = Math.max(1, Number(metrics.viewportHeight) || 1);
  const clientWidth = Math.max(1, Number(metrics.clientWidth) || Number(metrics.viewportWidth) || 1);
  const viewportWidth = Math.max(clientWidth, Number(metrics.viewportWidth) || clientWidth);
  const { height, truncated } = fullPageHeight(metrics, options.maxHeight || SNAP_FULL_PAGE_MAX_CSS_HEIGHT);
  const strips = [];
  let covered = 0;
  let imageScale = 0;
  let stripScale = 0;
  const maxSteps = Math.ceil(height / viewportHeight) + 2;
  try {
    try {
      for (let step = 0; step < maxSteps; step += 1) {
        const target = nextScrollTarget(covered, { height, viewportHeight });
        if (target === null) break;
        const scrollTo = () => Promise.resolve(deps.sendToTab({ type: PAGE_SNAP_MESSAGES.SCROLL, y: target, hideFixed: covered > 0 })).catch(() => null);
        let scrolled = await scrollTo();
        if (!scrolled?.ok) throw new PageSnapError('no-page-script');
        let image = await captureFrame(deps, tab);
        if ((Number(scrolled.scrollY) || 0) > target) {
          scrolled = await scrollTo();
          if (!scrolled?.ok) throw new PageSnapError('no-page-script');
          image = await captureFrame(deps, tab);
        }
        const slice = stitchSlice(covered, Number(scrolled.scrollY) || 0, { height, viewportHeight });
        if (!slice) break;
        if (!stripScale) {
          imageScale = image.width / viewportWidth;
          stripScale = fullPageOutputPlan({ cssWidth: clientWidth, cssHeight: height, pixelRatio: imageScale }).scale;
        }
        strips.push(scaleStrip(deps, image, slice, { clientWidth, imageScale, scale: stripScale }));
        covered = slice.destY + slice.height;
      }
    } finally {
      await Promise.resolve(deps.sendToTab({ type: PAGE_SNAP_MESSAGES.RESTORE })).catch(() => null);
    }
    if (!strips.length) throw new PageSnapError('capture-failed');
    const plan = fullPageOutputPlan({ cssWidth: clientWidth, cssHeight: covered, pixelRatio: stripScale });
    const shots = [];
    let chars = SNAP_FULL_MAX_CHARS;
    for (let index = 0; index < plan.parts.length; index += 1) {
      const part = plan.parts[index];
      const remaining = plan.parts.length - index;
      const maxChars = Math.min(Number(options.maxChars) || MAX_INLINE_SCREENSHOT_CHARS, Math.floor(chars / remaining));
      const encoded = await encodeWithinBudget(async ({ type, quality, scale }) => {
        const k = plan.scale * scale;
        const width = Math.max(1, Math.round(clientWidth * k));
        const partHeight = Math.max(1, Math.round(part.cssHeight * k));
        const surface = deps.createSurface(width, partHeight);
        try {
          for (const strip of strips) {
            const { slice } = strip;
            const top = Math.max(slice.destY, part.cssTop);
            const bottom = Math.min(slice.destY + slice.height, part.cssTop + part.cssHeight);
            if (bottom <= top) continue;
            const y0 = Math.round((top - part.cssTop) * k);
            const y1 = Math.round((bottom - part.cssTop) * k);
            if (y1 <= y0) continue;
            const ratio = strip.height / slice.height;
            surface.draw(strip.surface.source, 0, (top - slice.destY) * ratio, strip.width, (bottom - top) * ratio, 0, y0, width, y1 - y0);
          }
          return surface.encode(type, quality);
        } finally {
          releaseSurface(surface);
        }
      }, { maxChars });
      if (!encoded) throw new PageSnapError('too-large');
      chars -= encoded.dataUrl.length;
      shots.push({ dataUrl: encoded.dataUrl, type: encoded.type });
      const partEnd = part.cssTop + part.cssHeight;
      for (const strip of strips) {
        if (!strip.released && strip.slice.destY + strip.slice.height <= partEnd) {
          releaseSurface(strip.surface);
          strip.released = true;
        }
      }
    }
    return { shots, truncated: truncated || covered < height, scaledDown: plan.scaledDown || stripScale < imageScale, cssHeight: covered };
  } finally {
    strips.forEach((strip) => { if (!strip.released) releaseSurface(strip.surface); });
  }
}

export async function runPageSnap({ area = SNAP_AREAS.VISIBLE, tab, deps, options = {} } = {}) {
  if (!tab?.id) throw new PageSnapError('no-tab');
  try {
    await ensureCurrent(deps, tab);
  } catch {
    throw new PageSnapError('not-visible');
  }
  if (area === SNAP_AREAS.REGION) return snapRegion(deps, tab, options);
  if (area === SNAP_AREAS.FULL) return snapFull(deps, tab, options);
  return snapVisible(deps, tab, options);
}
