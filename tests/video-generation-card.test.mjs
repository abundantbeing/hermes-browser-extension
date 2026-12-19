import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import { artifactActionPlan } from '../extension/lib/artifact-actions.mjs';
import { currentTurnRows, finishedVideosByReply, videoAspectClass, videoFileName, videoGenerationOutcome, videoReferencesInText, sameVideoSource } from '../extension/lib/video-generation.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function slice(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `sidepanel.js no longer has ${start} … ${end}`);
  return source.slice(from, to);
}

const videoCode = slice('function generationPlaceholderOverlay(', 'function renderToolActivity(');
const mediaCode = slice('function replaceHydratedMediaNode(', '// ── Returned-file cards');
const historyCode = slice('async function readCurrentTurnRows(', '// A turn refused as permission_denied');

function harness({ localUrl = 'blob:panel/local-1', remoteUrl = 'blob:panel/remote-1' } = {}) {
  const { document } = parseHTML('<html><body><article class="message assistant"><div class="message-content"></div></article><article class="message assistant" id="second"><div class="message-content"></div></article></body></html>');
  const [node, other] = document.querySelectorAll('article');
  const log = [];
  const calls = { local: [], remote: [], open: [], openTab: [], save: [], download: [], released: [], computer: [] };
  const timers = { intervals: [], cleared: [], timeouts: [] };
  let blobCount = 0;
  const context = vm.createContext({
    document,
    URL: { revokeObjectURL: (url) => calls.released.push(url) },
    artifactActionPlan,
    videoAspectClass,
    videoFileName,
    videoGenerationOutcome,
    videoReferencesInText,
    finishedVideosByReply,
    sameVideoSource,
    imageVisualSeed: (activity) => `seed-${activity.activityId || 'none'}`,
    diffusionVariantForSeed: () => ({ seed: 1, profile: 'test', scan: {} }),
    configureImageVhsLayer: () => {},
    translateUiText: (text) => text,
    t: (key, values = {}) => `${values.aspectRatio} // active`,
    createDiffusionCanvas: (canvas, { aspectRatio }) => ({
      start: () => log.push(['start', aspectRatio]),
      stop: () => log.push(['stop', aspectRatio]),
    }),
    setInterval: (fn) => { timers.intervals.push(fn); return timers.intervals.length; },
    clearInterval: (id) => { if (id) timers.cleared.push(id); },
    setTimeout: (fn, ms) => { timers.timeouts.push([fn, ms]); return timers.timeouts.length; },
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
    openArtifactCardOnComputer: async (plan) => { calls.computer.push(plan.source); },
    settings: { apiKey: '' },
    resolveDashboardMediaBaseUrl: async () => 'http://127.0.0.1:9119',
    fetchDashboardSessionToken: async () => 'session-token',
    resolveMediaFetchPlan: () => ({ transport: 'dashboard-stream' }),
    classifyMediaKind: () => 'video',
    wrapGeneratedImagesForInspection: () => {},
    browserApi: { downloads: { download: async (options) => { calls.download.push(options); return 7; } } },
    setStatus: () => {},
    scrollMessageStreamToBottom: () => {},
  });
  vm.runInContext(`${videoCode}\n${mediaCode}\nglobalThis.api = { hydrateSessionMediaInElement, markVideoCardCopies, setVideoGenerationActivity, dropRunningVideoPlaceholders, settleAwaitingVideoCards, renderImageGenPlaceholder, fillVideoCardsFromTurnRows, expireAwaitingVideoCards, expireAwaitingVideoCardsLater };`, context);
  const { api } = context;
  const cardsIn = (target) => [...target.querySelectorAll('.message-tool-activity .video-gen-card')];
  return {
    context,
    node,
    other,
    log,
    calls,
    timers,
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
    [['Open in new tab', 'Open in new tab', 'open-tab'], ['Open on computer', 'Open on computer', 'monitor'], ['Save video', 'Save video', 'download']]);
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

test('a card still waiting when the turn ends says no video came back after the grace period, and stops moving', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-w', status: 'started' });
  panel.tool({ activityId: 'call-w', status: 'completed' });
  assert.equal(card.dataset.videoState, 'awaiting');
  panel.api.expireAwaitingVideoCardsLater(panel.node);
  assert.equal(panel.timers.timeouts.length, 1);
  assert.equal(panel.timers.timeouts[0][1], 30000);
  assert.equal(card.dataset.videoState, 'awaiting', 'nothing changes before the grace period ends');
  panel.timers.timeouts[0][0]();
  assert.deepEqual(panel.cards(), [card]);
  assert.equal(card.dataset.videoState, 'unknown');
  assert.ok(card.classList.contains('video-gen-card-unknown'));
  assert.equal(card.querySelector('canvas'), null);
  assert.equal(card.querySelector('.video-gen-name').textContent, 'No video came back');
  assert.equal(card.querySelector('.video-gen-error').textContent, 'The turn ended before Hermes sent this video.');
  assert.equal(card.querySelector('svg').getAttribute('data-icon'), 'circle-info');
  assert.equal(card.getAttribute('aria-label'), 'No video came back');
  assert.ok(panel.log.some(([kind]) => kind === 'stop'));
  assert.ok(panel.timers.cleared.length > 0, 'the elapsed clock is cleared');
  panel.tool({ activityId: 'call-w', status: 'progress' });
  assert.equal(card.dataset.videoState, 'unknown', 'a late progress event does not bring the film strip back');
});

test('a turn with nothing waiting sets no grace timer', () => {
  const panel = harness();
  panel.tool({ activityId: 'call-x', status: 'started' });
  panel.api.expireAwaitingVideoCardsLater(panel.node);
  assert.equal(panel.timers.timeouts.length, 0);
});

test('a card that said no video came back still takes the video or the failure history finds later', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-y', status: 'started' });
  panel.tool({ activityId: 'call-y', status: 'completed', result: null });
  panel.api.expireAwaitingVideoCards(panel.node);
  assert.equal(card.dataset.videoState, 'unknown');
  panel.tool({ activityId: 'call-y', status: 'completed', result: '{"success": false, "error": "Quota reached"}' });
  assert.equal(card.dataset.videoState, 'failed');
  assert.equal(card.querySelector('.video-gen-error').textContent, 'Quota reached');
  const other = harness();
  const late = other.tool({ activityId: 'call-z', status: 'started' });
  other.tool({ activityId: 'call-z', status: 'completed' });
  other.api.expireAwaitingVideoCards(other.node);
  other.tool({ activityId: 'call-z', status: 'completed', result: done(LOCAL) });
  assert.equal(late.dataset.videoState, 'ready');
  assert.equal(other.node.dataset.videoCard, 'ready');
});

const storedTurn = (callId, result) => [
  { role: 'user', content: 'make a clip' },
  { role: 'assistant', content: '', tool_calls: [{ id: callId, function: { name: 'video_generate' } }] },
  { role: 'tool', tool_call_id: callId, content: result },
  { role: 'assistant', content: 'Here it is.' },
];

test('stored turn rows fill the waiting card by its call id, then nothing is left waiting', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-1', status: 'started' });
  panel.tool({ activityId: 'call-1', status: 'completed' });
  panel.api.fillVideoCardsFromTurnRows(panel.node, [{ role: 'user', content: 'older' }, ...storedTurn('call-1', done(LOCAL))]);
  panel.api.expireAwaitingVideoCards(panel.node);
  assert.deepEqual(panel.cards(), [card]);
  assert.equal(card.dataset.videoState, 'ready');
  assert.equal(card.dataset.videoSource, LOCAL);
});

test('a stored result under another call id goes to the waiting card instead of a second card', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'live-7', status: 'started' });
  panel.tool({ activityId: 'live-7', status: 'completed' });
  panel.api.fillVideoCardsFromTurnRows(panel.node, storedTurn('call-9', done(REMOTE)));
  assert.deepEqual(panel.cards(), [card]);
  assert.equal(card.dataset.videoState, 'ready');
  assert.equal(card.dataset.videoSource, REMOTE);
});

test('stored rows without the result leave the waiting card to say no video came back', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-2', status: 'started' });
  panel.tool({ activityId: 'call-2', status: 'completed' });
  panel.api.fillVideoCardsFromTurnRows(panel.node, [{ role: 'user', content: 'make a clip' }, { role: 'assistant', content: 'Working on it.' }]);
  panel.api.expireAwaitingVideoCards(panel.node);
  assert.deepEqual(panel.cards(), [card]);
  assert.equal(card.dataset.videoState, 'unknown');
});

test('a running card that a re-render detached stops its clock and film strip on the next tick', () => {
  const panel = harness();
  const card = panel.tool({ activityId: 'call-3', status: 'started' });
  const tick = panel.timers.intervals.at(-1);
  tick();
  assert.deepEqual(panel.timers.cleared, []);
  card.remove();
  tick();
  assert.equal(panel.timers.cleared.length, 1);
  assert.deepEqual(panel.log.at(-1), ['stop', 'landscape']);
});

test('two waiting cards are not guessed from the reply, and a video a card already plays is not handed to another', async () => {
  const panel = harness();
  const first = panel.tool({ activityId: 'call-4', status: 'started' });
  const second = panel.tool({ activityId: 'call-5', status: 'started' });
  panel.tool({ activityId: 'call-4', status: 'completed' });
  panel.tool({ activityId: 'call-5', status: 'completed' });
  const OTHER = '/home/example/.hermes/cache/videos/atlas-2.mp4';
  panel.api.settleAwaitingVideoCards(panel.node, `MEDIA:${LOCAL}\nMEDIA:${OTHER}`);
  assert.equal(first.dataset.videoState, 'awaiting');
  assert.equal(second.dataset.videoState, 'awaiting');
  panel.tool({ activityId: 'call-4', status: 'completed', result: done(LOCAL) });
  panel.api.settleAwaitingVideoCards(panel.node, `First: MEDIA:${LOCAL}\nSecond: MEDIA:${OTHER}`);
  await settle();
  assert.equal(first.dataset.videoSource, LOCAL);
  assert.equal(second.dataset.videoState, 'ready');
  assert.equal(second.dataset.videoSource, OTHER);
});

const OTHER_CLIP = '/home/example/videos/holiday.mp4';
const replyWithClips = () => [
  `<figure class="session-media" data-session-media="video" data-media-path="${LOCAL}"></figure>`,
  `<figure class="session-media" data-session-media="video" data-media-path="${OTHER_CLIP}"></figure>`,
  `<section class="artifact-card" data-artifact-path="${LOCAL}"></section>`,
  `<section class="artifact-card" data-artifact-path="${OTHER_CLIP}"></section>`,
  `<video class="session-media-player" data-media-path="${LOCAL}"></video>`,
].join('');
const copies = (node) => [...node.querySelectorAll('.message-content [data-video-card-copy]')]
  .map((item) => `${item.tagName.toLowerCase()} ${item.getAttribute('data-media-path') || item.getAttribute('data-artifact-path')}`);

test('a ready card hides only the reply copies of its own video, and an unrelated clip in the reply still shows', () => {
  const panel = harness();
  panel.node.querySelector('.message-content').innerHTML = replyWithClips();
  const card = panel.tool({ activityId: 'call-6', status: 'started' });
  assert.deepEqual(copies(panel.node), []);
  panel.tool({ activityId: 'call-6', status: 'completed', result: done(LOCAL) });
  assert.equal(card.dataset.videoState, 'ready');
  assert.deepEqual(copies(panel.node), [`figure ${LOCAL}`, `section ${LOCAL}`, `video ${LOCAL}`]);
  panel.node.querySelector('.message-content').innerHTML = replyWithClips();
  panel.api.markVideoCardCopies(panel.node);
  assert.deepEqual(copies(panel.node), [`figure ${LOCAL}`, `section ${LOCAL}`, `video ${LOCAL}`], 'a re-rendered reply is marked again');
  panel.other.querySelector('.message-content').innerHTML = replyWithClips();
  panel.api.markVideoCardCopies(panel.other.parentNode);
  assert.deepEqual(copies(panel.other), [], 'another reply without the card keeps every clip');
});

test('the hide rule only reaches marked copies, never every video in the reply', async () => {
  const { readFile: read } = await import('node:fs/promises');
  const css = await read(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  assert.match(css, /\.message-content \[data-video-card-copy\] \{\s*display: none;\s*\}/);
  assert.doesNotMatch(css, /\[data-video-card="ready"\] \.message-content/);
});

test('a local player card opens its file on the computer, a remote one has no such action', async () => {
  const panel = harness();
  const local = panel.tool({ activityId: 'call-7', status: 'completed', result: done(LOCAL) });
  local.querySelector('[data-video-action="open-on-computer"]').click();
  await settle();
  assert.deepEqual(panel.calls.computer, [LOCAL]);
  const remote = panel.tool({ activityId: 'call-8', status: 'completed', result: done(REMOTE) });
  assert.equal(remote.querySelector('[data-video-action="open-on-computer"]'), null);
  assert.deepEqual([...remote.querySelectorAll('.video-gen-action')].map((button) => button.dataset.videoAction), ['open-tab', 'save']);
});

test('media hydration skips the inline copy a card already plays, and still loads an unrelated clip', async () => {
  const panel = harness();
  const content = panel.node.querySelector('.message-content');
  content.innerHTML = [
    `<figure class="session-media" data-session-media="video" data-media-path="${LOCAL}"></figure>`,
    `<figure class="session-media" data-session-media="video" data-media-path="${OTHER_CLIP}"></figure>`,
  ].join('');
  panel.tool({ activityId: 'call-9', status: 'completed', result: done(LOCAL) });
  await settle();
  assert.deepEqual(panel.calls.local.map((request) => request.filePath), [LOCAL]);
  await panel.api.hydrateSessionMediaInElement(content);
  assert.deepEqual(panel.calls.local.map((request) => request.filePath), [LOCAL, OTHER_CLIP], 'the card copy is not downloaded a second time');
  assert.ok(content.querySelector(`figure[data-media-path="${LOCAL}"][data-video-card-copy]`));
  const player = content.querySelector('video.session-media-player');
  assert.equal(player.getAttribute('data-media-path'), OTHER_CLIP);
  assert.equal(player.hasAttribute('data-video-card-copy'), false);
});

test('a reply copy written with a home shortcut, as a file address or percent-encoded is still the card video', () => {
  const panel = harness();
  const content = panel.node.querySelector('.message-content');
  const written = ['~/.hermes/cache/videos/atlas.mp4', 'file:///home/example/.hermes/cache/videos/atlas.mp4', '/home/example/.hermes/cache/videos/atl%61s.mp4'];
  content.innerHTML = [...written, OTHER_CLIP]
    .map((path) => `<figure class="session-media" data-session-media="video" data-media-path="${path}"></figure>`)
    .join('');
  panel.tool({ activityId: 'call-10', status: 'completed', result: done(LOCAL) });
  assert.deepEqual(copies(panel.node), written.map((path) => `figure ${path}`));
});

function dashboardFill(panel, reads) {
  const seen = [];
  Object.assign(panel.context, {
    currentTurnRows,
    settings: { apiKey: '', sessionId: 'chat-1' },
    setTimeout: (fn, ms) => { panel.timers.timeouts.push([fn, ms]); fn(); return panel.timers.timeouts.length; },
    fetchDashboardHistoryWithResume: async (sessionId) => {
      seen.push(sessionId);
      const next = reads.shift();
      if (next instanceof Error) throw next;
      return { messages: next };
    },
  });
  vm.runInContext(`${historyCode}\nglobalThis.fillFromDashboard = fillAwaitingVideoCardsFromDashboard;`, panel.context);
  return { seen, run: (options) => panel.context.fillFromDashboard({ sessionId: 'chat-1', node: panel.node, ...options }) };
}

const seaTurn = [
  { role: 'user', content: 'make a clip of the sea' },
  { role: 'assistant', content: '', tool_calls: [{ id: 'call-sea', function: { name: 'video_generate' } }] },
  { role: 'tool', tool_call_id: 'call-sea', content: done(OTHER_CLIP) },
  { role: 'assistant', content: 'Here is the sea.' },
];

const waitingCard = (panel, activityId) => {
  const card = panel.tool({ activityId, status: 'started' });
  panel.tool({ activityId, status: 'completed' });
  return card;
};

test('a failed history read leaves the waiting card to its grace time instead of saying no video came back', async () => {
  const panel = harness();
  const card = waitingCard(panel, 'live-1');
  const history = dashboardFill(panel, [new Error('offline'), new Error('offline')]);
  await history.run({ replyText: 'Here are the hills.' });
  assert.equal(history.seen.length, 2, 'it reads once more after a short wait');
  assert.equal(card.dataset.videoState, 'awaiting');
});

test('history that has not stored the reply yet is read again, and the card fills once the turn is there', async () => {
  const panel = harness();
  const card = waitingCard(panel, 'live-2');
  const hills = [
    { role: 'user', content: 'make a clip of the hills' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call-hills', function: { name: 'video_generate' } }] },
    { role: 'tool', tool_call_id: 'call-hills', content: done(LOCAL) },
  ];
  const history = dashboardFill(panel, [[...seaTurn, hills[0]], [...seaTurn, ...hills, { role: 'assistant', content: 'Here are the hills.' }]]);
  await history.run({ replyText: 'Here are the hills.', earlierReply: 'Here is the sea.' });
  assert.equal(history.seen.length, 2);
  assert.equal(card.dataset.videoState, 'ready');
  assert.equal(card.dataset.videoSource, LOCAL);
  const lagging = harness();
  const still = waitingCard(lagging, 'live-3');
  await dashboardFill(lagging, [[...seaTurn, hills[0]], [...seaTurn, ...hills]]).run({ replyText: 'Here are the hills.' });
  assert.equal(still.dataset.videoState, 'awaiting', 'a reply history never stored is left to the grace time');
});

test('a previous turn stored video is never bound to a card of this turn', async () => {
  const panel = harness();
  const card = waitingCard(panel, 'live-4');
  await dashboardFill(panel, [seaTurn, seaTurn]).run({ replyText: 'Here are the hills.', earlierReply: 'Here is the sea.' });
  assert.equal(card.dataset.videoState, 'awaiting');
  const same = harness();
  const again = waitingCard(same, 'live-5');
  await dashboardFill(same, [seaTurn, seaTurn]).run({ replyText: 'Here is the sea.', earlierReply: 'Here is the sea.' });
  assert.equal(again.dataset.videoState, 'awaiting', 'the same reply as last time is not taken for this turn');
  assert.equal(same.cards().length, 1);
});

test('a stored turn that holds this reply and no video ends the wait at once', async () => {
  const panel = harness();
  const card = waitingCard(panel, 'live-6');
  await dashboardFill(panel, [[...seaTurn, { role: 'user', content: 'make a clip of the hills' }, { role: 'assistant', content: 'No luck this time.' }]]).run({ replyText: 'No luck this time.' });
  assert.equal(card.dataset.videoState, 'unknown');
});
