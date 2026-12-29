import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const start = source.indexOf('async function executeNativeBrowserCommand(');
const end = source.indexOf('\nfunction speechRecognitionConstructor(', start);
const handler = source.slice(start, end);

function harness({ botMode, sending = false }) {
  const calls = { drafts: 0, leaveDialogs: 0, statuses: [], loads: 0 };
  const context = {
    sending,
    isBotModeEngaged: () => botMode,
    openBotModeLeaveDialog: () => { calls.leaveDialogs += 1; },
    persistBrowserIntroSeen: async () => {},
    beginHermesBrowserDraft: async () => { calls.drafts += 1; },
    beginDraftWithLoader: async () => { calls.drafts += 1; },
    loadSessions: async () => { calls.loads += 1; },
    setStatus: (...args) => calls.statuses.push(args),
  };
  vm.createContext(context);
  vm.runInContext(`${handler}\nthis.run = executeNativeBrowserCommand;`, context);
  return { context, calls };
}

for (const action of ['new-session', 'reset-session']) {
  test(`${action} in Bot Mode asks to leave Bot Mode instead of opening a chat behind the bot`, async () => {
    const { context, calls } = harness({ botMode: true });
    assert.equal(await context.run({ kind: 'native', command: { action } }), true);
    assert.equal(calls.leaveDialogs, 1);
    assert.equal(calls.drafts, 0);
    assert.deepEqual(calls.statuses, []);
  });

  test(`${action} outside Bot Mode still opens a new draft`, async () => {
    const { context, calls } = harness({ botMode: false });
    assert.equal(await context.run({ kind: 'native', command: { action } }), true);
    assert.equal(calls.drafts, 1);
    assert.equal(calls.leaveDialogs, 0);
    assert.equal(calls.statuses.at(-1)[0], 'ok');
  });
}

test('the lint rule keeps native commands from opening a draft without the Bot Mode check', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint('export async function executeNativeBrowserCommand(beginHermesBrowserDraft) { await beginHermesBrowserDraft(); }\n'), 1);
  assert.equal(await lint('export async function executeNativeBrowserCommand(isBotModeEngaged, openBotModeLeaveDialog, beginHermesBrowserDraft) {\n  if (isBotModeEngaged()) {\n    openBotModeLeaveDialog();\n  } else {\n    await beginHermesBrowserDraft();\n  }\n}\n'), 0);
});
