import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { pendingSteerFromRestEvent } from '../extension/lib/rest-pending-steer.mjs';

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
