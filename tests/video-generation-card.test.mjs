import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import { artifactFileChipMarkup } from '../extension/lib/artifact-card.mjs';
import { artifactActionPlan } from '../extension/lib/artifact-actions.mjs';
import { videoAspectClass, videoGenerationOutcome } from '../extension/lib/video-generation.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function slice(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `sidepanel.js no longer has ${start} … ${end}`);
  return source.slice(from, to);
}

const videoCode = slice('function generationPlaceholderOverlay(', 'function renderToolActivity(');

function harness() {
  const { document } = parseHTML('<html><body><article class="message assistant"><div class="message-content"></div></article></body></html>');
  const node = document.querySelector('article');
  const log = [];
  const context = vm.createContext({
    document,
    artifactFileChipMarkup,
    artifactActionPlan,
    videoAspectClass,
    videoGenerationOutcome,
    imageVisualSeed: (activity) => `seed-${activity.activityId || 'none'}`,
    diffusionVariantForSeed: () => ({ seed: 1, profile: 'test', scan: {} }),
    configureImageVhsLayer: () => {},
    translateUiText: (text) => text,
    t: (key, values = {}) => `${values.aspectRatio} // active`,
    createDiffusionCanvas: (canvas, { aspectRatio }) => ({
      start: () => log.push(['start', aspectRatio]),
      stop: () => log.push(['stop', aspectRatio]),
    }),
    hydrateArtifactFileCards: async (root) => { log.push(['hydrate', root?.className || '']); },
    openArtifactUrlInTab: async () => {},
    setStatus: () => {},
    scrollMessageStreamToBottom: () => {},
  });
  vm.runInContext(`${videoCode}\nglobalThis.api = { setVideoGenerationActivity, dropRunningVideoPlaceholders, renderImageGenPlaceholder };`, context);
  const { api } = context;
  const slot = () => node.querySelector('.message-tool-activity');
  return {
    node,
    log,
    api,
    tool: (activity) => api.setVideoGenerationActivity(node, { rawName: 'video_generate', ...activity }),
    placeholders: () => [...node.querySelectorAll('.video-gen-placeholder')],
    cards: () => [...(slot()?.children || [])].filter((item) => item.classList.contains('artifact-card')),
    slot,
  };
}

const REMOTE = 'https://cdn.example.test/clips/atlas.mp4';
const LOCAL = '/home/example/.hermes/cache/videos/atlas.mp4';
const done = (video, extra = {}) => JSON.stringify({ success: true, video, ...extra });

test('a finished video with no start event in this bubble still gets its card', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-a', status: 'completed', result: done(REMOTE) });
  assert.equal(panel.placeholders().length, 0);
  assert.equal(panel.cards().length, 1);
  assert.equal(panel.cards()[0].querySelector('.artifact-card-source').textContent, 'cdn.example.test');
  panel.tool({ activityId: 'call-a', status: 'completed', result: done(REMOTE) });
  assert.equal(panel.cards().length, 1, 'replaying the same finish does not add a second card');
});

test('a finished local video with no start event becomes a file card that hydrates in the bubble', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-b', status: 'completed', result: done(LOCAL) });
  assert.equal(panel.cards().length, 1);
  assert.equal(panel.cards()[0].getAttribute('data-artifact-path'), LOCAL);
  assert.ok(panel.log.some(([kind]) => kind === 'hydrate'));
  panel.tool({ activityId: 'call-b', status: 'completed', result: done(LOCAL) });
  assert.equal(panel.cards().length, 1);
});

test('a running generation turns into its card, and a failure leaves nothing', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-c', status: 'started', aspectRatio: '16:9' });
  assert.equal(panel.placeholders().length, 1);
  panel.tool({ activityId: 'call-c', status: 'completed', result: done(REMOTE) });
  assert.equal(panel.placeholders().length, 0);
  assert.equal(panel.cards().length, 1);
  panel.tool({ activityId: 'call-d', status: 'started' });
  panel.tool({ activityId: 'call-d', status: 'completed', result: '{"success": false, "error": "No provider"}' });
  assert.equal(panel.placeholders().length, 0);
  assert.equal(panel.cards().length, 1);
});

test('a malformed link removes the running card instead of leaving it stuck', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-e', status: 'started' });
  assert.doesNotThrow(() => panel.tool({ activityId: 'call-e', status: 'completed', result: done('https://bad host/v.mp4') }));
  assert.equal(panel.placeholders().length, 0);
  assert.equal(panel.slot(), null);
  assert.deepEqual(panel.log.filter(([kind]) => kind === 'stop').length, 1);
});

test('a running update that brings a portrait ratio reshapes the card and its label', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-f', status: 'started' });
  assert.ok(panel.placeholders()[0].classList.contains('video-gen-placeholder-landscape'));
  panel.tool({ activityId: 'call-f', status: 'progress', aspectRatio: '9:16' });
  const [card] = panel.placeholders();
  assert.equal(panel.placeholders().length, 1);
  assert.ok(card.classList.contains('video-gen-placeholder-portrait'));
  assert.equal(card.dataset.activityKey, 'call-f');
  assert.equal(card.dataset.toolStatus, 'progress');
  assert.equal(card.querySelector('.video-gen-meta').textContent, '9:16 // active');
  assert.deepEqual(panel.log.filter(([kind]) => kind !== 'hydrate'), [['start', 'landscape'], ['stop', 'landscape'], ['start', 'portrait']]);
  panel.tool({ activityId: 'call-f', status: 'progress' });
  assert.ok(panel.placeholders()[0].classList.contains('video-gen-placeholder-portrait'), 'an update without a ratio keeps the shape');
});

test('the running video card carries the shared chrome and its own phases', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-h', status: 'started', aspectRatio: '1:1' });
  const [card] = panel.placeholders();
  assert.ok(card.classList.contains('video-gen-placeholder-square'));
  assert.equal(card.querySelector('.image-gen-chrome strong').textContent, 'Hermes video synthesis');
  assert.equal(card.querySelector('.image-gen-chrome .video-gen-meta').textContent, '1:1 // active');
  assert.deepEqual([...card.querySelectorAll('.image-gen-phase-track span')].map((item) => item.textContent), ['STORYBOARD', 'MOTION', 'FRAMES', 'ENCODING']);
  assert.equal(card.querySelectorAll('.image-gen-pulse i').length, 3);
});

test('the image card keeps its own chrome and phases from the shared builder', () => {
  const panel = harness();
  const card = panel.api.renderImageGenPlaceholder({ activityId: 'call-i', aspectRatio: 'portrait' });
  assert.ok(card.classList.contains('image-gen-placeholder-portrait'));
  assert.equal(card.querySelector('.image-gen-chrome strong').textContent, 'Hermes image synthesis');
  assert.equal(card.querySelector('.image-gen-chrome span').textContent, 'portrait // active');
  assert.deepEqual([...card.querySelectorAll('.image-gen-phase-track span')].map((item) => item.textContent), ['LATENT FIELD', 'DENOISING', 'RESOLVING', 'FINALIZING']);
  assert.equal(card.querySelector('.video-gen-meta'), null);
});

test('a ratio of the same shape only relabels the card, without restarting it', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-g', status: 'started' });
  panel.tool({ activityId: 'call-g', status: 'progress', aspectRatio: '21:9' });
  assert.equal(panel.placeholders()[0].querySelector('.video-gen-meta').textContent, '21:9 // active');
  assert.deepEqual(panel.log, [['start', 'landscape']]);
});
