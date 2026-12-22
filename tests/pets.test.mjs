import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryPetBackend, createPetCache } from '../extension/lib/pet-cache.mjs';
import { createPetGallery, createPetThumbs, mergePets, petsFromGateway, petsFromManifest, searchPets } from '../extension/lib/pet-gallery.mjs';
import { choosePetFace, createPetFaces, createPetFinder, isPetPicture, looksTheSame, pictureDistance, pictureHash, pngSize } from '../extension/lib/pet-identity.mjs';
import { createPetSource, fetchPetdex, isPetdexUrl, petSheetKey, petThumbUrl } from '../extension/lib/pet-source.mjs';
import { PET_LEGACY_KEY, PET_STORE_KEY, createPetStore, petAgentKey } from '../extension/lib/pet-store.mjs';
import { createPets } from '../extension/lib/pets.mjs';
import { encodePng, encodeZip, testPetFiles, testSheet } from './lib/test-pets.mjs';

const HOME = 'http://127.0.0.1:8642';
const WORK = 'https://work.example.com';
const png = (width, height, shade = 0) => `data:image/png;base64,${encodePng({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(shade) }).toString('base64')}`;
const SPROUT = png(96, 104, 90);
const EMBER = png(96, 104, 160);
const PHOTO = png(120, 120, 200);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function memoryStorage(seed = {}) {
  const data = structuredClone(seed);
  return {
    data,
    get: async (keys) => Object.fromEntries([keys].flat().filter((key) => key in data).map((key) => [key, structuredClone(data[key])])),
    set: async (values) => { Object.assign(data, structuredClone(values)); },
    remove: async (key) => { delete data[key]; },
  };
}

const memoryCache = (options) => createPetCache({ open: async () => createMemoryPetBackend(), ...options });
const answer = (body, { type = 'image/webp', status = 200 } = {}) => ({ ok: status < 400, status, url: '', headers: new Headers({ 'content-type': type }), arrayBuffer: async () => new Uint8Array(body).buffer });
const quietStage = { mount() {}, retry() {}, setActivity() {}, react() {}, refresh() {} };

test('old pet choices move to every known gateway and the old list goes away', async () => {
  const storage = memoryStorage({ [PET_LEGACY_KEY]: { default: { slug: 'sprout', displayName: 'Sprout', icon: SPROUT, spritesheetUrl: 'https://assets.petdex.dev/pets/sprout/sheet.webp', cachedAt: 5 }, broken: null } });
  const store = createPetStore({ storage, locks: null });
  await store.load({ gateways: [HOME, WORK, HOME] });
  for (const gateway of [HOME, WORK]) {
    const pet = store.get(petAgentKey(gateway, 'default'));
    assert.deepEqual([pet.slug, pet.displayName, pet.icon, pet.sheetUrl, pet.confirmed], ['sprout', 'Sprout', SPROUT, 'https://assets.petdex.dev/pets/sprout/sheet.webp', false]);
  }
  assert.equal(storage.data[PET_LEGACY_KEY], undefined);
  assert.equal(store.entries().length, 2);
});

test('moving keeps a newer choice, waits for a gateway and survives a failed write', async () => {
  const legacy = { default: { slug: 'sprout', icon: SPROUT } };
  const storage = memoryStorage({ [PET_LEGACY_KEY]: legacy, [PET_STORE_KEY]: { version: 1, agents: { [petAgentKey(HOME, 'default')]: { slug: 'ember', icon: EMBER } } } });
  const waiting = createPetStore({ storage, locks: null });
  await waiting.load({ gateways: [] });
  assert.deepEqual(storage.data[PET_LEGACY_KEY], legacy);
  const broken = createPetStore({ storage: { ...storage, set: async () => { throw new Error('full'); } }, locks: null });
  await assert.rejects(broken.load({ gateways: [HOME, WORK] }));
  assert.deepEqual(storage.data[PET_LEGACY_KEY], legacy);
  const store = createPetStore({ storage, locks: null });
  await store.load({ gateways: [HOME, WORK] });
  assert.equal(store.get(petAgentKey(HOME, 'default')).slug, 'ember');
  assert.equal(store.get(petAgentKey(WORK, 'default')).slug, 'sprout');
});

test('agents of the same name on two gateways keep their own pet', async () => {
  const storage = memoryStorage();
  const changed = [];
  const store = createPetStore({ storage, locks: null, onChange: (key) => changed.push(key) });
  await Promise.all([
    store.save(petAgentKey(HOME, 'default'), { slug: 'sprout', icon: SPROUT }),
    store.save(petAgentKey(WORK, 'default'), { slug: 'ember', icon: EMBER }),
  ]);
  assert.equal(store.get(petAgentKey(HOME, 'default')).slug, 'sprout');
  assert.equal(store.get(petAgentKey(WORK, 'default')).slug, 'ember');
  await store.remove(petAgentKey(HOME, 'default'));
  assert.equal(store.get(petAgentKey(HOME, 'default')), null);
  assert.equal(store.get(petAgentKey(WORK, 'default')).slug, 'ember');
  assert.equal(changed.length, 3);
  const other = createPetStore({ storage, locks: null, onChange: (key) => changed.push(key) });
  other.adopt(storage.data[PET_STORE_KEY]);
  assert.equal(other.get(petAgentKey(WORK, 'default')).slug, 'ember');
});

test('the server decides which face an agent has', () => {
  const saved = { slug: 'sprout', icon: SPROUT, confirmed: true };
  const known = { slug: 'ember', displayName: 'Ember', sheetUrl: '' };
  assert.equal(choosePetFace({ hasPicture: true, picture: SPROUT, saved }).pet.slug, 'sprout');
  assert.equal(choosePetFace({ hasPicture: true, picture: EMBER, saved, known }).pet.slug, 'ember');
  assert.deepEqual(choosePetFace({ hasPicture: true, picture: PHOTO, saved }), { kind: 'picture', picture: PHOTO, search: true });
  assert.equal(choosePetFace({ hasPicture: true, picture: PHOTO, saved, known: { slug: '' } }).search, false);
  assert.equal(choosePetFace({ saved }).kind, 'face');
  assert.equal(choosePetFace({ chosenShape: true, saved: { ...saved, confirmed: false } }).kind, 'face');
  assert.equal(choosePetFace({ saved: { ...saved, confirmed: false } }).pet.slug, 'sprout');
  assert.equal(choosePetFace({ mascot: known }).from, 'mascot');
  assert.equal(choosePetFace({ chosenShape: true, mascot: known }).kind, 'face');
  assert.equal(choosePetFace({ hasPicture: true, saved }).pet.slug, 'sprout');
  assert.equal(choosePetFace({ hasPicture: true }).kind, 'waiting');
});

test('a pet kept only in this browser holds until the picture on the server changes', () => {
  const saved = { slug: 'sprout', icon: SPROUT, local: true, over: pictureHash(PHOTO) };
  assert.equal(choosePetFace({ hasPicture: true, picture: PHOTO, saved }).from, 'local');
  assert.equal(choosePetFace({ hasPicture: true, picture: EMBER, saved }).kind, 'picture');
  assert.equal(choosePetFace({ chosenShape: true, saved: { ...saved, over: '' } }).from, 'local');
});

test('pictures are told apart by content and size', () => {
  assert.notEqual(pictureHash(SPROUT), pictureHash(EMBER));
  assert.equal(pictureHash(SPROUT), pictureHash(SPROUT.replace('image/png', 'image/PNG')));
  assert.equal(pictureHash('https://example.com/a.png'), '');
  assert.deepEqual(pngSize(PHOTO), { width: 120, height: 120 });
  assert.equal(isPetPicture(SPROUT), true);
  assert.equal(isPetPicture(PHOTO), false);
  assert.equal(pngSize('data:image/png;base64,AAAA'), null);
});

test('a small copy of the first frame looks the same and another pet does not', () => {
  const frame = (slug, scale) => {
    const sheet = testSheet(slug, { scale });
    const width = sheet.width / 8;
    const height = sheet.height / 9;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) data.set(sheet.data.subarray(y * sheet.width * 4, y * sheet.width * 4 + width * 4), y * width * 4);
    return { data, width, height };
  };
  const nearest = (source) => {
    const width = 96;
    const height = 104;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(source.data.subarray((y * 2 * source.width + x * 2) * 4, (y * 2 * source.width + x * 2) * 4 + 4), (y * width + x) * 4);
    return { data, width, height };
  };
  assert.equal(looksTheSame(frame('sprout', 8), nearest(frame('sprout', 8))), true);
  assert.ok(pictureDistance(frame('sprout', 8), frame('ember', 4)) > 0.1);
  assert.equal(looksTheSame(frame('sprout', 8), frame('ember', 4)), false);
});

test('a picture picked in Hermes desktop is traced back to its pet, hints first', async () => {
  const asked = [];
  const pictures = { sprout: SPROUT, ember: EMBER };
  const request = async (gateway, method, { slug }) => {
    asked.push(slug);
    return pictures[slug] ? { ok: true, dataUri: pictures[slug] } : { ok: false };
  };
  const catalog = async () => ['aaa', 'ember', 'sprout'].map((slug) => ({ slug, displayName: slug.toUpperCase(), sheetUrl: '' }));
  const find = createPetFinder({ request, catalog });
  const swept = await find({ gateway: HOME, picture: EMBER, hints: [{ slug: 'sprout' }] });
  assert.equal(swept.pet.slug, 'ember');
  assert.equal(swept.pet.displayName, 'EMBER');
  assert.equal(asked[0], 'sprout');
  asked.length = 0;
  assert.deepEqual(await find({ gateway: HOME, picture: PHOTO, hints: [{ slug: 'sprout' }] }), { pet: null, certain: true });
  assert.deepEqual(asked, ['sprout']);
  const offline = createPetFinder({ request: async () => { throw new Error('offline'); }, catalog });
  assert.deepEqual(await offline({ gateway: HOME, picture: EMBER, hints: [] }), { pet: null, certain: false });
  const compared = createPetFinder({ request: async () => { throw new Error('offline'); }, catalog, compare: async (pet) => pet.slug === 'ember' });
  assert.equal((await compared({ gateway: HOME, picture: EMBER, hints: [{ slug: 'ember' }] })).pet.slug, 'ember');
});

test('traced pictures are remembered, also the ones that are no pet', async () => {
  const storage = memoryStorage();
  let clock = 1000;
  const faces = createPetFaces({ storage, now: () => clock });
  await faces.set('one', { slug: 'ember' });
  await faces.set('two', null);
  const again = createPetFaces({ storage, now: () => clock });
  await again.load();
  assert.equal(again.get('one').slug, 'ember');
  assert.equal(again.get('two').slug, '');
  assert.equal(again.get('three'), null);
  clock += 8 * 24 * 60 * 60 * 1000;
  assert.equal(again.get('two'), null);
  assert.equal(again.get('one').slug, 'ember');
});

test('only Petdex addresses are ever fetched, with no page address sent along', async () => {
  for (const url of ['http://petdex.dev/a', 'https://petdex.dev.evil.com/a', 'https://user@petdex.dev/a', 'https://petdex.dev:8443/a', 'nonsense', '']) assert.equal(isPetdexUrl(url), false, url);
  assert.equal(isPetdexUrl('https://assets.petdex.dev/pets/a/sheet.webp'), true);
  assert.equal(petThumbUrl('../secret'), '');
  let seen = null;
  await fetchPetdex('https://petdex.dev/api/manifest', { fetchFn: async (url, init) => { seen = init; return answer([1, 2]); } });
  assert.equal(seen.referrerPolicy, 'no-referrer');
  assert.equal(seen.credentials, 'omit');
  await assert.rejects(fetchPetdex('https://petdex.dev/x', { fetchFn: async () => ({ ...answer([1]), url: 'https://elsewhere.example/x' }) }), /address/);
  await assert.rejects(fetchPetdex('https://petdex.dev/x', { fetchFn: async () => answer([], { status: 403 }) }), /403/);
  await assert.rejects(fetchPetdex('https://example.com/x', { fetchFn: async () => answer([1]) }), /address/);
});

test('a sheet comes from Petdex, then from Hermes, and is kept for offline use', async () => {
  const sheet = encodePng(testSheet('sprout', { scale: 1 }));
  const zipBase64 = encodeZip(testPetFiles('ember', { scale: 1 })).toString('base64');
  const cache = memoryCache();
  let online = true;
  let fetched = 0;
  const calls = [];
  const source = createPetSource({
    cache,
    fetchFn: async (url) => {
      fetched += 1;
      if (!online || url.includes('ember')) throw new Error('offline');
      return answer(sheet);
    },
    request: async (gateway, method, params) => {
      calls.push([method, params.profile || '']);
      if (!online) throw new Error('offline');
      if (method === 'pet.export' && params.slug === 'ember' && !params.profile) return { ok: true, zipBase64 };
      throw new Error('missing');
    },
  });
  const sprout = { slug: 'sprout', sheetUrl: 'https://assets.petdex.dev/pets/sprout/sheet.webp', gateway: HOME, profile: 'default' };
  sprout.key = petSheetKey(sprout);
  const [one, two] = await Promise.all([source.sheet(sprout), source.sheet(sprout)]);
  assert.equal(one, two);
  assert.equal(fetched, 1);
  assert.equal(calls.length, 0);
  const ember = { slug: 'ember', sheetUrl: 'https://assets.petdex.dev/pets/ember/sheet.webp', gateway: HOME, profile: 'default' };
  ember.key = petSheetKey(ember);
  assert.equal((await source.sheet(ember)).type, 'image/png');
  assert.deepEqual(calls, [['pet.export', 'default'], ['pet.export', '']]);
  online = false;
  assert.equal((await source.sheet(sprout)).size, sheet.length);
  assert.equal((await source.sheet(ember)).type, 'image/png');
  assert.equal(await source.sheet({ slug: 'drift', gateway: HOME, profile: 'default', key: 'gateway:drift' }), null);
  const before = calls.length;
  assert.equal(await source.sheet({ slug: 'drift', gateway: HOME, profile: 'default', key: 'gateway:drift' }), null);
  assert.equal(calls.length, before);
  source.retry();
  await source.sheet({ slug: 'drift', gateway: HOME, profile: 'default', key: 'gateway:drift' });
  assert.ok(calls.length > before);
});

test('an active Hermes pet works on a gateway that cannot export', async () => {
  const sheet = encodePng(testSheet('drift', { scale: 1 }));
  const source = createPetSource({ cache: memoryCache(), request: async (gateway, method) => {
    if (method === 'pet.info') return { enabled: true, slug: 'drift', spritesheetBase64: sheet.toString('base64') };
    throw new Error('unknown method');
  } });
  assert.equal((await source.sheet({ slug: 'drift', gateway: HOME, profile: 'default', key: 'a' })).size, sheet.length);
  assert.equal(await source.sheet({ slug: 'other', gateway: HOME, profile: 'default', key: 'b' }), null);
});

test('the kept sheets stay small and never drop one that is in use', async () => {
  let clock = 0;
  const cache = memoryCache({ maxSheets: 3, keep: () => new Set(['a']), now: () => (clock += 1) });
  for (const key of ['a', 'b', 'c', 'd', 'e']) await cache.keepSheet(key, new Blob(['x']));
  const left = [];
  for (const key of ['a', 'b', 'c', 'd', 'e']) if (await cache.sheet(key)) left.push(key);
  assert.deepEqual(left, ['a', 'd', 'e']);
});

test('the compact and the full Petdex list give the same pets', () => {
  const compact = petsFromManifest({ v: 2, assetBase: 'https://assets.petdex.dev', fields: ['slug', 'displayName', 'kind', 'submittedBy', 'spritesheet', 'petJson', 'zip', 'spriteVersionNumber'], pets: [['ember', 'Ember', 'creature', null, 'pets/ember/sheet.webp', 'pets/ember/pet.json', null, 2]] });
  const full = petsFromManifest({ pets: [{ slug: 'ember', displayName: 'Ember', spritesheetUrl: 'https://assets.petdex.dev/pets/ember/sheet.webp', spriteVersionNumber: 2 }] });
  assert.deepEqual(compact, full);
  assert.equal(compact[0].version, 2);
  assert.deepEqual(petsFromManifest({ pets: [{ slug: 'x', spritesheetUrl: 'https://evil.example/x.webp' }] }), []);
  assert.deepEqual(petsFromManifest('nonsense'), []);
});

test('installed pets lead, hatched ones keep their own sheet, and search finds parts of names', () => {
  const installed = petsFromGateway({ pets: [{ slug: 'zed', displayName: 'Zed', installed: true }, { slug: 'mine', displayName: 'Mine', installed: true, generated: true }] });
  const catalog = petsFromManifest({ pets: [
    { slug: 'zed', displayName: 'Zed', spritesheetUrl: 'https://assets.petdex.dev/pets/zed/s.webp' },
    { slug: 'mine', displayName: 'Other', spritesheetUrl: 'https://assets.petdex.dev/pets/mine/s.webp' },
    { slug: 'cafe-cat', displayName: 'Café Cat', spritesheetUrl: 'https://assets.petdex.dev/pets/cafe-cat/s.webp' },
    { slug: 'star', displayName: 'Star', spritesheetUrl: 'https://assets.petdex.dev/curated/star/s.webp' },
    { slug: 'bobcat', displayName: 'Bobcat', spritesheetUrl: 'https://assets.petdex.dev/pets/bobcat/s.webp' },
  ] });
  const pets = mergePets(installed, catalog);
  assert.deepEqual(pets.map((pet) => pet.slug), ['mine', 'zed', 'star', 'bobcat', 'cafe-cat']);
  assert.equal(pets[0].sheetUrl, '');
  assert.equal(pets[1].sheetUrl, 'https://assets.petdex.dev/pets/zed/s.webp');
  assert.deepEqual(searchPets(pets, 'cat').map((pet) => pet.slug), ['cafe-cat', 'bobcat']);
  assert.deepEqual(searchPets(pets, 'cat cafe').map((pet) => pet.slug), ['cafe-cat']);
  assert.deepEqual(searchPets(pets, 'nothing'), []);
  assert.equal(searchPets(pets, '', 'bobcat')[0].slug, 'bobcat');
});

test('the gallery loads from Hermes, else from Petdex, else from the last good list', async () => {
  const rows = [{ slug: 'ember', displayName: 'Ember', spritesheetUrl: 'https://assets.petdex.dev/pets/ember/s.webp' }];
  const states = [];
  let clock = 1_000;
  const cache = memoryCache({ now: () => clock });
  let gatewayPets = [...rows, { slug: 'mine', displayName: 'Mine', installed: true }];
  let direct = async () => { throw new Error('offline'); };
  const gallery = createPetGallery({
    cache,
    now: () => clock,
    fetchFn: (...args) => direct(...args),
    request: async (gateway, method, params) => {
      if (!gatewayPets) throw new Error('offline');
      return { pets: params.localOnly ? gatewayPets.filter((pet) => pet.installed) : gatewayPets };
    },
  });
  const first = await gallery.load({ gateway: HOME, onUpdate: ({ state }) => states.push(state) });
  assert.deepEqual([first.state, first.pets.map((pet) => pet.slug)], ['ready', ['mine', 'ember']]);
  assert.deepEqual(states, ['loading', 'ready']);
  gatewayPets = null;
  clock += 7 * 60 * 60 * 1000;
  const saved = await gallery.load({ gateway: HOME });
  assert.deepEqual([saved.state, saved.pets.map((pet) => pet.slug)], ['saved', ['ember']]);
  direct = async (url) => (url.endsWith('/v2') ? answer([], { status: 404 }) : answer(Buffer.from(JSON.stringify({ pets: rows })), { type: 'application/json' }));
  assert.equal((await gallery.load({ gateway: HOME })).state, 'ready');
  const empty = createPetGallery({ cache: memoryCache(), request: async () => { throw new Error('offline'); }, fetchFn: async () => { throw new Error('offline'); } });
  assert.deepEqual(await empty.load({ gateway: HOME }), { state: 'failed', pets: [], savedAt: 0 });
});

test('picker pictures are the small ones, shared, limited and dropped again', async () => {
  let running = 0;
  let most = 0;
  let fetched = 0;
  const dropped = [];
  const asked = [];
  const thumbs = createPetThumbs({
    limit: 2,
    keep: 2,
    toUrl: () => `blob:${(fetched += 1)}`,
    dropUrl: (url) => dropped.push(url),
    fetchFn: async (url) => {
      assert.match(url, /\/thumb\.webp$/);
      running += 1;
      most = Math.max(most, running);
      await settle();
      running -= 1;
      if (url.includes('bad')) throw new Error('missing');
      return answer(encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(4) }));
    },
    request: async (gateway, method, params) => {
      asked.push([method, params.slug, params.url]);
      return { ok: true, dataUri: SPROUT };
    },
  });
  const pet = (slug, installed = false) => ({ slug, installed, sheetUrl: `https://assets.petdex.dev/pets/${slug}/s.webp` });
  const [one, same] = await Promise.all([thumbs.get(pet('a')), thumbs.get(pet('a')), thumbs.get(pet('b')), thumbs.get(pet('c'))]);
  assert.equal(one, same);
  assert.equal(fetched, 3);
  assert.equal(most, 2);
  assert.equal(dropped.length, 1);
  assert.equal(await thumbs.get(pet('home', true), { gateway: HOME }), SPROUT);
  assert.deepEqual(asked, [['pet.thumb', 'home', '']]);
  assert.equal(await thumbs.get(pet('bad')), SPROUT);
  thumbs.clear();
  assert.equal(new Set(dropped).size, 3);
});

function hermes({ pictures = { sprout: SPROUT, ember: EMBER }, mascots = {}, down = false } = {}) {
  const calls = [];
  return {
    calls,
    down,
    async request(gateway, method, params) {
      calls.push([gateway, method, params]);
      if (this.down) throw new Error('offline');
      if (method === 'pet.thumb') return pictures[params.slug] ? { ok: true, dataUri: pictures[params.slug] } : { ok: false };
      if (method === 'pet.gallery') return { pets: Object.keys(pictures).map((slug) => ({ slug, displayName: slug, installed: true })) };
      if (method === 'pet.info.meta') return mascots[params.profile] ? { enabled: true, slug: mascots[params.profile], displayName: mascots[params.profile] } : { enabled: false };
      throw new Error('unknown method');
    },
  };
}

function panelPets(server, options = {}) {
  const changed = [];
  const pets = createPets({
    doc: {},
    storage: options.storage || memoryStorage(),
    locks: null,
    cache: memoryCache(),
    stage: quietStage,
    fetchFn: async () => { throw new Error('offline'); },
    request: (gateway, method, params) => server.request(gateway, method, params),
    decode: async () => { throw new Error('no picture decoder here'); },
    onChange: (key) => changed.push(key),
    ...options.with,
  });
  return { pets, changed };
}

test('a pet picked in Hermes desktop shows here as that pet and wins over the one saved here', async () => {
  const server = hermes();
  const { pets, changed } = panelPets(server);
  await pets.load({ gateways: [HOME] });
  await pets.keep(HOME, 'default', { slug: 'sprout', displayName: 'Sprout', icon: SPROUT });
  assert.equal(pets.resolve({ gateway: HOME, profile: 'default', hasPicture: true, picture: SPROUT }).pet.slug, 'sprout');
  const agent = { gateway: HOME, profile: 'default', hasPicture: true, picture: EMBER };
  assert.equal(pets.resolve(agent).kind, 'picture');
  await settle();
  assert.ok(changed.includes(petAgentKey(HOME, 'default')));
  const face = pets.resolve(agent);
  assert.deepEqual([face.kind, face.from, face.pet.slug, face.pet.icon === EMBER], ['pet', 'server', 'ember', true]);
  const asked = server.calls.length;
  pets.resolve(agent);
  await settle();
  assert.equal(server.calls.length, asked);
});

test('the pet switched on in Hermes is the face of an agent with no picture of its own', async () => {
  const server = hermes({ mascots: { default: 'ember' } });
  const { pets } = panelPets(server);
  await pets.load({ gateways: [HOME] });
  assert.equal(pets.resolve({ gateway: HOME, profile: 'default' }).kind, 'face');
  assert.equal(pets.resolve({ gateway: HOME, profile: 'writer' }).kind, 'face');
  await settle();
  assert.deepEqual([pets.resolve({ gateway: HOME, profile: 'default' }).from, pets.resolve({ gateway: HOME, profile: 'default' }).pet.icon], ['mascot', EMBER]);
  assert.equal(pets.resolve({ gateway: HOME, profile: 'writer' }).kind, 'face');
  assert.equal(pets.resolve({ gateway: HOME, profile: 'default', chosenShape: true }).kind, 'face');
  assert.equal(pets.resolve({ gateway: WORK, profile: 'default' }).kind, 'face');
});

test('one gateway never decides the pet of an agent on another', async () => {
  const { pets } = panelPets(hermes());
  await pets.load({ gateways: [HOME, WORK] });
  await pets.keep(HOME, 'default', { slug: 'sprout', icon: SPROUT }, { local: true });
  await pets.keep(WORK, 'default', { slug: 'ember', icon: EMBER }, { local: true });
  assert.equal(pets.resolve({ gateway: HOME, profile: 'default' }).pet.slug, 'sprout');
  assert.equal(pets.resolve({ gateway: WORK, profile: 'default' }).pet.slug, 'ember');
  assert.notEqual(pets.resolve({ gateway: HOME, profile: 'default' }).pet.key, pets.resolve({ gateway: WORK, profile: 'default' }).pet.key);
  await pets.forget(HOME, 'default');
  assert.equal(pets.resolve({ gateway: HOME, profile: 'default' }).kind, 'face');
  assert.equal(pets.resolve({ gateway: WORK, profile: 'default' }).pet.slug, 'ember');
});

test('with everything offline a saved pet still has its face and a lookup runs again later', async () => {
  const server = hermes({ mascots: { writer: 'ember' } });
  server.down = true;
  const { pets } = panelPets(server);
  await pets.load({ gateways: [HOME] });
  await pets.keep(HOME, 'default', { slug: 'sprout', icon: SPROUT, sheetUrl: 'https://assets.petdex.dev/pets/sprout/s.webp' });
  assert.equal(pets.resolve({ gateway: HOME, profile: 'default', hasPicture: true }).pet.icon, SPROUT);
  assert.equal(pets.resolve({ gateway: HOME, profile: 'writer' }).kind, 'face');
  await settle();
  server.down = false;
  pets.refresh();
  pets.resolve({ gateway: HOME, profile: 'writer' });
  await settle();
  assert.equal(pets.resolve({ gateway: HOME, profile: 'writer' }).pet.slug, 'ember');
});
