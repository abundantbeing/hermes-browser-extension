import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const panelHtml = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const ownershipPolicy = readFileSync(new URL('../extension/lib/session-ownership.mjs', import.meta.url), 'utf8');

test('ownership copy reports message blast radius without a 100-message gate', () => {
  assert.match(ownershipPolicy, /messageCount/);
  assert.match(ownershipPolicy, /notice|detail/);
  assert.doesNotMatch(ownershipPolicy, />=\s*100|>\s*100|100-message|message_count\s*>/);
});

test('sending into a chat another Hermes app started no longer stops at the Shared Session prompt', () => {
  assert.doesNotMatch(panelHtml, /id="sessionOwnershipNotice"/);
  assert.doesNotMatch(panelHtml, /data-session-ownership-action=/);
  assert.doesNotMatch(panel, /guardForeignSessionSend|showSessionOwnershipNotice|handleSessionOwnershipDecision|pendingForeignTurn|approvedForeignSessionIds/);
  const panelSender = panel.match(/async function askHermes\([\s\S]*?\n\}/)?.[0] || '';
  assert.ok(panelSender.length > 0);
  assert.match(panelSender, /autoTitleForCurrentTurn/);
});
