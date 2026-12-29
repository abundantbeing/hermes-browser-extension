const MIB = 1024 * 1024;

export const ATTACHMENT_ROUTES = Object.freeze({
  SOCKET: 'socket',
  LEGACY_SOCKET: 'legacy-socket',
  API: 'api',
  HOSTED_GROUP: 'hosted-group',
  MEMBER_GROUP: 'member-group',
});

export const ATTACHMENT_HOLD_REASONS = Object.freeze({
  COUNT: 'count',
  SIZE: 'size',
  TOTAL: 'total',
  TYPE: 'type',
  ROUTE: 'route',
  LIST: 'list',
  MISSING: 'missing',
  REFUSED: 'refused',
});

const OWNER_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const LEGACY_IMAGE_TYPES = Object.freeze([...OWNER_IMAGE_TYPES, 'image/bmp']);

const SOCKET_LIMITS = Object.freeze({
  maxImages: 10,
  maxItems: Infinity,
  imageBytes: 25 * MIB,
  fileBytes: 256 * MIB,
  totalBytes: Infinity,
  totalImageBytes: 128 * MIB,
  requestBytes: Infinity,
  imageTypes: OWNER_IMAGE_TYPES,
  files: true,
  notes: true,
  listChars: 40_000,
});

export const HERMES_ATTACHMENT_LIMITS = Object.freeze({
  [ATTACHMENT_ROUTES.SOCKET]: SOCKET_LIMITS,
  [ATTACHMENT_ROUTES.LEGACY_SOCKET]: Object.freeze({
    ...SOCKET_LIMITS,
    maxImages: Infinity,
    totalImageBytes: Infinity,
    imageTypes: LEGACY_IMAGE_TYPES,
  }),
  [ATTACHMENT_ROUTES.API]: Object.freeze({
    ...SOCKET_LIMITS,
    requestBytes: 10_000_000,
    files: false,
    listChars: 16_000,
  }),
  [ATTACHMENT_ROUTES.HOSTED_GROUP]: Object.freeze({
    ...SOCKET_LIMITS,
    maxImages: Infinity,
    maxItems: 8,
    imageBytes: 15_000_000,
    fileBytes: 15_000_000,
    totalBytes: 25_000_000,
    notes: false,
    listChars: Infinity,
  }),
  [ATTACHMENT_ROUTES.MEMBER_GROUP]: Object.freeze({
    ...SOCKET_LIMITS,
    maxImages: Infinity,
    totalImageBytes: Infinity,
    imageTypes: LEGACY_IMAGE_TYPES,
    files: false,
    notes: false,
  }),
});

export const API_REQUEST_TEXT_RESERVE_BYTES = 262_144;
export const HERMES_IMAGE_MAX_BYTES = SOCKET_LIMITS.imageBytes;
export const HERMES_FILE_MAX_BYTES = SOCKET_LIMITS.fileBytes;
export const HERMES_IMAGE_TYPES = OWNER_IMAGE_TYPES;

const IMAGE_ENDINGS = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
});

const LISTING_FIELD_CHARS = Object.freeze({ label: 320, detail: 700, path: 700, overhead: 120 });

function text(value) {
  return typeof value === 'string' ? value : '';
}

function leadingBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0 || !/;base64$/i.test(dataUrl.slice(0, comma))) return null;
  try {
    return globalThis.atob(dataUrl.slice(comma + 1, comma + 25));
  } catch {
    return null;
  }
}

export function imageTypeFromBytes(dataUrl = '') {
  const head = leadingBytes(text(dataUrl));
  if (!head) return '';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  if (head.startsWith('BM')) return 'image/bmp';
  return '';
}

export function imageUploadName(name = '', dataUrl = '') {
  const known = /\.(png|jpe?g|jfif|gif|webp|bmp|avif|heic|heif|tiff?|svg|ico)$/i;
  const ending = IMAGE_ENDINGS[imageTypeFromBytes(dataUrl)];
  const base = text(name).split(/[\\/]/).pop().trim().slice(0, 180);
  if (!base) return `image${ending || '.png'}`;
  if (!ending) return known.test(base) ? base : `${base}.png`;
  const lower = base.toLowerCase();
  if (lower.endsWith(ending) || (ending === '.jpg' && lower.endsWith('.jpeg'))) return base;
  return `${base.replace(known, '')}${ending}`;
}

export function imageBytes(item = {}) {
  const dataUrl = text(item.dataUrl);
  if (!dataUrl) return Number(item.size || item.savedSize || 0) || 0;
  const start = dataUrl.indexOf(',') + 1;
  const padding = dataUrl.endsWith('==') ? 2 : (dataUrl.endsWith('=') ? 1 : 0);
  return Math.max(0, Math.floor(((dataUrl.length - start) * 3) / 4) - padding);
}

export function attachmentKindForFile(file = {}) {
  const type = text(file.type).toLowerCase();
  return OWNER_IMAGE_TYPES.includes(type) && Number(file.size || 0) <= HERMES_IMAGE_MAX_BYTES ? 'image' : 'file';
}

export function attachmentListingChars(item = {}) {
  const label = Math.min(LISTING_FIELD_CHARS.label, text(item.label || item.name).length);
  const detail = Math.min(LISTING_FIELD_CHARS.detail, text(item.detail).length);
  const path = text(item.localPath) ? Math.min(LISTING_FIELD_CHARS.path, item.localPath.length) : label + 80;
  return LISTING_FIELD_CHARS.overhead + label + detail + path;
}

function limitsFor(route, overrides) {
  return { ...(HERMES_ATTACHMENT_LIMITS[route] || SOCKET_LIMITS), ...(overrides || {}) };
}

export function planAttachments(items = [], { route = ATTACHMENT_ROUTES.SOCKET, limits: overrides } = {}) {
  const limits = limitsFor(route, overrides);
  const inlineBudget = limits.requestBytes === Infinity ? Infinity : limits.requestBytes - API_REQUEST_TEXT_RESERVE_BYTES;
  const used = { images: 0, items: 0, bytes: 0, imageBytes: 0, inline: 0, list: 0 };
  const rows = (Array.isArray(items) ? items : []).filter(Boolean).map((item) => {
    const id = item.id;
    const hold = (reason, values = {}) => ({ id, goes: false, reason, values });
    if (text(item.refusal)) return hold(ATTACHMENT_HOLD_REASONS.REFUSED, { reason: item.refusal });
    const isImage = item.kind === 'image';
    const isFile = item.kind === 'file';
    if (!isImage && !isFile && !limits.notes) return hold(ATTACHMENT_HOLD_REASONS.ROUTE, { kind: 'note' });
    if (isFile && !limits.files) return hold(ATTACHMENT_HOLD_REASONS.ROUTE, { kind: 'file', route });
    const bytes = isImage ? imageBytes(item) : Number(item.size || 0) || 0;
    if (isImage) {
      if (!text(item.dataUrl) && !text(item.localPath)) return hold(ATTACHMENT_HOLD_REASONS.MISSING);
      if (text(item.dataUrl) && !limits.imageTypes.includes(imageTypeFromBytes(item.dataUrl))) return hold(ATTACHMENT_HOLD_REASONS.TYPE);
      if (bytes > limits.imageBytes) return hold(ATTACHMENT_HOLD_REASONS.SIZE, { max: limits.imageBytes, bytes, kind: 'image' });
    }
    if (isFile && bytes > limits.fileBytes) return hold(ATTACHMENT_HOLD_REASONS.SIZE, { max: limits.fileBytes, bytes, kind: 'file' });
    const weighs = isImage || isFile;
    if (weighs && used.items >= limits.maxItems) return hold(ATTACHMENT_HOLD_REASONS.COUNT, { max: limits.maxItems, kind: 'item' });
    if (isImage && used.images >= limits.maxImages) return hold(ATTACHMENT_HOLD_REASONS.COUNT, { max: limits.maxImages, kind: 'image' });
    if (weighs && used.bytes + bytes > limits.totalBytes) return hold(ATTACHMENT_HOLD_REASONS.TOTAL, { max: limits.totalBytes });
    if (isImage && used.imageBytes + bytes > limits.totalImageBytes) return hold(ATTACHMENT_HOLD_REASONS.TOTAL, { max: limits.totalImageBytes });
    const inlineChars = isImage ? text(item.dataUrl).length : 0;
    if (used.inline + inlineChars > inlineBudget) return hold(ATTACHMENT_HOLD_REASONS.TOTAL, { max: limits.requestBytes });
    const listing = attachmentListingChars(item);
    if (used.list + listing > limits.listChars) return hold(ATTACHMENT_HOLD_REASONS.LIST);
    used.list += listing;
    if (weighs) {
      used.items += 1;
      used.bytes += bytes;
    }
    if (isImage) {
      used.images += 1;
      used.imageBytes += bytes;
    }
    used.inline += inlineChars;
    return { id, goes: true, reason: '', values: {} };
  });
  const going = rows.filter((row) => row.goes).length;
  return { route, rows, going, held: rows.length - going, limits };
}

export function inlineImages(items = []) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item?.kind === 'image' && text(item.dataUrl));
  const plan = planAttachments(list, { route: ATTACHMENT_ROUTES.API });
  return list.filter((_, index) => plan.rows[index].goes);
}
