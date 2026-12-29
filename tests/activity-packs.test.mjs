import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { ACTIVITY_PACK_SPRITES } from '../extension/lib/activity-sprites.mjs';
import {
  ACTIVITY_KINDS,
  ACTIVITY_PACKS,
  ACTIVITY_PACK_STORAGE_KEY,
  ACTIVITY_SHOWCASE,
  ACTIVITY_STYLES,
  ACTIVITY_STYLE_STORAGE_KEY,
  DEFAULT_ACTIVITY_PACK,
  SESSION_LOADER_CYCLE,
  classifyStatusActivity,
  classifyToolActivity,
  normalizeActivityPack,
  readActivityDisplay,
  toolCallActivityKind,
} from '../extension/lib/activity-packs.mjs';
import {
  applyActivityDisplayToRoot,
  applyActivityPackToRoot,
  createActivityIcon,
  createSessionLoader,
  refreshActivityIcons,
  setActivityIcon,
  watchActivityVisibility,
} from '../extension/lib/activity-icon.mjs';
import { createActivityPackPicker } from '../extension/lib/activity-pack-settings.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import english from '../extension/lib/locales/en.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function dom({ reduced = false } = {}) {
  const window = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true }).window;
  window.matchMedia = (query) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} });
  return window;
}

function memoryArea(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
}

test('exactly three packs ship, each with every activity as eight 9x9 frames', () => {
  assert.deepEqual(Object.keys(ACTIVITY_PACK_SPRITES), ['cobalt-matrix', 'signal-minimal', 'pixel-pulse']);
  assert.deepEqual(ACTIVITY_PACKS, ['cobalt-matrix', 'signal-minimal', 'pixel-pulse']);
  assert.equal(DEFAULT_ACTIVITY_PACK, 'cobalt-matrix');
  for (const [pack, sprites] of Object.entries(ACTIVITY_PACK_SPRITES)) {
    assert.deepEqual(Object.keys(sprites).sort(), [...ACTIVITY_KINDS].sort(), pack);
    for (const kind of ACTIVITY_KINDS) {
      const frames = sprites[kind];
      assert.equal(frames.length, 8, `${pack} ${kind} frame count`);
      for (const frame of frames) {
        assert.equal(frame.length, 9, `${pack} ${kind} rows`);
        for (const row of frame) assert.match(row, /^[.1234]{9}$/, `${pack} ${kind} row ${row}`);
      }
      assert.ok(frames.some((frame) => frame.some((row) => /[1-4]/.test(row))), `${pack} ${kind} draws something`);
    }
  }
});

test('tool calls and status lines map to the activity they are doing', () => {
  assert.equal(classifyToolActivity('web_search'), 'searching');
  assert.equal(classifyToolActivity('browser_navigate'), 'browsing');
  assert.equal(classifyToolActivity('terminal'), 'coding');
  assert.equal(classifyToolActivity('write_file'), 'writing');
  assert.equal(classifyToolActivity('delegate_task'), 'delegating');
  assert.equal(classifyToolActivity('image_generate'), 'generating');
  assert.equal(classifyToolActivity('session_compact'), 'compacting');
  assert.equal(classifyToolActivity('frobnicate'), 'calling');
  assert.equal(classifyToolActivity('mystery', 'read notes.txt'), 'searching');
  assert.equal(classifyStatusActivity('brainstorming'), 'brainstorming');
  assert.equal(classifyStatusActivity(''), 'thinking');
  assert.equal(toolCallActivityKind({ rawName: 'web_search' }, 'running'), 'searching');
  assert.equal(toolCallActivityKind({ rawName: 'web_search' }, 'failed'), 'failed');
  assert.equal(normalizeActivityPack('something'), DEFAULT_ACTIVITY_PACK);
});

test('an activity icon draws eight frames of pixels in the chosen pack and swaps only when it changes', () => {
  const window = dom();
  const doc = window.document;
  applyActivityPackToRoot(doc.documentElement, 'signal-minimal');
  const icon = createActivityIcon(doc, { kind: 'searching', size: 20, label: 'Searching' });
  doc.body.append(icon);
  assert.equal(icon.dataset.pack, 'signal-minimal');
  assert.equal(icon.dataset.activity, 'searching');
  assert.equal(icon.style.getPropertyValue('--activity-size'), '20px');
  assert.equal(icon.getAttribute('role'), 'img');
  assert.equal(icon.getAttribute('aria-label'), 'Searching');
  assert.equal(icon.title, 'Searching');
  const frames = icon.querySelectorAll('svg > g.activity-frame');
  assert.equal(frames.length, 8);
  const expected = ACTIVITY_PACK_SPRITES['signal-minimal'].searching[0].join('').replace(/\./g, '').length;
  assert.equal(frames[0].querySelectorAll('rect').length, expected);
  const rest = [...frames].filter((frame) => frame.classList.contains('rest'));
  assert.equal(rest.length, 1, 'one frame is the still frame');
  const counts = [...frames].map((frame) => frame.querySelectorAll('rect').length);
  assert.equal(rest[0].querySelectorAll('rect').length, Math.max(...counts), 'the still frame is the fullest one, so a finished or reduced-motion icon reads clearly');
  const firstSvg = icon.querySelector('svg');
  assert.equal(setActivityIcon(icon, { kind: 'searching', pack: 'signal-minimal' }), false);
  assert.equal(setActivityIcon(icon, { kind: 'coding' }), true);
  assert.equal(icon.querySelector('svg'), firstSvg, 'the svg is kept, only its frames change');
  assert.equal(icon.dataset.activity, 'coding');
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji', pack: 'signal-minimal' });
  assert.equal(createActivityIcon(doc, { kind: 'thinking' }), null, 'kaomoji draws no pixels');
  assert.ok(createActivityIcon(doc, { kind: 'thinking', fixedPack: true }), 'a Settings preview still draws its pack');
  applyActivityDisplayToRoot(doc.documentElement, { style: 'packs', pack: 'signal-minimal' });
  const hidden = createActivityIcon(doc, { kind: 'thinking' });
  assert.equal(hidden.getAttribute('aria-hidden'), 'true');
});

test('changing the pack redraws every live icon but leaves the Settings preview cards alone', () => {
  const window = dom();
  const doc = window.document;
  const live = createActivityIcon(doc, { kind: 'writing', pack: 'cobalt-matrix' });
  const preview = createActivityIcon(doc, { kind: 'writing', pack: 'cobalt-matrix', fixedPack: true });
  doc.body.append(live, preview);
  assert.equal(refreshActivityIcons(doc, 'signal-minimal'), 1);
  assert.equal(live.dataset.pack, 'signal-minimal');
  assert.equal(preview.dataset.pack, 'cobalt-matrix');
});

test('icons pause while the panel is hidden', () => {
  const window = dom();
  const doc = window.document;
  let hidden = false;
  Object.defineProperty(doc, 'hidden', { get: () => hidden, configurable: true });
  watchActivityVisibility(doc);
  assert.equal(doc.documentElement.dataset.activityPaused, undefined);
  hidden = true;
  doc.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(doc.documentElement.dataset.activityPaused, 'true');
  hidden = false;
  doc.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(doc.documentElement.dataset.activityPaused, undefined);
  const css = read('extension/lib/activity-icon.css');
  assert.match(css, /html\[data-activity-paused\] \.activity-icon \.activity-frame \{ animation-play-state: paused; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.activity-icon \.activity-frame \{ animation: none; opacity: 0; \}\s*\.activity-icon \.rest \{ opacity: 1; \}/);
  assert.match(css, /\.activity-icon\[data-still\] \.rest \{ opacity: 1; \}/);
  assert.match(css, /html\[data-hermes-mode="light"\] \.activity-icon \{[^}]*--activity-c1: color-mix\(in srgb, var\(--activity-hue\) 62%, var\(--hermes-ink, #000\) 38%\);/, 'light themes draw every tone with some ink so a pale accent stays readable');
  assert.match(css, /\.session-loader-activity \{\s*color: color-mix\(in srgb, var\(--hermes-accent, var\(--hermes-ink\)\) 58%, var\(--hermes-ink\) 42%\);/);
});

test('the session loader steps through loading, thinking, searching, writing and coding with the pack icon alone', () => {
  const window = dom();
  const doc = window.document;
  const loader = createSessionLoader(doc, { pack: 'cobalt-matrix', title: 'Opening session', detail: 'Launch plan', t: (key) => `#${key}`, stepMs: 60_000 });
  doc.body.append(loader.node);
  const icon = loader.node.querySelector('.activity-icon');
  assert.equal(icon.style.getPropertyValue('--activity-size'), '56px');
  assert.equal(loader.node.querySelector('.session-loader-title').textContent, 'Opening session');
  assert.equal(loader.node.querySelector('.session-loader-detail').textContent, 'Launch plan');
  assert.equal(loader.node.querySelector('.session-loader-face'), null, 'the pack icon never shares the stage with a face');
  const seen = [];
  for (let index = 0; index < SESSION_LOADER_CYCLE.length; index += 1) {
    seen.push(icon.dataset.activity);
    assert.equal(loader.node.querySelector('.session-loader-activity').textContent, `#activity.kind.${icon.dataset.activity}`);
    loader.advance();
  }
  assert.deepEqual(seen, [...SESSION_LOADER_CYCLE]);
  loader.stop();
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji' });
  const packLoader = createSessionLoader(doc, { stepMs: 60_000, t: (key) => `#${key}` });
  doc.body.append(packLoader.node);
  assert.ok(packLoader.node.querySelector('.activity-icon'), 'loaders keep the pack when the thinking bubble uses kaomoji');
  assert.equal(packLoader.node.querySelector('.session-loader-face'), null);
  packLoader.stop();
  packLoader.node.remove();
});

test('the session loader stops its timer once it leaves the page, and never starts one for reduced motion', async () => {
  const window = dom();
  const doc = window.document;
  const loader = createSessionLoader(doc, { stepMs: 15 });
  doc.body.append(loader.node);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(loader.step > 0, 'it moves while shown');
  loader.node.remove();
  await new Promise((resolve) => setTimeout(resolve, 40));
  const after = loader.step;
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(loader.step, after, 'it stops after it is removed');
  const still = dom({ reduced: true });
  const quiet = createSessionLoader(still.document, { stepMs: 10 });
  still.document.body.append(quiet.node);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(quiet.step, 0);
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji' });
  const packs = createSessionLoader(doc, { stepMs: 60_000 });
  assert.ok(packs.node.querySelector('.activity-icon'));
  assert.equal(packs.node.querySelector('.session-loader-stage').dataset.faces, undefined);
  packs.stop();
});

test('Settings offers Activity packs or Kaomoji as cards, then a card for each pack, and saves the choice', async (t) => {
  const window = dom();
  const doc = window.document;
  const styleContainer = doc.createElement('div');
  const section = doc.createElement('div');
  const container = doc.createElement('div');
  section.append(container);
  doc.body.append(styleContainer, section);
  const live = createActivityIcon(doc, { kind: 'thinking', pack: 'cobalt-matrix' });
  doc.body.append(live);
  const storage = memoryArea({ [ACTIVITY_PACK_STORAGE_KEY]: 'signal-minimal', [ACTIVITY_STYLE_STORAGE_KEY]: 'packs' });
  const changes = [];
  const picker = createActivityPackPicker({ doc, container, styleContainer, packSection: section, storage, t: (key) => `#${key}`, onChange: (display) => changes.push({ ...display }) });
  t.after(() => picker.stop());
  assert.deepEqual(await picker.init(), { style: 'packs', pack: 'signal-minimal' });
  assert.equal(doc.documentElement.dataset.activityPack, 'signal-minimal');
  assert.equal(doc.documentElement.dataset.activityStyle, 'packs');
  assert.equal(live.dataset.pack, 'signal-minimal');
  const styles = [...styleContainer.querySelectorAll('[data-activity-style-choice]')];
  assert.deepEqual(styles.map((card) => card.dataset.activityStyleChoice), ['packs', 'kaomoji']);
  assert.equal(styles[0].querySelector('strong').textContent, '#activity.style.packs');
  assert.equal(styles[0].querySelector('.activity-style-phrase').textContent, '#activity.phrase.wondering');
  assert.equal(styles[0].querySelector('.activity-icon').dataset.pack, 'signal-minimal', 'the packs card previews the chosen pack');
  assert.equal(styles[0].querySelector('.activity-pack-face'), null);
  assert.ok(styles[1].querySelector('.activity-pack-face').textContent);
  assert.equal(styles[1].querySelector('.activity-icon'), null, 'the kaomoji card never shows a pack icon');
  const cards = [...container.querySelectorAll('[data-activity-pack-choice]')];
  assert.deepEqual(cards.map((card) => card.dataset.activityPackChoice), ACTIVITY_PACKS);
  for (const card of cards) {
    const icons = [...card.querySelectorAll('.activity-icon')];
    assert.deepEqual(icons.map((icon) => icon.dataset.activity), ACTIVITY_SHOWCASE);
    assert.ok(icons.every((icon) => icon.dataset.pack === card.dataset.activityPackChoice && icon.dataset.fixedPack === 'true' && !icon.dataset.still));
  }
  assert.equal(cards[0].querySelector('strong').textContent, '#activity.pack.cobalt-matrix');
  assert.equal(cards[1].getAttribute('aria-checked'), 'true');
  assert.equal(section.hidden, false);
  cards[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(storage.data[ACTIVITY_PACK_STORAGE_KEY], 'cobalt-matrix');
  assert.equal(styles[0].querySelector('.activity-icon').dataset.pack, 'cobalt-matrix');
  styles[1].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(storage.data[ACTIVITY_STYLE_STORAGE_KEY], 'kaomoji');
  assert.equal(storage.data[ACTIVITY_PACK_STORAGE_KEY], 'cobalt-matrix', 'the pack is kept for when packs come back');
  assert.equal(doc.documentElement.dataset.activityStyle, 'kaomoji');
  assert.equal(styles[1].getAttribute('aria-checked'), 'true');
  assert.equal(section.hidden, false, 'the pack cards stay, since loading screens still use the pack');
  assert.deepEqual(changes, [{ style: 'packs', pack: 'cobalt-matrix' }, { style: 'kaomoji', pack: 'cobalt-matrix' }]);
  assert.equal(picker.storageChanged({ [ACTIVITY_STYLE_STORAGE_KEY]: { newValue: 'packs' } }, 'local'), true);
  assert.equal(doc.documentElement.dataset.activityStyle, 'packs');
  assert.equal(section.hidden, false);
  assert.equal(picker.storageChanged({ other: { newValue: 1 } }, 'local'), false);
});

test('a saved pick survives the move to the new setting, and the old faces only pick becomes Kaomoji', async () => {
  const faces = memoryArea({ [ACTIVITY_PACK_STORAGE_KEY]: 'faces' });
  assert.deepEqual(await readActivityDisplay(faces), { style: 'kaomoji', pack: DEFAULT_ACTIVITY_PACK });
  assert.deepEqual(faces.data, { [ACTIVITY_PACK_STORAGE_KEY]: DEFAULT_ACTIVITY_PACK, [ACTIVITY_STYLE_STORAGE_KEY]: 'kaomoji' });
  const signal = memoryArea({ [ACTIVITY_PACK_STORAGE_KEY]: 'signal-minimal' });
  assert.deepEqual(await readActivityDisplay(signal), { style: 'packs', pack: 'signal-minimal' });
  assert.deepEqual(signal.data, { [ACTIVITY_PACK_STORAGE_KEY]: 'signal-minimal', [ACTIVITY_STYLE_STORAGE_KEY]: 'packs' });
  const fresh = memoryArea();
  assert.deepEqual(await readActivityDisplay(fresh), { style: 'packs', pack: DEFAULT_ACTIVITY_PACK });
  assert.deepEqual(fresh.data, {}, 'nothing is written for someone who never picked');
  const odd = memoryArea({ [ACTIVITY_STYLE_STORAGE_KEY]: 'both', [ACTIVITY_PACK_STORAGE_KEY]: 'pixel-anything' });
  assert.deepEqual(await readActivityDisplay(odd), { style: 'packs', pack: DEFAULT_ACTIVITY_PACK });
  const kept = memoryArea({ [ACTIVITY_STYLE_STORAGE_KEY]: 'kaomoji', [ACTIVITY_PACK_STORAGE_KEY]: 'signal-minimal' });
  assert.deepEqual(await readActivityDisplay(kept), { style: 'kaomoji', pack: 'signal-minimal' });
  const broken = { async get() { throw new Error('locked'); } };
  assert.deepEqual(await readActivityDisplay(broken), { style: 'packs', pack: DEFAULT_ACTIVITY_PACK });
});

test('every activity string is translated in all 21 locales', async () => {
  const keys = Object.keys(english).filter((key) => key.startsWith('activity.'));
  for (const kind of ACTIVITY_KINDS) assert.ok(keys.includes(`activity.kind.${kind}`), kind);
  for (const pack of ACTIVITY_PACKS) assert.ok(keys.includes(`activity.pack.${pack}`) && keys.includes(`activity.pack.${pack}_hint`), pack);
  for (const style of ACTIVITY_STYLES) assert.ok(keys.includes(`activity.style.${style}`) && keys.includes(`activity.style.${style}_hint`), style);
  assert.ok(!keys.includes('activity.pack.faces'), 'faces is a style now, not a pack');
  assert.equal(SUPPORTED_LOCALES.length, 21);
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    for (const key of keys) assert.ok(String(messages[key] || '').trim(), `${locale.id} ${key}`);
    if (locale.id !== 'en') {
      for (const key of ['activity.setting_title', 'activity.kind.searching', 'activity.opening_session', 'activity.style.packs', 'activity.style.kaomoji_hint', 'activity.phrase.wondering']) {
        assert.notEqual(messages[key], english[key], `${locale.id} translates ${key}`);
      }
    }
    assert.match(messages['activity.opening_agent'], /\{name\}/);
  }
});

test('no other pack ships: no feather pack in any activity file', () => {
  for (const path of ['extension/lib/activity-sprites.mjs', 'extension/lib/activity-packs.mjs', 'extension/lib/activity-icon.mjs', 'extension/lib/activity-pack-settings.mjs', 'extension/lib/activity-icon.css']) {
    assert.doesNotMatch(read(path), /feather/i, path);
  }
});

test('Pixel Pulse draws each kind of work in its own four tones', () => {
  const css = read('extension/lib/activity-icon.css');
  for (const kind of ACTIVITY_KINDS.filter((kind) => kind !== 'loading')) {
    assert.match(css, new RegExp(`\\.activity-icon\\[data-pack="pixel-pulse"\\]\\[data-activity="${kind}"\\] \\{[^}]*--activity-c1: #[0-9a-f]{6};[^}]*--activity-c4: #[0-9a-f]{6};`), kind);
  }
  const window = dom();
  const icon = createActivityIcon(window.document, { kind: 'browsing', pack: 'pixel-pulse' });
  assert.equal(icon.dataset.pack, 'pixel-pulse');
  assert.equal(icon.querySelectorAll('svg > g.activity-frame').length, 8);
});

test('the Settings preview faces only tick while the cards are on screen', async (t) => {
  const window = dom();
  const doc = window.document;
  const observers = [];
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.targets = []; }
  };
  const timers = new Set();
  const setInterval = window.setInterval.bind(window);
  const clearInterval = window.clearInterval.bind(window);
  window.setInterval = (fn, ms) => { const id = setInterval(fn, ms); timers.add(id); return id; };
  window.clearInterval = (id) => { timers.delete(id); clearInterval(id); };
  const styleContainer = doc.createElement('div');
  const container = doc.createElement('div');
  doc.body.append(styleContainer, container);
  const picker = createActivityPackPicker({ doc, container, styleContainer, storage: memoryArea() });
  t.after(() => picker.stop());
  await picker.init();
  assert.equal(timers.size, 0, 'nothing ticks before the cards are seen');
  assert.equal(observers.length, 1);
  assert.equal(observers[0].targets[0], styleContainer);
  observers[0].callback([{ isIntersecting: true }]);
  assert.equal(timers.size, 1, 'the faces tick once the cards show');
  observers[0].callback([{ isIntersecting: true }]);
  assert.equal(timers.size, 1, 'showing again does not start a second timer');
  observers[0].callback([{ isIntersecting: false }]);
  assert.equal(timers.size, 0, 'hidden cards stop the timer');
  observers[0].callback([{ isIntersecting: true }]);
  picker.stop();
  assert.equal(timers.size, 0);
  assert.deepEqual(observers[0].targets, [], 'stop lets go of the cards');
});

test('the pack picker keeps no unread state on its section', async (t) => {
  const window = dom();
  const doc = window.document;
  const section = doc.createElement('div');
  const container = doc.createElement('div');
  section.append(container);
  doc.body.append(section);
  const picker = createActivityPackPicker({ doc, container, packSection: section, storage: memoryArea() });
  t.after(() => picker.stop());
  await picker.init();
  assert.deepEqual(Object.keys(section.dataset), []);
});
