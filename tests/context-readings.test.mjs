import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeHermesSessions } from '../extension/lib/common.mjs';
import { createContextReadings, learnFixedContextTokens } from '../extension/lib/context-readings.mjs';
import { buildContextUsageView } from '../extension/lib/context-usage-view.mjs';

const row = (id, calls, input, extra = {}) => ({ id, model: 'atlas', api_call_count: calls, input_tokens: input, preview: 'Say hi', ...extra });
const sessions = (...rows) => normalizeHermesSessions(rows);

test('the fixed part comes from the leanest request of the same model, less its visible words', () => {
  const list = sessions(row('a', 1, 11_255), row('b', 1, 19_000), row('c', 4, 60_000), row('d', 1, 4_000, { model: 'quill' }));
  assert.equal(learnFixedContextTokens(list, { model: 'atlas' }), 11_253);
  assert.equal(learnFixedContextTokens(list, { model: 'quill' }), 3_998);
  assert.equal(learnFixedContextTokens(list, { model: 'unseen' }), 3_998);
  assert.equal(learnFixedContextTokens(sessions(row('a', 0, 0)), { model: 'atlas' }), 0);
  assert.equal(learnFixedContextTokens(sessions(row('a', 1, 255, { cache_read_tokens: 11_000 })), { model: 'atlas' }), 11_253, 'cached prompt tokens fill the window too');
});

test('a turn of one request gives the exact number, a longer one only a floor', () => {
  const readings = createContextReadings();
  const at = (list, localTokens = 100) => readings.resolve({ sessions: list, sessionId: 's', model: 'atlas', localTokens });
  assert.equal(at(sessions(row('s', 1, 11_300))).measuredTokens, 11_300);
  assert.equal(at(sessions(row('s', 2, 22_900))).measuredTokens, 11_600);
  const long = at(sessions(row('s', 5, 72_900)));
  assert.equal(long.measuredTokens, 0, 'the sum of three requests is not how full the session is');
  assert.equal(long.estimatedTokens, 16_667);
  assert.equal(at(sessions(row('s', 4, 50_000))).estimatedTokens >= 16_667, true, 'an older list never overwrites a newer reading');
  assert.equal(readings.record(sessions(row('s', 6, 90_900))[0]), true);
  assert.equal(at(sessions(row('s', 6, 90_900))).measuredTokens, 18_000);
});

test('without any reading the estimate is only the visible text', () => {
  const empty = createContextReadings().resolve({ sessions: [], sessionId: 's', localTokens: 240 });
  assert.deepEqual(empty, { measuredTokens: 0, fixedTokens: 0, estimatedTokens: 240 });
});

test('the card says plainly that it shows an estimate, and what the estimate holds', () => {
  const view = (local) => buildContextUsageView({ entry: null, channel: 'open', local: { limitTokens: 200_000, ...local } });
  const learned = view({ usedTokens: 11_400, fixedTokens: 11_253 });
  assert.equal(learned.sourceLabel, 'Estimate');
  assert.equal(learned.insights[0].text, 'This is an estimate: Hermes does not report the real number over this connection. About 11.3k of it is for its own instructions and tools.');
  assert.match(view({ usedTokens: 150, fixedTokens: 0 }).insights[0].text, /so the real number is higher\.$/);
  assert.equal(view({ usedTokens: 11_400, source: 'session', estimated: false }).insights.some((note) => note.id === 'estimate'), false);
});
