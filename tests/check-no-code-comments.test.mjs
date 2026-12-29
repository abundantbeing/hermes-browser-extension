import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMENT_FREE_FILES, checkCommentFreeFiles, findComments } from '../scripts/check-no-code-comments.mjs';

test('the files this look added carry no code comments', () => {
  assert.ok(COMMENT_FREE_FILES.length > 0);
  assert.deepEqual(checkCommentFreeFiles(), []);
});

test('a line or block comment in a script is found with its line', () => {
  assert.deepEqual(findComments('a.mjs', 'const a = 1;\n// note\nconst b = 2; /* why */\n'), [{ file: 'a.mjs', line: 2 }, { file: 'a.mjs', line: 3 }]);
});

test('slashes inside script strings, templates and regexes are not comments', () => {
  assert.deepEqual(findComments('a.mjs', "const url = 'https://example.com';\nconst t = `a // b`;\nconst r = /\\/\\*/;\n"), []);
});

test('a CSS block comment is found, but not inside a string', () => {
  assert.deepEqual(findComments('a.css', '.a { color: red; }\n/* note */\n.b::before { content: "/* not */"; }\n'), [{ file: 'a.css', line: 2 }]);
});

test('a listed file that is gone fails the check', () => {
  assert.deepEqual(checkCommentFreeFiles(['missing.css'], () => { throw new Error('gone'); }), [{ file: 'missing.css', line: 0, missing: true }]);
});
