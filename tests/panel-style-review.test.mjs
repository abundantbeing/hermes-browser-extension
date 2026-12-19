import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import {
  EXISTING_USER_STORAGE_KEYS,
  NEW_LOOK_INTRO_STORAGE_KEY,
  PANEL_STYLE_STORAGE_KEY,
  keepFocusInDialog,
  newLookIntroDecision,
  readPanelStylePreferences,
} from '../extension/lib/panel-style.mjs';
import { makeOutsideInert } from '../extension/lib/modal-layer.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');
const boot = read('extension/panel-style-boot.js');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function memoryArea(initial = {}) {
  const data = { ...initial };
  const writes = [];
  return {
    data,
    writes,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])); },
    async set(values) { writes.push(values); Object.assign(data, values); },
  };
}

test('whether someone used the panel before is read from storage, not from settings loaded later', async () => {
  assert.deepEqual(EXISTING_USER_STORAGE_KEYS, ['hermesOnboardingCompleted', 'hermesBrowserIntroSeen']);
  assert.equal((await readPanelStylePreferences(memoryArea({ hermesOnboardingCompleted: true }))).existingUser, true);
  assert.equal((await readPanelStylePreferences(memoryArea({ hermesBrowserIntroSeen: true }))).existingUser, true);
  assert.equal((await readPanelStylePreferences(memoryArea())).existingUser, false);
});

test('the notice shows once for people who used the panel before, and is skipped for new installs', () => {
  assert.equal(newLookIntroDecision({ loaded: true, existingUser: true, style: 'new' }), 'show');
  assert.equal(newLookIntroDecision({ loaded: true, existingUser: false, style: 'new' }), 'skip');
  assert.equal(newLookIntroDecision({ loaded: true, existingUser: true, style: 'classic' }), 'skip');
  assert.equal(newLookIntroDecision({ loaded: true, existingUser: true, introSeen: true }), 'none');
  assert.equal(newLookIntroDecision({ loaded: false, existingUser: false }), 'none', 'storage that could not be read decides nothing and writes nothing');
});

function introHarness(stored) {
  const dom = new JSDOM(`<!doctype html><body><textarea id="promptInput"></textarea>${html.slice(html.indexOf('<section id="newLookIntro"'), html.indexOf('<section id="settingsDialog"'))}</body>`);
  const { document } = dom.window;
  const area = memoryArea(stored);
  const styles = [];
  const context = vm.createContext({
    document,
    els: {
      input: document.getElementById('promptInput'),
      newLookIntro: document.getElementById('newLookIntro'),
      newLookKeepButton: document.getElementById('newLookKeepButton'),
      newLookClassicButton: document.getElementById('newLookClassicButton'),
    },
    browserApi: { storage: { local: area } },
    onboardingFlow: null,
    NEW_LOOK_INTRO_STORAGE_KEY,
    readPanelStylePreferences,
    newLookIntroDecision,
    keepFocusInDialog,
    makeOutsideInert,
    holdFocusInside: (root, dialog, fallback) => {
      const pull = (event) => { if (!dialog.hidden && !dialog.contains(event.target)) fallback().focus(); };
      return { start: () => root.addEventListener('focusin', pull), stop: () => root.removeEventListener('focusin', pull) };
    },
    setPanelStyle: async (style) => { styles.push(style); },
  });
  const names = ['openNewLookIntro', 'closeNewLookIntro', 'handleNewLookIntroKeydown', 'initializePanelStyle'];
  vm.runInContext(`let newLookIntroFocusHold = null;\nlet restoreNewLookIntroBackground = null;\n${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')} };`, context);
  context.els.newLookIntro.addEventListener('keydown', context.api.handleNewLookIntroKeydown);
  return { document, window: dom.window, area, styles, api: context.api, els: context.els };
}

test('the notice is marked seen the moment it shows, so closing the panel does not bring it back', async () => {
  const harness = introHarness({ hermesOnboardingCompleted: true });
  await harness.api.initializePanelStyle();
  assert.equal(harness.els.newLookIntro.hidden, false);
  assert.equal(harness.area.data[NEW_LOOK_INTRO_STORAGE_KEY], true, 'seen is stored before any button is pressed');
  assert.equal(harness.document.activeElement, harness.els.newLookKeepButton);

  const again = introHarness({ hermesOnboardingCompleted: true, [NEW_LOOK_INTRO_STORAGE_KEY]: true });
  await again.api.initializePanelStyle();
  assert.equal(again.els.newLookIntro.hidden, true);
});

test('a new install never sees the notice, and an existing user is not mistaken for one when settings fail to load', async () => {
  const fresh = introHarness({});
  await fresh.api.initializePanelStyle();
  assert.equal(fresh.els.newLookIntro.hidden, true);
  assert.equal(fresh.area.data[NEW_LOOK_INTRO_STORAGE_KEY], true);
  assert.doesNotMatch(functionSource('initializePanelStyle'), /onboardingCompleted|browserIntroSeen/, 'the in-memory flags that readiness fills are not consulted');
});

test('the notice keeps focus inside, and Escape keeps the new look', async () => {
  const harness = introHarness({ hermesBrowserIntroSeen: true });
  await harness.api.initializePanelStyle();
  const { window, document, els } = harness;
  const tab = (shiftKey = false) => {
    const event = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event;
  };
  els.newLookClassicButton.focus();
  assert.equal(tab().defaultPrevented, true);
  assert.equal(document.activeElement, els.newLookKeepButton, 'Tab from the last button wraps to the first');
  assert.equal(tab(true).defaultPrevented, true);
  assert.equal(document.activeElement, els.newLookClassicButton, 'Shift+Tab from the first button wraps to the last');
  els.input.focus();
  assert.notEqual(document.activeElement, els.input, 'focus cannot leave the open notice');
  const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(els.newLookIntro.hidden, true);
  assert.deepEqual(harness.styles.slice(-1), ['new']);
  assert.equal(document.activeElement, els.input, 'focus goes back to the message box');
});

test('while the notice is open the panel behind it is out of reach, and comes back when it closes', async () => {
  const harness = introHarness({ hermesOnboardingCompleted: true });
  const { window, document, els } = harness;
  els.input.setAttribute('aria-hidden', 'false');
  await harness.api.initializePanelStyle();
  assert.equal(els.newLookIntro.hidden, false);
  assert.equal(els.input.hasAttribute('inert'), true, 'the panel behind cannot be reached');
  assert.equal(els.input.getAttribute('aria-hidden'), 'true', 'screen readers skip the panel behind');
  assert.equal(els.newLookIntro.hasAttribute('inert'), false);
  document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(els.newLookIntro.hidden, true);
  assert.equal(els.input.hasAttribute('inert'), false);
  assert.equal(els.input.getAttribute('aria-hidden'), 'false', 'what was there before is put back');
  assert.equal(document.activeElement, els.input);
  harness.api.openNewLookIntro();
  assert.equal(els.input.hasAttribute('inert'), true);
  harness.api.closeNewLookIntro();
  assert.equal(els.input.hasAttribute('inert'), false, 'a second open and close also restores');
});

function runBoot(storage) {
  const root = { dataset: {} };
  vm.runInNewContext(boot, { globalThis: { localStorage: storage }, document: { documentElement: root } });
  return root.dataset.panelStyle;
}

test('a tiny script in the head sets the saved style before the page is drawn', () => {
  const head = html.slice(0, html.indexOf('</head>'));
  const script = head.indexOf('<script src="panel-style-boot.js"></script>');
  assert.ok(script > 0, 'the boot script is a classic script in the head');
  assert.ok(script < head.indexOf('<link rel="stylesheet"'), 'it runs before any stylesheet');
  assert.match(boot, new RegExp(`'${PANEL_STYLE_STORAGE_KEY}'`), 'it reads the same hint the panel writes');
  assert.equal(runBoot({ getItem: () => 'classic' }), 'classic');
  assert.equal(runBoot({ getItem: () => 'new' }), 'new');
  assert.equal(runBoot({ getItem: () => null }), 'new');
  assert.equal(runBoot({ getItem() { throw new Error('denied'); } }), 'new');
  assert.equal(runBoot(undefined), 'new');
  assert.match(read('scripts/check-js.mjs'), /'node --check extension\/panel-style-boot\.js'/);
});
