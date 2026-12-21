import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM, VirtualConsole } from 'jsdom';
import {
  EFFORT_PRESENTATION_STORAGE_KEY,
  EFFORT_STYLE_STORAGE_KEY,
  effortPickerChoice,
  effortPickerPreferences,
} from '../extension/lib/effort-control.mjs';
import { handleRadioCardKeydown } from '../extension/lib/presentation-previews.mjs';
import { mountEffortPickerPreviews } from '../extension/lib/effort-picker-preview.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

function fn(name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}\\(`).test(line));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end++;
  return lines.slice(start, end + 1).join('\n');
}

function pickerGroup() {
  const pane = html.slice(html.indexOf('id="settingsPane-models"'), html.indexOf('id="settingsPane-sessions"'));
  const start = pane.lastIndexOf('<div class="settings-choice-group"', pane.indexOf('modelsEffortPickerLegend'));
  const end = pane.indexOf('</p>', pane.indexOf('id="settingsEffortPickerStatus"')) + 4;
  return `${pane.slice(start, end)}</div>`;
}

function settingsPane(stored = {}) {
  const dom = new JSDOM(`<!doctype html><html><body><section id="settingsPane-models">${pickerGroup()}</section></body></html>`, { virtualConsole: new VirtualConsole() });
  const { document } = dom.window;
  const intervals = new Set();
  dom.window.setInterval = () => { const id = intervals.size + 1; intervals.add(id); return id; };
  dom.window.clearInterval = (id) => { intervals.delete(id); };
  const store = { ...stored };
  const calls = { get: 0, set: [] };
  const storageListeners = [];
  const context = vm.createContext({
    document,
    settingsEffortPickerSaved: null,
    settingsEffortPickerRead: null,
    EFFORT_PRESENTATION_STORAGE_KEY,
    EFFORT_STYLE_STORAGE_KEY,
    effortPickerChoice,
    effortPickerPreferences,
    handleRadioCardKeydown,
    mountEffortPickerPreviews,
    t: (key) => key,
    translateUiText: (text) => text,
    browserApi: {
      storage: {
        onChanged: { addListener: (listener) => { storageListeners.push(listener); } },
        local: {
          get: async (keys) => { calls.get += 1; return Object.fromEntries(keys.filter((key) => key in store).map((key) => [key, store[key]])); },
          set: async (values) => { calls.set.push(values); Object.assign(store, values); },
        },
      },
    },
  });
  vm.runInContext([
    'settingsEffortPickerSavedValues',
    'applySettingsEffortPickerChoice',
    'syncSettingsEffortPreviews',
    'renderSettingsEffortPicker',
    'adoptSettingsEffortPickerChange',
    'selectSettingsEffortPicker',
    'handleSettingsRuntimeClick',
    'handleSettingsModelsKeydown',
    'bindSettingsModelsPane',
  ].map(fn).join('\n'), context);
  const card = (value) => document.querySelector(`[data-effort-picker="${value}"]`);
  const checked = () => [...document.querySelectorAll('[data-effort-picker]')].filter((node) => node.getAttribute('aria-checked') === 'true').map((node) => node.dataset.effortPicker);
  const tabbable = () => [...document.querySelectorAll('[data-effort-picker]')].filter((node) => node.tabIndex === 0).map((node) => node.dataset.effortPicker);
  const press = (target, key) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const ready = context.bindSettingsModelsPane();
  return { context, document, store, calls, card, checked, tabbable, press, settle, ready, storageListeners };
}

test('only one effort picker card is in the tab order, before and after the saved choice loads', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'wave' });
  assert.deepEqual(view.tabbable(), ['line']);
  await view.context.renderSettingsEffortPicker();
  assert.deepEqual(view.checked(), ['wave']);
  assert.deepEqual(view.tabbable(), ['wave']);
});

test('arrow keys move to the next card and choose it, Home and End jump to the ends', async () => {
  const view = settingsPane();
  await view.context.renderSettingsEffortPicker();
  view.card('line').focus();
  view.press(view.card('line'), 'ArrowRight');
  await view.settle();
  assert.deepEqual(view.checked(), ['sparks']);
  assert.equal(view.document.activeElement, view.card('sparks'));
  assert.deepEqual(view.calls.set.at(-1), { [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'sparks' });
  view.press(view.card('sparks'), 'End');
  await view.settle();
  assert.deepEqual(view.checked(), ['buttons']);
  assert.deepEqual(view.tabbable(), ['buttons']);
  assert.deepEqual(view.calls.set.at(-1), { [EFFORT_PRESENTATION_STORAGE_KEY]: 'buttons' });
  view.press(view.card('buttons'), 'Home');
  await view.settle();
  assert.deepEqual(view.checked(), ['line']);
  view.press(view.card('line'), 'ArrowLeft');
  await view.settle();
  assert.deepEqual(view.checked(), ['buttons']);
});

test('the saved choice is read once, and later renders show it at once', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'stars' });
  await view.context.renderSettingsEffortPicker();
  for (const node of view.document.querySelectorAll('[data-effort-picker]')) node.setAttribute('aria-checked', 'false');
  const pending = view.context.renderSettingsEffortPicker();
  assert.deepEqual(view.checked(), ['stars']);
  await pending;
  await view.context.renderSettingsEffortPicker();
  assert.equal(view.calls.get, 1);
});

test('a change saved elsewhere moves the chosen card without another read', async () => {
  const view = settingsPane();
  await view.context.renderSettingsEffortPicker();
  view.context.adoptSettingsEffortPickerChange({ [EFFORT_PRESENTATION_STORAGE_KEY]: { newValue: 'buttons' } });
  await view.settle();
  assert.deepEqual(view.checked(), ['buttons']);
  view.context.adoptSettingsEffortPickerChange({ [EFFORT_PRESENTATION_STORAGE_KEY]: { newValue: 'slider' }, [EFFORT_STYLE_STORAGE_KEY]: { newValue: 'bars' } });
  await view.settle();
  assert.deepEqual(view.checked(), ['bars']);
  assert.equal(view.calls.get, 1);
});

test('a choice that cannot be saved shows what is still saved', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'dither' });
  await view.context.renderSettingsEffortPicker();
  view.context.browserApi.storage.local.set = async () => { throw new Error('quota'); };
  await view.context.selectSettingsEffortPicker('bars');
  assert.deepEqual(view.checked(), ['dither']);
  assert.equal(view.document.getElementById('settingsEffortPickerStatus').hidden, false);
});

test('a save that fails after an earlier good save goes back to that save, not to the startup choice', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'dither' });
  await view.ready;
  await view.context.selectSettingsEffortPicker('bars');
  assert.deepEqual(view.checked(), ['bars']);
  view.context.browserApi.storage.local.set = async () => { throw new Error('quota'); };
  await view.context.selectSettingsEffortPicker('wave');
  assert.deepEqual(view.checked(), ['bars']);
  assert.equal(view.store[EFFORT_STYLE_STORAGE_KEY], 'bars');
});

test('startup binds the Models pane and shows the saved choice before Settings is opened', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'wave' });
  await view.ready;
  assert.deepEqual(view.checked(), ['wave']);
  assert.equal(view.storageListeners.length, 1);
  view.storageListeners[0]({ [EFFORT_STYLE_STORAGE_KEY]: { newValue: 'bars' } }, 'local');
  await view.settle();
  assert.deepEqual(view.checked(), ['bars']);
  assert.match(source, /\bvoid bindSettingsModelsPane\(\);/);
});

test('arrow keys outside the effort picker cards change nothing', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'wave' });
  await view.context.renderSettingsEffortPicker();
  view.press(view.document.getElementById('settingsPane-models'), 'ArrowRight');
  await view.settle();
  assert.deepEqual(view.checked(), ['wave']);
  assert.equal(view.calls.set.length, 0);
});

test('clicking a card on its preview saves the choice as before and that card\u2019s preview follows it', async () => {
  const view = settingsPane({ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'wave' });
  await view.ready;
  const preview = (choice) => view.card(choice).querySelector('.effort-picker-preview');
  assert.equal(view.document.querySelectorAll('.effort-picker-preview').length, 7);
  assert.equal(preview('wave').dataset.effortPlaying, 'live');
  preview('bars').querySelector('canvas').dispatchEvent(new view.document.defaultView.MouseEvent('click', { bubbles: true }));
  await view.settle();
  assert.deepEqual(view.calls.set, [{ [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'bars' }]);
  assert.deepEqual(view.checked(), ['bars']);
  assert.equal(preview('bars').dataset.effortPlaying, 'live');
  assert.equal(preview('wave').dataset.effortPlaying, undefined);
  assert.equal(view.card('bars').firstElementChild, preview('bars'));
});
