import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { parseTimedTextXml } from '../extension/lib/transcript.mjs';
import { buildBrowserContextPayload, buildBrowserContextReceipt } from '../extension/lib/browser-context-protocol.mjs';
import {
  YOUTUBE_TRANSCRIPT_OPEN_SELECTOR, YOUTUBE_TRANSCRIPT_PANEL_SELECTOR, YOUTUBE_TRANSCRIPT_SEGMENT_SELECTOR,
  YOUTUBE_TRANSCRIPT_TEXT_SELECTOR, YOUTUBE_TRANSCRIPT_TIMESTAMP_SELECTOR, readYoutubeTranscriptPanel,
  transcriptTimestampSeconds,
} from '../extension/lib/youtube-transcript-page.mjs';

const SRV3 = '<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>'
  + '<p t="1200" d="2500"><s>hello</s><s t="300"> big</s> world</p>'
  + '<p t="4000" d="10"></p>'
  + '<p t="65000" d="1500">it&#39;s &amp; done</p>'
  + '</body></timedtext>';

test('timed text in the srv3 shape YouTube serves by default parses into seconds', () => {
  assert.deepEqual(parseTimedTextXml(SRV3), [
    { start: 1.2, duration: 2.5, text: 'hello big world' },
    { start: 65, duration: 1.5, text: "it's & done" },
  ]);
});

test('timed text in the srv1 shape still parses as before', () => {
  assert.deepEqual(
    parseTimedTextXml('<transcript><text start="1.2" dur="2">hello &amp; world</text></transcript>'),
    [{ start: 1.2, duration: 2, text: 'hello & world' }],
  );
  assert.deepEqual(
    parseTimedTextXml('<transcript><text start="3" dur="1"><![CDATA[hello <b>world</b> & more]]></text></transcript>'),
    [{ start: 3, duration: 1, text: 'hello <b>world</b> & more' }],
  );
});

test('an empty caption body parses to no segments', () => {
  assert.deepEqual(parseTimedTextXml(''), []);
  assert.deepEqual(parseTimedTextXml('<timedtext format="3"><body></body></timedtext>'), []);
});

test('a failed transcript fetch reaches Hermes with its reason, and What Hermes saw says unavailable', () => {
  const failed = { ok: false, reason: 'page-dom:empty_caption_track', source: 'page-dom' };
  const pageContext = { text: 'Channel: Example', youtubeTranscript: failed };
  const payload = buildBrowserContextPayload({ activeTab: { id: 1, url: 'https://www.youtube.com/watch?v=abc' }, pageContext });
  assert.equal(payload.pageContext.youtubeTranscript, '(transcript unavailable: page-dom:empty_caption_track)');
  const receipt = buildBrowserContextReceipt({ context: { pageContext } });
  assert.equal(receipt.items.find((item) => item.label === 'YouTube transcript').value, 'unavailable');
  const sent = buildBrowserContextReceipt({ context: { pageContext: payload.pageContext } });
  assert.equal(sent.items.find((item) => item.label === 'YouTube transcript').value, 'unavailable');
});

test('a transcript with text still reaches Hermes and reads yes', () => {
  const transcript = { ok: true, source: 'page-dom', segments: [{ start: 1, duration: 2, text: 'hello world' }] };
  const pageContext = { text: 'Video', youtubeTranscript: transcript };
  const payload = buildBrowserContextPayload({ activeTab: { id: 1, url: 'https://www.youtube.com/watch?v=abc' }, pageContext });
  assert.match(payload.pageContext.youtubeTranscript, /\[0:01\] hello world/);
  const receipt = buildBrowserContextReceipt({ context: { pageContext } });
  assert.equal(receipt.items.find((item) => item.label === 'YouTube transcript').value, 'yes');
  const empty = buildBrowserContextReceipt({ context: { pageContext: { text: 'Video' } } });
  assert.equal(empty.items.find((item) => item.label === 'YouTube transcript').value, 'no');
});

function fakeNode({ text = '', children = {}, attributes = {}, onClick } = {}) {
  return {
    textContent: text,
    attributes: { ...attributes },
    clicks: 0,
    querySelector(selector) { return children[selector] || null; },
    querySelectorAll() { return []; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    click() { this.clicks += 1; onClick?.(); },
  };
}

function segmentNode(stamp, text) {
  return fakeNode({
    text: `${stamp}${text}`,
    children: {
      [YOUTUBE_TRANSCRIPT_TIMESTAMP_SELECTOR]: fakeNode({ text: stamp }),
      [YOUTUBE_TRANSCRIPT_TEXT_SELECTOR]: fakeNode({ text }),
    },
  });
}

function fakeYoutubePage({ shown = [], loadOnOpen = [], openButton = true } = {}) {
  let segments = shown;
  const close = fakeNode();
  const panel = fakeNode({
    attributes: { visibility: shown.length ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN' },
    children: { '#visibility-button button': close },
  });
  const open = fakeNode({
    onClick() {
      segments = loadOnOpen;
      panel.attributes.visibility = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
    },
  });
  const doc = {
    querySelector(selector) {
      if (selector === YOUTUBE_TRANSCRIPT_OPEN_SELECTOR) return openButton ? open : null;
      if (selector === YOUTUBE_TRANSCRIPT_PANEL_SELECTOR) return panel;
      return null;
    },
    querySelectorAll(selector) { return selector === YOUTUBE_TRANSCRIPT_SEGMENT_SELECTOR ? segments : []; },
  };
  return { doc, open, close };
}

const instant = { sleep: async () => {}, waitMs: 0 };

test('an open YouTube transcript panel is read as is, with its timestamps', async () => {
  const { doc, open } = fakeYoutubePage({ shown: [segmentNode('0:04', ' Hello  there '), segmentNode('1:02:03', 'Later')] });
  const result = await readYoutubeTranscriptPanel(doc, instant);
  assert.deepEqual(result, {
    ok: true,
    source: 'page-transcript',
    language: '',
    segments: [
      { start: 4, duration: 0, text: 'Hello there' },
      { start: 3723, duration: 0, text: 'Later' },
    ],
  });
  assert.equal(open.clicks, 0, 'an open panel is not touched');
});

test('a closed transcript panel is opened, read and closed again', async () => {
  const { doc, open, close } = fakeYoutubePage({ loadOnOpen: [segmentNode('0:10', 'From the panel')] });
  const result = await readYoutubeTranscriptPanel(doc, { sleep: async () => {}, waitMs: 1_000 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.segments, [{ start: 10, duration: 0, text: 'From the panel' }]);
  assert.equal(open.clicks, 1);
  assert.equal(close.clicks, 1, 'the panel the reader opened is closed again');
});

test('a video without a transcript says why, and a panel that never fills is closed', async () => {
  const none = fakeYoutubePage({ openButton: false });
  assert.deepEqual(await readYoutubeTranscriptPanel(none.doc, instant), { ok: false, reason: 'no_transcript_panel', source: 'page-transcript' });
  const empty = fakeYoutubePage();
  assert.deepEqual(await readYoutubeTranscriptPanel(empty.doc, instant), { ok: false, reason: 'empty_transcript_panel', source: 'page-transcript' });
  assert.equal(empty.close.clicks, 1);
});

test('timestamps read as seconds', () => {
  assert.equal(transcriptTimestampSeconds('0:00'), 0);
  assert.equal(transcriptTimestampSeconds('12:34'), 754);
  assert.equal(transcriptTimestampSeconds('1:00:00'), 3600);
  assert.equal(transcriptTimestampSeconds('soon'), 0);
});

test('the content script asks the page for the transcript before the retired timedtext endpoint', () => {
  const background = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  const order = background.slice(background.indexOf('async function getYoutubeTranscript('));
  assert.ok(order.indexOf('fetchDomTranscript(tabId, cleanVideoId)') < order.indexOf('fetchDefaultTimedTextTranscript(cleanVideoId)'));
  const content = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
  assert.match(content, /captionTracks\(videoId\)/);
  assert.match(content, /videoDetails\?\.videoId/);
});

function contentTranscriptHarness({ href, attempts, allowed = true, urlBlocked = false }) {
  const content = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
  const start = content.indexOf('  function currentYoutubeVideoId() {');
  const end = content.indexOf('  function ensurePickStyles() {');
  const context = {
    URL,
    location: { href },
    globalThis: { hermesRefreshPageScriptPolicy: async () => allowed },
    youtubeTranscriptCache: null,
    pageContextCaptureAllowedForCurrentLocation: () => true,
    pageContextCaptureUrlBlocked: () => urlBlocked,
    fetchCaptionTrack: attempts[0],
    readTranscriptPanel: attempts[1],
  };
  vm.createContext(context);
  vm.runInContext(`${content.slice(start, end)}\nthis.collect = collectYoutubeTranscript; this.allowed = youtubeTranscriptCaptureAllowed;`, context);
  return context;
}

test('a transcript read while the tab moves to another video is not kept for the first one', async () => {
  const panelText = { ok: true, source: 'page-transcript', segments: [{ start: 0, duration: 1, text: 'video B' }] };
  const h = contentTranscriptHarness({
    href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
    attempts: [
      async () => ({ ok: false, reason: 'empty_caption_track', source: 'page-dom' }),
      async () => { h.location.href = 'https://www.youtube.com/watch?v=BBBBBBBBBBB'; return panelText; },
    ],
  });
  const first = await h.collect('AAAAAAAAAAA');
  assert.equal(first.ok, false);
  assert.equal(first.reason, 'video_changed');
  assert.equal(h.youtubeTranscriptCache, null, 'nothing is cached for the first video');
  h.location.href = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
  const again = await h.collect('AAAAAAAAAAA');
  assert.notEqual(again.text, 'video B');
});

test('the page never reads a transcript once capture is refused for the page', async () => {
  let read = 0;
  const attempt = async () => { read += 1; return { ok: true, segments: [{ start: 0, duration: 1, text: 'x' }] }; };
  const refused = contentTranscriptHarness({ href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', attempts: [attempt, attempt], allowed: false });
  assert.equal(await refused.allowed(), false);
  const blocked = contentTranscriptHarness({ href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', attempts: [attempt, attempt], urlBlocked: true });
  assert.equal(await blocked.allowed(), false);
  const content = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
  const handler = content.slice(content.indexOf("message?.type === 'HERMES_GET_YOUTUBE_TRANSCRIPT_DOM'"));
  assert.ok(handler.indexOf('youtubeTranscriptCaptureAllowed()') < handler.indexOf('collectYoutubeTranscript('));
  assert.equal(read, 0);
});

test('the first transcript request waits for a page script that is still being installed', async () => {
  const background = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  const start = background.indexOf('const PAGE_SCRIPT_NOT_READY = ');
  const end = background.indexOf('async function getYoutubeTranscript(', start);
  let calls = 0;
  const context = {
    setTimeout,
    normalizeTranscriptPayload: (payload) => payload,
    browserApi: { tabs: { sendMessage: async () => {
      calls += 1;
      if (calls < 3) throw new Error('Could not establish connection. Receiving end does not exist.');
      return { ok: true, source: 'page-dom', segments: [{ start: 0, duration: 1, text: 'hello' }] };
    } } },
  };
  vm.createContext(context);
  vm.runInContext(`${background.slice(start, end)}\nthis.fetch = fetchDomTranscript;`, context);
  const result = await context.fetch(7, 'AAAAAAAAAAA', { waitMs: 1 });
  assert.equal(result.ok, true);
  assert.equal(calls, 3);
  context.browserApi.tabs.sendMessage = async () => { throw new Error('Tab was closed'); };
  const closed = await context.fetch(7, 'AAAAAAAAAAA', { waitMs: 1 });
  assert.equal(closed.ok, false);
  assert.equal(closed.reason, 'Tab was closed');
});

test('the reader finds both transcript segment shapes in YouTube markup with a real selector engine', async () => {
  const { parseHTML } = await import('linkedom');
  const { document } = parseHTML(`<!doctype html><html><body>
    <ytd-video-description-transcript-section-renderer>
      <div id="primary-button"><ytd-button-renderer><button aria-label="Show transcript">Show transcript</button></ytd-button-renderer></div>
    </ytd-video-description-transcript-section-renderer>
    <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
      <div id="header"><div id="visibility-button"><ytd-button-renderer><button aria-label="Close transcript"></button></ytd-button-renderer></div></div>
      <div id="segments-container"></div>
    </ytd-engagement-panel-section-list-renderer>
  </body></html>`);
  const container = document.querySelector('#segments-container');
  const panel = document.querySelector('ytd-engagement-panel-section-list-renderer');
  document.querySelector('ytd-video-description-transcript-section-renderer button').addEventListener('click', () => {
    panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
    container.innerHTML = `
      <ytd-transcript-segment-renderer class="style-scope ytd-transcript-segment-list-renderer">
        <div class="segment style-scope ytd-transcript-segment-renderer" role="button">
          <div class="segment-start-offset style-scope ytd-transcript-segment-renderer">
            <div class="segment-timestamp style-scope ytd-transcript-segment-renderer"> 0:04 </div>
          </div>
          <yt-formatted-string class="segment-text style-scope ytd-transcript-segment-renderer">Hello   there</yt-formatted-string>
        </div>
      </ytd-transcript-segment-renderer>
      <transcript-segment-view-model class="ytwTranscriptSegmentViewModelHost">
        <div class="ytwTranscriptSegmentViewModelTimestamp">1:02</div>
        <span class="yt-core-attributed-string ytwTranscriptSegmentViewModelSegmentText" role="text">Second shape</span>
      </transcript-segment-view-model>`;
  });
  let closed = 0;
  document.querySelector('#visibility-button button').addEventListener('click', () => { closed += 1; });
  const result = await readYoutubeTranscriptPanel(document, { sleep: async () => {}, waitMs: 1_000 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.segments, [
    { start: 4, duration: 0, text: 'Hello there' },
    { start: 62, duration: 0, text: 'Second shape' },
  ]);
  assert.equal(closed, 1, 'the panel the reader opened is closed again');
});
