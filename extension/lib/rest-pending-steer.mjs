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

export function parkUnusedSteer(parked, sessionId, text) {
  const id = String(sessionId || '').trim();
  const steer = steerText(text);
  if (!id || !steer) return false;
  const earlier = parked.get(id);
  if (!earlier) parked.set(id, steer);
  else if (!earlier.split('\n\n').includes(steer)) parked.set(id, `${earlier}\n\n${steer}`);
  return true;
}

export function takeParkedSteer(parked, sessionId) {
  const id = String(sessionId || '').trim();
  const steer = parked.get(id) || '';
  parked.delete(id);
  return steer;
}
