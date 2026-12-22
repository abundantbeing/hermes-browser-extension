import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { ONBOARDING_LOOKS, createOnboardingFlow, onboardingLookPreviewHtml } from '../extension/lib/onboarding-flow.mjs';
import {
  NEW_LOOK_INTRO_STORAGE_KEY,
  PANEL_STYLE_STORAGE_KEY,
  newLookIntroDecision,
  normalizePanelStyle,
  readPanelStylePreferences,
} from '../extension/lib/panel-style.mjs';
import { shouldShowOnboarding } from '../extension/lib/response-presentation.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const js = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');
const css = read('extension/lib/new-look-onboarding.css');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

const memoryArea = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
};

function mount(state = {}) {
  const dom = new JSDOM('<!doctype html><html><body><section id="host" hidden></section></body></html>');
  const { document } = dom.window;
  const host = document.getElementById('host');
  const current = { theme: 'nous', colorMode: 'dark', resolvedMode: 'dark', responseStyle: 'rich', messageLayout: 'bubbles', connection: { connected: false }, ...state };
  const calls = [];
  const flow = createOnboardingFlow({
    host,
    translate: (key) => key,
    getState: () => current,
    onSelectLook: (look) => { current.panelStyle = look; calls.push(['look', look]); },
    onLeaveStep: (step) => calls.push(['leave', step]),
    reducedMotion: () => true,
    wait: () => Promise.resolve(),
  });
  const click = (node) => node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  return { dom, host, flow, calls, click, state: current };
}

test('the look step follows language and offers New look and Classic, New first and picked', () => {
  const { host, flow, click } = mount();
  flow.open({ step: 'language' });
  click(host.querySelector('[data-onboarding-next]'));
  assert.equal(flow.step, 'look');
  assert.equal(host.querySelector('.onboarding-title').textContent, 'onboarding.look.title');
  assert.equal(host.querySelector('.onboarding-body').textContent, 'onboarding.look.body');
  const group = host.querySelector('.onboarding-look-grid');
  assert.equal(group.getAttribute('role'), 'radiogroup');
  assert.equal(group.getAttribute('aria-label'), 'onboarding.look.title');
  const cards = [...group.querySelectorAll('[data-onboarding-look]')];
  assert.deepEqual(cards.map((card) => card.dataset.onboardingLook), ['new', 'classic']);
  assert.deepEqual(ONBOARDING_LOOKS.map((look) => look.label), ['panel_style.new', 'panel_style.classic'], 'the same names Settings uses');
  assert.equal(cards[0].getAttribute('aria-checked'), 'true', 'New is the default');
  assert.equal(cards[0].tabIndex, 0);
  assert.equal(cards[1].getAttribute('aria-checked'), 'false');
  assert.equal(cards[1].tabIndex, -1);
  assert.equal(cards[0].querySelector('strong').textContent, 'panel_style.new');
  assert.equal(cards[0].querySelector('small').textContent, 'onboarding.look.new_detail');
  assert.equal(cards[1].querySelector('small').textContent, 'onboarding.look.classic_detail');
});

test('each card draws its own look, and the drawing is decoration', () => {
  const { host, flow } = mount();
  flow.open({ step: 'look' });
  const previews = [...host.querySelectorAll('.look-preview')];
  assert.equal(previews.length, 2);
  assert.ok(previews[0].classList.contains('look-preview-new'));
  assert.ok(previews[1].classList.contains('look-preview-classic'));
  for (const preview of previews) {
    assert.equal(preview.getAttribute('aria-hidden'), 'true');
    for (const part of ['.look-preview-bar', '.look-preview-face', '.look-preview-title', '.look-preview-user', '.look-preview-reply', '.look-preview-composer']) {
      assert.ok(preview.querySelector(part), `${part} is drawn`);
    }
  }
  assert.match(onboardingLookPreviewHtml('anything'), /look-preview-new/, 'an unknown look draws the default');
});

test('the drawings take their colours from the theme, so they match every theme and mode', () => {
  assert.match(css, /\.look-preview \{[^}]*background: var\(--hermes-app-bg\);[^}]*color: var\(--hermes-fg\);/);
  assert.match(css, /--lp-fg: var\(--hermes-fg-rgb\);/);
  assert.match(css, /--lp-accent: var\(--hermes-accent, var\(--hermes-fg\)\);/);
  assert.doesNotMatch(css.slice(css.indexOf('.look-preview {'), css.indexOf('html[data-panel-style="new"] .onboarding')), /#[0-9a-f]{3,6}\b|rgb\(\d/i, 'no fixed colours in the drawings');
  assert.match(css, /\.look-preview-new \.look-preview-composer \{[^}]*repeating-conic-gradient\(var\(--lp-accent\)/, 'the new look composer shows its dithered rim');
  assert.match(css, /\.look-preview-classic \.look-preview-face \{[^}]*hermes-wing-mark\.svg/, 'Classic shows the wing');
  assert.match(html, /<link rel="stylesheet" href="lib\/new-look-onboarding\.css" \/>/);
});

test('picking a look applies it at once, and the step redraws with it picked', () => {
  const { host, flow, calls, click, state } = mount();
  flow.open({ step: 'look' });
  click(host.querySelector('[data-onboarding-look="classic"]'));
  assert.deepEqual(calls.at(-1), ['look', 'classic']);
  assert.equal(state.panelStyle, 'classic');
  assert.equal(host.querySelector('[data-onboarding-look="classic"]').getAttribute('aria-checked'), 'true');
  assert.equal(host.querySelector('[data-onboarding-look="new"]').getAttribute('aria-checked'), 'false');
  click(host.querySelector('[data-onboarding-next]'));
  assert.deepEqual(calls.at(-1), ['leave', 'look'], 'leaving the step tells the panel, which saves the look');
  assert.equal(flow.step, 'theme');
});

test('the arrow keys move between the two looks', () => {
  const { dom, host, flow, calls } = mount();
  flow.open({ step: 'look' });
  const event = new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
  host.querySelector('[data-onboarding-look="new"]').dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(calls.at(-1), ['look', 'classic']);
});

test('the panel feeds setup the saved look and writes the same Panel style setting', () => {
  assert.match(functionSource('onboardingState'), /panelStyle: currentPanelStyle,/);
  const wiring = js.slice(js.indexOf('function ensureOnboardingFlow('), js.indexOf('function chooseOnboardingLanguage('));
  assert.match(wiring, /onSelectLook: \(style\) => \{ void setPanelStyle\(normalizePanelStyle\(style\)\); \},/);
  assert.match(wiring, /if \(step === 'look'\) void setPanelStyle\(currentPanelStyle\);/);

  const styles = [];
  const context = vm.createContext({ currentPanelStyle: 'new', normalizePanelStyle, setPanelStyle: async (style) => { styles.push(style); } });
  vm.runInContext(`this.onSelectLook = (style) => { void setPanelStyle(normalizePanelStyle(style)); }; this.onLeave = (step) => { if (step === 'look') void setPanelStyle(currentPanelStyle); };`, context);
  context.onSelectLook('classic');
  context.onSelectLook('bogus');
  context.onLeave('look');
  context.onLeave('theme');
  assert.deepEqual(styles, ['classic', 'new', 'new']);
});

test('finishing setup marks the new look notice as seen, so a new user never gets it', async () => {
  const area = memoryArea();
  const context = vm.createContext({
    onboardingCompleted: false,
    onboardingConnectFailure: 'x',
    connectDeferred: false,
    connectDialogDismissed: false,
    isConnected: () => true,
    renderConnectDialog: () => {},
    setResponsePresentation: async () => {},
    responsePresentationFromSettings: () => ({}),
    settings: {},
    browserApi: { storage: { local: area } },
    ONBOARDING_COMPLETED_STORAGE_KEY: 'hermesOnboardingCompleted',
    NEW_LOOK_INTRO_STORAGE_KEY,
    hbeBootEmit: () => {},
  });
  vm.runInContext(functionSource('completeOnboarding'), context);
  await context.completeOnboarding('done');
  assert.equal(area.data.hermesOnboardingCompleted, true);
  assert.equal(area.data[NEW_LOOK_INTRO_STORAGE_KEY], true);
  const preferences = await readPanelStylePreferences(area);
  assert.equal(newLookIntroDecision(preferences), 'none', 'the next panel open shows no notice');
});

test('while setup is open the notice is skipped, even if setup finished fast', async () => {
  assert.equal(newLookIntroDecision({ loaded: true, existingUser: true, style: 'new', onboarding: true }), 'skip');
  assert.equal(newLookIntroDecision({ loaded: true, existingUser: true, style: 'new', onboarding: false }), 'show');
  const area = memoryArea({ hermesOnboardingCompleted: true });
  const shown = [];
  const context = vm.createContext({
    browserApi: { storage: { local: area } },
    onboardingFlow: { isOpen: true, isExiting: false },
    NEW_LOOK_INTRO_STORAGE_KEY,
    readPanelStylePreferences,
    newLookIntroDecision,
    setPanelStyle: async () => {},
    openNewLookIntro: () => shown.push('intro'),
  });
  vm.runInContext(functionSource('initializePanelStyle'), context);
  await context.initializePanelStyle();
  assert.deepEqual(shown, []);
  assert.equal(area.data[NEW_LOOK_INTRO_STORAGE_KEY], true);
});

test('people who finished setup before never see it again', () => {
  assert.equal(shouldShowOnboarding({ completed: true, legacyIntroSeen: false, messageCount: 0 }), false);
  assert.equal(shouldShowOnboarding({ completed: false, legacyIntroSeen: true, messageCount: 0 }), false);
  assert.equal(shouldShowOnboarding({ completed: false, legacyIntroSeen: false, messageCount: 0 }), true);
  assert.equal(PANEL_STYLE_STORAGE_KEY, 'hermesBrowserPanelStyle', 'the look step writes the Settings key');
});

test('the look step strings exist in all 21 locales', async () => {
  const english = await loadLocaleMessages('en');
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loadLocaleMessages(locale.id);
    for (const key of ['onboarding.look.title', 'onboarding.look.body', 'onboarding.look.new_detail', 'onboarding.look.classic_detail']) {
      assert.equal(typeof catalog[key], 'string', `${locale.id} ${key}`);
      if (locale.id !== 'en') assert.notEqual(catalog[key], english[key], `${locale.id} ${key} is translated`);
    }
  }
});
