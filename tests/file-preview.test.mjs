import assert from 'node:assert/strict';
import test from 'node:test';
import { FILE_PREVIEW_TEXT_LIMIT, filePreviewLabels, previewText, splitViewBounds } from '../extension/lib/file-preview.mjs';

test('split view puts the panel window on the left half and the file on the right', () => {
  assert.deepEqual(splitViewBounds({ availWidth: 1920, availHeight: 1040, availLeft: 0, availTop: 40 }), {
    current: { left: 0, top: 40, width: 960, height: 1040 },
    file: { left: 960, top: 40, width: 960, height: 1040 },
  });
  assert.deepEqual(splitViewBounds({ availWidth: 1281, availHeight: 800, availLeft: -1281, availTop: 0 }).file, { left: -641, top: 0, width: 641, height: 800 });
  assert.deepEqual(splitViewBounds({}).current, { left: 0, top: 0, width: 640, height: 800 });
});

test('JSON is pretty printed, and anything else is shown as written', () => {
  assert.equal(previewText('{"a":1,"b":[2]}', 'json').text, '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
  assert.equal(previewText('{not json', 'json').text, '{not json');
  assert.equal(previewText('# Title', 'markdown').text, '# Title');
});

test('long text is cut to the preview limit and says so', () => {
  const long = 'x'.repeat(FILE_PREVIEW_TEXT_LIMIT + 5);
  const result = previewText(long, 'text');
  assert.equal(result.text.length, FILE_PREVIEW_TEXT_LIMIT);
  assert.equal(result.truncated, true);
  assert.equal(result.total, FILE_PREVIEW_TEXT_LIMIT + 5);
  assert.equal(previewText('short').truncated, false);
});

test('labels fall back to English for anything not translated', () => {
  const labels = filePreviewLabels({ close: 'Fermer' });
  assert.equal(labels.close, 'Fermer');
  assert.equal(labels.split, 'Split view');
  assert.match(labels.truncated, /\{count\}/);
});
