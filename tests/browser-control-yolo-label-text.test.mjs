import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BROWSER_CONTROL_RISKS,
  applyYoloMode,
  classifyBrowserControlAction,
  yoloPressStillOrdinary,
} from '../extension/lib/browser-control-safety.mjs';

const yolo = (fixture, enabled) => applyYoloMode(classifyBrowserControlAction(fixture), {
  action: fixture.action, target: fixture.target, live: { target: fixture.target }, enabled,
});

test('YOLO mode reads a label the way a person does, not byte for byte', () => {
  for (const name of [
    'Del\u00ADete account', 'Lö\u00ADschen', 'Del\u200Bete', 'D\u034Felete', 'Pay\u2060 now',
    '\uFF24\uFF25\uFF2C\uFF25\uFF34\uFF25', 'Lo\u0308schen',
  ]) {
    const target = { role: 'button', name };
    assert.equal(yolo({ action: 'browser_click', target }, true).risk, BROWSER_CONTROL_RISKS.APPROVAL, JSON.stringify(name));
    assert.equal(yoloPressStillOrdinary(target), false, JSON.stringify(name));
  }
  assert.equal(yoloPressStillOrdinary({ role: 'button', name: 'Sea\u00ADrch' }), true);
  assert.equal(
    classifyBrowserControlAction({ action: 'browser_type', target: { role: 'textbox', name: 'Pass\u00ADword' }, arguments: { text: 'x' } }).risk,
    BROWSER_CONTROL_RISKS.BLOCKED,
  );
});
