import { resampleArea } from './pet-pixels.mjs';

export const PET_PICTURE_W = 96;
export const PET_PICTURE_H = 104;
export const PET_FACES_KEY = 'hermesPetFaces';
const FACES_KEEP = 60;
const UNKNOWN_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const SWEEP_AT_ONCE = 4;
const SAME_PICTURE = 0.08;

const pictureBody = (value) => {
  const text = String(value || '');
  return text.startsWith('data:image/') ? text.slice(text.indexOf(',') + 1) : '';
};

export function samePicture(left, right) {
  const body = pictureBody(left);
  return Boolean(body) && body === pictureBody(right);
}

export function pictureHash(value) {
  const body = pictureBody(value);
  if (!body) return '';
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < body.length; index += 1) {
    const code = body.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return `${(low >>> 0).toString(36)}${(high >>> 0).toString(36)}-${body.length.toString(36)}`;
}

export function pngSize(value) {
  const body = pictureBody(value);
  if (!/^data:image\/png[;,]/i.test(String(value || '')) || body.length < 32) return null;
  try {
    const raw = atob(body.slice(0, 32));
    if (raw.slice(1, 4) !== 'PNG' || raw.slice(12, 16) !== 'IHDR') return null;
    const read = (at) => ((raw.charCodeAt(at) << 24) | (raw.charCodeAt(at + 1) << 16) | (raw.charCodeAt(at + 2) << 8) | raw.charCodeAt(at + 3)) >>> 0;
    return { width: read(16), height: read(20) };
  } catch {
    return null;
  }
}

export function isPetPicture(value) {
  const size = pngSize(value);
  return size?.width === PET_PICTURE_W && size.height === PET_PICTURE_H;
}

export function pictureDistance(left, right) {
  const width = 24;
  const height = 26;
  const one = resampleArea(left, width, height).data;
  const two = resampleArea(right, width, height).data;
  let sum = 0;
  let filled = 0;
  for (let at = 0; at < one.length; at += 4) {
    const alphaOne = one[at + 3] / 255;
    const alphaTwo = two[at + 3] / 255;
    if (!alphaOne && !alphaTwo) continue;
    filled += 1;
    for (let channel = 0; channel < 3; channel += 1) sum += Math.abs(one[at + channel] * alphaOne - two[at + channel] * alphaTwo);
    sum += Math.abs(one[at + 3] - two[at + 3]);
  }
  return filled ? sum / (filled * 4 * 255) : 0;
}

export const looksTheSame = (left, right) => pictureDistance(left, right) <= SAME_PICTURE;

export function choosePetFace({ hasPicture = false, picture = '', chosenShape = false, saved = null, known = null, mascot = null } = {}) {
  if (picture) {
    if (saved && samePicture(saved.icon, picture)) return { kind: 'pet', pet: saved, from: 'saved' };
    if (saved?.local && saved.over === pictureHash(picture)) return { kind: 'pet', pet: saved, from: 'local' };
    if (known?.slug) return { kind: 'pet', pet: { ...known, icon: picture }, from: 'server' };
    return { kind: 'picture', picture, search: known === null };
  }
  if (hasPicture) return saved ? { kind: 'pet', pet: saved, from: 'saved' } : { kind: 'waiting' };
  if (saved?.local && !saved.over) return { kind: 'pet', pet: saved, from: 'local' };
  if (chosenShape) return { kind: 'face' };
  if (saved && !saved.confirmed) return { kind: 'pet', pet: saved, from: 'saved' };
  if (mascot?.slug) return { kind: 'pet', pet: mascot, from: 'mascot' };
  return { kind: 'face' };
}

export function createPetFaces({ storage, now = () => Date.now() } = {}) {
  let faces = new Map();
  const fresh = (entry) => entry.slug || now() - entry.at < UNKNOWN_FOR_MS;
  return {
    async load() {
      const stored = (await storage?.get?.(PET_FACES_KEY))?.[PET_FACES_KEY];
      faces = new Map((Array.isArray(stored) ? stored : []).filter((entry) => Array.isArray(entry) && entry[0] && entry[1] && fresh(entry[1])));
    },
    get(hash) {
      const entry = faces.get(hash);
      return entry && fresh(entry) ? entry : null;
    },
    async set(hash, pet) {
      if (!hash) return;
      faces.delete(hash);
      faces.set(hash, pet?.slug ? { slug: pet.slug, displayName: pet.displayName || pet.slug, sheetUrl: pet.sheetUrl || '', version: pet.version || 0, at: now() } : { slug: '', at: now() });
      while (faces.size > FACES_KEEP) faces.delete(faces.keys().next().value);
      await storage?.set?.({ [PET_FACES_KEY]: [...faces] });
    },
  };
}

export function createPetFinder({ request, catalog = async () => [], compare = async () => false } = {}) {
  async function matches(slug, { gateway, profile, picture }) {
    for (const scope of profile ? [{}, { profile }] : [{}]) {
      const result = await request(gateway, 'pet.thumb', { slug, ...scope });
      if (result?.ok && samePicture(result.dataUri, picture)) return true;
    }
    return false;
  }

  return async function find({ gateway = '', profile = '', picture = '', hints = [] } = {}) {
    const seen = new Set();
    let answered = false;
    const pets = new Map();
    const described = (slug) => pets.get(slug) || { slug, displayName: slug, sheetUrl: '' };
    for (const hint of hints) if (hint?.slug && !pets.has(hint.slug)) pets.set(hint.slug, hint);
    for (const pet of await catalog({ gateway, profile })) pets.set(pet.slug, { ...pets.get(pet.slug), ...pet });
    for (const hint of hints) {
      if (!hint?.slug || seen.has(hint.slug)) continue;
      seen.add(hint.slug);
      const same = await matches(hint.slug, { gateway, profile, picture }).then((value) => {
        answered = true;
        return value;
      }).catch(() => false);
      if (same || await compare(described(hint.slug), picture).catch(() => false)) return { pet: described(hint.slug), certain: true };
    }
    if (!isPetPicture(picture)) return { pet: null, certain: true };
    const rest = [...pets.values()].filter((pet) => !seen.has(pet.slug));
    let found = null;
    let failed = false;
    const worker = async () => {
      while (!found && !failed && rest.length) {
        const pet = rest.shift();
        try {
          if (await matches(pet.slug, { gateway, profile, picture })) found = pet;
          answered = true;
        } catch {
          failed = true;
        }
      }
    };
    await Promise.all(Array.from({ length: SWEEP_AT_ONCE }, worker));
    return { pet: found, certain: Boolean(found) || (answered && !failed) };
  };
}
