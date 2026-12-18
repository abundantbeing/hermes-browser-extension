import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import vm from 'node:vm';

import { parkUnusedSteer, pendingSteerFromRestEvent, takeParkedSteer } from '../extension/lib/rest-pending-steer.mjs';

const sidepanelSource = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

test('a steer the turn never used comes back from every terminal REST event', () => {
  for (const type of ['assistant.completed', 'run.completed', 'run.failed', 'run.cancelled']) {
    assert.equal(pendingSteerFromRestEvent(type, { pending_steer: '  also check the footer  ' }), 'also check the footer');
  }
});

test('several unused steers come back together, in order', () => {
  assert.equal(
    pendingSteerFromRestEvent('run.completed', { pending_steer: ['first note', ' ', 'second note'] }),
    'first note\n\nsecond note',
  );
});

test('no steer text comes back from other events or empty fields', () => {
  assert.equal(pendingSteerFromRestEvent('assistant.delta', { pending_steer: 'not yet' }), '');
  assert.equal(pendingSteerFromRestEvent('run.started', { pending_steer: 'not yet' }), '');
  assert.equal(pendingSteerFromRestEvent('run.completed', {}), '');
  assert.equal(pendingSteerFromRestEvent('run.completed', { pending_steer: '   ' }), '');
  assert.equal(pendingSteerFromRestEvent('run.completed', { pending_steer: 42 }), '');
  assert.equal(pendingSteerFromRestEvent('run.completed', null), '');
});

test('the REST stream reader hands unused steer text back to the composer once', () => {
  const start = sidepanelSource.indexOf('async function readSseResponse(');
  const end = sidepanelSource.indexOf('\n  while (true)', start);
  const reader = sidepanelSource.slice(start, end);
  assert.match(reader, /pendingSteerFromRestEvent\(event\.type, data\)/);
  assert.match(reader, /leftoverSteer !== returnedSteer/);
  assert.match(reader, /onSteerQueued\?\.\(leftoverSteer\)/);
});

test('a steer returned while its chat is not on screen waits with that chat and comes back once', () => {
  const parked = new Map();
  assert.equal(parkUnusedSteer(parked, ' chat-a ', 'first note'), true);
  assert.equal(parkUnusedSteer(parked, 'chat-a', ['second note']), true);
  assert.equal(parkUnusedSteer(parked, 'chat-a', 'second note'), true);
  assert.equal(parkUnusedSteer(parked, '', 'lost'), false);
  assert.equal(parkUnusedSteer(parked, 'chat-b', '   '), false);
  assert.equal(takeParkedSteer(parked, 'chat-b'), '');
  assert.equal(takeParkedSteer(parked, 'chat-a'), 'first note\n\nsecond note');
  assert.equal(takeParkedSteer(parked, 'chat-a'), '');
});

test('the run parks an unused steer for its own chat and opening that chat brings it back', () => {
  assert.match(sidepanelSource, /if \(runIsViewed\(\)\) restoreBackendQueuedSteerDraft\(payload\);\s*else parkUnusedSteer\(parkedUnusedSteers, runSessionId, payload\);/);
  const start = sidepanelSource.indexOf('async function openHermesSession(');
  const body = sidepanelSource.slice(start, sidepanelSource.indexOf('\n}\n', start));
  assert.match(body, /restoreBackendQueuedSteerDraft\(takeParkedSteer\(parkedUnusedSteers, String\(settings\.sessionId \|\| ''\)\.trim\(\)\)\);\s*updateComposerBusyState\(\);\s*return true;\s*$/);
});

function functionSource(name) {
  const start = sidepanelSource.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  return sidepanelSource.slice(start, sidepanelSource.indexOf('\n}\n', start) + 2);
}

function steerHarness({ returnDuringRequest }) {
  const statuses = [];
  const input = { value: 'also check the footer', focus() {} };
  const context = {
    els: { input },
    returnedSteerDrafts: new Set(),
    sessionLoadRequestId: 1,
    pendingSteerText: '',
    renderSkillSuggestions() {},
    updateComposerBusyState() {},
    renderSteerNotice() {},
    setStatus: (...args) => statuses.push(args[1]),
  };
  vm.createContext(context);
  vm.runInContext(`${functionSource('restoreBackendQueuedSteerDraft')}\n${functionSource('steerCurrentDraft')}\nthis.steer = steerCurrentDraft;\nthis.restore = restoreBackendQueuedSteerDraft;`, context);
  context.sendSteerText = async (text) => {
    if (returnDuringRequest) context.restore(text);
    return true;
  };
  return { context, input, statuses };
}

test('a steer Hermes returns before its request finishes stays in the composer', async () => {
  const h = steerHarness({ returnDuringRequest: true });
  assert.equal(await h.context.steer(), true);
  assert.equal(h.input.value, 'also check the footer');
  assert.deepEqual(h.statuses, ['Steer not injected']);
});

test('a steer Hermes keeps is cleared from the composer as before', async () => {
  const h = steerHarness({ returnDuringRequest: false });
  assert.equal(await h.context.steer(), true);
  assert.equal(h.input.value, '');
  assert.deepEqual(h.statuses, ['Steer sent to active run']);
});
