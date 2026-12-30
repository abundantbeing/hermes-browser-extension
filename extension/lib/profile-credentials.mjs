const FORBIDDEN_PROFILE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Normalize a profile-to-API-key map into a plain object with trimmed,
 * non-empty string keys and values.
 * @param {unknown} input
 * @returns {Record<string, string>}
 */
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

/**
 * Extract the profile name from a `/p/<profile>/...` request path.
 * @param {string} path
 * @returns {string}
 */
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

/**
 * Resolve the API key for a specific profile, falling back to the connection's
 * listener key (`settings.apiKey`).
 * @param {Record<string, any>} settings
 * @param {string} profileName
 * @returns {string}
 */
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

/**
 * Resolve the API key for an HTTP request path, preferring the `/p/<profile>/`
 * prefix if present, then `connection.activeProfile`, and otherwise the
 * listener key.
 * @param {Record<string, any>} connection
 * @param {string} path
 * @returns {string}
 */
export function resolveRequestApiKey(connection = {}, path = '') {
  const targetProfile = extractProfileFromPath(path) || String(connection?.activeProfile ?? '').trim();
  return targetProfile
    ? resolveProfileApiKey(connection, targetProfile)
    : String(connection?.apiKey ?? '').trim();
}

/**
 * Return a new normalized `profileApiKeys` map with `profileName` updated or removed.
 * @param {Record<string, any>} settings
 * @param {string} profileName
 * @param {string} apiKey
 * @returns {Record<string, string>}
 */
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

/**
 * Return true when a dedicated non-empty API key is stored for `profileName`.
 * @param {Record<string, any>} settings
 * @param {string} profileName
 * @returns {boolean}
 */
export function hasProfileApiKey(settings = {}, profileName = '') {
  const profile = String(profileName || '').trim();
  if (!profile || FORBIDDEN_PROFILE_KEYS.has(profile)) return false;
  const map = settings?.profileApiKeys;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
  return Object.prototype.hasOwnProperty.call(map, profile) && Boolean(String(map[profile] ?? '').trim());
}
