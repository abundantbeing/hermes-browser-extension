import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionOwnedByAnotherApp } from '../extension/lib/common.mjs';

test('chats Hermes Desktop, the TUI, the CLI, cron or a messaging app started belong to that app', () => {
  for (const source of ['local', 'gui', 'desktop', 'tui', 'cli', 'cron', 'telegram', 'Desktop']) {
    assert.equal(sessionOwnedByAnotherApp({ id: `x-${source}`, source }), true, source);
  }
});

test('API server, Bot Room, browser-owned and unknown chats are not another app\'s', () => {
  assert.equal(sessionOwnedByAnotherApp({ id: 'a', source: 'api_server' }), false);
  assert.equal(sessionOwnedByAnotherApp({ id: 'b', source: 'bot_room' }), false);
  assert.equal(sessionOwnedByAnotherApp({ id: 'c', source: 'hermes_browser' }), false);
  assert.equal(sessionOwnedByAnotherApp({ id: 'hermes-browser-extension-1', source: 'cli' }), false);
  assert.equal(sessionOwnedByAnotherApp({ id: 'd', source: 'sessions' }), false, 'the list\'s placeholder for a missing source');
  assert.equal(sessionOwnedByAnotherApp({ id: 'e' }), false);
  assert.equal(sessionOwnedByAnotherApp(null), false);
});

test('the lint rule sends every session model lock through requestSessionModelLock', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint('export async function pin(apiFetch, id) { await apiFetch(`/api/sessions/${id}/model`, { method: \'POST\' }); }\n'), 1);
  assert.equal(await lint('export async function requestSessionModelLock(apiFetch, id) { await apiFetch(`/api/sessions/${id}/model`, { method: \'POST\' }); }\n'), 0);
});

test('the lint rule makes the model lock ask Hermes who owns the chat, not the local list', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint('export async function requestSessionModelLock(sessionBelongsToAnotherApp, id) { if (sessionBelongsToAnotherApp(id)) return null; }\n'), 1);
  assert.equal(await lint('export async function requestSessionModelLock(sessionIsOwnedByAnotherApp, id) { if (await sessionIsOwnedByAnotherApp(id)) return null; }\n'), 0);
});

test('the lint rule makes a model write recheck the pick after its last await', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'hbe/model-lock-recheck').length;
  };
  const head = 'export async function requestSessionModelLock(apiFetch, sessionIsOwnedByAnotherApp, modelLockPickIdentity, id) {\n  const picked = modelLockPickIdentity();\n  if (await sessionIsOwnedByAnotherApp(id)) return null;\n';
  assert.equal(await lint(`${head}  return apiFetch(id);\n}\n`), 1);
  assert.equal(await lint(`${head}  if (modelLockPickIdentity() !== picked) return null;\n  return apiFetch(id);\n}\n`), 0);
});

test('the lint rule keeps a stale send from retrying itself', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint('export async function ensureActiveSessionModelLockOrThrow(lock) {\n  try { return await lock(); } catch { return ensureActiveSessionModelLockOrThrow(lock); }\n}\n'), 1);
  assert.equal(await lint('export async function ensureActiveSessionModelLockOrThrow(lock) {\n  return lock();\n}\n'), 0);
});
