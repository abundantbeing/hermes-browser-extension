import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers';
import vm from 'node:vm';
import { createStreamPacer, pacerFramePaint } from '../extension/lib/stream-pacing.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const slice = (start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `sidepanel.js still has ${start}`);
  return source.slice(from, to);
};

const setup = slice("    let liveText = '';\n    let pushedLive", '    let recoveredImageSources');
const onDelta = slice("          liveText = partial || '';", '          turnOptions.onDelta?.(liveText);');
const settle = slice('    if (streamPacer.pending() > 0) {', '    // The gateway owns the reply.');

// The panel's own turn code on a fake clock: frames every 16 ms, timeouts on time.
function turn() {
  let clock = 0;
  let nextId = 1;
  const queue = new Map();
  const add = (cb, ms) => {
    const id = nextId;
    nextId += 1;
    queue.set(id, { at: clock + ms, cb });
    return id;
  };
  const view = { text: '' };
  const context = vm.createContext({
    pacerFramePaint,
    createStreamPacer: (options) => createStreamPacer({ ...options, now: () => clock }),
    requestAnimationFrame: (cb) => add(cb, 16),
    cancelAnimationFrame: (id) => queue.delete(id),
    setTimeout: add,
    THINKING_PLACEHOLDER: '',
    recoveredImageSources: [],
    promptPoller: null,
    noteReplyActivity: () => {},
    noteSteerTurnEvent: () => {},
    streamView: {
      updateText: (text) => { view.text = text; },
      flush: async (text) => { view.text = text; },
    },
  });
  vm.runInContext(`let streamPacer; ${setup}
    globalThis.delta = (partial) => { ${onDelta} };
    globalThis.settle = async (finalAnswer) => { ${settle} };`, context);
  const run = async (ms) => {
    const end = clock + ms;
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve));
      const due = [...queue].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      queue.delete(due[0]);
      clock = due[1].at;
      due[1].cb();
    }
    clock = end;
  };
  return { view, run, delta: context.delta, settle: context.settle };
}

test('a completed reply that differs from its deltas replaces them, even when it is longer', async () => {
  const { view, run, delta } = turn();
  delta('Before:\nMEDIA:/tmp/a.png\nDone.');
  await run(2_000);
  const completed = `Before:\n![image](data:image/png;base64,${'A'.repeat(20_000)})\nDone.`;
  delta(completed);
  await run(16);
  assert.equal(view.text, completed);
});

test('a reveal that outlasts the drain wait does not paint over the final reply', async () => {
  const { view, run, delta, settle } = turn();
  const reply = 'word '.repeat(8_000);
  delta(reply);
  const settled = settle(reply);
  await run(3_600);
  await settled;
  assert.equal(view.text, reply);
  await run(100);
  assert.equal(view.text, reply);
});

test('text that streams after a rewrite is still revealed before the reply settles', async () => {
  const { view, run, delta, settle } = turn();
  delta('Checking the page. ');
  await run(1_000);
  delta('Answer: ');
  await run(16);
  const reply = `Answer: ${'word '.repeat(300)}`;
  delta(reply);
  const settled = settle(reply);
  await run(100);
  assert.ok(view.text.length < reply.length, 'the reveal is not skipped');
  await run(3_600);
  await settled;
  assert.equal(view.text, reply);
});
