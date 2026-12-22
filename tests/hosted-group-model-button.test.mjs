import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const lines = source.split('\n');
function functionSource(name) {
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}[(]`).test(line));
  assert.ok(start >= 0, `${name} exists`);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end += 1;
  return lines.slice(start, end + 1).join('\n');
}

function button() {
  const attributes = new Map();
  return { hidden: false, setAttribute: (name, value) => attributes.set(name, value), attributes };
}

function run({ projection, runtime, menuOpen = false, target = 'chat' }) {
  const modelMenuButton = button();
  const modelMenu = { hidden: !menuOpen };
  const context = vm.createContext({
    els: { modelMenuButton, modelMenu },
    activeGroupProjection: projection,
    activeGroupRuntime: runtime,
    modelSelectionTarget: target,
  });
  vm.runInContext(`${functionSource('syncComposerModelButton')}\nsyncComposerModelButton();`, context);
  return { modelMenuButton, modelMenu };
}

test('a group chat Hermes hosts has no composer model button', () => {
  const { modelMenuButton } = run({ projection: { id: 'room-1' }, runtime: { hosted: true } });
  assert.equal(modelMenuButton.hidden, true);
});

test('an open chat model menu closes when the hosted group opens', () => {
  const { modelMenuButton, modelMenu } = run({ projection: { id: 'room-1' }, runtime: { hosted: true }, menuOpen: true });
  assert.equal(modelMenu.hidden, true);
  assert.equal(modelMenuButton.attributes.get('aria-expanded'), 'false');
});

test('the model button stays where a model change works', () => {
  assert.equal(run({ projection: null, runtime: null }).modelMenuButton.hidden, false);
  assert.equal(run({ projection: { id: 'room-2' }, runtime: { hosted: false } }).modelMenuButton.hidden, false);
  assert.equal(run({ projection: { id: 'room-3' }, runtime: null }).modelMenuButton.hidden, false);
});

test('the button is synced whenever the composer or the group trigger renders', () => {
  assert.match(functionSource('updateComposerBusyState'), /syncComposerModelButton\(\)/);
  assert.match(functionSource('renderAgentMenuGroupTrigger'), /syncComposerModelButton\(\)/);
});

test('without the model button the voice and send buttons stay at the end of the row', () => {
  const css = readFileSync(new URL('../extension/lib/panel-layout.css', import.meta.url), 'utf8');
  assert.match(css, /\.composer-input-wrap:has\(> \.composer-model-chip\[hidden\]\) > \.composer-plus \{ margin-inline-end: auto; \}/);
});
