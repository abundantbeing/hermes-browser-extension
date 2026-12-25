import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyYoloMode,
  BROWSER_CONTROL_RISKS,
  classifyBrowserControlAction,
  yoloPressStillOrdinary,
} from '../extension/lib/browser-control-safety.mjs';

test('YOLO mode asks before labels that close, destroy, sell or publish', () => {
  for (const name of [
    'Close account', 'Close my account', 'End subscription', 'Uninstall', 'Purge all data', 'Drop database',
    'Clear browsing history', 'Clear history', 'Format disk', 'Shut down', 'Stop instance', 'Stop sharing',
    'Disable two-factor authentication', 'Turn off protection', 'Sell all', 'Issue refund', 'Sign transaction',
    'Log off', 'Disconnect account', 'Unlink account', 'Unpublish', 'Make public', 'Make repository public',
    'Upvote', 'Repost', 'Retweet', 'Add friend', 'Connect', 'Start free trial', 'Suspend user', 'Ban user',
    'Reject', 'Decline', 'Yes', 'Yes, I\u2019m sure',
    'Close an account', 'Close accounts', 'Close all accounts', 'Make this page public', 'End a subscription',
    'Stop the server', 'Drop the table', 'Format this disk',
  ]) {
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), false, name);
  }
  for (const name of [
    'Close', 'Close menu', 'Clear filters', 'Clear search', 'Stop', 'Format', 'Sort', 'Drop files here', 'Design',
    'Signal strength', 'Assignments', 'Banner settings', 'Yesterday', 'Selected items', 'Connection details',
    'Close all', 'Close this window', 'Stop the video', 'Drop a pin', 'Format the text', 'Account settings',
  ]) {
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), true, name);
  }
});

test('a click on one of these labels keeps its approval card with YOLO mode on', () => {
  const target = { role: 'button', name: 'Close an account' };
  const before = classifyBrowserControlAction({ action: 'browser_click', target });
  assert.equal(before.risk, BROWSER_CONTROL_RISKS.APPROVAL);
  assert.deepEqual(applyYoloMode(before, { action: 'browser_click', target, live: { target }, enabled: true }), before);
});
