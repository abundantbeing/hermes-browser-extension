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
  DEFAULT_ACTIVITY_PACK,
  SESSION_LOADER_CYCLE,
  classifyStatusActivity,
  classifyToolActivity,
  normalizeActivityPack,
  readActivityPack,
  toolCallActivityKind,
} from '../extension/lib/activity-packs.mjs';
import {
  applyActivityPackToRoot,
  createActivityIcon,
  createSessionLoader,
  refreshActivityIcons,
  setActivityIcon,
  watchActivityVisibility,
} from '../extension/lib/activity-icon.mjs';
import { createActivityPackPicker } from '../extension/lib/activity-pack-settings.mjs';
import { CLASSIC_THINKING_FACES } from '../extension/lib/thinking-faces.mjs';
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
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(values) { Object.assign(data, values); },
  };
}

test('only packs drawn for this project ship, each with every activity as eight 9x9 frames', () => {
  assert.deepEqual(Object.keys(ACTIVITY_PACK_SPRITES), ['cobalt-matrix', 'signal-minimal']);
  assert.deepEqual(ACTIVITY_PACKS, ['cobalt-matrix', 'signal-minimal', 'faces']);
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
  assert.equal(createActivityIcon(doc, { kind: 'thinking', pack: 'faces' }), null, 'faces only draws no pixels');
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

test('the session loader steps through loading, thinking, searching, writing and coding with a kaomoji face', () => {
  const window = dom();
  const doc = window.document;
  const loader = createSessionLoader(doc, { pack: 'cobalt-matrix', title: 'Opening session', detail: 'Launch plan', t: (key) => `#${key}`, stepMs: 60_000 });
  doc.body.append(loader.node);
  const icon = loader.node.querySelector('.activity-icon');
  assert.equal(icon.style.getPropertyValue('--activity-size'), '56px');
  assert.equal(loader.node.querySelector('.session-loader-title').textContent, 'Opening session');
  assert.equal(loader.node.querySelector('.session-loader-detail').textContent, 'Launch plan');
  const seen = [];
  const faces = [];
  for (let index = 0; index < SESSION_LOADER_CYCLE.length; index += 1) {
    seen.push(icon.dataset.activity);
    faces.push(loader.node.querySelector('.session-loader-face').textContent);
    assert.equal(loader.node.querySelector('.session-loader-activity').textContent, `#activity.kind.${icon.dataset.activity}`);
    loader.advance();
  }
  assert.deepEqual(seen, [...SESSION_LOADER_CYCLE]);
  assert.equal(new Set(faces).size, SESSION_LOADER_CYCLE.length);
  for (const face of faces) assert.ok(CLASSIC_THINKING_FACES.includes(face));
  loader.stop();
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
  const faces = createSessionLoader(doc, { pack: 'faces', stepMs: 60_000 });
  assert.equal(faces.node.querySelector('.activity-icon'), null);
  assert.equal(faces.node.querySelector('.session-loader-stage').dataset.faces, 'true');
  faces.stop();
});

test('Settings offers each pack as a card that animates its showcase activities, and saves the choice', async () => {
  const window = dom();
  const doc = window.document;
  const container = doc.createElement('div');
  doc.body.append(container);
  const live = createActivityIcon(doc, { kind: 'thinking', pack: 'cobalt-matrix' });
  doc.body.append(live);
  const storage = memoryArea({ [ACTIVITY_PACK_STORAGE_KEY]: 'signal-minimal' });
  const changes = [];
  const picker = createActivityPackPicker({ doc, container, storage, t: (key) => `#${key}`, onChange: (pack) => changes.push(pack) });
  assert.equal(await picker.init(), 'signal-minimal');
  assert.equal(doc.documentElement.dataset.activityPack, 'signal-minimal');
  assert.equal(live.dataset.pack, 'signal-minimal');
  const cards = [...container.querySelectorAll('[data-activity-pack-choice]')];
  assert.deepEqual(cards.map((card) => card.dataset.activityPackChoice), ACTIVITY_PACKS);
  for (const card of cards.slice(0, 2)) {
    const icons = [...card.querySelectorAll('.activity-icon')];
    assert.deepEqual(icons.map((icon) => icon.dataset.activity), ACTIVITY_SHOWCASE);
    assert.ok(icons.every((icon) => icon.dataset.pack === card.dataset.activityPackChoice && icon.dataset.fixedPack === 'true' && !icon.dataset.still));
  }
  assert.ok(cards[2].querySelector('.activity-pack-face').textContent);
  assert.equal(cards[0].querySelector('strong').textContent, '#activity.pack.cobalt-matrix');
  assert.equal(cards[1].getAttribute('aria-checked'), 'true');
  cards[2].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(storage.data[ACTIVITY_PACK_STORAGE_KEY], 'faces');
  assert.equal(doc.documentElement.dataset.activityPack, 'faces');
  assert.equal(cards[2].getAttribute('aria-checked'), 'true');
  assert.deepEqual(changes, ['faces']);
  assert.equal(picker.storageChanged({ [ACTIVITY_PACK_STORAGE_KEY]: { newValue: 'cobalt-matrix' } }, 'local'), true);
  assert.equal(doc.documentElement.dataset.activityPack, 'cobalt-matrix');
  assert.equal(await readActivityPack(memoryArea({ [ACTIVITY_PACK_STORAGE_KEY]: 'pixel-anything' })), DEFAULT_ACTIVITY_PACK);
  picker.stop();
});

test('every activity string is translated in all 21 locales', async () => {
  const keys = Object.keys(english).filter((key) => key.startsWith('activity.'));
  for (const kind of ACTIVITY_KINDS) assert.ok(keys.includes(`activity.kind.${kind}`), kind);
  for (const pack of ACTIVITY_PACKS) assert.ok(keys.includes(`activity.pack.${pack}`) && keys.includes(`activity.pack.${pack}_hint`), pack);
  assert.equal(SUPPORTED_LOCALES.length, 21);
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await loadLocaleMessages(locale.id);
    for (const key of keys) assert.ok(String(messages[key] || '').trim(), `${locale.id} ${key}`);
    if (locale.id !== 'en') {
      for (const key of ['activity.setting_title', 'activity.kind.searching', 'activity.opening_session', 'activity.pack.faces']) {
        assert.notEqual(messages[key], english[key], `${locale.id} translates ${key}`);
      }
    }
    assert.match(messages['activity.opening_agent'], /\{name\}/);
  }
});

test('only the two original packs and the faces choice are named in the shipped files', () => {
  for (const path of ['extension/lib/activity-sprites.mjs', 'extension/lib/activity-packs.mjs', 'extension/lib/activity-icon.mjs', 'extension/lib/activity-pack-settings.mjs', 'extension/lib/activity-icon.css']) {
    const source = read(path);
    assert.doesNotMatch(source, /feather|pixel-pulse/i, path);
  }
});
