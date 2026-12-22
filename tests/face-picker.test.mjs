import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { CLASSIC_FACE_SHAPES, FACE_BODIES, chosenFaceShape, faceOptions, faceSeed } from '../extension/lib/agent-face.mjs';
import { blobatar as blobatarSvg } from '../extension/lib/vendor/blobatar-2.0.0.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const js = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');

function functionSource(name) {
  const start = js.search(new RegExp(`^\\s*function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `${name} exists`);
  const next = js.slice(start + 10).search(/^\s{0,2}(?:async )?function |^const |^let /m);
  return js.slice(start, start + 10 + next);
}

const FUNCTIONS = ['classicShapeIsDark', 'classicShapeSafeColor', 'classicShapeSvg', 'classicShapeDataUrl', 'nameAvatarColor', 'botProfileDisplayName', 'paintNormalFace',
  'botSheetFaceName', 'botSheetSavedShape', 'botSheetCurrentFace', 'renderBotModeFaceGrid', 'botSheetClassicColorValue', 'botSheetClassicShapeShown', 'setBotSheetClassicColor', 'setBotSheetFaceMode', 'renderClassicShapeGrid', 'stageBotSheetAvatar'];

function sheet(row, { mode = 'edit', title = '', face = { kind: 'face' } } = {}) {
  const { document } = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '')).window;
  const context = vm.createContext({
    document,
    CLASSIC_FACE_SHAPES,
    FACE_BODIES,
    blobatarSvg,
    faceOptions,
    faceSeed,
    els: { botModeSheetFaceGrid: document.getElementById('botModeSheetFaceGrid'), botModeSheetTitleInput: { value: title } },
    botSheetRosterRow: () => row,
    botSheetBaseName: () => row?.profileName || 'new-agent',
    agentFaceOf: () => ({ face, row, shape: chosenFaceShape(row, face.picture || '') }),
    renderClassicShapeColors: () => {},
    syncBotSheetFaceSwitch: () => {},
    renderBotModeSheetAvatarPreview: () => {},
    refreshBotModeSheetDirtyState: () => {},
    syncPetPickerState: () => {},
    t: (key) => key,
  });
  vm.runInContext(`const CLASSIC_SHAPE_DEFAULT_COLOR = 'hsl(180 68% 58%)';
let botSheetMode = ${JSON.stringify(mode)};
let botSheetProfileName = ${JSON.stringify(row?.profileName || '')};
let botSheetAvatarChoice = null;
let botSheetFaceMode = 'blob';
let botSheetClassicShape = 'squircle';
let botSheetClassicColor = null;
${FUNCTIONS.map(functionSource).join('\n')}
this.open = (style, shape, color) => { botSheetFaceMode = style; botSheetClassicShape = shape || 'squircle'; botSheetClassicColor = color || null; renderBotModeFaceGrid(); renderClassicShapeGrid(); };
this.choice = () => botSheetAvatarChoice;
this.api = { ${FUNCTIONS.join(', ')} };`, context);
  const marked = (id) => [...document.querySelectorAll(`#${id} [aria-selected="true"]`)].map((tile) => tile.title);
  const tiles = (id) => [...document.querySelectorAll(`#${id} .bot-mode-face-tile`)];
  const choice = () => JSON.parse(JSON.stringify(context.choice()));
  return { open: context.open, api: context.api, choice, faces: () => marked('botModeSheetFaceGrid'), shapes: () => marked('botModeClassicShapeGrid'), tiles };
}

test('the saved face is marked when Edit profile opens', () => {
  const plainRow = { profileName: 'writer', displayName: 'Writer' };
  const normal = sheet(plainRow);
  normal.open('blob');
  assert.deepEqual(normal.faces(), ['Writer']);
  assert.equal(normal.tiles('botModeSheetFaceGrid').length, FACE_BODIES.length + 1);
  const body = sheet({ ...plainRow, shape: 'blobatar:Writer:cloud', imageKind: 'shape' });
  body.open('blob');
  assert.deepEqual(body.faces(), ['cloud']);
  const classic = sheet({ ...plainRow, shape: 'drop', color: '#336699', imageKind: 'shape' });
  classic.open('classic', 'drop', '#336699');
  assert.deepEqual([classic.shapes(), classic.faces()], [['drop'], []]);
  const pictured = sheet(plainRow, { face: { kind: 'picture', picture: 'data:image/png;base64,AAAA' } });
  pictured.open('blob');
  assert.deepEqual(pictured.faces(), []);
});

test('a click picks the silhouette and keeps the name it was drawn from', () => {
  const view = sheet({ profileName: 'writer', displayName: 'Night: Writer' });
  view.open('blob');
  view.tiles('botModeSheetFaceGrid').find((tile) => tile.title === 'sun').click();
  assert.deepEqual(view.choice(), { kind: 'blobatar', seed: 'Night Writer', body: 'sun' });
  assert.deepEqual(view.faces(), ['sun']);
});

test('a new color changes a shape that was saved earlier', () => {
  const view = sheet({ profileName: 'writer', displayName: 'Writer', shape: 'pill', color: '#336699', imageKind: 'shape' });
  view.open('classic', 'pill', '#336699');
  view.api.setBotSheetClassicColor('hsl(90 68% 58%)');
  const { kind, shape, color } = view.choice();
  assert.deepEqual([kind, shape, color], ['classic', 'pill', 'hsl(90 68% 58%)']);
});

test('switching the style away from a saved shape picks the matching face, and back again', () => {
  const view = sheet({ profileName: 'writer', displayName: 'Writer', shape: 'pill', imageKind: 'shape' });
  view.open('classic', 'pill');
  view.api.setBotSheetFaceMode('blob');
  assert.deepEqual(view.choice(), { kind: 'blobatar', seed: 'Writer', body: '' });
  assert.deepEqual(view.faces(), ['Writer']);
  view.api.setBotSheetFaceMode('classic');
  assert.deepEqual([view.choice().kind, view.shapes()], ['classic', ['pill']]);
  const untouched = sheet({ profileName: 'writer', displayName: 'Writer' });
  untouched.open('blob');
  untouched.api.setBotSheetFaceMode('classic');
  untouched.api.setBotSheetFaceMode('blob');
  assert.equal(untouched.choice(), null);
});

test('a new agent draws its faces from the title, then the name', () => {
  assert.equal(sheet(null, { mode: 'create', title: 'Ops Lead' }).api.botSheetFaceName(), 'Ops Lead');
  assert.equal(sheet(null, { mode: 'create' }).api.botSheetFaceName(), 'new-agent');
});
