import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { createEffortControl, syncEffortCards } from '../extension/lib/effort-control.mjs';
import { reasoningEffortForModel, reasoningEffortOptions } from '../extension/lib/model-runtime-options.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function fn(name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}\\(`).test(line));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end++;
  return lines.slice(start, end + 1).join('\n');
}

const ledger = Object.freeze({ id: 'ledger', reasoningEfforts: ['none', 'low', 'medium', 'high'] });
const quill = Object.freeze({ id: 'quill', reasoningEfforts: ['high', 'max'] });
const muse = Object.freeze({ id: 'muse' });
const astra = Object.freeze({ id: 'astra', persistentReasoning: true });

function slider(model, value) {
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  const commits = [];
  const root = createEffortControl({ documentRef: document, value: reasoningEffortForModel(value, model), options: reasoningEffortOptions(model), onCommit: (next) => commits.push(next) });
  document.body.append(root);
  return { root, range: root.querySelector('input[type="range"]'), commits, window: document.defaultView };
}

test('the slider has one stop per level the model declares and shows the clamped pick', () => {
  const ctx = slider(ledger, 'max');
  assert.equal(ctx.root.querySelectorAll('.effort-control-stop').length, 3);
  assert.equal(ctx.range.max, '2');
  assert.equal(ctx.range.value, '2');
  assert.equal(ctx.root.dataset.effortValue, 'high');
  ctx.range.value = '0';
  ctx.range.dispatchEvent(new ctx.window.Event('change', { bubbles: true }));
  assert.deepEqual(ctx.commits, ['low']);
});

test('the slider on a model with every level keeps all seven stops, and Astra adds Persistent', () => {
  assert.equal(slider(muse, 'ultra').root.querySelectorAll('.effort-control-stop').length, 7);
  const astraCtx = slider(astra, 'persistent');
  assert.equal(astraCtx.root.querySelectorAll('.effort-control-stop').length, 8);
  assert.equal(astraCtx.root.dataset.effortValue, 'persistent');
});

test('the slider raises a pick below the model floor to its lowest level', () => {
  const ctx = slider(quill, 'minimal');
  assert.equal(ctx.range.max, '1');
  assert.equal(ctx.root.dataset.effortValue, 'high');
});

test('a value the levels lack is shown as the clamped level, not a fixed middle stop', () => {
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  const root = createEffortControl({ documentRef: document, value: 'ultra', options: reasoningEffortOptions(ledger) });
  assert.equal(root.dataset.effortValue, 'high');
});

test('a model that declares one level gets a one-stop slider on that level', () => {
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  const root = createEffortControl({ documentRef: document, value: 'low', options: reasoningEffortOptions({ reasoningEfforts: ['high'] }) });
  assert.equal(root.querySelector('input[type="range"]').max, '0');
  assert.equal(root.dataset.effortValue, 'high');
  assert.equal(root.style.getPropertyValue('--effort-progress'), '0');
});

function settingsCards() {
  const { document } = new JSDOM(html).window;
  return [...document.querySelectorAll('[data-runtime-effort]')];
}

const visible = (cards) => cards.filter((card) => !card.hidden).map((card) => card.dataset.runtimeEffort);
const checked = (cards) => cards.filter((card) => card.getAttribute('aria-checked') === 'true').map((card) => card.dataset.runtimeEffort);

test('Settings shows only the effort cards the selected model offers and checks the clamped one', () => {
  const cards = settingsCards();
  const last = syncEffortCards(cards, reasoningEffortOptions(ledger), reasoningEffortForModel('max', ledger));
  assert.deepEqual(visible(cards), ['low', 'medium', 'high']);
  assert.deepEqual(checked(cards), ['high']);
  assert.equal(last.dataset.runtimeEffort, 'high');
  assert.deepEqual(cards.filter((card) => card.classList.contains('models-effort-last')).map((card) => card.dataset.runtimeEffort), ['high']);
});

test('Settings brings every card back on a model with all levels, Persistent only on Astra', () => {
  const cards = settingsCards();
  syncEffortCards(cards, reasoningEffortOptions(ledger), 'high');
  syncEffortCards(cards, reasoningEffortOptions(muse), reasoningEffortForModel('max', muse));
  assert.deepEqual(visible(cards), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.deepEqual(checked(cards), ['max']);
  syncEffortCards(cards, reasoningEffortOptions(astra), 'persistent');
  assert.deepEqual(visible(cards), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
  assert.equal(cards.find((card) => card.classList.contains('models-effort-last')).dataset.runtimeEffort, 'persistent');
});

function buttonRows(model, value) {
  const c = vm.createContext({ t: (key) => key.split('.').at(-1), escapeHtml: (text) => String(text) });
  vm.runInContext(fn('modelEffortRowsHtml'), c);
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  document.body.innerHTML = c.modelEffortRowsHtml(reasoningEffortOptions(model), { selected: reasoningEffortForModel(value, model) });
  return [...document.querySelectorAll('[data-effort]')];
}

test('the Buttons style lists only the levels the model offers and marks the clamped one', () => {
  const rows = buttonRows(ledger, 'ultra');
  assert.deepEqual(rows.map((row) => row.dataset.effort), ['low', 'medium', 'high']);
  assert.deepEqual(rows.filter((row) => row.classList.contains('selected')).map((row) => row.dataset.effort), ['high']);
  assert.deepEqual(buttonRows(muse, 'medium').map((row) => row.dataset.effort), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.deepEqual(buttonRows(astra, 'persistent').map((row) => row.dataset.effort).at(-1), 'persistent');
  assert.equal(buttonRows(quill, 'minimal').find((row) => row.classList.contains('selected')).dataset.effort, 'high');
});
