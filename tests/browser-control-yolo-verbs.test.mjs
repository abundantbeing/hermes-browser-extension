import assert from 'node:assert/strict';
import test from 'node:test';

import { yoloPressStillOrdinary } from '../extension/lib/browser-control-safety.mjs';

test('YOLO mode asks before labels that close, destroy, sell or publish', () => {
  for (const name of [
    'Close account', 'Close my account', 'End subscription', 'Uninstall', 'Purge all data', 'Drop database',
    'Clear browsing history', 'Clear history', 'Format disk', 'Shut down', 'Stop instance', 'Stop sharing',
    'Disable two-factor authentication', 'Turn off protection', 'Sell all', 'Issue refund', 'Sign transaction',
    'Log off', 'Disconnect account', 'Unlink account', 'Unpublish', 'Make public', 'Make repository public',
    'Upvote', 'Repost', 'Retweet', 'Add friend', 'Connect', 'Start free trial', 'Suspend user', 'Ban user',
    'Reject', 'Decline', 'Yes', 'Yes, I\u2019m sure',
  ]) {
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), false, name);
  }
  for (const name of [
    'Close', 'Close menu', 'Clear filters', 'Clear search', 'Stop', 'Format', 'Sort', 'Drop files here', 'Design',
    'Signal strength', 'Assignments', 'Banner settings', 'Yesterday', 'Selected items', 'Connection details',
  ]) {
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), true, name);
  }
});
