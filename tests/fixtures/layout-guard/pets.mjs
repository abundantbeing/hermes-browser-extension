import { PET_STORE_KEY, petAgentKey } from '../../../extension/lib/pet-store.mjs';
import { encodePng, testFace, testSheet } from '../../lib/test-pets.mjs';

const ASSETS = 'https://assets.petdex.dev';
export const LONG_PET_NAME = 'Professor Longwhiskers Of The Northern Library';
const SHEETS = { sprout: { version: 1, scale: 4 }, ember: { version: 2, scale: 4 }, drift: { version: 1, scale: 2 } };
const MORE = ['Acorn', 'Biscuit', 'Clover', 'Dumpling', 'Ferris', 'Ginger', 'Juniper', 'Marble', 'Nimbus', 'Pepper', LONG_PET_NAME, 'Quartz', 'Rusty', 'Socks', 'Tofu', 'Waffles', 'Ziggy'];
const PETS = [['sprout', 'Sprout', 'sprout'], ['ember', 'Ember', 'ember'], ['drift', 'Drift', 'drift'], ...MORE.map((name, index) => [name.toLowerCase().replaceAll(' ', '-'), name, ['sprout', 'ember', 'drift'][index % 3]])];
const png = (image) => encodePng(image).toString('base64');

export function petdexWeb() {
  const sheets = Object.fromEntries(Object.entries(SHEETS).map(([slug, options]) => [slug, png(testSheet(slug, options))]));
  const faces = Object.fromEntries(Object.keys(SHEETS).map((slug) => [slug, png(testFace(slug))]));
  const manifest = {
    assetBase: ASSETS,
    fields: ['slug', 'displayName', 'spritesheet', 'spriteVersionNumber'],
    pets: PETS.map(([slug, name, look]) => [slug, name, `pets/${slug}/spritesheet.png`, SHEETS[look].version]),
  };
  const web = { 'https://petdex.dev/api/manifest/v2': { type: 'application/json', body: Buffer.from(JSON.stringify(manifest)).toString('base64') } };
  for (const [slug, , look] of PETS) {
    web[`${ASSETS}/pets/${slug}/spritesheet.png`] = { type: 'image/png', body: sheets[look] };
    web[`${ASSETS}/pets/${slug}/thumb.webp`] = { type: 'image/png', body: faces[look] };
  }
  return web;
}

export function savedPets(gateway, agents = { default: 'sprout', scout: 'ember', quill: 'drift' }) {
  return {
    [PET_STORE_KEY]: {
      version: 1,
      agents: Object.fromEntries(Object.entries(agents).map(([agent, slug]) => [petAgentKey(gateway, agent), {
        slug,
        displayName: PETS.find(([known]) => known === slug)[1],
        icon: `data:image/png;base64,${png(testFace(slug))}`,
        sheetUrl: `${ASSETS}/pets/${slug}/spritesheet.png`,
        version: SHEETS[slug].version,
        local: true,
        savedAt: 1,
      }])),
    },
  };
}
