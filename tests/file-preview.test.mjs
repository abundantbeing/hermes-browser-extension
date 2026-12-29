import assert from 'node:assert/strict';
import test from 'node:test';
import { FILE_PREVIEW_JSON_FORMAT_LIMIT, FILE_PREVIEW_TEXT_LIMIT, filePreviewLabels, previewText, readPreviewText, splitViewBounds } from '../extension/lib/file-preview.mjs';

test('split view puts the panel window on the left half and the file on the right', () => {
  assert.deepEqual(splitViewBounds({ availWidth: 1920, availHeight: 1040, availLeft: 0, availTop: 40 }), {
    current: { left: 0, top: 40, width: 960, height: 1040 },
    file: { left: 960, top: 40, width: 960, height: 1040 },
  });
  assert.deepEqual(splitViewBounds({ availWidth: 1281, availHeight: 800, availLeft: -1281, availTop: 0 }).file, { left: -641, top: 0, width: 641, height: 800 });
  assert.deepEqual(splitViewBounds({}).current, { left: 0, top: 0, width: 640, height: 800 });
});

test('split view never makes windows wider than a narrow screen', () => {
  const bounds = splitViewBounds({ availWidth: 360, availHeight: 640, availLeft: 0, availTop: 0 });
  assert.deepEqual(bounds.current, { left: 0, top: 0, width: 180, height: 640 });
  assert.deepEqual(bounds.file, { left: 180, top: 0, width: 180, height: 640 });
});

test('split view uses the screen this window sits on, and this window itself when the screen reading is elsewhere', () => {
  const screen = { availWidth: 1920, availHeight: 1040, availLeft: 0, availTop: 0 };
  assert.deepEqual(splitViewBounds(screen, { left: 100, top: 50, width: 1200, height: 900 }).file, { left: 960, top: 0, width: 960, height: 1040 });
  assert.deepEqual(splitViewBounds(screen, { left: 2000, top: 10, width: 1600, height: 1000 }), {
    current: { left: 2000, top: 10, width: 800, height: 1000 },
    file: { left: 2800, top: 10, width: 800, height: 1000 },
  });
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

function watchedBlob(content) {
  const blob = new Blob([content]);
  const reads = { whole: 0, slices: [] };
  const wholeText = blob.text.bind(blob);
  const sliceOf = blob.slice.bind(blob);
  blob.text = () => { reads.whole += 1; return wholeText(); };
  blob.slice = (start, end) => { reads.slices.push([start, end]); return sliceOf(start, end); };
  return { blob, reads };
}

test('a large file is read only up to what the preview can show', async () => {
  const { blob, reads } = watchedBlob('y'.repeat(FILE_PREVIEW_TEXT_LIMIT * 5));
  const result = await readPreviewText(blob, 'text');
  assert.equal(reads.whole, 0);
  assert.deepEqual(reads.slices, [[0, FILE_PREVIEW_TEXT_LIMIT * 4]]);
  assert.equal(result.text.length, FILE_PREVIEW_TEXT_LIMIT);
  assert.equal(result.truncated, true);
});

test('a large JSON file is shown as written instead of being parsed whole', async () => {
  const content = `[${'1,'.repeat(FILE_PREVIEW_JSON_FORMAT_LIMIT)}1]`;
  const { blob, reads } = watchedBlob(content);
  const result = await readPreviewText(blob, 'json');
  assert.equal(reads.whole, 0);
  assert.equal(result.text, content.slice(0, FILE_PREVIEW_TEXT_LIMIT));
  assert.equal(result.truncated, true);
});

test('a small JSON file is still indented, and a short file is read whole', async () => {
  assert.deepEqual(await readPreviewText(new Blob(['{"a":1}']), 'json'), { text: '{\n  "a": 1\n}', truncated: false });
  assert.deepEqual(await readPreviewText(new Blob(['café']), 'text'), { text: 'café', truncated: false });
});
