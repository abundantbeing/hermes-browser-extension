import assert from 'node:assert/strict';
import test from 'node:test';
import { artifactActionPlan, artifactPreviewMode } from '../extension/lib/artifact-actions.mjs';

test('every returned file leads with Preview, even one the browser cannot open', () => {
  for (const file of ['/tmp/a.md', '/tmp/a.pdf', '/tmp/a.xlsx', '/tmp/a.zip', '/tmp/a.qqq']) {
    const plan = artifactActionPlan(file, { readable: true });
    assert.equal(plan.actions[0].id, 'preview', file);
    assert.equal(plan.actions[0].label, 'Preview', file);
    assert.equal(plan.actions[0].enabled, true, file);
  }
  const blocked = artifactActionPlan('/tmp/a.md', { readable: false, reason: 'http-404' });
  assert.equal(blocked.actions[0].enabled, false);
});

test('each kind of file gets the preview that fits it', () => {
  const modes = Object.fromEntries(['markdown', 'pdf', 'html', 'image', 'video', 'audio', 'text', 'csv', 'json', 'sheet', 'document', 'presentation', 'archive', 'binary', ''].map((kind) => [kind || 'unknown', artifactPreviewMode(kind)]));
  assert.deepEqual(modes, {
    markdown: 'markdown', pdf: 'details', html: 'page', image: 'image', video: 'details', audio: 'details',
    text: 'text', csv: 'text', json: 'json', sheet: 'details', document: 'details', presentation: 'details',
    archive: 'details', binary: 'details', unknown: 'details',
  });
});
