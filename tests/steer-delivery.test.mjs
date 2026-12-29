import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEER_PHASE, nextSteerPhase } from '../extension/lib/steer-delivery.mjs';

const walk = (events, phase = STEER_PHASE.QUEUED) => events.reduce(nextSteerPhase, phase);

test('a steer is taken in when Hermes moves on after the tool batch it waited for', () => {
  assert.equal(walk([{ kind: 'tool', status: 'completed' }, { kind: 'reasoning' }]), STEER_PHASE.DELIVERED);
  assert.equal(walk([{ kind: 'tool', status: 'completed' }, { kind: 'text' }]), STEER_PHASE.DELIVERED);
  assert.equal(walk([{ kind: 'tool', status: 'failed' }, { kind: 'tool', status: 'started' }]), STEER_PHASE.DELIVERED);
});

test('a steer waits while the batch is still running', () => {
  assert.equal(walk([{ kind: 'text' }, { kind: 'tool', status: 'started' }]), STEER_PHASE.QUEUED);
  assert.equal(walk([{ kind: 'tool', status: 'completed' }, { kind: 'tool', status: 'progress' }, { kind: 'tool', status: 'completed' }]), STEER_PHASE.BATCH_ENDED);
});

test('no steer and a delivered steer stay as they are', () => {
  assert.equal(walk([{ kind: 'tool', status: 'completed' }, { kind: 'text' }], STEER_PHASE.NONE), STEER_PHASE.NONE);
  assert.equal(walk([{ kind: 'tool', status: 'completed' }], STEER_PHASE.DELIVERED), STEER_PHASE.DELIVERED);
});
