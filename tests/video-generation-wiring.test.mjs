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

test('a reply marks the copies of a card video again after each render and hydration', () => {
  assert.match(sidepanel, /markVideoCardCopies\(element\?\.closest\?\.\('\.message'\)\);\s*wrapGeneratedImagesForInspection\(element\);/);
  const start = sidepanel.indexOf('async function hydrateArtifactFileCards(');
  const body = sidepanel.slice(start, sidepanel.indexOf('\n}\n', start));
  assert.match(body, /const placed = await hydrateArtifactCards\(root, \{[\s\S]*\}\);\s*markVideoCardCopies\(root\?\.closest\?\.\('\.message'\) \|\| root\);\s*return placed;/);
  assert.match(sidepanel, /replaceHydratedMediaNode\(node, video\);\s*markVideoCardCopies\(video\.closest\?\.\('\.message'\)\);/);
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
  const { currentTurnRows } = await import('../extension/lib/video-generation.mjs');
  const start = sidepanel.indexOf('async function readCurrentTurnRows(');
  const end = sidepanel.indexOf('async function fillAwaitingVideoCardsFromDashboard(');
  const code = sidepanel.slice(start, end);
  const placed = [];
  const expired = [];
  const rows = [
    { role: 'user', content: 'older' },
    { role: 'assistant', content: 'Earlier answer.' },
    { role: 'user', content: 'make a clip' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call-1', function: { name: 'video_generate' } }] },
    { role: 'tool', tool_call_id: 'call-1', content: '{"success": true, "video": "/home/example/atlas.mp4"}' },
    { role: 'assistant', content: 'Here it is.', reasoning: 'stored' },
  ];
  const context = vm.createContext({
    settings: { sessionId: 'chat-1' },
    VIDEO_HISTORY_RETRY_MS: 0,
    currentTurnRows,
    videoGenerationCards: () => [],
    hasAwaitingVideoCards: () => true,
    fetchSessionMessagesQuietly: async () => ({ messages: rows }),
    fillVideoCardsFromTurnRows: (node, turn) => { placed.push([node.id, turn.length]); return turn; },
    expireAwaitingVideoCards: (node) => expired.push(node.id),
    storedTurnSummaries: () => new Map(),
    renderMessageReasoning: () => {},
    trimAndSaveMessages: async () => {},
  });
  vm.runInContext(`${code}\nglobalThis.run = showStoredTurnReasoning;`, context);
  await context.run({ sessionId: 'chat-1', reply: { content: 'Here it is.', reasoning: 'live' }, node: { id: 'bubble', isConnected: true } });
  assert.deepEqual(placed, [['bubble', 4]], 'only the rows of this turn');
  assert.deepEqual(expired, ['bubble']);
  await context.run({ sessionId: 'chat-2', reply: { content: 'Here it is.' }, node: { id: 'gone', isConnected: true } });
  assert.deepEqual(expired, ['bubble'], 'a reply the person left is left to its grace time');
  const call = sidepanel.slice(sidepanel.indexOf('const turnReasoning = streamView.reasoningText;'));
  assert.match(call, /if \(!dashboardTransport && \(!turnReasoning \|\| hasAwaitingVideoCards\(streamView\.node\)\)\) \{\s*void showStoredTurnReasoning\(\{[^}]*replyText: finalAnswerForStorage, earlierReply \}\);/);
  assert.match(call, /void fillAwaitingVideoCardsFromDashboard\(\{[^}]*replyText: finalAnswerForStorage, earlierReply \}\);/);
});

test('the lint rule sends the stored reply text to the turn fill', async () => {
  const { ESLint } = await import('eslint');
  const lint = async (code) => {
    const [result] = await new ESLint().lintText(code, { filePath: 'extension/lint-probe.js' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint('export function readTurn(finalAnswer) { return fillAwaitingVideoCardsFromDashboard({ replyText: finalAnswer }); }\n'), 1);
  assert.equal(await lint('export function readTurn(finalAnswerForStorage) { return fillAwaitingVideoCardsFromDashboard({ replyText: finalAnswerForStorage }); }\n'), 0);
});
