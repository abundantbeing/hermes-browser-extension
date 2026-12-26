import test from 'node:test';
import assert from 'node:assert/strict';
import { createPickerPlan } from '../extension/lib/browser-control-picker-plan.mjs';

const values = ['Липа', 'Бреза', 'Јела'];
function snapshot(selected = ['Храст', 'Бреза']) {
  return {
    scopeId: 'tab/frame/document/origin', targetId: 'node/descriptor', complete: true,
    options: [...values, 'Храст'].map(label => ({ label, disabled: false, hidden: false, selected: selected.includes(label) })),
  };
}
const result = label => ({ label, verified: true, visible: true, disabled: false });
const access = plan => ({ approvedBinding: plan.binding, permitted: true });

test('adds only missing streets and verifies the final selection', () => {
  const plan = createPickerPlan(snapshot(), values);
  const auth = access(plan);
  assert.equal(plan.next, 'Липа');
  const verify = plan.match(snapshot(), [result('Липа')], auth);
  const after = snapshot(['Храст', 'Бреза', 'Липа']);
  const second = verify(after, auth);
  assert.equal(second.next, 'Јела');
  assert.equal(second.match(after, [result('Јела')], auth)(snapshot([...values, 'Храст']), auth).done, true);
});
test('rejects invalid requests, duplicate options and incomplete or unavailable choices', () => {
  for (const labels of [null, ['Липа'], ['Липа', 'Липа'], ['липа', 'Јела'], ['Липа', 'Јела '],
    Array(2), ['Липа', 1], ['Липа', ' '], ['Липа', 'x'.repeat(129)]]) {
    assert.throws(() => createPickerPlan(snapshot(), labels), /Invalid picker/);
  }
  for (const change of [s => s.complete = false, s => delete s.scopeId, s => s.targetId = ' ',
    s => s.options.push(s.options[0]), s => delete s.options[3].selected, s => s.options[0].disabled = true,
    s => s.options[1].hidden = true, s => delete s.options[2].hidden, s => s.options[0].selected = 0]) {
    const state = snapshot();
    change(state);
    assert.throws(() => createPickerPlan(state, values), /Invalid picker/);
  }
  const state = snapshot([]);
  state.options = Array.from({ length: 21 }, (_, i) => ({ ...state.options[0], label: String(i).padStart(128, 'x') }));
  const labels = state.options.map(o => o.label);
  assert.throws(() => createPickerPlan(state, labels), /Invalid picker/);
  assert.equal(createPickerPlan(state, labels.slice(0, 20)).next, labels[0]);
});
test('freezes a detached approval binding and checks live permission on both sides', () => {
  const state = snapshot();
  const labels = [...values];
  const plan = createPickerPlan(state, labels);
  labels.reverse();
  state.options[0].selected = true;
  const { binding } = plan;
  for (const item of [plan, binding, binding.values, binding.initial, binding.initial.options, ...binding.initial.options]) {
    assert.ok(Object.isFrozen(item));
  }
  assert.deepEqual(binding.values, values);
  assert.deepEqual(binding.initial, snapshot());
  const match = auth => plan.match(snapshot(), [result(plan.next)], auth);
  const verify = match(access(plan));
  for (const auth of [undefined, {}, access(createPickerPlan(snapshot(), values)),
    { ...access(plan), permitted: false }, { ...access(plan), permitted: 1 }, { ...access(plan), batch: true }]) {
    assert.throws(() => match(auth), /Invalid picker/);
    assert.throws(() => verify(snapshot(['Храст', 'Бреза', 'Липа']), auth), /Invalid picker/);
  }
});
test('requires one unambiguous, verified, actionable exact result', () => {
  const plan = createPickerPlan(snapshot(), values);
  const hit = result(plan.next);
  for (const results of [null, [], [hit, hit], [result('липа')], [result('Липа 1')],
    [{ ...hit, verified: 1 }], [{ ...hit, visible: false }], [{ ...hit, disabled: true }],
    [{ ...hit, disabled: undefined }], [hit, { ...hit, visible: false }]]) {
    assert.throws(() => plan.match(snapshot(), results, access(plan)), /Invalid picker/);
  }
});
test('rejects identity, catalog and selection drift before and after each addition', () => {
  const plan = createPickerPlan(snapshot(), values);
  const auth = access(plan);
  const match = state => plan.match(state, [result(plan.next)], auth);
  const verify = match(snapshot());
  const expected = () => snapshot(['Храст', 'Бреза', 'Липа']);
  for (const change of [s => s.scopeId += '2', s => s.targetId += '2', s => s.complete = false,
    s => s.options.pop(), s => s.options.reverse(), s => s.options[3].label += '2',
    s => s.options.push({ ...s.options[0], label: 'Нова' }), s => s.options[3].disabled = true,
    s => s.options[2].hidden = true, s => s.options[2].selected = true, s => s.options[3].selected = false,
    s => delete s.options[1].selected]) {
    const before = snapshot();
    const after = expected();
    change(before);
    change(after);
    assert.throws(() => match(before), /Invalid picker/);
    assert.throws(() => verify(after, auth), /Invalid picker/);
  }
  assert.throws(() => verify(snapshot(), auth), /Invalid picker/);
  const second = verify(expected(), auth);
  assert.throws(() => second.match(snapshot(), [result(second.next)], auth), /Invalid picker/);
  const finish = second.match(expected(), [result(second.next)], auth);
  assert.throws(() => finish(snapshot(values), auth), /Invalid picker/);
});
test('rejects contradictory or unbound fields in observation records', () => {
  assert.throws(() => createPickerPlan({ ...snapshot(), batch: true }, values), /Invalid picker/);
  const state = snapshot();
  state.options[0].id = 'not-bound';
  assert.throws(() => createPickerPlan(state, values), /Invalid picker/);
  const plan = createPickerPlan(snapshot(), values);
  const hit = result(plan.next);
  assert.throws(() => plan.match(snapshot(), [{ ...hit, hidden: true }], access(plan)), /Invalid picker/);
  assert.throws(() => plan.match(snapshot(), [hit], { ...access(plan), revoked: true }), /Invalid picker/);
});
