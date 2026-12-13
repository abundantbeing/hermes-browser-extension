const TERMINAL_EVENTS = new Set(['assistant.completed', 'run.completed', 'run.failed', 'run.cancelled']);

function steerText(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(steerText).filter(Boolean).join('\n\n');
  return '';
}

export function pendingSteerFromRestEvent(type = '', data = {}) {
  if (!TERMINAL_EVENTS.has(type) || !data || typeof data !== 'object') return '';
  return steerText(data.pending_steer);
}
