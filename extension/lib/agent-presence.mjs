export const AGENT_PRESENCE = Object.freeze(['online', 'offline', 'unknown']);

export function agentPresence(state = {}) {
  if (state?.connected === true) return 'online';
  if (state?.state === 'unreachable') return 'offline';
  return 'unknown';
}

export function paintAgentPresence(dot, state) {
  const presence = agentPresence(state);
  if (dot && dot.dataset.presence !== presence) dot.dataset.presence = presence;
  return presence;
}
