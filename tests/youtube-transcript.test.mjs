import test from 'node:test';
import assert from 'node:assert/strict';

import { parseTimedTextXml } from '../extension/lib/transcript.mjs';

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
});

test('an empty caption body parses to no segments', () => {
  assert.deepEqual(parseTimedTextXml(''), []);
  assert.deepEqual(parseTimedTextXml('<timedtext format="3"><body></body></timedtext>'), []);
});
