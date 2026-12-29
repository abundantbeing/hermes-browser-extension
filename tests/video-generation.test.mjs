import assert from 'node:assert/strict';
import test from 'node:test';
import { currentTurnRows, fetchRemoteVideoObjectUrl, finishedVideosByReply, isFinishedVideoStatus, isVideoGenerationTool, videoAspectClass, videoFileName, videoGenerationOutcome, videoReferencesInText, videoSourceKey, sameVideoSource } from '../extension/lib/video-generation.mjs';

test('video_generate and the xAI edit and extend tools count as video generations', () => {
  assert.equal(isVideoGenerationTool('video_generate'), true);
  assert.equal(isVideoGenerationTool('mcp_video_generate'), true);
  assert.equal(isVideoGenerationTool('xai_video_edit'), true);
  assert.equal(isVideoGenerationTool('xai_video_extend'), true);
  assert.equal(isVideoGenerationTool('xai_video_upscale'), false);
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

test('history hands each finished or failed video to the reply that follows it in the same turn', () => {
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
  assert.deepEqual([...replies.keys()], [reply, otherReply]);
  assert.equal(videoGenerationOutcome(replies.get(otherReply)[0]).state, 'failed');
  assert.equal(videoGenerationOutcome(replies.get(otherReply)[0]).error, 'No provider');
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

test('the shapes Hermes Agent returns today are read as ready or failed', () => {
  const fal = { success: true, video: 'https://v3.fal.media/files/example/clip.mp4', model: 'family', prompt: 'a wing', modality: 'text', aspect_ratio: '16:9', duration: 5, provider: 'fal', endpoint: 'fal-ai/x', upscaled: false, file_size: 912, content_type: 'video/mp4' };
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: JSON.stringify(fal) }), {
    state: 'ready', video: fal.video, remote: true, host: 'v3.fal.media', aspectRatio: '16:9', duration: 5,
  });
  const refused = { success: false, video: null, error: "Provider 'fal' error: quota", error_type: 'provider_exception', model: '', prompt: 'a wing', aspect_ratio: '', provider: 'fal' };
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: refused }), { state: 'failed', error: "Provider 'fal' error: quota" });
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: '{"error": "prompt is required for video generation"}' }), { state: 'failed', error: 'prompt is required for video generation' });
});

test('a finish that arrives without its result waits for it instead of failing', () => {
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: null }), { state: 'awaiting', error: '' });
  assert.deepEqual(videoGenerationOutcome({ status: 'completed', result: '' }), { state: 'awaiting', error: '' });
  assert.deepEqual(videoGenerationOutcome({ status: 'failed', result: null }), { state: 'failed', error: '' });
});

test('a result cut short in a preview still gives its video and ratio', () => {
  const preview = '{"success": true, "video": "/home/example/.hermes/cache/generated/videos/video_01.mp4", "model": "m", "prompt": "a very long prompt that was cut off at the edge of the prev...';
  const outcome = videoGenerationOutcome({ status: 'completed', preview });
  assert.equal(outcome.state, 'ready');
  assert.equal(outcome.video, '/home/example/.hermes/cache/generated/videos/video_01.mp4');
  const cut = videoGenerationOutcome({ status: 'completed', result: '{"success": false, "video": null, "error": "Timed out after 300s", "error_type": "time' });
  assert.deepEqual(cut, { state: 'failed', error: 'Timed out after 300s' });
});

test('a reply names its videos by MEDIA tag, web address or file path', () => {
  const text = 'Done. MEDIA:/home/example/videos/atlas.mp4\nAlso at https://cdn.example.test/clips/atlas.webm?sig=1, and C:\\clips\\atlas.mov.\nNot a video: /home/example/notes.txt';
  assert.deepEqual(videoReferencesInText(text), ['/home/example/videos/atlas.mp4', 'https://cdn.example.test/clips/atlas.webm?sig=1', 'C:\\clips\\atlas.mov']);
  assert.deepEqual(videoReferencesInText('no video here'), []);
});

test('one video written different ways is one source, and different videos stay apart', () => {
  const path = '/home/example/videos/atlas clip.mp4';
  assert.ok(sameVideoSource(path, '~/videos/atlas clip.mp4'));
  assert.ok(sameVideoSource('~/videos/atlas clip.mp4', path));
  assert.ok(sameVideoSource(path, 'file:///home/example/videos/atlas%20clip.mp4'));
  assert.ok(sameVideoSource(path, '/home/example/videos/atlas%20clip.mp4'));
  assert.ok(sameVideoSource('/Users/example/videos/atlas clip.mp4', '~/videos/atlas clip.mp4'));
  assert.ok(!sameVideoSource(path, '/home/example/videos/Atlas clip.mp4'));
  assert.ok(!sameVideoSource(path, '/srv/videos/atlas clip.mp4'));
  assert.ok(sameVideoSource('C:\\Users\\Example\\Videos\\Atlas.mp4', 'c:/users/example/videos/atlas.mp4'));
  assert.ok(sameVideoSource('C:\\Users\\Example\\Videos\\Atlas.mp4', 'file:///C:/Users/Example/Videos/Atlas.mp4'));
  assert.ok(sameVideoSource('C:\\Users\\Example\\Videos\\Atlas.mp4', '~\\Videos\\ATLAS.mp4'));
  assert.ok(sameVideoSource('https://cdn.example.test/clips/atlas%20one.mp4?sig=1', 'HTTPS://CDN.Example.test/clips/atlas one.mp4?sig=1'));
  assert.ok(!sameVideoSource('https://cdn.example.test/clips/atlas one.mp4?sig=1', 'https://cdn.example.test/Clips/atlas one.mp4?sig=1'));
  assert.equal(videoSourceKey('/home/example/videos/100%.mp4'), '/home/example/videos/100%.mp4');
});

test('two people\'s home folders and an encoded slash stay different sources', () => {
  assert.ok(!sameVideoSource('/home/alice/a.mp4', '/home/bob/a.mp4'));
  assert.ok(!sameVideoSource('/Users/alice/a.mp4', '/home/alice/a.mp4'));
  assert.ok(!sameVideoSource('C:\\Users\\alice\\a.mp4', 'C:\\Users\\bob\\a.mp4'));
  assert.ok(!sameVideoSource('/home/example/a%2Fb.mp4', '/home/example/a/b.mp4'));
  assert.ok(sameVideoSource('/home/example/a%2Fb.mp4', '/home/example/a%2fb.mp4'));
});

test('a turn whose stored reply carries recovered image links is found only by the stored text', () => {
  const said = 'Here is the clip.';
  const stored = `${said}\n\n![frame](/home/example/frame.png)`;
  const rows = [
    { role: 'user', content: 'make a clip' },
    { role: 'assistant', content: stored },
  ];
  assert.equal(currentTurnRows(rows, { reply: said }), null);
  assert.deepEqual(currentTurnRows(rows, { reply: stored }), rows);
});

test('a video file name comes from its path or address', () => {
  assert.equal(videoFileName('/home/example/videos/atlas.mp4'), 'atlas.mp4');
  assert.equal(videoFileName('https://cdn.example.test/a/atlas%20clip.webm?x=1'), 'atlas clip.webm');
  assert.equal(videoFileName('https://cdn.example.test/watch'), 'video.mp4');
});

function fakeResponse({ ok = true, type = 'video/mp4', length = '', bytes = 64 } = {}) {
  return {
    ok,
    headers: { get: (name) => ({ 'content-type': type, 'content-length': length })[name.toLowerCase()] || '' },
    body: {
      getReader: () => {
        let sent = false;
        return {
          read: async () => {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: new Uint8Array(bytes) };
          },
          cancel: async () => {},
        };
      },
    },
  };
}

test('a remote video is fetched without credentials into a blob the panel may play', async () => {
  const calls = [];
  const url = await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', {
    fetchFn: async (address, init) => { calls.push([address, init]); return fakeResponse(); },
    createObjectUrl: () => 'blob:chrome-extension://id/1',
  });
  assert.equal(url, 'blob:chrome-extension://id/1');
  assert.equal(calls[0][1].credentials, 'omit');
  assert.equal(calls[0][1].referrerPolicy, 'no-referrer');
});

test('a remote video that is not https, not a video, too big or unreachable gives no blob', async () => {
  const create = () => 'blob:x';
  const never = async () => { throw new Error('should not fetch'); };
  assert.equal(await fetchRemoteVideoObjectUrl('http://cdn.example.test/clip.mp4', { fetchFn: never, createObjectUrl: create }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('/home/example/clip.mp4', { fetchFn: never, createObjectUrl: create }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: async () => fakeResponse({ type: 'text/html' }), createObjectUrl: create }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: async () => fakeResponse({ length: '999' }), createObjectUrl: create, maxBytes: 100 }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: async () => fakeResponse({ bytes: 500 }), createObjectUrl: create, maxBytes: 100 }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: async () => fakeResponse({ ok: false }), createObjectUrl: create }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: async () => { throw new Error('offline'); }, createObjectUrl: create }), '');
});

function streamedResponse(chunks, { url = 'https://cdn.example.test/clip.mp4', type = 'video/mp4' } = {}) {
  const read = [];
  let cancelled = false;
  let index = 0;
  return {
    read,
    cancelled: () => cancelled,
    response: {
      ok: true,
      url,
      headers: { get: (name) => ({ 'content-type': type })[name.toLowerCase()] || '' },
      blob: async () => { throw new Error('the body is read as a stream'); },
      body: {
        getReader: () => ({
          read: async () => {
            if (index >= chunks.length) return { done: true, value: undefined };
            read.push(index);
            return { done: false, value: new Uint8Array(chunks[index++]) };
          },
          cancel: async () => { cancelled = true; },
        }),
      },
    },
  };
}

test('a remote video streams into the blob and stops reading once it passes the size cap', async () => {
  const blobs = [];
  const small = streamedResponse([40, 40]);
  const url = await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', {
    fetchFn: async () => small.response,
    createObjectUrl: (blob) => { blobs.push(blob); return 'blob:x'; },
    maxBytes: 100,
  });
  assert.equal(url, 'blob:x');
  assert.equal(blobs[0].size, 80);
  assert.equal(blobs[0].type, 'video/mp4');
  const big = streamedResponse([60, 60, 60, 60]);
  const refused = await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', {
    fetchFn: async () => big.response,
    createObjectUrl: () => 'blob:never',
    maxBytes: 100,
  });
  assert.equal(refused, '');
  assert.deepEqual(big.read, [0, 1], 'nothing past the cap is read');
  assert.equal(big.cancelled(), true);
});

test('a remote video whose body cannot be read as a stream is refused without buffering it', async () => {
  let buffered = false;
  const url = await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', {
    fetchFn: async () => ({
      ok: true,
      headers: { get: (name) => ({ 'content-type': 'video/mp4' })[name.toLowerCase()] || '' },
      body: null,
      blob: async () => { buffered = true; return { size: 64 }; },
    }),
    createObjectUrl: () => 'blob:never',
  });
  assert.equal(url, '');
  assert.equal(buffered, false);
});

test('a remote video that redirects is checked again where it landed', async () => {
  const calls = [];
  const fetchFn = (landing) => async (address, init) => { calls.push(init.redirect); return streamedResponse([10], { url: landing }).response; };
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: fetchFn('https://media.example.test/signed/clip.mp4'), createObjectUrl: () => 'blob:ok' }), 'blob:ok');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: fetchFn('http://media.example.test/clip.mp4'), createObjectUrl: () => 'blob:no' }), '');
  assert.equal(await fetchRemoteVideoObjectUrl('https://cdn.example.test/clip.mp4', { fetchFn: fetchFn('https://bad host/clip.mp4'), createObjectUrl: () => 'blob:no' }), '');
  assert.deepEqual(calls, ['follow', 'follow', 'follow']);
});

const clipTurn = (ask, callId, reply) => [
  { role: 'user', content: ask },
  { role: 'assistant', content: '', tool_calls: [{ id: callId, function: { name: 'video_generate' } }] },
  { role: 'tool', tool_call_id: callId, content: JSON.stringify({ success: true, video: `/home/example/videos/${callId}.mp4` }) },
  { role: 'assistant', content: reply },
];

test('the current turn is found only once history holds its reply, and only that turn is returned', () => {
  const earlier = clipTurn('make a clip of the sea', 'call-old', 'Here is the sea.');
  const current = clipTurn('make a clip of the hills', 'call-new', 'Here are the hills.');
  assert.deepEqual(currentTurnRows([...earlier, ...current], { reply: '  Here are\nthe hills. ' }), current);
  assert.equal(currentTurnRows([...earlier, ...current.slice(0, 3)], { reply: 'Here are the hills.' }), null, 'history has not stored the reply yet');
  assert.equal(currentTurnRows(earlier, { reply: 'Here are the hills.' }), null, 'only the previous turn is stored');
  assert.equal(currentTurnRows(undefined, { reply: 'Here are the hills.' }), null);
  assert.equal(currentTurnRows([...earlier, ...current], { reply: '' }), null);
});

test('when two turns end with the same reply, the turn holding a waiting card call is the current one', () => {
  const earlier = clipTurn('make a clip', 'call-old', 'Here it is.');
  const current = clipTurn('make another clip', 'call-new', 'Here it is.');
  assert.deepEqual(currentTurnRows([...earlier, ...current], { reply: 'Here it is.', callIds: ['call-old'] }), earlier);
  assert.equal(currentTurnRows(earlier, { reply: 'Here it is.', earlierReply: 'Here it is.', callIds: ['call-new'] }), null, 'the last turn said the same and this turn is not stored yet');
  assert.equal(currentTurnRows([...earlier, ...current], { reply: 'Here it is.', earlierReply: 'Here it is.', callIds: ['live-1'] }), null, 'with nothing to tell the two turns apart it waits');
  assert.deepEqual(currentTurnRows([...earlier, ...current], { reply: 'Here it is.', earlierReply: 'Here it is.', callIds: ['call-new'] }), current);
  assert.deepEqual(currentTurnRows([...earlier, ...current], { reply: 'Here it is.', earlierReply: 'Something else.', callIds: ['live-1'] }), current);
});
