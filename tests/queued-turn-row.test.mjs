import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { queuedMessageControlState } from '../extension/lib/common.mjs';
import { pixelUiIcon, setPixelIconButton } from '../extension/lib/pixel-icon-button.mjs';

const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const newLookCss = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');
const english = JSON.parse(readFileSync(new URL('../extension/_locales/en/messages.json', import.meta.url), 'utf8'));

const source = (name) => {
  const found = panel.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0];
  assert.ok(found, `${name} must exist in sidepanel.js`);
  return found;
};

const t = (key) => english[`runtime_${key}`.replace(/[^A-Za-z0-9_]/g, '_')]?.message || key;

function harness(queuedTurn, overrides = {}) {
  const dom = new JSDOM('<!doctype html><body><section id="queueNotice" hidden></section></body>');
  const { document } = dom.window;
  const ctx = vm.createContext({
    document,
    els: { queueNotice: document.getElementById('queueNotice') },
    queuedTurn,
    settings: { sessionId: 'atlas-1' },
    queuedTurnSteerText: (turn) => String(turn?.text || '').trim(),
    queuedMessageControlState,
    viewedSessionIsRunning: () => true,
    canSteerActiveRun: () => true,
    t,
    setPixelIconButton,
    pixelUiIcon,
    scopeRevision: { isCurrent: () => true },
    setStatus: () => {},
    askHermes: async () => true,
    ...overrides,
  });
  vm.runInContext(`${source('renderQueueNotice')}\n${source('flushQueuedTurnForSession')}`, ctx);
  return { ctx, row: document.getElementById('queueNotice') };
}

test('a queued message shows its own words with icon actions instead of a generic notice', () => {
  const { ctx, row } = harness({ text: 'Then draft the invite text for the team.', attachments: [], autoSend: true, sessionId: 'atlas-1' });
  vm.runInContext('renderQueueNotice()', ctx);
  assert.equal(row.hidden, false);
  assert.equal(row.querySelector('.queue-notice-label').textContent, 'Queued');
  assert.equal(row.querySelector('.queue-notice-main').textContent, 'Then draft the invite text for the team.');
  const buttons = [...row.querySelectorAll('[data-queued-action]')];
  assert.deepEqual(buttons.map((b) => b.dataset.queuedAction), ['steer', 'delete']);
  assert.deepEqual(buttons.map((b) => b.getAttribute('aria-label')), ['Steer the current run', 'Remove from queue']);
  assert.ok(buttons.every((b) => b.dataset.tip && b.querySelector('svg[data-icon]')));
});

test('a held queued message offers Restore draft and counts its files', () => {
  const { ctx, row } = harness({ text: '', attachments: [{ name: 'notes.txt' }, { name: 'plan.md' }], autoSend: false, kind: 'held', sessionId: 'atlas-1' });
  vm.runInContext('renderQueueNotice()', ctx);
  assert.deepEqual([...row.querySelectorAll('[data-queued-action]')].map((b) => b.dataset.queuedAction), ['steer', 'restore', 'delete']);
  assert.equal(row.querySelector('[data-queued-action="restore"]').getAttribute('aria-label'), 'Restore draft');
  assert.equal(row.querySelector('.queue-notice-files').textContent, '2');
});

test('the queued row leaves as soon as Hermes picks the message up, not when that next turn ends', async () => {
  let release;
  const seen = [];
  const queued = { text: 'Then draft the invite text for the team.', attachments: [], autoSend: true, sessionId: 'atlas-1', scopeRevisionId: 1 };
  const { ctx, row } = harness(queued, {
    askHermes: () => new Promise((resolve) => { seen.push(row.hidden); release = resolve; }),
  });
  vm.runInContext('renderQueueNotice()', ctx);
  assert.equal(row.hidden, false);
  const done = vm.runInContext("flushQueuedTurnForSession('atlas-1', 1)", ctx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(seen, [true], 'the row is gone while the queued message runs as the next turn');
  release(true);
  assert.equal(await done, true);
  assert.equal(ctx.queuedTurn, null);
  assert.equal(row.hidden, true);
});

test('a queued message Hermes refused comes back as a held draft', async () => {
  const queued = { text: 'Keep this draft', attachments: [], autoSend: true, sessionId: 'atlas-1', scopeRevisionId: 1 };
  const { ctx, row } = harness(queued, { askHermes: async () => false });
  assert.equal(await vm.runInContext("flushQueuedTurnForSession('atlas-1', 1)", ctx), false);
  assert.equal(ctx.queuedTurn.kind, 'held');
  assert.equal(row.hidden, false);
  assert.ok(row.querySelector('[data-queued-action="restore"]'));
});

test('the queued row sits above the message box', () => {
  assert.ok(html.indexOf('id="queueNotice"') < html.indexOf('id="composerDropZone"'));
  assert.match(html, /id="queueNotice" class="queue-notice queued-turn-row"/);
});

test('the new look keeps the steer tag on a pending and a delivered steer', () => {
  assert.match(newLookCss, /html\[data-panel-style="new"\] \.message\.user:is\(\.steer-pending-row, \.steer-sent\) \.message-role \{ display: block; \}/);
});
