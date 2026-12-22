import { createPetCache } from './pet-cache.mjs';
import { createPetGallery, createPetThumbs } from './pet-gallery.mjs';
import { PET_PICTURE_H, PET_PICTURE_W, choosePetFace, createPetFaces, createPetFinder, looksTheSame, pictureHash, samePicture } from './pet-identity.mjs';
import { petFrameRect, petSheetLayout } from './pet-sheet.mjs';
import { base64Bytes, createPetSource, petSheetKey } from './pet-source.mjs';
import { createPetStage, decodePetSheet } from './pet-stage.mjs';
import { createPetStore, petAgentKey } from './pet-store.mjs';

const MASCOT_RETRY_MS = 60_000;

export { petAgentKey };

function firstFrame(decoded, version) {
  const layout = petSheetLayout({ width: decoded.width, height: decoded.height, version });
  return layout ? decoded.pixels(petFrameRect(layout, 0, 0)) : null;
}

export function createPets({
  doc = globalThis.document,
  storage,
  locks,
  request = async () => { throw new Error('pets-offline'); },
  fetchFn,
  cache: givenCache,
  decode = (blob) => decodePetSheet(blob, { doc }),
  animate = () => true,
  now = () => Date.now(),
  stage: givenStage,
  onChange = () => undefined,
} = {}) {
  const store = createPetStore({ storage, locks, now, onChange });
  const faces = createPetFaces({ storage, now });
  const descriptor = (pet, { gateway, profile }, revision = '') => ({
    key: petSheetKey({ sheetUrl: pet.sheetUrl, gateway, profile, slug: pet.slug, revision }),
    slug: pet.slug,
    displayName: pet.displayName || pet.slug,
    icon: pet.icon || '',
    sheetUrl: pet.sheetUrl || '',
    version: pet.version || 0,
    generated: pet.generated === true,
    gateway,
    profile,
  });
  const keptSheets = () => new Set(store.entries().map(([key, pet]) => {
    const [gateway, profile] = JSON.parse(key);
    return petSheetKey({ sheetUrl: pet.sheetUrl, gateway, profile, slug: pet.slug });
  }));
  const cache = givenCache || createPetCache({ keep: keptSheets, now });
  const gallery = createPetGallery({ cache, request, fetchFn, now });
  const lookup = createPetGallery({ cache, request, fetchFn, now });
  const thumbs = createPetThumbs({ request, fetchFn });
  const catalog = async (scope) => (await lookup.load(scope)).pets;
  const source = createPetSource({
    cache,
    request,
    fetchFn,
    now,
    findUrl: async (pet) => (await catalog(pet)).find((entry) => entry.slug === pet.slug && !entry.generated)?.sheetUrl || '',
  });
  const stage = givenStage || createPetStage({ doc, loadSheet: (pet) => source.sheet(pet), decode, animate });
  const mascots = new Map();
  const searches = new Map();

  async function samePet(pet, picture, agent) {
    const blob = await source.sheet(descriptor(pet, agent));
    if (!blob) return false;
    const sheet = await decode(blob);
    const other = await decode(new Blob([base64Bytes(picture.slice(picture.indexOf(',') + 1))], { type: 'image/png' }));
    try {
      const frame = firstFrame(sheet, pet.version);
      return Boolean(frame) && looksTheSame(frame, other.pixels({ x: 0, y: 0, w: other.width, h: other.height }));
    } finally {
      sheet.close();
      other.close();
    }
  }

  function search(agent, picture, hints) {
    const hash = pictureHash(picture);
    const key = petAgentKey(agent.gateway, agent.profile);
    if (searches.has(hash)) return;
    const find = createPetFinder({ request, catalog, compare: (pet) => samePet(pet, picture, agent) });
    searches.set(hash, find({ ...agent, picture, hints }).then(async ({ pet, certain }) => {
      if (certain) await faces.set(hash, pet);
      if (pet) onChange(key);
    }).catch(() => undefined));
  }

  function askMascot(agent, key) {
    const known = mascots.get(key);
    if (known && (known.done || known.job || now() - known.at < MASCOT_RETRY_MS)) return;
    const entry = { pet: null, done: false, at: now(), job: null };
    entry.job = (async () => {
      const scope = { profile: agent.profile };
      const info = await request(agent.gateway, 'pet.info.meta', scope);
      if (info?.enabled && info.slug) {
        const thumb = await request(agent.gateway, 'pet.thumb', { slug: info.slug, ...scope }).catch(() => null);
        entry.pet = { slug: info.slug, displayName: info.displayName || info.slug, icon: thumb?.dataUri || '', revision: String(info.spritesheetRevision || '') };
      }
      entry.done = true;
    })().catch(() => undefined).finally(() => {
      entry.job = null;
      if (entry.pet && mascots.get(key) === entry) onChange(key);
    });
    mascots.set(key, entry);
  }

  function resolve({ gateway = '', profile = '', picture = '', hasPicture = false, chosenShape = false, petSlug = '', listed = true } = {}) {
    const key = petAgentKey(gateway, profile);
    if (!key) return picture ? { kind: 'picture', picture } : { kind: 'face' };
    const agent = { gateway, profile };
    const saved = store.get(key);
    const mascot = mascots.get(key)?.pet || null;
    const face = choosePetFace({ hasPicture, picture, chosenShape, saved, known: picture ? faces.get(pictureHash(picture)) : null, mascot });
    if (face.search) search(agent, picture, [petSlug ? { slug: petSlug, displayName: petSlug } : null, saved, mascot].filter(Boolean));
    if (saved && !saved.confirmed && picture && samePicture(saved.icon, picture)) void store.patch(key, { confirmed: true, local: false, over: '' });
    if (listed && !hasPicture && !picture && !chosenShape && !(saved && !saved.confirmed)) askMascot(agent, key);
    return face.kind === 'pet' ? { kind: 'pet', from: face.from, pet: descriptor(face.pet, agent, face.pet.revision) } : face;
  }

  async function pictureOf(pet, agent) {
    const ready = await thumbs.icon(pet, agent);
    if (ready) return { picture: ready, shared: true };
    const blob = await source.sheet(descriptor(pet, agent));
    if (!blob) return { picture: '', shared: false };
    const sheet = await decode(blob);
    try {
      const frame = firstFrame(sheet, pet.version);
      if (!frame) return { picture: '', shared: false };
      const cut = doc.createElement('canvas');
      cut.width = frame.width;
      cut.height = frame.height;
      cut.getContext('2d').putImageData(frame, 0, 0);
      const canvas = doc.createElement('canvas');
      canvas.width = PET_PICTURE_W;
      canvas.height = PET_PICTURE_H;
      const context = canvas.getContext('2d');
      context.imageSmoothingEnabled = false;
      context.drawImage(cut, 0, 0, PET_PICTURE_W, PET_PICTURE_H);
      return { picture: canvas.toDataURL('image/png'), shared: false };
    } finally {
      sheet.close();
    }
  }

  return {
    load: async ({ gateways = [] } = {}) => {
      await Promise.all([store.load({ gateways }), faces.load()]);
    },
    resolve,
    descriptor,
    gallery,
    thumbs,
    stage,
    pictureOf,
    savedFor: (gateway, profile) => store.get(petAgentKey(gateway, profile)),
    adopt: store.adopt,
    keep: (gateway, profile, pet, { local = false, over = '' } = {}) => store.save(petAgentKey(gateway, profile), { ...pet, local, over: local ? pictureHash(over) : '', confirmed: !local }),
    forget: (gateway, profile) => store.remove(petAgentKey(gateway, profile)),
    rename: (gateway, profile, next) => store.move(petAgentKey(gateway, profile), petAgentKey(gateway, next)),
    refresh() {
      mascots.clear();
      searches.clear();
      source.retry();
      thumbs.retry();
      stage.retry();
    },
  };
}
