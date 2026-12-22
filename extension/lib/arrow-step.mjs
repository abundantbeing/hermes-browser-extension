const STEPS = Object.freeze({ ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 });

export function arrowStep(key, doc = globalThis.document) {
  const step = STEPS[key] || 0;
  if (!step || (key !== 'ArrowRight' && key !== 'ArrowLeft')) return step;
  return doc?.documentElement?.dir === 'rtl' ? -step : step;
}
