import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';

import { normalizeApprovalPrompt, unifiedDiffRows } from '../extension/lib/gateway-prompts.mjs';
import { createPromptCard } from '../extension/lib/prompt-card.mjs';

const NOW = 1_700_000_000_000;

const DIFF = [
  '--- a/home/example/notes/plan.md',
  '+++ b/home/example/notes/plan.md',
  '@@ -1,3 +1,3 @@',
  ' # Plan',
  '-Ship on Monday',
  '+Ship on Tuesday',
  ' Ask Atlas for review',
  '@@ -20,2 +20,3 @@',
  ' Done list',
  '+Check the Quill draft',
  '\\ No newline at end of file',
].join('\n');

function writeApproval(fileDiff, extra = {}) {
  return normalizeApprovalPrompt({
    request_id: 'req-9',
    command: 'write_file /home/example/notes/plan.md\nShip on Tuesday',
    choices: ['once', 'session', 'always', 'deny'],
    file_diff: fileDiff,
    ...extra,
  }, { scope: 'run-1', sessionId: 'sess', now: NOW });
}

function render(entry) {
  const { document } = parseHTML('<html><body><section id="card" hidden></section></body></html>');
  let listener = null;
  const controller = {
    subscribe(fn) { listener = fn; return () => {}; },
    answerApproval: () => Promise.resolve({ ok: true }),
    answerClarify: () => Promise.resolve({ ok: true }),
    dismiss: () => {},
  };
  const container = document.getElementById('card');
  createPromptCard({ container, t: (key) => key, controller });
  listener({ visible: [{ ...entry, actionable: true }], hiddenCount: 0, total: 1, now: NOW });
  return container;
}

test('a unified diff turns into added, removed, context and gap rows', () => {
  const diff = unifiedDiffRows(DIFF);
  assert.deepEqual(diff.rows.map((row) => row.kind), ['context', 'removed', 'added', 'context', 'gap', 'context', 'added']);
  assert.equal(diff.rows[1].text, 'Ship on Monday');
  assert.equal(diff.rows[2].text, 'Ship on Tuesday');
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);
  assert.equal(diff.truncated, false);
  assert.equal(unifiedDiffRows('').rows.length, 0);
  assert.equal(unifiedDiffRows(Array.from({ length: 200 }, (_, index) => `+line ${index}`).join('\n')).truncated, true);
});

test('changed lines that start with -- or ++ inside a hunk are kept', () => {
  const diff = unifiedDiffRows(['--- a/q.sql', '+++ b/q.sql', '@@ -1,2 +1,2 @@', ' select 1;', '--- old comment', '+++ new', ''].join('\n'));
  assert.deepEqual(diff.rows, [
    { kind: 'context', text: 'select 1;' },
    { kind: 'removed', text: '-- old comment' },
    { kind: 'added', text: '++ new' },
  ]);
});

test('git preamble lines before the first hunk are left out, and a body-only diff still shows', () => {
  const withPreamble = unifiedDiffRows(['diff --git a/x.md b/x.md', 'index 1111111..2222222 100644', '--- a/x.md', '+++ b/x.md', '@@ -1 +1 @@', '-old', '+new'].join('\n'));
  assert.deepEqual(withPreamble.rows.map((row) => row.kind), ['removed', 'added']);
  const bodyOnly = unifiedDiffRows(['-old', '+new'].join('\n'));
  assert.deepEqual(bodyOnly.rows.map((row) => row.kind), ['removed', 'added']);
});

test('a write approval keeps the file change Hermes sends, and its own choices', () => {
  const entry = writeApproval({ path: '/home/example/notes/plan.md', diff: DIFF, partial: false });
  assert.deepEqual(entry.fileDiff, { path: '/home/example/notes/plan.md', diff: DIFF, partial: false, truncated: false });
  assert.deepEqual(entry.choices, ['once', 'session', 'always', 'deny']);
  assert.equal(writeApproval(null).fileDiff, null);
  assert.equal(writeApproval({ path: '', diff: '' }).fileDiff, null);
  assert.equal(writeApproval({ path: '/home/example/a.md', diff: 'x' }, { edit: { path: '/home/example/b.md', new_text: 'y' } }).fileDiff, null);
});

test('the card shows the change instead of the command text', () => {
  const container = render(writeApproval({ path: '/home/example/notes/plan.md', diff: DIFF }));
  const summary = container.querySelector('.agent-prompt-edit summary');
  assert.equal(summary.textContent, 'exec_approval.edit_title: /home/example/notes/plan.md');
  const rows = [...container.querySelectorAll('.agent-prompt-diff-row')].map((row) => [row.className.replace('agent-prompt-diff-row ', ''), row.textContent]);
  assert.deepEqual(rows.slice(0, 3), [['is-context', '  # Plan'], ['is-removed', '- Ship on Monday'], ['is-added', '+ Ship on Tuesday']]);
  assert.equal(container.querySelector('.agent-prompt-command'), null);
  assert.doesNotMatch(container.textContent, /exec_approval\.diff_partial/);
  assert.equal(container.querySelectorAll('.agent-prompt-allow').length, 3);
  assert.equal(container.querySelector('.agent-prompt-title').textContent, 'exec_approval.file_title');
  assert.equal(container.querySelector('.agent-prompt-kicker').textContent, 'exec_approval.file_kicker');
  assert.equal(container.querySelector('.agent-prompt-hint').textContent, 'exec_approval.file_hint');
});

test('a change Hermes shortened says its middle is left out', () => {
  const container = render(writeApproval({ path: '/home/example/notes/plan.md', diff: DIFF, partial: true }));
  assert.match(container.textContent, /exec_approval\.diff_partial/);
  assert.doesNotMatch(container.textContent, /exec_approval\.edit_truncated/);
});

test('a file change with no lines to show falls back to the command', () => {
  const container = render(writeApproval({ path: '/home/example/notes/AGENTS.md', diff: '' }));
  assert.match(container.querySelector('.agent-prompt-command').textContent, /write_file/);
  assert.equal(container.querySelector('.agent-prompt-edit'), null);
  assert.equal(container.querySelector('.agent-prompt-title').textContent, 'exec_approval.title');
});

test('a change Hermes shortened that the card also cuts names both cuts', () => {
  const long = ['@@ -1 +1,200 @@', ...Array.from({ length: 200 }, (_, index) => `+line ${index}`)].join('\n');
  const container = render(writeApproval({ path: '/home/example/notes/plan.md', diff: long, partial: true }));
  assert.match(container.textContent, /exec_approval\.diff_partial/);
  assert.match(container.textContent, /exec_approval\.edit_truncated/);
});

test('an approval without a file change still shows its command', () => {
  const container = render(writeApproval(undefined));
  assert.match(container.querySelector('.agent-prompt-command').textContent, /write_file/);
  assert.equal(container.querySelector('.agent-prompt-edit'), null);
  assert.equal(container.querySelector('.agent-prompt-title').textContent, 'exec_approval.title');
  assert.equal(container.querySelector('.agent-prompt-hint').textContent, 'exec_approval.hint');
});
