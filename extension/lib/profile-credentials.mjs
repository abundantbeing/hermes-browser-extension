const FORBIDDEN_PROFILE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function normalizeProfileApiKeys(input) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [rawName, rawKey] of Object.entries(input)) {
    const profileName = String(rawName || '').trim();
    if (!profileName || FORBIDDEN_PROFILE_KEYS.has(profileName)) continue;
    const apiKey = String(rawKey ?? '').trim();
    if (!apiKey) continue;
    out[profileName] = apiKey;
  }
  return out;
}

export function extractProfileFromPath(path = '') {
  const normalized = String(path || '').trim();
  const match = normalized.match(/^\/p\/([^/?#]+)(?:[/?#]|$)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return '';
  }
}

export function resolveProfileApiKey(settings = {}, profileName = '') {
  const profile = String(profileName || '').trim();
  if (profile) {
    const map = settings?.profileApiKeys;
    if (map && typeof map === 'object' && !Array.isArray(map) && Object.prototype.hasOwnProperty.call(map, profile)) {
      const profileKey = String(map[profile] ?? '').trim();
      if (profileKey) return profileKey;
    }
  }
  return String(settings?.apiKey ?? '').trim();
}

export function resolveRequestApiKey(connection = {}, path = '') {
  const targetProfile = extractProfileFromPath(path) || String(connection?.activeProfile ?? '').trim();
  return targetProfile
    ? resolveProfileApiKey(connection, targetProfile)
    : String(connection?.apiKey ?? '').trim();
}

export function setProfileApiKey(settings = {}, profileName = '', apiKey = '') {
  const next = normalizeProfileApiKeys(settings?.profileApiKeys);
  const profile = String(profileName || '').trim();
  if (!profile || FORBIDDEN_PROFILE_KEYS.has(profile)) return next;
  const trimmedKey = String(apiKey ?? '').trim();
  if (trimmedKey) {
    next[profile] = trimmedKey;
  } else {
    delete next[profile];
  }
  return next;
}

export function hasProfileApiKey(settings = {}, profileName = '') {
  const profile = String(profileName || '').trim();
  if (!profile || FORBIDDEN_PROFILE_KEYS.has(profile)) return false;
  const map = settings?.profileApiKeys;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
  return Object.prototype.hasOwnProperty.call(map, profile) && Boolean(String(map[profile] ?? '').trim());
}
