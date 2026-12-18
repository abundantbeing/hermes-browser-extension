import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));

test('Preview on a file card opens the in-panel sheet with the four file actions', () => {
  assert.match(sidepanel, /preview: \(plan\) => \{ void openArtifactPreview\(plan\); \}/);
  assert.match(sidepanel, /openTab: openArtifactCardInBrowser,\s*split: openArtifactInSplitView,\s*openOnComputer: openArtifactCardOnComputer,\s*save: saveArtifactCardFile,/);
  assert.match(sidepanel, /renderMarkdown: renderMarkdownSafe,\s*sanitizeHtml,/);
});

test('only one preview is open at a time', () => {
  assert.match(sidepanel, /async function openArtifactPreview\(plan\) \{\s*activeFilePreview\?\.close\(\);/);
});

test('split view tiles this window and the file window with the windows API, and falls back to a tab', () => {
  assert.match(sidepanel, /const bounds = splitViewBounds\(window\.screen\);/);
  assert.match(sidepanel, /await windowsApi\.update\(current\.id, bounds\.current\);/);
  assert.match(sidepanel, /await windowsApi\.create\(\{ url: result\.url, type: 'normal', focused: true, \.\.\.bounds\.file \}\);/);
  assert.match(sidepanel, /if \(!windowsApi\?\.create\) \{\s*await openArtifactUrlInTab\(result\.url\);/);
});

test('the preview adds no frames and leaves the panel security policy as it was', () => {
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /frame-src http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*;/);
  assert.match(csp, /media-src 'self';/);
  const source = readFileSync(new URL('../extension/lib/file-preview.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /iframe|<embed|<object/);
});
