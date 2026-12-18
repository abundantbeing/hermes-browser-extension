import assert from 'node:assert/strict';
import test from 'node:test';
import { finishedVideosByReply, isFinishedVideoStatus, isVideoGenerationTool, videoAspectClass, videoGenerationOutcome } from '../extension/lib/video-generation.mjs';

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

test('history hands each finished video to the reply that follows it in the same turn', () => {
  const clip = '/home/example/.hermes/cache/videos/atlas.mp4';
  const ask = { role: 'user', content: 'make a clip' };
  const call = { role: 'assistant', content: '', tool_calls: [{ id: 'call-1', function: { name: 'video_generate', arguments: '{"aspect_ratio":"9:16"}' } }] };
  const result = { role: 'tool', tool_call_id: 'call-1', content: JSON.stringify({ success: true, video: clip, aspect_ratio: '9:16' }) };
  const reply = { role: 'assistant', content: 'Here is your clip.' };
  const nextAsk = { role: 'user', content: 'thanks' };
  const failedCall = { role: 'assistant', content: '', tool_calls: [{ id: 'call-2', function: { name: 'video_generate' } }] };
  const failed = { role: 'tool', tool_call_id: 'call-2', content: '{"success": false, "error": "No provider"}' };
  const otherReply = { role: 'assistant', content: 'That one failed.' };
  const replies = finishedVideosByReply([ask, call, result, reply, nextAsk, failedCall, failed, otherReply]);
  assert.deepEqual([...replies.keys()], [reply]);
  assert.equal(replies.get(reply).length, 1);
  assert.equal(replies.get(reply)[0].activityId, 'call-1');
  assert.equal(videoGenerationOutcome(replies.get(reply)[0]).video, clip);
});

test('a finished video with no reply after it in its turn is not moved into the next turn', () => {
  const call = { role: 'assistant', content: 'Working on it.', tool_calls: [{ id: 'call-1', function: { name: 'video_generate' } }] };
  const result = { role: 'tool', tool_call_id: 'call-1', content: '{"success": true, "video": "https://cdn.example.test/v.mp4"}' };
  const nextReply = { role: 'assistant', content: 'Hello again.' };
  assert.equal(finishedVideosByReply([call, result, { role: 'user', content: 'hi' }, nextReply]).size, 0);
  assert.equal(finishedVideosByReply(null).size, 0);
});
