import { estimateTokens } from './common.mjs';

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function promptTokens(session = {}) {
  return count(session.inputTokens) + count(session.cacheReadTokens) + count(session.cacheWriteTokens);
}

function sameModel(session, model) {
  const wanted = String(model || '').trim().toLowerCase();
  return Boolean(wanted) && String(session.model || '').trim().toLowerCase() === wanted;
}

export function learnFixedContextTokens(sessions = [], { model = '' } = {}) {
  const readings = sessions
    .filter((session) => count(session?.apiCallCount) && promptTokens(session))
    .map((session) => ({
      sameModel: sameModel(session, model),
      tokens: Math.max(0, Math.round(promptTokens(session) / count(session.apiCallCount)) - estimateTokens(session.preview)),
    }));
  const matching = readings.filter((reading) => reading.sameModel);
  const pool = matching.length ? matching : readings;
  return pool.length ? Math.min(...pool.map((reading) => reading.tokens)) : 0;
}

export function createContextReadings() {
  let rows = null;
  const known = new Map();
  let fixed = { rows: null, model: '', tokens: 0 };

  function record(session = {}) {
    const calls = count(session.apiCallCount);
    const prompt = promptTokens(session);
    const before = known.get(session.id);
    if (!calls || !prompt || (before && calls <= before.calls)) return false;
    const turnCalls = before ? calls - before.calls : 0;
    const turnPrompt = before ? prompt - before.prompt : 0;
    const measured = calls === 1 ? prompt : turnCalls === 1 && turnPrompt > 0 ? turnPrompt : 0;
    const floor = turnCalls > 1 && turnPrompt > 0 ? Math.round(turnPrompt / turnCalls) : 0;
    known.set(session.id, { calls, prompt, measured, floor });
    return true;
  }

  function observe(sessions = []) {
    if (sessions === rows) return;
    rows = sessions;
    for (const session of sessions) record(session);
  }

  function resolve({ sessions = [], sessionId = '', model = '', localTokens = 0 } = {}) {
    observe(sessions);
    if (fixed.rows !== sessions || fixed.model !== model) {
      fixed = { rows: sessions, model, tokens: learnFixedContextTokens(sessions, { model }) };
    }
    const reading = known.get(sessionId);
    return {
      measuredTokens: reading?.measured || 0,
      fixedTokens: fixed.tokens,
      estimatedTokens: Math.max(count(localTokens) + fixed.tokens, reading?.floor || 0),
    };
  }

  return { observe, record, resolve };
}
