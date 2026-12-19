import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import { artifactActionPlan } from '../extension/lib/artifact-actions.mjs';
import { videoAspectClass, videoFileName, videoGenerationOutcome, videoReferencesInText } from '../extension/lib/video-generation.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function slice(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `sidepanel.js no longer has ${start} … ${end}`);
  return source.slice(from, to);
}

const videoCode = slice('function generationPlaceholderOverlay(', 'function renderToolActivity(');

function harness({ localUrl = 'blob:panel/local-1', remoteUrl = 'blob:panel/remote-1' } = {}) {
  const { document } = parseHTML('<html><body><article class="message assistant"><div class="message-content"></div></article><article class="message assistant" id="second"><div class="message-content"></div></article></body></html>');
  const [node, other] = document.querySelectorAll('article');
  const log = [];
  const calls = { local: [], remote: [], open: [], openTab: [], save: [], download: [], released: [] };
  let blobCount = 0;
  const context = vm.createContext({
    document,
    URL: { revokeObjectURL: (url) => calls.released.push(url) },
    artifactActionPlan,
    videoAspectClass,
    videoFileName,
    videoGenerationOutcome,
    videoReferencesInText,
    imageVisualSeed: (activity) => `seed-${activity.activityId || 'none'}`,
    diffusionVariantForSeed: () => ({ seed: 1, profile: 'test', scan: {} }),
    configureImageVhsLayer: () => {},
    translateUiText: (text) => text,
    t: (key, values = {}) => `${values.aspectRatio} // active`,
    createDiffusionCanvas: (canvas, { aspectRatio }) => ({
      start: () => log.push(['start', aspectRatio]),
      stop: () => log.push(['stop', aspectRatio]),
    }),
    setInterval: () => 1,
    clearInterval: () => {},
    artifactDashboardContext: { baseUrl: 'http://127.0.0.1:9119', token: 'session-token' },
    resolveArtifactDashboardContext: async () => ({ baseUrl: 'http://127.0.0.1:9119', token: 'session-token' }),
    fetchDashboardFileStreamObjectUrl: async (request) => {
      calls.local.push(request);
      blobCount += 1;
      return localUrl ? `${localUrl}-${blobCount}` : '';
    },
    fetchRemoteVideoObjectUrl: async (url) => {
      calls.remote.push(url);
      return remoteUrl;
    },
    attachDashboardStreamBlob: () => {},
    releaseDashboardStreamBlob: (url) => calls.released.push(url),
    openArtifactCardInBrowser: async (plan) => { calls.open.push(plan.source); },
    saveArtifactCardFile: async (plan) => { calls.save.push(plan.source); },
    openArtifactUrlInTab: async (url) => { calls.openTab.push(url); },
    browserApi: { downloads: { download: async (options) => { calls.download.push(options); return 7; } } },
    setStatus: () => {},
    scrollMessageStreamToBottom: () => {},
  });
  vm.runInContext(`${videoCode}\nglobalThis.api = { setVideoGenerationActivity, dropRunningVideoPlaceholders, settleAwaitingVideoCards, renderImageGenPlaceholder };`, context);
  const { api } = context;
  const cardsIn = (target) => [...target.querySelectorAll('.message-tool-activity .video-gen-card')];
  return {
    node,
    other,
    log,
    calls,
    api,
    tool: (activity, target = node) => api.setVideoGenerationActivity(target, { rawName: 'video_generate', ...activity }),
    placeholders: () => [...node.querySelectorAll('.video-gen-placeholder')],
    cards: (target = node) => cardsIn(target),
    slot: () => node.querySelector('.message-tool-activity'),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const REMOTE = 'https://cdn.example.test/clips/atlas.mp4';
const LOCAL = '/home/example/.hermes/cache/videos/atlas.mp4';
const done = (video, extra = {}) => JSON.stringify({ success: true, video, ...extra });

test('the running card turns into the player in the same element, with its actions', async () => {
  const panel = harness();
  const running = panel.tool({ activityId: 'call-a', status: 'started', aspectRatio: '16:9' });
  assert.ok(running.classList.contains('video-gen-placeholder'));
  const finished = panel.tool({ activityId: 'call-a', status: 'completed', result: done(LOCAL, { aspect_ratio: '16:9', duration: 6 }) });
  assert.equal(finished, running);
  assert.equal(panel.cards().length, 1);
  assert.equal(panel.cards()[0], running);
  assert.equal(running.dataset.videoState, 'ready');
  assert.ok(running.classList.contains('video-gen-card-ready'));
  assert.equal(running.classList.contains('video-gen-placeholder'), false);
  assert.equal(panel.node.querySelector('.artifact-card'), null);
  assert.equal(running.querySelector('canvas'), null);
  await settle();
  const player = running.querySelector('video.video-gen-player');
  assert.ok(player);
  assert.equal(player.controls, true);
  assert.equal(player.src, 'blob:panel/local-1-1');
  assert.equal(running.dataset.playback, 'ready');
  assert.equal(panel.calls.local[0].filePath, LOCAL);
  assert.equal(panel.calls.local[0].token, 'session-token');
  assert.equal(running.querySelector('.video-gen-name').textContent, 'atlas.mp4');
  assert.equal(running.querySelector('.video-gen-source').textContent, 'On this computer · 16:9 · 6s');
  const buttons = [...running.querySelectorAll('.video-gen-action')];
  assert.deepEqual(buttons.map((button) => [button.getAttribute('aria-label'), button.title, button.querySelector('svg').getAttribute('data-icon')]),
    [['Open in new tab', 'Open in new tab', 'open-tab'], ['Save video', 'Save video', 'download']]);
  assert.equal(panel.node.dataset.videoCard, 'ready');
});

test('local actions open and save the file through the dashboard', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-b', status: 'completed', result: done(LOCAL) });
  card.querySelector('[data-video-action="open-tab"]').click();
  card.querySelector('[data-video-action="save"]').click();
  await settle();
  assert.deepEqual(panel.calls.open, [LOCAL]);
  assert.deepEqual(panel.calls.save, [LOCAL]);
  assert.deepEqual(panel.calls.openTab, []);
});

test('a remote video plays from a blob the panel fetched, and its actions use the address', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-c', status: 'started' });
  panel.tool({ activityId: 'call-c', status: 'completed', result: done(REMOTE) });
  await settle();
  assert.deepEqual(panel.calls.remote, [REMOTE]);
  assert.deepEqual(panel.calls.local, []);
  assert.equal(card.querySelector('video').src, 'blob:panel/remote-1');
  assert.equal(card.querySelector('.video-gen-source').textContent, 'cdn.example.test');
  card.querySelector('[data-video-action="open-tab"]').click();
  card.querySelector('[data-video-action="save"]').click();
  await settle();
  assert.deepEqual(panel.calls.openTab, [REMOTE]);
  assert.equal(panel.calls.download[0].url, 'blob:panel/remote-1');
  assert.equal(panel.calls.download[0].filename, 'atlas.mp4');
  assert.equal(panel.calls.download[0].saveAs, true);
});

test('a remote video the panel cannot fetch shows a play in new tab frame in the same card', async () => {
  const panel = harness({ remoteUrl: '' });
  const card = panel.tool({ activityId: 'call-d', status: 'started' });
  panel.tool({ activityId: 'call-d', status: 'completed', result: done(REMOTE) });
  await settle();
  assert.equal(panel.cards()[0], card);
  assert.equal(card.dataset.playback, 'external');
  assert.equal(card.querySelector('video'), null);
  const play = card.querySelector('.video-gen-play');
  assert.equal(play.getAttribute('aria-label'), 'Open in new tab');
  assert.equal(play.title, 'Open in new tab');
  assert.match(card.querySelector('.video-gen-note').textContent, /cannot play here/);
  play.click();
  await settle();
  assert.deepEqual(panel.calls.openTab, [REMOTE]);
  assert.ok(card.querySelector('[data-video-action="save"]'));
});

test('a local file the dashboard cannot read falls back to the open action instead of a broken player', async () => {
  const panel = harness({ localUrl: '' });
  const card = panel.tool({ activityId: 'call-e', status: 'completed', result: done(LOCAL) });
  await settle();
  assert.equal(card.dataset.playback, 'external');
  assert.ok(card.querySelector('.video-gen-play'));
});

test('a failed run shows its failure in the same card, and a late update does not bring the spinner back', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-f', status: 'started' });
  panel.tool({ activityId: 'call-f', status: 'completed', result: '{"success": false, "error": "No video backend is configured."}' });
  assert.equal(panel.cards()[0], card);
  assert.equal(card.dataset.videoState, 'failed');
  assert.ok(card.classList.contains('video-gen-card-failed'));
  assert.equal(card.querySelector('.video-gen-name').textContent, 'Video generation failed');
  assert.equal(card.querySelector('.video-gen-error').textContent, 'No video backend is configured.');
  assert.equal(card.querySelector('svg').getAttribute('data-icon'), 'warning-diamond');
  panel.tool({ activityId: 'call-f', status: 'progress' });
  assert.equal(card.dataset.videoState, 'failed');
  assert.equal(panel.placeholders().length, 0);
  assert.equal(panel.node.dataset.videoCard, undefined);
});

test('a failure with no message says so in plain words', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-g', status: 'failed' });
  assert.equal(card.querySelector('.video-gen-error').textContent, 'Hermes could not make this video.');
});

test('a start that arrives after the finish leaves the finished player alone', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-h', status: 'completed', result: done(REMOTE) });
  panel.tool({ activityId: 'call-h', status: 'started' });
  panel.tool({ activityId: 'call-h', status: 'completed', result: done(REMOTE) });
  await settle();
  assert.deepEqual(panel.cards(), [card]);
  assert.equal(card.dataset.videoState, 'ready');
  assert.equal(panel.calls.remote.length, 1);
});

test('two videos in one reply keep two cards', () => {
  const panel = harness();
  const first = panel.tool({ activityId: 'call-i', status: 'started', aspectRatio: '16:9' });
  const second = panel.tool({ activityId: 'call-j', status: 'started', aspectRatio: '9:16' });
  panel.tool({ activityId: 'call-j', status: 'completed', result: done(REMOTE) });
  assert.notEqual(first, second);
  assert.equal(first.dataset.videoState, 'running');
  assert.equal(second.dataset.videoState, 'ready');
  assert.ok(second.classList.contains('video-gen-card-portrait'));
  assert.deepEqual(panel.cards(), [first, second]);
});

test('a running update that brings a portrait ratio reshapes the same card and its label', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-k', status: 'started' });
  assert.ok(card.classList.contains('video-gen-placeholder-landscape'));
  panel.tool({ activityId: 'call-k', status: 'progress', aspectRatio: '9:16' });
  assert.deepEqual(panel.placeholders(), [card]);
  assert.ok(card.classList.contains('video-gen-placeholder-portrait'));
  assert.equal(card.dataset.activityKey, 'call-k');
  assert.equal(card.dataset.toolStatus, 'progress');
  assert.equal(card.querySelector('.video-gen-meta').textContent, '9:16 // active');
  assert.deepEqual(panel.log, [['start', 'landscape'], ['stop', 'landscape'], ['start', 'portrait']]);
  panel.tool({ activityId: 'call-k', status: 'progress' });
  assert.ok(card.classList.contains('video-gen-placeholder-portrait'), 'an update without a ratio keeps the shape');
});

test('a ratio of the same shape only relabels the card, without restarting it', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-l', status: 'started' });
  panel.tool({ activityId: 'call-l', status: 'progress', aspectRatio: '21:9' });
  assert.equal(panel.placeholders()[0].querySelector('.video-gen-meta').textContent, '21:9 // active');
  assert.deepEqual(panel.log, [['start', 'landscape']]);
});

test('the running video card carries the shared chrome, its own phases and an elapsed clock', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-m', status: 'started', aspectRatio: '1:1' });
  assert.ok(card.classList.contains('video-gen-placeholder-square'));
  assert.equal(card.querySelector('.image-gen-chrome strong').textContent, 'Hermes video synthesis');
  assert.equal(card.querySelector('.image-gen-chrome .video-gen-meta').textContent, '1:1 // active');
  assert.deepEqual([...card.querySelectorAll('.image-gen-phase-track span')].map((item) => item.textContent), ['STORYBOARD', 'MOTION', 'FRAMES', 'ENCODING']);
  assert.equal(card.querySelectorAll('.image-gen-pulse i').length, 3);
  assert.equal(card.querySelector('.video-gen-elapsed').textContent, '0:00');
});

test('the image card keeps its own chrome and phases from the shared builder', () => {
  const panel = harness();
  const card = panel.api.renderImageGenPlaceholder({ activityId: 'call-n', aspectRatio: 'portrait' });
  assert.ok(card.classList.contains('image-gen-placeholder-portrait'));
  assert.equal(card.querySelector('.image-gen-chrome strong').textContent, 'Hermes image synthesis');
  assert.equal(card.querySelector('.image-gen-chrome span').textContent, 'portrait // active');
  assert.deepEqual([...card.querySelectorAll('.image-gen-phase-track span')].map((item) => item.textContent), ['LATENT FIELD', 'DENOISING', 'RESOLVING', 'FINALIZING']);
  assert.equal(card.querySelector('.video-gen-meta'), null);
});

test('a rebind or a history paint moves the same card to the new bubble and finishes it there', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-o', status: 'started', aspectRatio: '9:16' });
  panel.api.dropRunningVideoPlaceholders(panel.node);
  assert.equal(panel.cards().length, 0);
  panel.tool({ activityId: 'call-o', status: 'progress', aspectRatio: '9:16' }, panel.other);
  assert.deepEqual(panel.cards(panel.other), [card]);
  assert.equal(card.dataset.videoState, 'running');
  panel.tool({ activityId: 'call-o', status: 'completed', result: done(LOCAL, { aspect_ratio: '9:16' }) }, panel.other);
  await settle();
  assert.deepEqual(panel.cards(panel.other), [card]);
  assert.equal(card.dataset.videoState, 'ready');
  assert.ok(card.classList.contains('video-gen-card-portrait'));
  assert.ok(card.querySelector('video'));
});

test('a finish without its result keeps the card working until the reply or history names the video', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-p', status: 'started' });
  panel.tool({ activityId: 'call-p', status: 'completed', result: null });
  assert.equal(card.dataset.videoState, 'awaiting');
  panel.api.dropRunningVideoPlaceholders(panel.node);
  assert.deepEqual(panel.cards(), [card], 'the end of the live turn keeps a card that waits for its result');
  panel.api.settleAwaitingVideoCards(panel.node, `Here it is.\nMEDIA:${LOCAL}`);
  await settle();
  assert.deepEqual(panel.cards(), [card]);
  assert.equal(card.dataset.videoState, 'ready');
  assert.equal(card.dataset.videoSource, LOCAL);
});

test('a history paint finishes a card that waited for its result', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-q', status: 'started' });
  panel.tool({ activityId: 'call-q', status: 'completed' });
  panel.tool({ activityId: 'call-q', status: 'completed', result: done(REMOTE) }, panel.other);
  assert.deepEqual(panel.cards(panel.other), [card]);
  assert.deepEqual(panel.cards(), []);
  assert.equal(card.dataset.videoState, 'ready');
});

test('a turn that ends in an error drops a card still waiting for its result', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-r', status: 'started' });
  panel.tool({ activityId: 'call-r', status: 'completed' });
  panel.api.dropRunningVideoPlaceholders(panel.node, { keepAwaiting: false });
  assert.deepEqual(panel.cards(), []);
});

test('a finished video from history with no start in this bubble renders as the player card', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-s', status: 'completed', result: done(LOCAL) });
  await settle();
  assert.equal(card.dataset.videoState, 'ready');
  assert.ok(card.querySelector('video.video-gen-player'));
  assert.equal(panel.placeholders().length, 0);
  panel.tool({ activityId: 'call-s', status: 'completed', result: done(LOCAL) });
  assert.equal(panel.cards().length, 1, 'replaying the same finish does not add a second card');
});

test('a malformed link fails the card in place instead of leaving it stuck', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-t', status: 'started' });
  assert.doesNotThrow(() => panel.tool({ activityId: 'call-t', status: 'completed', result: done('https://bad host/v.mp4') }));
  assert.equal(panel.placeholders().length, 0);
  assert.equal(card.dataset.videoState, 'failed');
  assert.deepEqual(panel.log.filter(([kind]) => kind === 'stop').length, 1);
});

test('a failure that history explains later shows the reason in the same card', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-u', status: 'started' });
  panel.tool({ activityId: 'call-u', status: 'failed' });
  assert.equal(card.querySelector('.video-gen-error').textContent, 'Hermes could not make this video.');
  panel.tool({ activityId: 'call-u', status: 'completed', result: '{"success": false, "error": "Timed out after 300s"}' }, panel.other);
  assert.deepEqual(panel.cards(panel.other), [card]);
  assert.equal(card.querySelector('.video-gen-error').textContent, 'Timed out after 300s');
});

test('a card that gets a different video lets go of the blob it played before', async () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-v', status: 'completed', result: done(LOCAL) });
  await settle();
  assert.equal(card.querySelector('video').src, 'blob:panel/local-1-1');
  panel.tool({ activityId: 'call-v', status: 'completed', result: done('/home/example/.hermes/cache/videos/atlas-2.mp4') });
  await settle();
  assert.deepEqual(panel.calls.released, ['blob:panel/local-1-1']);
  assert.equal(card.querySelector('video').src, 'blob:panel/local-1-2');
});
