export const THINKING_PHRASE_KEYS = Object.freeze([
  'activity.phrase.wondering',
  'activity.phrase.pondering',
  'activity.phrase.mulling',
  'activity.phrase.connecting',
]);

export function thinkingPhraseKey(step = 0) {
  return THINKING_PHRASE_KEYS[Math.abs(Math.floor(Number(step) || 0)) % THINKING_PHRASE_KEYS.length];
}
