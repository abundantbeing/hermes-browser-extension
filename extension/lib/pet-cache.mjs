const DB_NAME = 'hermes-pets';
const DB_VERSION = 1;
export const PET_CACHE_SHEETS = 24;
export const PET_CACHE_BYTES = 64 * 1024 * 1024;

export function createMemoryPetBackend() {
  const stores = { sheets: new Map(), lists: new Map() };
  return {
    get: async (store, key) => stores[store].get(key),
    put: async (store, value) => { stores[store].set(value.key, value); },
    remove: async (store, key) => { stores[store].delete(key); },
    all: async (store) => [...stores[store].values()],
  };
}

function settled(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function openPetBackend(factory = globalThis.indexedDB) {
  if (!factory) return createMemoryPetBackend();
  try {
    const opening = factory.open(DB_NAME, DB_VERSION);
    opening.onupgradeneeded = () => {
      for (const store of ['sheets', 'lists']) opening.result.createObjectStore(store, { keyPath: 'key' });
    };
    const db = await settled(opening);
    db.onversionchange = () => db.close();
    const run = (store, mode, action) => settled(action(db.transaction(store, mode).objectStore(store)));
    return {
      get: (store, key) => run(store, 'readonly', (target) => target.get(key)),
      put: (store, value) => run(store, 'readwrite', (target) => target.put(value)),
      remove: (store, key) => run(store, 'readwrite', (target) => target.delete(key)),
      all: (store) => run(store, 'readonly', (target) => target.getAll()),
    };
  } catch {
    return createMemoryPetBackend();
  }
}

export function createPetCache({ open = openPetBackend, keep = () => new Set(), now = () => Date.now(), maxSheets = PET_CACHE_SHEETS, maxBytes = PET_CACHE_BYTES } = {}) {
  let backend = null;
  const ready = () => (backend ||= Promise.resolve().then(open).catch(createMemoryPetBackend));

  async function attempt(task, fallback) {
    try {
      return await task(await ready());
    } catch {
      return fallback;
    }
  }

  async function trim(target) {
    const sheets = (await target.all('sheets')).sort((left, right) => left.at - right.at);
    const kept = keep();
    let count = sheets.length;
    let bytes = sheets.reduce((sum, sheet) => sum + sheet.size, 0);
    for (const sheet of sheets) {
      if (count <= maxSheets && bytes <= maxBytes) return;
      if (kept.has(sheet.key)) continue;
      await target.remove('sheets', sheet.key);
      count -= 1;
      bytes -= sheet.size;
    }
  }

  return {
    sheet: (key) => attempt(async (target) => {
      const found = await target.get('sheets', key);
      if (!found?.blob) return null;
      void target.put('sheets', { ...found, at: now() }).catch(() => undefined);
      return found.blob;
    }, null),
    keepSheet: (key, blob) => attempt(async (target) => {
      await target.put('sheets', { key, blob, size: blob.size, at: now() });
      await trim(target);
    }),
    dropSheet: (key) => attempt((target) => target.remove('sheets', key)),
    list: (key) => attempt(async (target) => (await target.get('lists', key)) || null, null),
    keepList: (key, value) => attempt((target) => target.put('lists', { key, value, at: now() })),
  };
}
