import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');
const css = read('extension/lib/agent-profile-sections.css');

function functionSource(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function hiddenWithApiKey() {
  const rule = css.match(/([^{}]*\[data-source="companion"\] \[data-sheet-pane="avatar"\] > :not\([^)]*\)[^{}]*)\{\s*display: none;/);
  assert.ok(rule, 'the API key rule exists');
  return rule[1].split(/,\s*(?![^()]*\))/).map((part) => part.trim()).filter((part) => part.includes('[data-sheet-pane="avatar"]'));
}

function dialog(source) {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const { document } = dom.window;
  const sheet = document.getElementById('botModeSheet');
  sheet.dataset.source = source;
  return document;
}

test('with only an API key the pet picker stays in Edit profile', () => {
  const document = dialog('companion');
  const [selector] = hiddenWithApiKey();
  assert.equal(document.getElementById('botModePetPicker').matches(selector), false);
  assert.equal(document.getElementById('botModeSheetTitleInput').closest('label').matches(selector), true);
});

function saveButton(source, choice) {
  const document = dialog(source);
  const context = vm.createContext({
    els: { botModeSheet: document.getElementById('botModeSheet'), botModeSheetSaveButton: document.getElementById('botModeSheetSaveButton') },
  });
  vm.runInContext(`let botSheetSaving = false;\nlet botSheetMode = 'edit';\nlet botSheetAvatarChoice = ${JSON.stringify(choice)};\n${functionSource('refreshBotModeSheetDirtyState')}\nrefreshBotModeSheetDirtyState();`, context);
  return document.getElementById('botModeSheetSaveButton').disabled;
}

test('with only an API key Save turns on for a pet and stays off for everything else', () => {
  assert.equal(saveButton('companion', null), true);
  assert.equal(saveButton('companion', { kind: 'pet', petSlug: 'drift' }), false);
  assert.equal(saveButton('companion', { kind: 'clear' }), false);
  assert.equal(saveButton('companion', { kind: 'image' }), true);
  assert.equal(saveButton('none', { kind: 'pet', petSlug: 'drift' }), true);
  assert.equal(saveButton('socket', null), false);
});
