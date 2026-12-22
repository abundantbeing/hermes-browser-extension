import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createMemoryPetBackend, createPetCache } from '../extension/lib/pet-cache.mjs';
import { createPetGallery, petsFromManifest, searchPets } from '../extension/lib/pet-gallery.mjs';
import { petThumbUrl } from '../extension/lib/pet-source.mjs';
import { createPets } from '../extension/lib/pets.mjs';
import { LONG_PET_NAME, petdexWeb, savedPets } from './fixtures/layout-guard/pets.mjs';
import { panelStorage, roster } from './fixtures/layout-guard/mock-data.mjs';
import { chromeStubSource } from './helpers/layout-guard-harness.mjs';

const HOME = 'http://127.0.0.1:4321';

function panelWindow() {
  const calls = [];
  const window = { fetch: async (url) => { calls.push(String(url)); return new Response('own', { status: 200 }); } };
  const context = vm.createContext({ window, Response, URL, atob, Uint8Array, localStorage: { setItem() {} }, location: { origin: HOME }, structuredClone });
  vm.runInContext(chromeStubSource({}, { local: { ...panelStorage(HOME, { look: 'new', locale: 'en' }), ...savedPets(HOME) }, tabs: [{ id: 1, active: true }], pageText: '', uiLanguage: 'en', look: 'new', web: petdexWeb() }), context);
  return { window, calls };
}

test('the layout check shows a list of pets, their pictures and their sheets without the real gallery', async () => {
  const { window, calls } = panelWindow();
  const gallery = createPetGallery({ cache: createPetCache({ open: async () => createMemoryPetBackend() }), request: async () => { throw new Error('offline'); }, fetchFn: window.fetch });
  const { pets, state } = await gallery.load({ gateway: HOME, profile: 'quill' });
  assert.equal(state, 'ready');
  assert.equal(pets.length, 20);
  assert.equal(searchPets(pets, 'library')[0].displayName, LONG_PET_NAME);
  for (const pet of pets) {
    assert.equal((await window.fetch(petThumbUrl(pet.slug))).status, 200, pet.slug);
    assert.equal((await window.fetch(pet.sheetUrl)).status, 200, pet.slug);
  }
  assert.equal((await window.fetch('https://petdex.dev/other')).status, 404);
  assert.deepEqual(calls, []);
  assert.equal(await (await window.fetch(`${HOME}/health`)).text(), 'own');
});

test('the agents of the layout check wear their pets from the start', async () => {
  const { window } = panelWindow();
  const pets = createPets({ doc: { createElement() {} }, storage: window.chrome.storage.local, locks: null, fetchFn: window.fetch, cache: createPetCache({ open: async () => createMemoryPetBackend() }), stage: { retry() {} } });
  await pets.load({ gateways: [HOME] });
  const faces = roster.profiles.map(({ name }) => {
    const face = pets.resolve({ gateway: HOME, profile: name });
    return face.kind === 'pet' ? face.pet.slug : face.kind;
  });
  assert.deepEqual(faces, ['sprout', 'ember', 'face', 'face', 'drift']);
  assert.equal(petsFromManifest(JSON.parse(atob(petdexWeb()['https://petdex.dev/api/manifest/v2'].body)))[0].version, 1);
});
