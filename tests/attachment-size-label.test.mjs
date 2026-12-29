import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { ATTACHMENT_HOLD_REASONS, ATTACHMENT_ROUTES, planAttachments } from '../extension/lib/attachment-limits.mjs';

const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function functionSource(name) {
  const source = panel.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}`, 'm'));
  assert.ok(source, `${name} exists`);
  return source[0];
}

function holdText(row) {
  const context = vm.createContext({ ATTACHMENT_HOLD_REASONS, ATTACHMENT_ROUTES, t: (key, { size, max }) => `${size} against ${max}` });
  vm.runInContext([...['formatBytes', 'limitSizeLabel', 'attachmentHoldText'].map(functionSource), 'this.say = attachmentHoldText;'].join('\n'), context);
  return context.say(row);
}

test('a file held for size never reads as smaller than the limit it broke', () => {
  for (const [route, size, said] of [
    [ATTACHMENT_ROUTES.HOSTED_GROUP, 15_000_001, '15.1 MB against 15 MB'],
    [ATTACHMENT_ROUTES.HOSTED_GROUP, 15_600_000, '15.6 MB against 15 MB'],
    [ATTACHMENT_ROUTES.SOCKET, 256 * 1024 * 1024 + 1, '256.1 MB against 256 MB'],
  ]) {
    const [row] = planAttachments([{ id: 'f', kind: 'file', name: 'big.bin', size, localPath: '/tmp/big.bin' }], { route }).rows;
    assert.equal(row.reason, ATTACHMENT_HOLD_REASONS.SIZE, route);
    assert.equal(holdText(row), said, route);
  }
});
