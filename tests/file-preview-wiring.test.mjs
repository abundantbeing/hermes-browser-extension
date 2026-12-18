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
  assert.match(sidepanel, /await windowsApi\.create\(\{ url, type: 'normal', focused: true, \.\.\.bounds\.file \}\);/);
  assert.match(sidepanel, /if \(!windowsApi\?\.create\) \{\s*await openArtifactUrlInTab\(url\);/);
  assert.match(sidepanel, /scheduleArtifactBlobRevoke\(result\.url\);\s*await openUrlInSplitView\(result\.url\);/);
});

test('only a PDF the panel itself holds is framed, and media stays as it was', () => {
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /frame-src http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\* blob:;/);
  assert.match(csp, /media-src 'self';/);
  const source = readFileSync(new URL('../extension/lib/file-preview.mjs', import.meta.url), 'utf8');
  assert.equal((source.match(/make\('iframe'/g) || []).length, 1);
  assert.match(source, /if \(mode === 'pdf'\) \{\s*const frame = make\('iframe', 'file-preview-frame'\);/);
  assert.doesNotMatch(source, /<embed|<object|createElement\('(?:audio|video)'\)/);
});

test('a file you sent opens in the same preview, from the chat and from the composer', () => {
  assert.match(sidepanel, /onOpen: \(item\) => \{ void openUserFilePreview\(item\)/);
  assert.match(sidepanel, /label\.addEventListener\('click', \(\) => \{ void openUserFilePreview\(attachment\)/);
  assert.match(sidepanel, /openTab: \(\) => openBlob\(openArtifactUrlInTab\),\s*split: \(\) => openBlob\(openUrlInSplitView\),\s*save: \(\) => downloadUserFileAttachment\(item\),/);
  assert.doesNotMatch(sidepanel, /openUserFileAttachment\(/);
});
