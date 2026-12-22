import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createMemoryPetBackend, createPetCache } from '../extension/lib/pet-cache.mjs';
import { chosenFaceShape, faceMeta } from '../extension/lib/agent-face.mjs';
import { WS_METHODS } from '../extension/lib/gateway-ws.mjs';
import { createPets, petAgentKey } from '../extension/lib/pets.mjs';
import { profileModelChange } from '../extension/lib/agent-profile-editor.mjs';

const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const HOME = 'http://127.0.0.1:8642';
const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAAA';
const EMBER = { slug: 'ember', displayName: 'Ember', sheetUrl: 'https://assets.petdex.dev/pets/ember/sheet.webp', version: 2 };
const plain = (value) => JSON.parse(JSON.stringify(value));

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

const FUNCTIONS = ['writeBotProfileToServer', 'saveBotProfileSheet', 'botSheetModelDraft', 'botSheetCapabilityEdits', 'botSheetPetReady',
  'keepBotSheetPet', 'keepPetInThisBrowser', 'botSheetTextUnchanged', 'stageBotSheetPet', 'stageBotSheetAvatar', 'runBotSheetManage'];

async function sheetRoom({ meta = {}, picture = '', online = true } = {}) {
  const data = {};
  const storage = { get: async (keys) => Object.fromEntries([keys].flat().filter((key) => key in data).map((key) => [key, structuredClone(data[key])])), set: async (values) => { Object.assign(data, structuredClone(values)); }, remove: async (key) => { delete data[key]; } };
  const server = { calls: [], picture, profile: { name: 'writer', display_name: 'Writer', description: 'Writes', ui_meta: { 'hermes-bots': { title: 'Writer', ...meta } }, ui_meta_revisions: { 'hermes-bots': 3 } } };
  const answers = {
    [WS_METHODS.profilesList]: () => ({ profiles: [structuredClone(server.profile)] }),
    [WS_METHODS.profilesConfigure]: (params) => { Object.assign(server.profile, { description: params.description, ui_meta: params.ui_meta }); return { applied: { ui_meta: true } }; },
    [WS_METHODS.profilesSetAsset]: (params) => { server.picture = params.clear ? '' : params.data; return { ok: true }; },
    [WS_METHODS.profilesGetAsset]: () => ({ found: Boolean(server.picture) }),
  };
  const client = { get readyState() { return state.online ? 1 : 3; }, request: async (method, params) => { server.calls.push([method, plain(params)]); return answers[method](params); } };
  const state = { online };
  const fields = { title: { value: 'Writer' }, description: { value: 'Writes' } };
  const row = { profileName: 'writer', displayName: 'Writer', description: 'Writes', hasAvatar: Boolean(picture), avatar: null, petSlug: meta.pet || '', imageKind: '' };
  const log = { closed: 0, warnings: [], statuses: [], repainted: [] };
  const pets = createPets({ doc: { createElement() {} }, storage, locks: null, cache: createPetCache({ open: async () => createMemoryPetBackend() }), stage: { retry() {} } });
  await pets.load({ gateways: [HOME] });
  const context = vm.createContext({
    WS_METHODS,
    faceMeta,
    agentProfileSections: { invalidSettings: () => [], source: async () => ({}) },
    agentSettingLabel: (key) => key,
    profileModelChange,
    pets,
    petAgentKey,
    petGateway: () => HOME,
    activeDashboardWsConnection: { client },
    ensureActiveDashboardWsConnection: async () => { if (!state.online) throw new Error('offline'); return { client }; },
    botModeRemoteAvatarCache: new Map(picture ? [['writer', picture]] : []),
    botModeRemoteAvatarFetchedAt: new Map([['writer', 1]]),
    botModeAvatarCacheKey: (name) => name,
    botSheetRosterRow: () => row,
    botSheetManageBlocked: () => '',
    showBotSheetManageNote: () => {},
    runProfileManage: async () => ({ ok: true }),
    repaintAgentFaces: (key) => log.repainted.push(key),
    renderBotModeFaceGrid: () => {},
    renderBotModeSheetAvatarPreview: () => {},
    refreshBotModeSheetDirtyState: () => {},
    writeBotProfileOverride: async () => {},
    saveBotSheetModelAndSettings: async () => ({ problems: [] }),
    closeBotModeSheet: () => { log.closed += 1; },
    setStatus: (tone, title) => log.statuses.push([tone, title]),
    loadProfiles: async () => {},
    renderBotChatIntro: () => {},
    switchBotModeSheetTab: () => {},
    showBotModeSheetWarning: (text) => log.warnings.push(text),
    translateUiText: (text) => text,
    t: (key) => key,
    document: { getElementById: () => null },
    els: { botModeSheet: { hidden: false }, botModeSheetTitleInput: fields.title, botModeSheetDescriptionInput: fields.description },
  });
  vm.runInContext(`let botSheetSaving = false;
let botSheetMode = 'edit';
let botSheetProfileName = 'writer';
let botSheetModelOriginal = { provider: '', model: '' };
let botSheetModelConfirm = false;
const botSheetDirty = new Set();
let botSheetProfileDescribe = null;
let botSheetAvatarChoice = null;
let botSheetClassicColor = null;
function botSheetEntryForSave() { return { icon: botSheetAvatarChoice?.icon || '' }; }
${FUNCTIONS.map(functionSource).join('\n')}
this.setColor = (value) => { botSheetClassicColor = value; };
this.api = { ${FUNCTIONS.join(', ')} };`, context);
  const writes = (method) => server.calls.filter(([name]) => name === method).map(([, params]) => params);
  const pickEmber = (picture = PICTURE) => context.api.stageBotSheetPet({ pet: EMBER, ready: Promise.resolve({ picture }) });
  return { api: context.api, setColor: context.setColor, server, state, fields, row, log, pets, writes, pickEmber };
}

test('saving a pet writes its name and picture to Hermes and keeps it for this agent and gateway', async () => {
  const room = await sheetRoom();
  room.pickEmber();
  await room.api.saveBotProfileSheet();
  assert.deepEqual(room.log.warnings, []);
  assert.equal(room.log.closed, 1);
  assert.deepEqual(room.writes(WS_METHODS.profilesSetAsset), [{ name: 'writer', asset: 'avatar', clear: false, data: PICTURE }]);
  const [configure] = room.writes(WS_METHODS.profilesConfigure);
  assert.deepEqual([configure.ui_meta['hermes-bots'].pet, configure.ui_meta['hermes-bots'].imageKind], ['ember', 'photo']);
  const saved = room.pets.savedFor(HOME, 'writer');
  assert.deepEqual([saved.slug, saved.icon, saved.version, saved.confirmed, saved.local], ['ember', PICTURE, 2, true, false]);
  assert.deepEqual([room.row.hasAvatar, room.row.petSlug], [true, 'ember']);
  assert.ok(room.log.repainted.includes(petAgentKey(HOME, 'writer')));
});

test('saving something else never touches the pet', async () => {
  const room = await sheetRoom({ meta: { pet: 'ember', imageKind: 'photo' }, picture: PICTURE });
  await room.pets.keep(HOME, 'writer', { ...EMBER, icon: PICTURE });
  room.fields.description.value = 'Writes well';
  await room.api.saveBotProfileSheet();
  assert.equal(room.log.closed, 1);
  assert.deepEqual(room.writes(WS_METHODS.profilesSetAsset), []);
  assert.equal(room.writes(WS_METHODS.profilesConfigure)[0].ui_meta['hermes-bots'].pet, 'ember');
  assert.equal(room.pets.savedFor(HOME, 'writer').slug, 'ember');
});

test('the normal face takes the pet off in Hermes and here', async () => {
  const room = await sheetRoom({ meta: { pet: 'ember', imageKind: 'photo' }, picture: PICTURE });
  await room.pets.keep(HOME, 'writer', { ...EMBER, icon: PICTURE });
  room.api.stageBotSheetAvatar({ kind: 'clear' });
  await room.api.saveBotProfileSheet();
  assert.equal(room.server.picture, '');
  assert.equal(room.server.profile.ui_meta['hermes-bots'].pet, null);
  assert.equal(room.pets.savedFor(HOME, 'writer'), null);
  assert.deepEqual([room.row.hasAvatar, room.row.petSlug], [false, '']);
});

test('a picked shape is saved, shows at once, and the normal face clears it again', async () => {
  const room = await sheetRoom({ meta: { pet: 'ember', imageKind: 'photo' }, picture: PICTURE });
  room.setColor('hsl(30 68% 58%)');
  room.api.stageBotSheetAvatar({ kind: 'classic', shape: 'hexagon', color: 'hsl(30 68% 58%)' });
  await room.api.saveBotProfileSheet();
  assert.equal(room.server.picture, '');
  const saved = () => room.server.profile.ui_meta['hermes-bots'];
  assert.deepEqual([saved().shape, saved().color, saved().pet, saved().custom], ['hexagon', 'hsl(30 68% 58%)', null, true]);
  assert.deepEqual(plain(chosenFaceShape(room.row)), { kind: 'classic', shape: 'hexagon' });
  assert.equal(room.row.color, 'hsl(30 68% 58%)');
  room.api.stageBotSheetAvatar({ kind: 'blobatar', seed: 'Writer', body: 'sun' });
  await room.api.saveBotProfileSheet();
  assert.deepEqual([saved().shape, saved().color, room.row.shape, room.row.color], ['blobatar:Writer:sun', null, 'blobatar:Writer:sun', '']);
  room.api.stageBotSheetAvatar({ kind: 'clear' });
  await room.api.saveBotProfileSheet();
  assert.deepEqual([saved().shape, saved().custom, room.row.shape], [null, null, '']);
  assert.equal(chosenFaceShape(room.row), null);
});

test('where Hermes cannot be changed the pet stays in this browser and the user is told', async () => {
  const room = await sheetRoom({ online: false });
  room.pickEmber();
  await room.api.saveBotProfileSheet();
  assert.equal(room.log.closed, 1);
  assert.deepEqual(room.log.statuses, [['warn', 'bot_mode.pet_saved_here_title']]);
  assert.deepEqual([room.pets.savedFor(HOME, 'writer').slug, room.pets.savedFor(HOME, 'writer').local], ['ember', true]);
  const again = await sheetRoom({ online: false });
  again.pickEmber();
  again.fields.title.value = 'Author';
  await again.api.saveBotProfileSheet();
  assert.equal(again.log.closed, 0);
  assert.match(again.log.warnings[0], /pet_saved_here.*could not save/);
});

test('a pet whose picture never came is not saved, and two quick saves write once', async () => {
  const room = await sheetRoom();
  room.pickEmber('');
  await room.api.saveBotProfileSheet();
  assert.deepEqual(room.server.calls, []);
  assert.equal(room.log.closed, 0);
  room.pickEmber();
  await Promise.all([room.api.saveBotProfileSheet(), room.api.saveBotProfileSheet()]);
  assert.equal(room.writes(WS_METHODS.profilesSetAsset).length, 1);
});

test('a renamed agent keeps its pet and a deleted one leaves none behind', async () => {
  const room = await sheetRoom();
  await room.pets.keep(HOME, 'writer', { ...EMBER, icon: PICTURE });
  await room.api.runBotSheetManage('rename', 'author');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(room.pets.savedFor(HOME, 'writer'), null);
  assert.equal(room.pets.savedFor(HOME, 'author').slug, 'ember');
  await room.pets.keep(HOME, 'writer', { ...EMBER, icon: PICTURE });
  await room.api.runBotSheetManage('delete');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(room.pets.savedFor(HOME, 'writer'), null);
});
