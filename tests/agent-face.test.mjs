import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { CLASSIC_FACE_SHAPES, FACE_BODIES, chosenFaceShape, faceMeta, faceOptions, faceSeed, faceShapeValue, isDrawnFacePicture, readFaceShape } from '../extension/lib/agent-face.mjs';
import { blobatar as blobatarSvg } from '../extension/lib/vendor/blobatar-2.0.0.js';
import { encodePng } from './lib/test-pets.mjs';

const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const png = (side) => `data:image/png;base64,${encodePng({ width: side, height: side, data: new Uint8ClampedArray(side * side * 4).fill(120) }).toString('base64')}`;
const DRAWN = png(160);
const PHOTO = png(200);

function functionSource(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

test('a picked face is stored the way Hermes desktop reads it, and read back the same', () => {
  for (const shape of CLASSIC_FACE_SHAPES) assert.deepEqual(readFaceShape(faceShapeValue({ kind: 'classic', shape })), { kind: 'classic', shape });
  for (const body of ['', ...FACE_BODIES]) {
    assert.deepEqual(readFaceShape(faceShapeValue({ kind: 'blobatar', seed: 'Night Writer', body })), { kind: 'blobatar', seed: 'Night Writer', body });
  }
  assert.equal(faceShapeValue({ kind: 'blobatar', seed: 'Night Writer', body: 'cloud' }), 'blobatar:Night Writer:cloud');
  assert.deepEqual(readFaceShape('blobatar'), { kind: 'blobatar', seed: '', body: '' });
  assert.deepEqual(readFaceShape('blobatar::sun'), { kind: 'blobatar', seed: '', body: 'sun' });
  for (const other of ['', null, 7, 'sigil-3', 'cube', 'circle"><script>', 'blobatarish']) assert.equal(readFaceShape(other), null);
  assert.equal(faceShapeValue({ kind: 'classic', shape: 'star' }), null);
});

test('a name can never break the stored value', () => {
  assert.equal(faceSeed(' Ops: night\n shift '), 'Ops night shift');
  assert.equal(readFaceShape(faceShapeValue({ kind: 'blobatar', seed: 'a:b:sun', body: 'nub' })).body, 'nub');
  assert.ok(faceSeed('x'.repeat(500)).length <= 80);
});

test('each body is its own silhouette', () => {
  const faces = FACE_BODIES.map((body) => blobatarSvg('Quill', faceOptions(body)));
  assert.equal(new Set(faces).size, FACE_BODIES.length);
  assert.equal(blobatarSvg('Quill', faceOptions('nonsense')), blobatarSvg('Quill', { size: 40 }));
});

test('a real picture beats a shape, the small copy the desktop saves of a shape does not', () => {
  const row = { shape: 'hexagon', imageKind: 'shape' };
  assert.equal(isDrawnFacePicture(DRAWN), true);
  assert.equal(chosenFaceShape(row).shape, 'hexagon');
  assert.equal(chosenFaceShape(row, DRAWN).shape, 'hexagon');
  assert.equal(chosenFaceShape(row, PHOTO), null);
  assert.equal(chosenFaceShape({ ...row, petSlug: 'ember' }, DRAWN), null);
  assert.equal(chosenFaceShape({ ...row, imageKind: 'photo' }), null);
  assert.equal(chosenFaceShape(null), null);
});

test('going back to the normal face empties the old shape and color', () => {
  assert.deepEqual(faceMeta({ kind: 'clear' }), { pet: null, imageKind: 'shape', shape: null, color: null, custom: null });
  assert.deepEqual(faceMeta({ kind: 'classic', shape: 'drop' }, { color: '#aabbcc' }), { pet: null, imageKind: 'shape', shape: 'drop', color: '#aabbcc', custom: true });
  assert.deepEqual(faceMeta({ kind: 'pet', petSlug: 'ember' }), { pet: 'ember', imageKind: 'photo', custom: true });
  assert.deepEqual(faceMeta(null), {});
});

function panel(rows) {
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  const context = vm.createContext({
    document,
    blobatarSvg,
    faceOptions,
    faceSeed,
    chosenFaceShape,
    botModeRoster: rows,
    botModeRemoteAvatarCache: new Map(),
    elsewherePictures: new Map(),
    PET_FACE_CLASS: 'has-pet',
    pets: { resolve: ({ picture, hasPicture }) => (picture ? { kind: 'picture', picture } : { kind: hasPicture ? 'waiting' : 'face' }) },
    petGateway: () => 'home',
    petAgentKey: (gateway, profile) => `${gateway}/${profile}`,
    botModeAvatarCacheKey: (name) => name,
    remoteAvatarImageOf: (avatar) => avatar?.image || '',
    botProfileOverrideFor: () => null,
    rememberAgentFace: () => {},
    petFollowsAgent: () => false,
  });
  const names = ['classicShapeIsDark', 'classicShapeSafeColor', 'classicShapeSvg', 'nameAvatarColor', 'botProfileDisplayName', 'paintFacePicture', 'paintNormalFace', 'agentFaceOf', 'paintChosenShape', 'appendBotModeAvatar'];
  vm.runInContext(`const CLASSIC_SHAPE_DEFAULT_COLOR = 'hsl(180 68% 58%)';\n${names.map(functionSource).join('\n')}\nthis.api = { appendBotModeAvatar, classicShapeSvg, nameAvatarColor };`, context);
  const face = (name, shown = name, avatar = null, scope = {}) => {
    const host = document.createElement('span');
    context.api.appendBotModeAvatar(host, shown, name, avatar, scope);
    return host;
  };
  const markup = (svg) => {
    const box = document.createElement('span');
    box.innerHTML = svg;
    box.firstElementChild.setAttribute('aria-hidden', 'true');
    return box.innerHTML;
  };
  return { api: context.api, face, markup };
}

test('an agent wears the shape picked for it, in its color, wherever it shows', () => {
  const { api, face, markup } = panel([
    { profileName: 'ledger', displayName: 'Ledger', shape: 'hexagon', color: '#336699', imageKind: 'shape' },
    { profileName: 'muse', displayName: 'Muse', shape: 'drop', color: '', imageKind: 'shape', hasAvatar: true },
    { profileName: 'quill', displayName: 'Quill', shape: 'blobatar:Night Writer:cloud', imageKind: 'shape' },
    { profileName: 'scout', displayName: 'Scout Prime', shape: 'cube' },
  ]);
  assert.equal(face('ledger').innerHTML, markup(api.classicShapeSvg('hexagon', '#336699')));
  assert.equal(face('muse').innerHTML, markup(api.classicShapeSvg('drop', api.nameAvatarColor('muse'))));
  assert.equal(face('quill').innerHTML, markup(blobatarSvg('Night Writer', faceOptions('cloud'))));
  assert.equal(face('muse', 'Muse', { image: DRAWN }).querySelector('img'), null);
  assert.ok(face('muse', 'Muse', { image: PHOTO }).querySelector('img'));
  assert.equal(face('scout').innerHTML, markup(blobatarSvg('Scout Prime', { size: 40 })));
  const elsewhere = { profileName: 'ledger', displayName: 'Ledger', shape: 'pill', color: '#112233' };
  assert.equal(face('ledger', 'Ledger', null, { gateway: 'work', row: elsewhere }).innerHTML, markup(api.classicShapeSvg('pill', '#112233')));
});

test('one agent has one normal face, whatever name a place passes along', () => {
  const { face } = panel([{ profileName: 'quill', displayName: 'Quill Longform' }]);
  assert.equal(face('quill', 'quill').innerHTML, face('quill', 'Quill Longform').innerHTML);
});
