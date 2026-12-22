import { BACKGROUND_ART } from './background-art.mjs';

export const BACKDROP_STORAGE_KEY = 'hermesBrowserBackdrop';
export const BACKDROP_OFF_HINT_KEY = 'hermesBrowserBackdropOff';
export const BACKDROP_SOURCES = Object.freeze(['shuffle', 'builtin', 'upload']);
export const DITHER_STYLES = Object.freeze(['bayer', 'halftone', 'scanline', 'grain', 'aurora', 'rain', 'ripple', 'stars']);
export const BACKDROP_UPLOAD_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const BACKDROP_UPLOAD_ACCEPT = BACKDROP_UPLOAD_TYPES.join(',');
export const BACKDROP_UPLOAD_MAX_BYTES = 8 * 1024 * 1024;

export const BACKDROP_DEFAULTS = Object.freeze({
  new: Object.freeze({ enabled: true, image: true, source: 'shuffle', art: '', dither: true, style: 'bayer', motion: true }),
  classic: Object.freeze({ enabled: true, image: true, source: 'shuffle', art: '', dither: false, style: 'bayer', motion: true }),
});

const BOOLEAN_KEYS = ['enabled', 'image', 'dither', 'motion'];

export function normalizeBackdropChoices(saved) {
  const out = {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return out;
  for (const key of BOOLEAN_KEYS) {
    if (typeof saved[key] === 'boolean') out[key] = saved[key];
  }
  if (BACKDROP_SOURCES.includes(saved.source)) out.source = saved.source;
  if (typeof saved.art === 'string' && BACKGROUND_ART.includes(saved.art)) out.art = saved.art;
  if (DITHER_STYLES.includes(saved.style)) out.style = saved.style;
  return out;
}

export function resolveBackdrop(saved, look = 'new', { hasUpload = false } = {}) {
  const defaults = look === 'classic' ? BACKDROP_DEFAULTS.classic : BACKDROP_DEFAULTS.new;
  const settings = { ...defaults, ...normalizeBackdropChoices(saved) };
  if (settings.source === 'builtin' && !BACKGROUND_ART.includes(settings.art)) settings.source = 'shuffle';
  if (settings.source === 'upload' && !hasUpload) settings.source = 'shuffle';
  return settings;
}

export function backdropShowsImage(settings) {
  return Boolean(settings?.enabled !== false && settings?.image);
}

export function backdropShowsDither(settings) {
  return Boolean(settings?.enabled !== false && settings?.dither);
}

export function ditherIsMoving(settings, { reducedMotion = false } = {}) {
  return Boolean(backdropShowsDither(settings) && settings?.motion && !reducedMotion);
}

export function readBackdropOffHint(storage = globalThis.localStorage) {
  try {
    return storage?.getItem?.(BACKDROP_OFF_HINT_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeBackdropOffHint(off, storage = globalThis.localStorage) {
  try {
    if (off) storage?.setItem?.(BACKDROP_OFF_HINT_KEY, 'true');
    else storage?.removeItem?.(BACKDROP_OFF_HINT_KEY);
  } catch {
    return false;
  }
  return true;
}

export function validateBackdropUpload(file, { maxBytes = BACKDROP_UPLOAD_MAX_BYTES } = {}) {
  if (!file || typeof file !== 'object') return { ok: false, reason: 'type' };
  const type = String(file.type || '').toLowerCase();
  if (!BACKDROP_UPLOAD_TYPES.includes(type)) return { ok: false, reason: 'type' };
  const size = Number(file.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, reason: 'type' };
  if (size > maxBytes) return { ok: false, reason: 'size' };
  return { ok: true };
}

export async function readBackdropChoices(storageArea) {
  try {
    const saved = await storageArea?.get?.(BACKDROP_STORAGE_KEY);
    return normalizeBackdropChoices(saved?.[BACKDROP_STORAGE_KEY]);
  } catch {
    return {};
  }
}

export async function saveBackdropChoices(storageArea, patch = {}) {
  const current = await readBackdropChoices(storageArea);
  const next = normalizeBackdropChoices({ ...current, ...patch });
  await storageArea?.set?.({ [BACKDROP_STORAGE_KEY]: next });
  return next;
}

export function createBackdropUploadStore({ backend } = {}) {
  return {
    async save(file) {
      const check = validateBackdropUpload(file);
      if (!check.ok) {
        const error = new Error(check.reason);
        error.reason = check.reason;
        throw error;
      }
      const record = { blob: file, type: String(file.type).toLowerCase(), size: Number(file.size), savedAt: Date.now() };
      try {
        await backend.put(record);
      } catch {
        const error = new Error('save');
        error.reason = 'save';
        throw error;
      }
      return record;
    },
    async load() {
      try {
        const record = await backend.get();
        return record?.blob ? record : null;
      } catch {
        return null;
      }
    },
    async remove() {
      try {
        await backend.delete();
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function indexedDbBackdropBackend({ indexedDB = globalThis.indexedDB, name = 'hermes-backdrop', store = 'images', key = 'upload' } = {}) {
  let opening = null;
  const open = () => {
    if (!indexedDB?.open) return Promise.reject(new Error('unavailable'));
    opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    opening.catch(() => { opening = null; });
    return opening;
  };
  const run = async (mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = work(tx.objectStore(store));
      let result;
      if (request) request.onsuccess = () => { result = request.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    get: () => run('readonly', (objects) => objects.get(key)),
    put: (record) => run('readwrite', (objects) => objects.put(record, key)),
    delete: () => run('readwrite', (objects) => objects.delete(key)),
  };
}
