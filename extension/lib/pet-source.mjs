import { readPetSheetFromZip } from './pet-zip.mjs';

export const PETDEX_ASSETS = 'https://assets.petdex.dev';
export const PET_SHEET_MAX_BYTES = 24 * 1024 * 1024;
const ANSWER_MS = 8_000;
const BODY_MS = 60_000;
const RETRY_MS = 60_000;

export function isPetdexUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && (url.hostname === 'petdex.dev' || url.hostname.endsWith('.petdex.dev'));
  } catch {
    return false;
  }
}

export function petThumbUrl(slug) {
  return /^[a-z0-9][a-z0-9._-]*$/i.test(String(slug || '')) ? `${PETDEX_ASSETS}/pets/${slug}/thumb.webp` : '';
}

export function pictureType(bytes) {
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length > 12 && text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length > 8 && bytes[0] === 0x89 && text(1, 4) === 'PNG') return 'image/png';
  return '';
}

export function base64Bytes(value) {
  const raw = atob(String(value || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export async function fetchPetdex(url, { fetchFn = globalThis.fetch?.bind(globalThis), accept = 'image/*', answerMs = ANSWER_MS, bodyMs = BODY_MS } = {}) {
  if (!isPetdexUrl(url)) throw new Error('petdex-address');
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), answerMs);
  try {
    const response = await fetchFn(url, { headers: { Accept: accept }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal });
    clearTimeout(timer);
    if (!response.ok) throw new Error(`petdex-${response.status}`);
    if (response.url && !isPetdexUrl(response.url)) throw new Error('petdex-address');
    if (Number(response.headers?.get?.('content-length')) > PET_SHEET_MAX_BYTES) throw new Error('petdex-size');
    timer = setTimeout(() => stop.abort(), bodyMs);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > PET_SHEET_MAX_BYTES) throw new Error('petdex-size');
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPetdexPicture(url, options) {
  const bytes = await fetchPetdex(url, options);
  const type = pictureType(bytes);
  if (!type) throw new Error('petdex-picture');
  return new Blob([bytes], { type });
}

export function petSheetKey({ sheetUrl = '', gateway = '', profile = '', slug = '', revision = '' } = {}) {
  return isPetdexUrl(sheetUrl) ? `petdex:${sheetUrl}` : `gateway:${JSON.stringify([gateway, profile, slug, revision])}`;
}

export function createPetSource({ cache, request, fetchFn, findUrl = async () => '', now = () => Date.now() } = {}) {
  const misses = new Map();
  const jobs = new Map();

  async function exported(pet, profile) {
    const result = await request(pet.gateway, 'pet.export', { slug: pet.slug, ...(profile ? { profile } : {}) });
    return result?.zipBase64 ? readPetSheetFromZip(base64Bytes(result.zipBase64)) : null;
  }

  async function active(pet) {
    const result = await request(pet.gateway, 'pet.info', { ...(pet.profile ? { profile: pet.profile } : {}) });
    if (result?.slug !== pet.slug || !result.spritesheetBase64) return null;
    const bytes = base64Bytes(result.spritesheetBase64);
    const type = pictureType(bytes);
    return type ? new Blob([bytes], { type }) : null;
  }

  async function read(pet) {
    const ways = [];
    if (isPetdexUrl(pet.sheetUrl)) ways.push(() => fetchPetdexPicture(pet.sheetUrl, { fetchFn }));
    if (pet.slug && pet.gateway) {
      ways.push(() => exported(pet, pet.profile));
      if (pet.profile) ways.push(() => exported(pet, ''));
      ways.push(() => active(pet));
    }
    if (pet.slug && !pet.sheetUrl && !pet.generated) {
      ways.push(async () => {
        const url = await findUrl(pet);
        return url ? fetchPetdexPicture(url, { fetchFn }) : null;
      });
    }
    for (const way of ways) {
      const blob = await way().catch(() => null);
      if (blob?.size) return blob;
    }
    return null;
  }

  async function sheet(pet) {
    const saved = await cache.sheet(pet.key);
    if (saved) return saved;
    if (now() - (misses.get(pet.key) ?? -Infinity) < RETRY_MS) return null;
    const blob = await read(pet);
    if (!blob) {
      misses.set(pet.key, now());
      return null;
    }
    misses.delete(pet.key);
    await cache.keepSheet(pet.key, blob);
    return blob;
  }

  return {
    sheet(pet) {
      const running = jobs.get(pet.key);
      if (running) return running;
      const job = sheet(pet).finally(() => jobs.delete(pet.key));
      jobs.set(pet.key, job);
      return job;
    },
    retry: () => misses.clear(),
  };
}
