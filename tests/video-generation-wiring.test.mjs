import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');

test('video generation gets its own card before image handling sees the event', () => {
  const start = sidepanel.indexOf('function setToolActivity(');
  const body = sidepanel.slice(start, sidepanel.indexOf('\n}\n', start));
  assert.ok(body.indexOf('isVideoGenerationTool(activity.rawName)') < body.indexOf("/image_generate/i.test(activity.rawName || '')"));
  assert.match(body, /if \(!activity\) \{\s*dropRunningVideoPlaceholders\(node\);/);
});

test('the video card never reuses the image card class, so image reveals cannot claim it', () => {
  assert.match(sidepanel, /root\.className = `video-gen-placeholder video-gen-placeholder-\$\{shape\}`;/);
  assert.match(sidepanel, /querySelectorAll\?\.\('\.message-tool-activity \.image-gen-placeholder'\)/);
  assert.doesNotMatch(sidepanel, /className = `image-gen-placeholder video/);
});

test('a finished video becomes a file card and a link opens in a tab', () => {
  assert.match(sidepanel, /holder\.innerHTML = artifactFileChipMarkup\(outcome\.video\);/);
  assert.match(sidepanel, /void hydrateArtifactFileCards\(card\.parentElement, \{ scanText: false \}\);/);
  assert.match(sidepanel, /open\.addEventListener\('click', \(\) => openGeneratedVideoLink\(outcome\.video\)\);/);
});

test('the film strip holds still for reduced motion', () => {
  assert.match(css, /\.video-gen-strip::before,\s*\.video-gen-strip::after \{ animation: none; \}/);
});

test('a live turn hands a video generation to the bubble, not only to the tool list', () => {
  const start = sidepanel.indexOf('  function updateTool(tool = null) {');
  assert.ok(start > 0);
  const body = sidepanel.slice(start, sidepanel.indexOf('\n  }\n', start));
  assert.match(body, /isVideoGenerationTool\(tool\?\.rawName\)\) \{\s*rememberImageActivity\(tool\);\s*setToolActivity\(node, tool\);/);
});

test('a transcript render gives each reply the finished videos history holds for it', () => {
  const start = sidepanel.indexOf('const finishedVideos = finishedVideosByReply(visibleMessages);');
  assert.ok(start > 0);
  const body = sidepanel.slice(start, sidepanel.indexOf('\n  }\n', start));
  assert.match(body, /if \(added\?\.node\) for \(const video of finishedVideos\.get\(message\) \|\| \[\]\) setVideoGenerationActivity\(added\.node, video\);/);
});
