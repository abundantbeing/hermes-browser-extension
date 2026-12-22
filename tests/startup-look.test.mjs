import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import * as startupLook from '../extension/lib/startup-look.mjs';
import { createStartupScreen } from '../extension/lib/startup-screen.mjs';
import { applyStartupComposerLock, startupComposerLocked } from '../extension/lib/startup-composer-lock.mjs';
import { deriveStartupView, initialStartupReadiness, reduceStartupReadiness } from '../extension/lib/readiness.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const { startupStepRows } = startupLook;
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const css = read('extension/lib/new-look-startup.css');

const STEPS = ['settings', 'gateway', 'capabilities', 'models', 'selectedModel', 'skills', 'profiles', 'sessions', 'sessionBinding'];

test('the panel head no longer picks a loading screen, so a saved wing from an earlier build does nothing', () => {
  assert.doesNotMatch(html, /startup-look-boot\.js/);
  const head = html.slice(0, html.indexOf('</head>'));
  for (const [, src] of head.matchAll(/<script src="([^"]+)"><\/script>/g)) {
    const documentElement = { dataset: {} };
    vm.runInNewContext(read(`extension/${src}`), {
      document: { documentElement },
      globalThis: { localStorage: { getItem: (key) => (key === 'hermesBrowserLoadingStyle' ? 'wing' : null) } },
    });
    assert.equal(documentElement.dataset.loadingStyle, undefined, `${src} sets no loading style`);
  }
  assert.deepEqual(Object.keys(startupLook).sort(), ['renderStartupRail', 'startupStepRows']);
});

test('a stale wing value on the page root still shows the logo in the new look', () => {
  for (const loadingStyle of ['wing', 'logo', '']) {
    const dom = new JSDOM(`<!doctype html><html data-panel-style="new" data-loading-style="${loadingStyle}"><head><style>.startup-brand-icon { display: block; }</style><style>${css}</style></head><body><section class="startup-screen"><div class="startup-brand-lockup"><span class="startup-brand-icon"></span><span class="startup-wing"></span></div></section></body></html>`);
    const { document, getComputedStyle } = dom.window;
    assert.equal(getComputedStyle(document.querySelector('.startup-brand-icon')).display, 'block', `logo shows with "${loadingStyle}"`);
    assert.notEqual(getComputedStyle(document.querySelector('.startup-wing')).display, 'block', 'nothing draws a wing');
  }
  assert.doesNotMatch(css, /data-loading-style|startup-wing|loading-style/);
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

test('the new look loading screen shows the logo inside the Greek key border with a step rail', () => {
  const { root } = mountScreen();
  const lockup = root.querySelector('.startup-brand-lockup');
  assert.ok(lockup.querySelector(':scope > .startup-brand-icon'), 'the extension logo sits in the lockup');
  assert.equal(lockup.querySelector('.startup-wing'), null, 'no wing is drawn');
  assert.equal(root.querySelector('.startup-wing, .startup-wing-mark, .startup-wing-trail'), null);
  const border = root.querySelector(':scope > svg.startup-meander');
  assert.ok(border, 'the Greek key border is built around the screen');
  assert.equal(border.getAttribute('aria-hidden'), 'true');
  assert.ok(root.querySelector('.startup-copy > .startup-rail'), 'the step rail is still there');
});

test('the startup screen keeps a step rail that follows each check', () => {
  const { screen, root } = mountScreen();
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

test('typing stays locked while the logo loading screen shows and unlocks once Hermes is ready', () => {
  const { document, screen, root } = mountScreen();
  const composer = document.createElement('form');
  const input = document.createElement('textarea');
  const send = document.createElement('button');
  composer.append(input, send);
  document.body.append(composer);
  const lock = (view) => {
    screen.render(view);
    return applyStartupComposerLock({ composer, input, controls: [send] }, startupComposerLocked(view));
  };

  let state = initialStartupReadiness();
  for (const step of STEPS.slice(0, -1)) {
    assert.equal(lock(deriveStartupView(state)), true, `locked before ${step} finishes`);
    assert.ok(root.querySelector('.startup-brand-icon'));
    assert.equal(input.disabled, true);
    assert.equal(send.disabled, true);
    assert.equal(composer.getAttribute('aria-busy'), 'true');
    state = reduceStartupReadiness(state, { step, status: 'ready' });
  }
  assert.equal(lock(deriveStartupView(state)), true, 'still locked with one check left');
  state = reduceStartupReadiness(state, { step: STEPS.at(-1), status: 'ready' });
  assert.equal(lock(deriveStartupView(state)), false);
  assert.equal(input.disabled, false);
  assert.equal(composer.hasAttribute('aria-busy'), false);
  assert.equal(composer.classList.contains('startup-blocked'), false);
});

test('Settings > Appearance has no loading screen choice', () => {
  const { document } = new JSDOM(html).window;
  assert.equal(document.getElementById('loadingStyleGrid'), null);
  assert.equal(document.querySelector('.loading-style-setting, [data-loading-style-choice]'), null);
  assert.equal(document.querySelector('[data-i18n^="loading_style."], [data-i18n-title^="loading_style."], [data-i18n-aria-label^="loading_style."]'), null);
  const js = read('extension/sidepanel.js');
  assert.doesNotMatch(js, /createLoadingStyleControl|loadingStyleGrid|loadingStyleControl/);
});

test('only the new look shows the rail', () => {
  assert.match(css, /^\.startup-rail \{ display: none; \}/, 'Classic never draws it');
  assert.match(css, /html\[data-panel-style="new"\] \.startup-rail \{\n {2}display: grid;/);
  assert.match(html, /<link rel="stylesheet" href="lib\/new-look-startup\.css" \/>/);
});

test('the rail holds still for reduced motion', () => {
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.ok(reduced.includes('.startup-rail-step[data-state="active"] .startup-rail-mark { animation: none; }'));
  assert.match(css, /repeating-conic-gradient\(var\(--startup-line\) 0 25%, transparent 0 50%\)/, 'the running mark is a dither in the theme line colour');
});

test('the loading screen choice strings are gone from all 21 locales', async () => {
  assert.equal(SUPPORTED_LOCALES.length, 21);
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    assert.deepEqual(Object.keys(catalog).filter((key) => key.startsWith('loading_style.')), [], locale.id);
    assert.equal(typeof catalog['manifest.extension_name'], 'string', `${locale.id} still names the logo`);
  }
});
