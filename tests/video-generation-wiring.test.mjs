import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');

test('video generation gets its own card before image handling sees the event', () => {
  const start = sidepanel.indexOf('function setToolActivity(');
  const body = sidepanel.slice(start, sidepanel.indexOf('\n}\n', start));
  assert.ok(body.indexOf('isVideoGenerationTool(activity.rawName)') < body.indexOf("/image_generate/i.test(activity.rawName || '')"));
  assert.match(body, /if \(!activity\) \{\s*dropRunningVideoPlaceholders\(node, \{ keepAwaiting: !settle \}\);/);
});

test('the video card never reuses the image card class, so image reveals cannot claim it', () => {
  assert.match(sidepanel, /root\.className = `video-gen-card video-gen-placeholder video-gen-placeholder-\$\{shape\}`;/);
  assert.match(sidepanel, /querySelectorAll\?\.\('\.message-tool-activity \.image-gen-placeholder'\)/);
  assert.doesNotMatch(sidepanel, /className = `image-gen-placeholder video/);
});

test('the end of a live turn finishes a waiting video card from the reply before it drops running cards', () => {
  const start = sidepanel.indexOf('  const flush = async (content = pending');
  const body = sidepanel.slice(start, sidepanel.indexOf('\n  };\n', start));
  assert.ok(body.indexOf('settleAwaitingVideoCards(node, pending);') > 0);
  assert.ok(body.indexOf('settleAwaitingVideoCards(node, pending);') < body.indexOf('setToolActivity(node, null);'));
});

test('a reply with a finished video card hides its own inline copy of the video', () => {
  assert.match(css, /\[data-video-card="ready"\] \.message-content :is\(\.session-media\[data-session-media="video"\], video\.session-media-player, [^{]*\) \{\s*display: none;/);
});

test('the film strip and the loading line hold still for reduced motion', () => {
  assert.match(css, /\.video-gen-strip::before,\s*\.video-gen-strip::after,\s*\.video-gen-card-ready\[data-playback="loading"\] \.video-gen-frame::after \{ animation: none; \}/);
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

test('after a REST turn the stored rows fill a video card that waited for its result, even when the reply has reasoning', async () => {
  const { default: vm } = await import('node:vm');
  const start = sidepanel.indexOf('async function showStoredTurnReasoning(');
  const code = sidepanel.slice(start, sidepanel.indexOf('\n}\n', start) + 2);
  const placed = [];
  const expired = [];
  const rows = [
    { role: 'user', content: 'make a clip' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call-1', function: { name: 'video_generate' } }] },
    { role: 'tool', tool_call_id: 'call-1', content: '{"success": true, "video": "/home/example/atlas.mp4"}' },
    { role: 'assistant', content: 'Here it is.', reasoning: 'stored' },
  ];
  const context = vm.createContext({
    settings: { sessionId: 'chat-1' },
    fetchSessionMessagesQuietly: async () => ({ messages: rows }),
    fillVideoCardsFromTurnRows: (node, all) => { placed.push([node.id, all.length]); return all; },
    expireAwaitingVideoCards: (node) => expired.push(node.id),
    storedTurnSummaries: () => new Map(),
    renderMessageReasoning: () => {},
    trimAndSaveMessages: async () => {},
  });
  vm.runInContext(`${code}\nglobalThis.run = showStoredTurnReasoning;`, context);
  await context.run({ sessionId: 'chat-1', reply: { content: 'Here it is.', reasoning: 'live' }, node: { id: 'bubble', isConnected: true } });
  assert.deepEqual(placed, [['bubble', 4]]);
  assert.deepEqual(expired, ['bubble']);
  await context.run({ sessionId: 'chat-2', reply: { content: 'Here it is.' }, node: { id: 'gone', isConnected: true } });
  assert.deepEqual(expired, ['bubble', 'gone'], 'a reply the person left still stops waiting');
  const call = sidepanel.slice(sidepanel.indexOf('const turnReasoning = streamView.reasoningText;'));
  assert.match(call, /if \(!dashboardTransport && \(!turnReasoning \|\| hasAwaitingVideoCards\(streamView\.node\)\)\) \{\s*void showStoredTurnReasoning/);
});

test('a reply with a finished video card also hides its own file card for a video path', () => {
  assert.match(css, /\[data-video-card="ready"\] \.message-content :is\([^{]*\.artifact-card:is\(\[data-artifact-path\$="\.mp4" i\]/);
});

test('after a dashboard turn the history fills a waiting video card, and nothing is left waiting either way', async () => {
  const { default: vm } = await import('node:vm');
  const start = sidepanel.indexOf('async function fillAwaitingVideoCardsFromDashboard(');
  assert.ok(start > 0);
  const code = sidepanel.slice(start, sidepanel.indexOf('\n}\n', start) + 2);
  const filled = [];
  const expired = [];
  const asked = [];
  let fail = false;
  const context = vm.createContext({
    settings: { sessionId: 'chat-1' },
    fetchDashboardHistoryWithResume: async (id) => {
      asked.push(id);
      if (fail) throw new Error('offline');
      return { messages: [{ role: 'user', content: 'make a clip' }] };
    },
    fillVideoCardsFromTurnRows: (node, rows) => filled.push([node.id, rows.length]),
    expireAwaitingVideoCards: (node) => expired.push(node.id),
  });
  vm.runInContext(`${code}\nglobalThis.run = fillAwaitingVideoCardsFromDashboard;`, context);
  await context.run({ sessionId: 'chat-1', node: { id: 'bubble', isConnected: true } });
  assert.deepEqual(asked, ['chat-1']);
  assert.deepEqual(filled, [['bubble', 1]]);
  assert.deepEqual(expired, ['bubble']);
  fail = true;
  await context.run({ sessionId: 'chat-1', node: { id: 'offline', isConnected: true } });
  assert.deepEqual(filled, [['bubble', 1]]);
  assert.deepEqual(expired, ['bubble', 'offline']);
  const call = sidepanel.slice(sidepanel.indexOf('const turnReasoning = streamView.reasoningText;'));
  assert.match(call, /\} else if \(dashboardTransport && hasAwaitingVideoCards\(streamView\.node\)\) \{\s*void fillAwaitingVideoCardsFromDashboard\(\{ sessionId: runSessionId, node: streamView\.node \}\);/);
});

test('the end of a live turn gives a still waiting video card a grace period, on either transport', () => {
  const start = sidepanel.indexOf('  const flush = async (content = pending');
  const body = sidepanel.slice(start, sidepanel.indexOf('\n  };\n', start));
  assert.ok(body.indexOf('expireAwaitingVideoCardsLater(node);') > body.indexOf('setToolActivity(node, null);'));
});
