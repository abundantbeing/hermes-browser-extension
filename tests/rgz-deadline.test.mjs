import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('RGZ deadline is scoped to the default profile and full background plans', () => {
  execFileSync(process.env.PYTHON || 'python3', ['-B', 'tests/rgz_deadline.py', 'companion-plugin'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    timeout: 10000,
  });
});