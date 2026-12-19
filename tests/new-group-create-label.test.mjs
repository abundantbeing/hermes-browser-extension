import assert from 'node:assert/strict';
import test from 'node:test';
import { createSettingsSaveHarness } from './helpers/settings-save-harness.mjs';

test('the new group button counts down the bots still to pick, then offers to create the group', async () => {
  const h = await createSettingsSaveHarness();
  try {
    const button = { disabled: false, textContent: '' };
    h.scope.els = { newGroupCreateButton: button, newGroupNameInput: { value: '' } };
    const labels = [];
    for (const picked of [[], ['atlas'], ['atlas', 'scout'], ['atlas', 'scout', 'ledger', 'muse', 'quill', 'notes', 'extra']]) {
      h.scope.newGroupSelection = new Set(picked);
      h.fn('refreshNewGroupState')();
      labels.push([button.textContent, button.disabled]);
    }
    assert.deepEqual(labels, [
      ['Select 2 more bots', true],
      ['Select 1 more bot', true],
      ['Create Group', false],
      ['Create Group', true],
    ]);
  } finally {
    h.close();
  }
});
