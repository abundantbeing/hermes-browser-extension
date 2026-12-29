import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { setImmediate } from 'node:timers';
import { JSDOM, VirtualConsole } from 'jsdom';
import { EFFORT_PICKER_CHOICES, createEffortControl, effortPickerPreferences } from '../extension/lib/effort-control.mjs';
import { reasoningEffortForModel, reasoningEffortOptions } from '../extension/lib/model-runtime-options.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function fn(name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}\\(`).test(line));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end++;
  return lines.slice(start, end + 1).join('\n');
}

const rows = vm.createContext({ t: (key) => key.split('.').at(-1), escapeHtml: (text) => String(text) });
vm.runInContext(fn('modelEffortRowsHtml'), rows);

const ledger = Object.freeze({ id: 'ledger', reasoningEfforts: ['none', 'low', 'medium', 'high'] });
const muse = Object.freeze({ id: 'muse' });
const astra = Object.freeze({ id: 'astra', persistentReasoning: true });

function storage(initial) {
  const data = { ...initial };
  return {
    local: { async get() { return { ...data }; }, async set(patch) { Object.assign(data, patch); } },
    onChanged: { addListener() {} },
  };
}

async function picker(choice, model, saved) {
  const dom = new JSDOM('<!doctype html><body></body>', { virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
  const { document } = dom.window;
  const options = reasoningEffortOptions(model);
  const value = reasoningEffortForModel(saved, model);
  const buttons = document.createElement('div');
  buttons.innerHTML = rows.modelEffortRowsHtml(options, { selected: value });
  const commits = [];
  const root = createEffortControl({ documentRef: document, value, options, buttons, storage: storage(effortPickerPreferences(choice)), onCommit: (next) => commits.push(next) });
  document.body.append(root);
  await new Promise((resolve) => setImmediate(resolve));
  return { dom, root, range: root.querySelector('input[type="range"]'), buttons, commits };
}

for (const choice of EFFORT_PICKER_CHOICES) {
  test(`the ${choice} picker offers only a declared model's levels and shows the clamped pick`, async () => {
    const ctx = await picker(choice, ledger, 'max');
    if (choice === 'buttons') {
      assert.equal(ctx.root.dataset.effortPresentation, 'buttons');
      assert.deepEqual([...ctx.buttons.querySelectorAll('[data-effort]')].map((row) => row.dataset.effort), ['low', 'medium', 'high']);
      assert.equal(ctx.buttons.querySelector('.selected').dataset.effort, 'high');
    } else {
      assert.equal(ctx.root.dataset.effortStyle, choice);
      assert.equal(ctx.range.max, '2');
      assert.equal(ctx.root.dataset.effortValue, 'high');
      ctx.range.value = '0';
      ctx.range.dispatchEvent(new ctx.dom.window.Event('change', { bubbles: true }));
      assert.deepEqual(ctx.commits, ['low']);
    }
    ctx.dom.window.close();
  });

  test(`the ${choice} picker keeps the full ladder on a model with no declared levels, and Persistent on Astra`, async () => {
    const full = await picker(choice, muse, 'ultra');
    const persistent = await picker(choice, astra, 'persistent');
    if (choice === 'buttons') {
      assert.equal(full.buttons.querySelectorAll('[data-effort]').length, 7);
      assert.equal(persistent.buttons.querySelector('.selected').dataset.effort, 'persistent');
    } else {
      assert.equal(full.range.max, '6');
      assert.equal(full.root.dataset.effortValue, 'ultra');
      assert.equal(persistent.range.max, '7');
      assert.equal(persistent.root.dataset.effortValue, 'persistent');
    }
    full.dom.window.close();
    persistent.dom.window.close();
  });
}
