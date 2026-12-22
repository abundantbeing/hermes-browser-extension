import { PETDEX_ASSETS, fetchPetdex, fetchPetdexPicture, isPetdexUrl, petThumbUrl } from './pet-source.mjs';

export const PETDEX_MANIFESTS = Object.freeze(['https://petdex.dev/api/manifest/v2', 'https://petdex.dev/api/manifest']);
export const PET_PAGE = 48;
const LIST_KEY = 'gallery';
const LIST_FRESH_MS = 6 * 60 * 60 * 1000;
const THUMB_MS = 12_000;
const THUMB_KEEP = 400;
const DIRECT_MISSES = 3;
const names = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function galleryPet({ slug, displayName, sheetUrl = '', version = 0, installed = false, generated = false, curated = false }) {
  const id = String(slug || '').trim();
  if (!id) return null;
  const url = isPetdexUrl(sheetUrl) ? String(sheetUrl) : '';
  return { slug: id, displayName: String(displayName || id), sheetUrl: url, version: Number(version) || 0, installed, generated, curated: curated || url.includes('/curated/') };
}

export function petsFromGateway(payload) {
  return (Array.isArray(payload?.pets) ? payload.pets : []).map((pet) => galleryPet({
    slug: pet?.slug,
    displayName: pet?.displayName,
    sheetUrl: pet?.spritesheetUrl,
    installed: pet?.installed === true,
    generated: pet?.generated === true,
    curated: pet?.curated === true,
  })).filter(Boolean);
}

export function petsFromManifest(payload) {
  const rows = Array.isArray(payload) ? payload : payload?.pets;
  if (!Array.isArray(rows)) return [];
  const fields = Array.isArray(payload?.fields) ? payload.fields : null;
  const base = `${String(payload?.assetBase || PETDEX_ASSETS).replace(/\/+$/, '')}/`;
  return rows.map((row) => {
    const pet = Array.isArray(row) && fields ? Object.fromEntries(fields.map((field, index) => [field, row[index]])) : row;
    const sheet = String(pet?.spritesheetUrl || pet?.spritesheet || '');
    return galleryPet({
      slug: pet?.slug,
      displayName: pet?.displayName,
      sheetUrl: !sheet || /^https:/i.test(sheet) ? sheet : base + sheet.replace(/^\/+/, ''),
      version: pet?.spriteVersionNumber,
    });
  }).filter((pet) => pet?.sheetUrl);
}

export function mergePets(installed, catalog) {
  const pets = new Map(catalog.map((pet) => [pet.slug, { ...pet, installed: false }]));
  for (const pet of installed) {
    const known = pets.get(pet.slug);
    pets.set(pet.slug, known && !pet.generated
      ? { ...known, installed: true, curated: known.curated || pet.curated }
      : { ...pet, installed: true });
  }
  const rank = (pet) => (pet.installed ? 0 : pet.curated ? 1 : 2);
  return [...pets.values()].sort((left, right) => rank(left) - rank(right) || names.compare(left.displayName, right.displayName));
}

const plain = (value) => String(value || '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();

export function searchPets(pets, query = '', selected = '') {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) {
    const chosen = selected ? pets.find((pet) => pet.slug === selected) : null;
    return chosen ? [chosen, ...pets.filter((pet) => pet !== chosen)] : pets;
  }
  const first = words[0];
  const found = [];
  for (const pet of pets) {
    const name = plain(pet.displayName);
    const text = `${name} ${plain(pet.slug)}`;
    if (!words.every((word) => text.includes(word))) continue;
    found.push({ pet, rank: name.startsWith(first) ? 0 : text.split(/[\s_-]+/).some((part) => part.startsWith(first)) ? 1 : 2 });
  }
  return found.sort((left, right) => left.rank - right.rank).map((entry) => entry.pet);
}

export async function readPetdexManifest(options) {
  for (const url of PETDEX_MANIFESTS) {
    try {
      const pets = petsFromManifest(JSON.parse(new TextDecoder().decode(await fetchPetdex(url, { ...options, accept: 'application/json' }))));
      if (pets.length) return pets;
    } catch {
      continue;
    }
  }
  return [];
}

export function createPetGallery({ cache, request, fetchFn, now = () => Date.now() } = {}) {
  let run = 0;

  async function load({ gateway = '', profile = '', force = false, onUpdate = () => undefined } = {}) {
    const mine = (run += 1);
    const ask = (params) => request(gateway, 'pet.gallery', { ...params, ...(profile ? { profile } : {}) })
      .catch((error) => (profile ? request(gateway, 'pet.gallery', params) : Promise.reject(error)))
      .then(petsFromGateway);
    const saved = await cache.list(LIST_KEY);
    let catalog = Array.isArray(saved?.value) ? saved.value : [];
    let installed = [];
    const report = (state) => {
      const result = { state, pets: mergePets(installed, catalog), savedAt: saved?.at || 0 };
      if (mine === run) onUpdate(result);
      return result;
    };
    if (catalog.length) report('loading');
    const local = await ask({ localOnly: true }).catch(() => null);
    installed = (local || []).filter((pet) => pet.installed);
    if (catalog.length && !force && now() - saved.at < LIST_FRESH_MS) return report('ready');
    if (installed.length || catalog.length) report('loading');
    const full = local ? await ask({}).catch(() => []) : [];
    let fresh = full.filter((pet) => pet.sheetUrl);
    if (full.length) installed = full.filter((pet) => pet.installed);
    if (!fresh.length) fresh = await readPetdexManifest({ fetchFn });
    if (!fresh.length) return report(catalog.length ? 'saved' : 'failed');
    catalog = fresh.map((pet) => ({ ...pet, installed: false }));
    void cache.keepList(LIST_KEY, catalog);
    return report('ready');
  }

  return { load, stop: () => { run += 1; } };
}

function within(promise, ms) {
  let timer = 0;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(''), ms); })]).finally(() => clearTimeout(timer));
}

export function createPetThumbs({ request, fetchFn, limit = 6, timeoutMs = THUMB_MS, keep = THUMB_KEEP, toUrl = (blob) => URL.createObjectURL(blob), dropUrl = (url) => URL.revokeObjectURL(url) } = {}) {
  const pictures = new Map();
  const jobs = new Map();
  const queue = [];
  let active = 0;
  let directMisses = 0;

  async function fromGateway(pet, { gateway, profile }) {
    const result = await within(request(gateway, 'pet.thumb', { slug: pet.slug, url: pet.installed ? '' : pet.sheetUrl || '', ...(profile ? { profile } : {}) }).catch(() => null), timeoutMs);
    return result?.ok && String(result.dataUri || '').startsWith('data:image/') ? result.dataUri : '';
  }

  async function fromPetdex(pet) {
    const url = pet.sheetUrl ? petThumbUrl(pet.slug) : '';
    if (!url || directMisses >= DIRECT_MISSES) return '';
    try {
      const blob = await fetchPetdexPicture(url, { fetchFn });
      directMisses = 0;
      return toUrl(blob);
    } catch {
      directMisses += 1;
      return '';
    }
  }

  async function read(pet, scope) {
    if (pet.installed) return (await fromGateway(pet, scope)) || fromPetdex(pet);
    return (await fromPetdex(pet)) || fromGateway(pet, scope);
  }

  function next() {
    while (active < limit && queue.length) {
      active += 1;
      queue.pop()().finally(() => {
        active -= 1;
        next();
      });
    }
  }

  function remember(key, url) {
    pictures.set(key, url);
    for (const [old, picture] of pictures) {
      if (pictures.size <= keep) return;
      pictures.delete(old);
      if (picture.startsWith('blob:')) dropUrl(picture);
    }
  }

  function get(pet, scope = {}) {
    const key = JSON.stringify([pet.installed ? [scope.gateway, scope.profile] : '', pet.slug]);
    if (pictures.has(key)) return Promise.resolve(pictures.get(key));
    if (jobs.has(key)) return jobs.get(key);
    const job = new Promise((resolve) => {
      queue.push(async () => {
        const url = await read(pet, scope).catch(() => '');
        if (url) remember(key, url);
        jobs.delete(key);
        resolve(url);
      });
    });
    jobs.set(key, job);
    next();
    return job;
  }

  return {
    get,
    icon: (pet, scope = {}) => fromGateway(pet, scope),
    retry: () => { directMisses = 0; },
    clear() {
      for (const url of pictures.values()) if (url.startsWith('blob:')) dropUrl(url);
      pictures.clear();
    },
  };
}
