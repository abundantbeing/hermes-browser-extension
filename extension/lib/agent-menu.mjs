export const AGENT_PICK_STORAGE_KEY = 'hermesBrowserAgentPick';
export const AGENT_OPEN_MODES = Object.freeze(['bot', 'regular', 'edit']);
const ROSTER_CACHE_MS = 60_000;
export const ROSTER_ERROR_BACKOFF_MS = 15_000;
export const ROSTER_LOADING_STALE_MS = 30_000;
const UNKNOWN_ROSTER_STATES = new Set(['loading', 'switch', 'error']);

function cleanText(value, limit = 80) {
  return String(value ?? '').trim().slice(0, limit);
}

export function gatewayLabel(entry = {}) {
  const name = cleanText(entry.name);
  if (name) return name;
  try {
    return new URL(String(entry.connection?.gatewayUrl || '')).host || 'Hermes';
  } catch {
    return 'Hermes';
  }
}

export function agentDisplayName(row = {}) {
  return cleanText(row.title || row.displayName || row.display_name || row.name || row.profileName) || 'Hermes';
}

function agentRow(row) {
  if (!row || typeof row !== 'object') return null;
  const profileName = cleanText(row.profileName || row.name);
  if (!profileName) return null;
  return { profileName, displayName: agentDisplayName({ ...row, profileName }), row };
}

export function agentRowsFromRoster(rows = []) {
  return (Array.isArray(rows) ? rows : []).map(agentRow).filter(Boolean);
}

export function canReadRemoteRoster(entry = {}) {
  const connection = entry.connection || {};
  return Boolean(cleanText(connection.gatewayUrl, 2048) && cleanText(connection.apiKey, 4096) && connection.connectionMode !== 'cloud');
}

export function rosterCacheFresh(record, now = Date.now()) {
  return Boolean(record && record.state === 'ready' && now - Number(record.at || 0) < ROSTER_CACHE_MS);
}

export function shouldFetchRemoteRoster(record, now = Date.now()) {
  if (!record) return true;
  const age = now - Number(record.at || 0);
  if (!(age >= 0)) return true;
  if (record.state === 'loading') return age >= ROSTER_LOADING_STALE_MS;
  if (record.state === 'error') return age >= ROSTER_ERROR_BACKOFF_MS;
  if (record.state === 'ready' || record.state === 'empty') return age >= ROSTER_CACHE_MS;
  return true;
}

function matches(query, ...values) {
  if (!query) return true;
  return values.some((value) => String(value || '').toLowerCase().includes(query));
}

export function agentMenuGroups({
  connections = [],
  activeConnectionId = '',
  activeRoster = [],
  remoteRosters = new Map(),
  query = '',
} = {}) {
  const needle = String(query || '').trim().toLowerCase();
  const list = Array.isArray(connections) && connections.length
    ? connections
    : [{ id: activeConnectionId || 'default', name: '', connection: {} }];
  const groups = list.map((entry) => {
    const active = entry.id === activeConnectionId || list.length === 1;
    const label = gatewayLabel(entry);
    const record = active ? null : remoteRosters.get(entry.id);
    const agents = active
      ? (activeRoster || []).map(agentRow).filter(Boolean)
      : (record?.agents || []);
    const state = active
      ? (agents.length ? 'ready' : 'empty')
      : (record?.state || (canReadRemoteRoster(entry) ? 'loading' : 'switch'));
    const shown = agents.filter((agent) => matches(needle, agent.displayName, agent.profileName, label));
    return { id: entry.id, label, active, state, agents: shown, total: agents.length };
  });
  return groups
    .filter((group) => !needle || group.agents.length || UNKNOWN_ROSTER_STATES.has(group.state) || matches(needle, group.label))
    .sort((a, b) => Number(b.active) - Number(a.active));
}

export function agentPickRecord({ connectionId = '', profileName = '', mode = 'bot' } = {}, now = Date.now()) {
  const profile = cleanText(profileName);
  const id = cleanText(connectionId);
  if (!profile || !id || !AGENT_OPEN_MODES.includes(mode)) return null;
  return { connectionId: id, profileName: profile, mode, at: now };
}

export function readAgentPick(raw, { activeConnectionId = '', now = Date.now(), maxAgeMs = 120_000 } = {}) {
  let parsed = null;
  try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  const record = agentPickRecord(parsed || {}, Number(parsed?.at) || 0);
  if (!record) return null;
  if (record.connectionId !== activeConnectionId) return null;
  if (!(now - record.at >= 0 && now - record.at <= maxAgeMs)) return null;
  return record;
}
