import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BROWSER_CONTROL_RISKS,
  applyYoloMode,
  classifyBrowserControlAction,
  yoloPressStillOrdinary,
} from '../extension/lib/browser-control-safety.mjs';

const yolo = ({ action, target, arguments: args = {} }, live = { target }) => applyYoloMode(
  classifyBrowserControlAction({ action, target, arguments: args }),
  { action, args, target, live, enabled: true },
);

test('YOLO mode asks when the option being picked is the consequential part', () => {
  const target = { role: 'combobox', name: 'Action:' };
  const cases = [
    { args: { value: 'Delete selected users' }, choice: 'Delete selected users' },
    { args: { value: 'delete_selected' }, choice: '' },
    { args: { value: '3' }, choice: 'Move to Trash' },
    { args: { index: 1 }, choice: 'Delete selected users' },
  ];
  for (const { args, choice } of cases) {
    const result = yolo({ action: 'browser_select', target, arguments: args }, { target: { ...target, choice } });
    assert.equal(result.risk, BROWSER_CONTROL_RISKS.APPROVAL, JSON.stringify({ args, choice }));
  }
  const ordinary = yolo(
    { action: 'browser_select', target, arguments: { value: 'blue' } },
    { target: { ...target, choice: 'Blue' } },
  );
  assert.equal(ordinary.risk, BROWSER_CONTROL_RISKS.SAFE);
});

test('YOLO mode asks when the text on screen says more than the accessible name', () => {
  const target = { role: 'button', name: 'Options' };
  const live = { target: { ...target, visibleText: 'Delete account' } };
  assert.equal(yolo({ action: 'browser_click', target }, live).risk, BROWSER_CONTROL_RISKS.APPROVAL);
  assert.equal(yoloPressStillOrdinary(live.target), false);
});

test('YOLO mode asks when the screen shows another script than the name, and not for a lone symbol', () => {
  const click = (name, visibleText) => yolo(
    { action: 'browser_click', target: { role: 'button', name } },
    { target: { role: 'button', name, visibleText } },
  ).risk;
  assert.equal(click('Options', 'Удалить'), BROWSER_CONTROL_RISKS.APPROVAL);
  assert.equal(click('Options', '删除账户'), BROWSER_CONTROL_RISKS.APPROVAL);
  assert.equal(click('Close', '×'), BROWSER_CONTROL_RISKS.SAFE);
});
