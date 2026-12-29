import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';

// --background-art is url("assets/img/..."), relative to extension/. CSS resolves it against the stylesheet
// that reads the variable, so one inside lib/ asks for lib/assets/... and gets ERR_FILE_NOT_FOUND.
test('no stylesheet below extension/ reads the artwork variable', () => {
  const lib = new URL('../extension/lib/', import.meta.url);
  const readers = readdirSync(lib)
    .filter((file) => file.endsWith('.css'))
    .filter((file) => readFileSync(new URL(file, lib), 'utf8').includes('var(--background-art'));
  assert.deepEqual(readers, []);
});
