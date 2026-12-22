import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { PET_PAGE } from '../extension/lib/pet-gallery.mjs';
import { createPetPicker } from '../extension/lib/pet-picker.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const markup = html.slice(html.indexOf('<details class="bot-mode-pet-picker"'), html.indexOf('</details>', html.indexOf('id="botModePetPicker"')) + 10);
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const PETS = [['sprout', 'Sprout'], ['ember', 'Ember'], ['drift', 'Drift'], ['moss', 'Moss Ember']].map(([slug, displayName]) => ({ slug, displayName }));

function pickerRoom({ answers = [{ state: 'ready', pets: PETS }], chosen = null, pictures = {}, locale = (key, values) => (values ? `${key} ${Object.values(values).join(' ')}` : key) } = {}) {
  const { window } = new JSDOM(`<!doctype html><body>${markup}</body>`, { pretendToBeVisual: true });
  const { document } = window;
  const $ = (id) => document.getElementById(id);
  const log = { loads: [], stops: 0, thumbs: [], refreshes: 0, picks: [], removes: [], choice: chosen };
  const pets = {
    gallery: {
      load: async ({ onUpdate, ...scope }) => {
        log.loads.push(scope);
        onUpdate(answers[Math.min(log.loads.length, answers.length) - 1]);
      },
      stop: () => { log.stops += 1; },
    },
    thumbs: { get: async (pet) => { log.thumbs.push(pet.slug); return ''; }, clear() {} },
    refresh: () => { log.refreshes += 1; },
    pictureOf: async (pet) => ({ picture: pictures[pet.slug] ?? 'data:image/png;base64,AAAA', shared: true }),
  };
  const picker = createPetPicker({
    root: $('botModePetPicker'),
    search: $('botModePetSearch'),
    grid: $('botModePetGrid'),
    hint: $('botModePetHint'),
    retry: $('botModePetRetry'),
    summary: $('botModePetSummaryValue'),
    pets,
    t: locale,
    scope: () => ({ gateway: 'home', profile: 'writer' }),
    chosen: () => log.choice,
    normalFace: (host) => { host.textContent = 'face'; },
    onPick: (pick) => { log.picks.push(pick.pet.slug); log.before = log.choice; log.choice = pick.pet; },
    onRemove: ({ failed = false } = {}) => { log.removes.push(failed); log.choice = failed ? log.before : null; },
  });
  const tiles = () => [...$('botModePetGrid').querySelectorAll('.pet-tile')];
  const tile = (slug) => tiles().find((entry) => entry.dataset.slug === slug);
  const marked = () => tiles().filter((entry) => entry.getAttribute('aria-selected') === 'true').map((entry) => entry.dataset.slug);
  return { window, document, $, log, picker, tiles, tile, marked };
}

test('opening the picker loads the list for this agent, with the normal face first and marked', async () => {
  const view = pickerRoom();
  await view.picker.load();
  assert.deepEqual(view.log.loads, [{ gateway: 'home', profile: 'writer', force: false }]);
  assert.deepEqual(view.tiles().map((tile) => tile.dataset.slug), ['', 'sprout', 'ember', 'drift', 'moss']);
  assert.deepEqual(view.marked(), ['']);
  assert.equal(view.$('botModePetHint').textContent, 'bot_mode.pet_count 4');
  assert.equal(view.$('botModePetRetry').hidden, true);
  assert.equal(view.tile('ember').querySelector('.pet-tile-name').textContent, 'Ember');
});

test('search finds parts of names after a short pause and says when nothing fits', async () => {
  const view = pickerRoom();
  await view.picker.load();
  const search = view.$('botModePetSearch');
  search.value = 'emb';
  search.dispatchEvent(new view.window.Event('input'));
  assert.equal(view.tiles().length, 5);
  await wait(110);
  assert.deepEqual(view.tiles().map((tile) => tile.dataset.slug), ['ember', 'moss']);
  search.value = 'zzz';
  search.dispatchEvent(new view.window.Event('input'));
  await wait(110);
  assert.equal(view.$('botModePetHint').textContent, 'bot_mode.pet_no_match');
  assert.equal(view.tiles().length, 0);
});

test('a click marks the pet at once, and the normal face takes it off again', async () => {
  const view = pickerRoom();
  await view.picker.load();
  view.tile('ember').click();
  assert.deepEqual(view.marked(), ['ember']);
  assert.equal(view.$('botModePetSummaryValue').textContent, 'Ember');
  await wait();
  view.tile('ember').click();
  assert.deepEqual(view.log.picks, ['ember']);
  view.tile('').click();
  assert.deepEqual(view.log.removes, [false]);
  assert.deepEqual(view.marked(), ['']);
  assert.equal(view.$('botModePetSummaryValue').textContent, 'bot_mode.pet_none');
  view.tile('').click();
  assert.deepEqual(view.log.removes, [false]);
});

test('a pet that cannot be loaded goes back to the last choice and says so', async () => {
  const view = pickerRoom({ chosen: PETS[0], pictures: { ember: '' } });
  await view.picker.load();
  assert.deepEqual(view.marked(), ['sprout']);
  view.tile('ember').click();
  await wait(5);
  assert.deepEqual(view.log.removes, [true]);
  assert.deepEqual(view.marked(), ['sprout']);
  assert.equal(view.$('botModePetHint').textContent, 'bot_mode.pet_unavailable Ember');
  view.tile('drift').click();
  await wait(5);
  assert.deepEqual(view.marked(), ['drift']);
  assert.equal(view.log.removes.length, 1);
});

test('a slow pet that fails never undoes a newer pick', async () => {
  const view = pickerRoom({ pictures: { ember: '' } });
  await view.picker.load();
  view.tile('ember').click();
  view.tile('drift').click();
  await wait(5);
  assert.deepEqual(view.log.removes, []);
  assert.deepEqual(view.marked(), ['drift']);
});

test('out of reach it says what is shown and offers another try', async () => {
  const view = pickerRoom({ answers: [{ state: 'failed', pets: [] }, { state: 'saved', pets: PETS.slice(0, 2) }, { state: 'failed', pets: PETS.slice(0, 1) }, { state: 'ready', pets: PETS }] });
  const hint = view.$('botModePetHint');
  const retry = view.$('botModePetRetry');
  await view.picker.load();
  assert.deepEqual([hint.textContent, retry.hidden, view.tiles().length], ['bot_mode.pet_gallery_failed', false, 1]);
  retry.click();
  await wait();
  assert.deepEqual([hint.textContent, retry.hidden, view.tiles().length], ['bot_mode.pet_offline_saved', false, 3]);
  retry.click();
  await wait();
  assert.equal(hint.textContent, 'bot_mode.pet_offline_installed');
  retry.click();
  await wait();
  assert.deepEqual([hint.textContent, retry.hidden], ['bot_mode.pet_count 4', true]);
  assert.equal(view.log.refreshes, 3);
  assert.ok(view.log.loads.slice(1).every((load) => load.force));
});

test('a long list is drawn in pages and one tile at a time takes the Tab key', async () => {
  const many = Array.from({ length: PET_PAGE * 2 }, (_, index) => ({ slug: `pet-${index}`, displayName: `Pet ${index}` }));
  const view = pickerRoom({ answers: [{ state: 'ready', pets: many }], chosen: many[3] });
  await view.picker.load();
  assert.equal(view.tiles().length, PET_PAGE + 1);
  assert.ok(view.document.querySelector('.pet-grid-end'));
  assert.deepEqual(view.tiles().filter((tile) => tile.tabIndex === 0).map((tile) => tile.dataset.slug), ['pet-3']);
  view.tile('pet-3').focus();
  view.document.activeElement.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
  assert.equal(view.document.activeElement.dataset.slug, `pet-${PET_PAGE - 1}`);
  view.document.activeElement.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
  assert.equal(view.document.activeElement.dataset.slug, '');
});

test('every tile keeps its place for the picture, so nothing jumps while pictures load', async () => {
  const view = pickerRoom();
  await view.picker.load();
  await wait(5);
  assert.deepEqual([...new Set(view.log.thumbs)].sort(), ['drift', 'ember', 'moss', 'sprout']);
  assert.equal(view.tile('ember').querySelector('.pet-tile-art').dataset.state, 'missing');
  const css = readFileSync(new URL('../extension/lib/pets.css', import.meta.url), 'utf8');
  assert.match(css, /\.pet-tile-art \{[^}]*width: 48px;[^}]*height: 52px;/);
});

test('closing Edit profile empties the picker', async () => {
  const view = pickerRoom({ chosen: PETS[1] });
  await view.picker.load();
  view.picker.reset();
  assert.equal(view.tiles().length, 0);
  assert.equal(view.$('botModePetHint').textContent, '');
  assert.equal(view.$('botModePetSearch').value, '');
  assert.equal(view.$('botModePetPicker').open, false);
});

test('pet tiles keep their full height when the list scrolls', () => {
  const css = readFileSync(new URL('../extension/lib/pets.css', import.meta.url), 'utf8');
  const grid = css.match(/\.pet-grid \{[^}]*\}/)[0];
  assert.match(grid, /max-height: \d+px;/);
  assert.match(grid, /grid-auto-rows: max-content;/);
});
