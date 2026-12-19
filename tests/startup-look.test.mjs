import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import {
  DEFAULT_LOADING_STYLE,
  LOADING_STYLE_STORAGE_KEY,
  applyLoadingStyle,
  createLoadingStyleControl,
  createStartupWing,
  normalizeLoadingStyle,
  readLoadingStyleHint,
  startupStepRows,
  writeLoadingStyleHint,
} from '../extension/lib/startup-look.mjs';
import { createStartupScreen } from '../extension/lib/startup-screen.mjs';
import { deriveStartupView, initialStartupReadiness, reduceStartupReadiness } from '../extension/lib/readiness.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const css = read('extension/lib/new-look-startup.css');

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return { data, getItem: (key) => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); } };
};
const memoryArea = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const STEPS = ['settings', 'gateway', 'capabilities', 'models', 'selectedModel', 'skills', 'profiles', 'sessions', 'sessionBinding'];

test('the loading style is the logo unless the wing was chosen', () => {
  assert.equal(DEFAULT_LOADING_STYLE, 'logo');
  assert.equal(normalizeLoadingStyle('wing'), 'wing');
  assert.equal(normalizeLoadingStyle('logo'), 'logo');
  assert.equal(normalizeLoadingStyle('spinner'), 'logo');
  assert.equal(normalizeLoadingStyle(undefined), 'logo');
  const storage = memoryStorage();
  assert.equal(readLoadingStyleHint(storage), 'logo');
  assert.equal(writeLoadingStyleHint('wing', storage), true);
  assert.equal(storage.data[LOADING_STYLE_STORAGE_KEY], 'wing');
  assert.equal(readLoadingStyleHint(storage), 'wing');
  assert.equal(readLoadingStyleHint({ getItem() { throw new Error('blocked'); } }), 'logo');
  const root = { dataset: {} };
  assert.equal(applyLoadingStyle(root, 'wing'), 'wing');
  assert.equal(root.dataset.loadingStyle, 'wing');
});

test('the head script picks the saved loading screen before the first paint', () => {
  const boot = read('extension/startup-look-boot.js');
  assert.match(html, /<script src="panel-style-boot\.js"><\/script>\s*<script src="startup-look-boot\.js"><\/script>/);
  for (const [saved, expected] of [['wing', 'wing'], ['logo', 'logo'], [null, 'logo'], ['other', 'logo']]) {
    const documentElement = { dataset: {} };
    vm.runInNewContext(boot, { document: { documentElement }, globalThis: { localStorage: { getItem: () => saved } } });
    assert.equal(documentElement.dataset.loadingStyle, expected);
  }
  const documentElement = { dataset: {} };
  vm.runInNewContext(boot, { document: { documentElement }, globalThis: { get localStorage() { throw new Error('denied'); } } });
  assert.equal(documentElement.dataset.loadingStyle, 'logo');
});

test('the step rail marks each check done, running, waiting or failed', () => {
  let state = initialStartupReadiness();
  let rows = startupStepRows(deriveStartupView(state));
  assert.deepEqual(rows.map((row) => row.key), STEPS);
  assert.equal(rows[0].state, 'active');
  assert.ok(rows.slice(1).every((row) => row.state === 'pending'));

  state = reduceStartupReadiness(state, { step: 'settings', status: 'ready' });
  state = reduceStartupReadiness(state, { step: 'gateway', status: 'active' });
  rows = startupStepRows(deriveStartupView(state), (text) => `t:${text}`);
  assert.deepEqual(rows.slice(0, 3).map((row) => row.state), ['done', 'active', 'pending']);
  assert.equal(rows[1].label, 't:Gateway transport');
  assert.equal(rows.filter((row) => row.state === 'active').length, 1, 'only one check runs at a time');

  const failed = reduceStartupReadiness(state, { step: 'gateway', status: 'unreachable', detail: 'down' });
  rows = startupStepRows(deriveStartupView(failed));
  assert.equal(rows[1].state, 'failed');
  assert.equal(rows.filter((row) => row.state === 'active').length, 0, 'a stopped screen shows no running check');

  const ready = STEPS.reduce((current, step) => reduceStartupReadiness(current, { step, status: 'ready' }), initialStartupReadiness());
  assert.ok(startupStepRows(deriveStartupView(ready)).every((row) => row.state === 'done'));
  assert.deepEqual(startupStepRows(null), []);
});

function mountScreen() {
  const markup = html.slice(html.indexOf('<section id="startupScreen"'), html.indexOf('</section>', html.indexOf('<section id="startupScreen"')) + 10);
  const dom = new JSDOM(`<!doctype html><html><body>${markup}</body></html>`);
  const { document } = dom.window;
  const $ = (id) => document.getElementById(id);
  const screen = createStartupScreen({
    root: $('startupScreen'),
    count: $('startupCount'),
    state: $('startupState'),
    label: $('startupLabel'),
    detail: $('startupDetail'),
    stepList: $('startupStepList'),
    actions: $('startupActions'),
    translate: (text) => text,
  });
  return { document, screen, root: $('startupScreen') };
}

test('the startup screen carries the wing and a step rail that follow each check', () => {
  const { screen, root } = mountScreen();
  const wing = root.querySelector('.startup-brand-lockup > .startup-wing');
  assert.ok(wing, 'the wing sits in the logo lockup');
  assert.equal(wing.getAttribute('aria-hidden'), 'true');
  assert.equal(wing.querySelectorAll('.startup-wing-trail').length, 3);
  assert.ok(wing.lastElementChild.classList.contains('startup-wing-mark'), 'the mark flies in front of its trail');
  const rail = root.querySelector('.startup-copy > .startup-rail');
  assert.ok(rail);
  assert.equal(rail.getAttribute('aria-hidden'), 'true', 'the screen-reader step list already reads each check');

  let state = initialStartupReadiness();
  screen.render({ ...deriveStartupView(state), visible: true });
  assert.equal(rail.children.length, 9);
  assert.equal(rail.children[0].dataset.state, 'active');
  assert.equal(rail.children[0].querySelector('.startup-rail-label').textContent, 'Settings');
  const first = rail.children[0];

  state = reduceStartupReadiness(state, { step: 'settings', status: 'ready' });
  screen.render({ ...deriveStartupView(state), visible: true });
  assert.equal(rail.children[0], first, 'rows are kept, only their state changes');
  assert.equal(rail.children[0].dataset.state, 'done');
  assert.equal(rail.children[1].dataset.state, 'active');

  const ready = STEPS.reduce((current, step) => reduceStartupReadiness(current, { step, status: 'ready' }), initialStartupReadiness());
  screen.render(deriveStartupView(ready));
  assert.ok([...rail.children].every((item) => item.dataset.state === 'done'));
  assert.ok(root.classList.contains('is-ready'));
});

test('createStartupWing builds a decorative wing with numbered trail layers', () => {
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  const wing = createStartupWing(document);
  const trails = [...wing.querySelectorAll('.startup-wing-trail')].map((node) => node.style.getPropertyValue('--trail'));
  assert.deepEqual(trails, ['3', '2', '1']);
});

test('Settings offers the two loading screens and saves the choice', async () => {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const grid = document.getElementById('loadingStyleGrid');
  assert.equal(grid.getAttribute('role'), 'radiogroup');
  assert.equal(grid.getAttribute('data-i18n-aria-label'), 'loading_style.label');
  const choices = [...grid.querySelectorAll('[data-loading-style-choice]')];
  assert.deepEqual(choices.map((button) => button.dataset.loadingStyleChoice), ['logo', 'wing']);
  for (const button of choices) {
    assert.equal(button.getAttribute('role'), 'radio');
    assert.ok(button.querySelector('.loading-style-swatch'), 'each choice draws what it shows');
    assert.ok(button.getAttribute('data-i18n-title'), 'each choice explains itself on hover');
  }

  const root = document.documentElement;
  const storage = memoryStorage();
  const area = memoryArea({ [LOADING_STYLE_STORAGE_KEY]: 'wing' });
  const control = createLoadingStyleControl({ grid, root, storageArea: area, storage });
  assert.equal(control.style, 'logo');
  assert.equal(root.dataset.loadingStyle, 'logo');
  assert.equal(grid.querySelector('[data-loading-style-choice="logo"]').getAttribute('aria-checked'), 'true');

  await control.load();
  assert.equal(control.style, 'wing', 'the stored choice wins over the hint');
  assert.equal(root.dataset.loadingStyle, 'wing');
  assert.equal(storage.data[LOADING_STYLE_STORAGE_KEY], 'wing', 'the hint follows for the next first paint');

  grid.querySelector('[data-loading-style-choice="logo"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await settle();
  assert.equal(area.data[LOADING_STYLE_STORAGE_KEY], 'logo');
  assert.equal(root.dataset.loadingStyle, 'logo');
  assert.equal(grid.querySelector('[data-loading-style-choice="logo"]').getAttribute('aria-checked'), 'true');
  assert.equal(grid.querySelector('[data-loading-style-choice="wing"]').getAttribute('aria-checked'), 'false');

  const key = new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
  grid.querySelector('[data-loading-style-choice="logo"]').dispatchEvent(key);
  await settle();
  assert.equal(key.defaultPrevented, true);
  assert.equal(area.data[LOADING_STYLE_STORAGE_KEY], 'wing');

  control.adopt({ [LOADING_STYLE_STORAGE_KEY]: { newValue: 'logo' } });
  await settle();
  assert.equal(root.dataset.loadingStyle, 'logo', 'another window changing it is followed');
  control.adopt({ other: { newValue: 1 } });
  assert.equal(control.style, 'logo');
});

test('only the new look shows the rail and the wing, and the wing replaces the logo', () => {
  assert.match(css, /^\.startup-wing,\n\.startup-rail \{ display: none; \}/, 'Classic never draws them');
  assert.match(css, /html\[data-panel-style="new"\] \.startup-rail \{\n {2}display: grid;/);
  assert.match(css, /html\[data-panel-style="new"\]\[data-loading-style="wing"\] \.startup-brand-icon \{ display: none; \}/);
  assert.match(css, /html\[data-panel-style="new"\]\[data-loading-style="wing"\] \.startup-wing \{\n {2}position: relative;\n {2}display: block;/);
  assert.match(css, /html:not\(\[data-panel-style="new"\]\) \.loading-style-setting \{ display: none; \}/, 'the choice only shows where it applies');
  assert.match(html, /<link rel="stylesheet" href="lib\/new-look-startup\.css" \/>/);
});

test('the wing and the rail hold still for reduced motion and settle when ready or stopped', () => {
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  for (const selector of ['.startup-rail-step[data-state="active"] .startup-rail-mark', '.startup-wing-mark', '.startup-wing-trail']) {
    assert.ok(reduced.includes(selector), `${selector} stops for reduced motion`);
  }
  assert.match(reduced, /\{ animation: none; \}/);
  assert.match(css, /\.startup-screen\.is-ready \.startup-wing-mark \{ animation: startup-wing-land/);
  assert.match(css, /\.startup-screen:is\(\.is-error, \.is-setup\) \.startup-wing-trail \{ animation-play-state: paused; \}/);
  assert.match(css, /repeating-conic-gradient\(var\(--startup-line\) 0 25%, transparent 0 50%\)/, 'the trail is a dither in the theme line colour');
});

test('the loading screen strings exist in all 21 locales', async () => {
  assert.equal(SUPPORTED_LOCALES.length, 21);
  const english = await loadLocaleMessages('en');
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    for (const key of ['loading_style.label', 'loading_style.detail', 'loading_style.logo', 'loading_style.logo_hint', 'loading_style.wing', 'loading_style.wing_hint']) {
      assert.equal(typeof catalog[key], 'string', `${locale.id} ${key}`);
      assert.ok(catalog[key].trim(), `${locale.id} ${key} is not empty`);
      if (locale.id !== 'en' && key !== 'loading_style.logo') assert.notEqual(catalog[key], english[key], `${locale.id} ${key} is translated`);
    }
  }
});
