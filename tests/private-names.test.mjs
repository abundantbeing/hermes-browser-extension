import assert from 'node:assert/strict';
import test from 'node:test';

import { PRIVATE_NAMES, findPrivateNames, privateNamePattern, trackedFiles } from '../scripts/check-private-names.mjs';

const word = PRIVATE_NAMES[0];

test('the private-name check finds the name in any case, as a whole word, and in file names', () => {
  const files = { 'a.mjs': `const look = '${word.toUpperCase()}';`, 'b.mjs': `const x = '${word}es';`, [`docs/${word}-notes.md`]: 'plain' };
  const found = findPrivateNames(Object.keys(files), { read: (file) => Buffer.from(files[file]) });
  assert.deepEqual(found, [{ file: 'a.mjs', line: 1 }, { file: `docs/${word}-notes.md`, line: 0 }]);
  assert.equal(privateNamePattern().test(`x ${word} y`), true);
});

test('the private-name check skips binary files', () => {
  const found = findPrivateNames(['art.webp'], { read: () => Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(word)]) });
  assert.deepEqual(found, []);
});

test('no tracked file names the private project', () => {
  assert.deepEqual(findPrivateNames(trackedFiles()), []);
});
