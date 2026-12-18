import assert from 'node:assert/strict';
import test from 'node:test';
import { isFinishedVideoStatus, isVideoGenerationTool, videoAspectClass, videoGenerationOutcome } from '../extension/lib/video-generation.mjs';

test('only video_generate counts as a video generation', () => {
  assert.equal(isVideoGenerationTool('video_generate'), true);
  assert.equal(isVideoGenerationTool('mcp_video_generate'), true);
  assert.equal(isVideoGenerationTool('image_generate'), false);
  assert.equal(isVideoGenerationTool(''), false);
});

test('aspect ratios pick the card shape', () => {
  assert.equal(videoAspectClass('16:9'), 'landscape');
  assert.equal(videoAspectClass('9:16'), 'portrait');
  assert.equal(videoAspectClass('1:1'), 'square');
  assert.equal(videoAspectClass('4x5'), 'portrait');
  assert.equal(videoAspectClass(''), 'landscape');
  assert.equal(videoAspectClass('wide'), 'landscape');
});

test('a finished generation hands back the video Hermes saved', () => {
  const result = JSON.stringify({ success: true, video: '/home/me/.hermes/cache/videos/clip.mp4', aspect_ratio: '9:16', duration: 6, provider: 'x' });
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result }), {
    state: 'ready', video: '/home/me/.hermes/cache/videos/clip.mp4', remote: false, host: '', aspectRatio: '9:16', duration: 6,
  });
  const remote = videoGenerationOutcome({ status: 'completed', result: { success: true, video: 'https://cdn.example/v.mp4' } });
  assert.equal(remote.remote, true);
  assert.equal(remote.host, 'cdn.example');
});

test('a link that is not a real web address is not a remote video', () => {
  for (const video of ['https://', 'https://bad host/v.mp4', 'http://[oops/v.mp4']) {
    assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: { success: true, video } }), { state: 'failed', error: '' }, video);
    assert.deepEqual(videoGenerationOutcome({ status: 'progress', result: { success: true, video } }), { state: 'running', error: '' }, video);
  }
});

test('a refusal or a broken result is a failure, and a running call stays running', () => {
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: '{"success": false, "video": null, "error": "No provider"}' }), { state: 'failed', error: 'No provider' });
  assert.deepEqual(videoGenerationOutcome({ status: 'error' }), { state: 'failed', error: '' });
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: 'not json' }), { state: 'failed', error: '' });
  assert.deepEqual(videoGenerationOutcome({ status: 'progress' }), { state: 'running', error: '' });
  assert.equal(isFinishedVideoStatus('done'), true);
  assert.equal(isFinishedVideoStatus('progress'), false);
});

test('a result with a video but no success flag is still a finished video', () => {
  const outcome = videoGenerationOutcome({ status: 'completed', result: { video: '/home/example/.hermes/cache/videos/clip.mp4' } });
  assert.equal(outcome.state, 'ready');
  assert.equal(outcome.video, '/home/example/.hermes/cache/videos/clip.mp4');
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: { success: false, video: '/home/example/clip.mp4' } }), { state: 'failed', error: '' });
});
