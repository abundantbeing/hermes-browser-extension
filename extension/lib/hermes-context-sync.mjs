import bundledRegistry from './hermes-context-registry-data.mjs';
import { DISPLAY_CONTEXT_ALIASES } from './hermes-context-windows.mjs';

export const HERMES_CONTEXT_SOURCE_URL = 'https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/model_metadata.py';
export const HERMES_CONTEXT_CACHE_KEY = 'hermesBrowserContextRegistry';
const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_TOKENS = 100_000_000;
const RESERVED_KEYS = ['__proto__', 'constructor', 'prototype'];
const CODEX_DEFAULTS = Object.freeze({ suffix: '-900k', cap: 900_000, floor: 272_000, fallback: 256_000 });
let registry = bundledRegistry;
let lastAttempt = 0;
let pending = null;

// Parse literal metadata only. Never evaluate or execute downloaded Python.
function assignment(source, name, open) {
  const start = new RegExp(`^${name}(?:\\s*:[^=\\n]+)?\\s*=\\s*${open}`, 'm').exec(source);
  return start ? topLevelItems(source, start.index + start[0].length) : null;
}

function topLevelItems(source, from) {
  const items = [];
  let item = '';
  let depth = 0;
  let quote = '';
  for (let index = from; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      item += char;
      if (char === '\\') item += source[++index] ?? '';
      else if (char === quote) quote = '';
    } else if (char === '#') {
      const end = source.indexOf('\n', index);
      if (end < 0) return null;
      index = end - 1;
    } else if ('([{'.includes(char)) {
      depth += 1;
      item += char;
    } else if (')]}'.includes(char) && depth === 0) {
      return [...items, item].map(part => part.trim()).filter(Boolean);
    } else if (')]}'.includes(char)) {
      depth -= 1;
      item += char;
    } else if (char === ',' && depth === 0) {
      items.push(item);
      item = '';
    } else {
      if (char === '"' || char === "'") quote = char;
      item += char;
    }
  }
  return null;
}

function numericTable(source, name) {
  const result = {};
  for (const item of assignment(source, name, '\\{') ?? []) {
    const match = /^["']([^"'\n]+)["']\s*:\s*(\d[\d_]*)$/.exec(item);
    const value = Number(match?.[2].replaceAll('_', ''));
    if (match && value > 0 && value <= MAX_TOKENS && !RESERVED_KEYS.includes(match[1])) result[match[1]] = value;
  }
  return result;
}

function stringList(items) {
  return (items ?? []).map(item => /^["']([^"'\n]+)["']$/.exec(item)?.[1]).filter(Boolean);
}

function numberConstant(source, name, fallback) {
  const match = new RegExp(`^${name}(?:\\s*:[^=\\n]+)?\\s*=\\s*(\\d[\\d_]*)\\s*(?:#|$)`, 'm').exec(source);
  const value = Number(match?.[1]?.replaceAll('_', ''));
  return value > 0 && value <= MAX_TOKENS ? value : fallback;
}

export function parseHermesContextRegistry(source) {
  if (typeof source !== 'string' || source.length > 1_000_000) throw new Error('Invalid Hermes metadata source');
  const defaults = numericTable(source, 'DEFAULT_CONTEXT_LENGTHS');
  if (!Object.keys(defaults).length) throw new Error('Missing Hermes metadata: DEFAULT_CONTEXT_LENGTHS');
  const snapshotBases = stringList(assignment(source, '_CODEX_900K_SNAPSHOT_BASES', '\\('));
  const eligibleBases = [...new Set([...snapshotBases, ...stringList(assignment(source, '_CODEX_900K_ELIGIBLE_BASES', 'frozenset\\(\\{'))])];
  const fallback = Number(/^CONTEXT_PROBE_TIERS\s*=\s*\[\s*(\d[\d_]*)/m.exec(source)?.[1]?.replaceAll('_', ''));
  return {
    defaults,
    boundaryPrefixes: stringList(assignment(source, '_BOUNDARY_MATCHED_KEY_PREFIXES', '\\(')),
    codex: numericTable(source, '_CODEX_OAUTH_CONTEXT_FALLBACK'),
    eligibleBases,
    snapshotBases,
    suffix: /^CODEX_CONTEXT_VARIANT_SUFFIX\s*=\s*["']([^"'\n]+)["']/m.exec(source)?.[1] || CODEX_DEFAULTS.suffix,
    cap: numberConstant(source, 'CODEX_EXTENDED_CONTEXT_CAP', CODEX_DEFAULTS.cap),
    floor: numberConstant(source, '_CODEX_OAUTH_STALE_ADVERTISED_FLOOR', numberConstant(source, '_CODEX_OAUTH_STALE_ADVERTISED_CTX', CODEX_DEFAULTS.floor)),
    fallback: fallback > 0 && fallback <= MAX_TOKENS ? fallback : CODEX_DEFAULTS.fallback,
    source: 'hermes-upstream',
  };
}

function keySpecificity(key = '') {
  const normalized = String(key).toLowerCase().replace(/[\s_]+/g, '-').replace(/\./g, '-');
  const versioned = /(?:^|-)(?:\d+)(?:-\d+)+$/.test(normalized) || /\d+\.\d+/.test(String(key));
  return (versioned ? 1_000 : 0) + String(key).length;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keyMatches(key, value, boundaryPrefixes) {
  if (!boundaryPrefixes.some(prefix => key.startsWith(prefix))) return value.includes(key) || value.replaceAll('.', '-').includes(key.replaceAll('.', '-'));
  const generation = new RegExp(`((?:${boundaryPrefixes.map(escapeRegExp).join('|')})[a-z]+)-(\\d{1,2})(?=[-:.@]|$)`, 'g');
  const folded = value.replace(generation, '$1$2');
  if (key.endsWith('-')) return new RegExp(`^${escapeRegExp(key)}[a-z]`).test(folded.split('/').pop());
  return new RegExp(`${escapeRegExp(key)}(?:[-:.@]|$)`).test(folded);
}

function longest(table, value, boundaryPrefixes = []) {
  const key = Object.keys(table).sort((left, right) => keySpecificity(right) - keySpecificity(left)).find(key => keyMatches(key, value, boundaryPrefixes));
  return key ? table[key] : 0;
}

export function contextFromHermesRegistry(model = {}, data = registry) {
  const provider = String(model.provider || model.providerLabel || '').toLowerCase();
  const identity = String(model.rawModelId || model.raw_model_id || model.model || model.id || '').toLowerCase().split('::').pop();
  const bare = identity.split('/').pop().replace(/^chatgpt-/, 'gpt-');
  if (!bare) return 0;
  if (['openai-codex', 'codex'].includes(provider)) {
    const variant = bare.endsWith(data.suffix);
    const base = variant ? bare.slice(0, -data.suffix.length) : bare;
    const eligible = data.eligibleBases.includes(base) || data.snapshotBases.some(key => base.startsWith(`${key  }-`) && /^\d{4}-\d{2}-\d{2}$/.test(base.slice(key.length + 1)));
    const advertised = longest(data.codex, base, data.boundaryPrefixes);
    if (!variant) return advertised;
    const catalogBase = Number(model.context_window || model.contextWindow || 0);
    const ceiling = Number(model.max_context_window || model.maxContextWindow || 0);
    const baseWindow = catalogBase > 0 ? catalogBase : advertised;
    if (!baseWindow) return advertised;
    let extended = null;
    if (catalogBase > 0 && ceiling > 0) {
      const window = Math.min(data.cap, ceiling);
      extended = window > catalogBase ? window : null;
    } else if (eligible && (!(baseWindow > 0) || (baseWindow >= data.floor && baseWindow < data.cap))) {
      extended = data.cap;
    }
    const result = extended ?? baseWindow;
    return ceiling > 0 ? Math.min(result, ceiling) : result;
  }
  // Legacy display aliases only fill gaps; exact Agent keys win conflicts.
  return longest({ ...DISPLAY_CONTEXT_ALIASES, ...data.defaults }, identity, data.boundaryPrefixes);
}

function tokenTable(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(n => Number.isFinite(n) && n > 0 && n <= MAX_TOKENS);
}

function validRegistry(value) {
  return Boolean(value) && tokenTable(value.defaults) && Object.keys(value.defaults).length > 0 && tokenTable(value.codex)
    && ['eligibleBases', 'snapshotBases', 'boundaryPrefixes'].every(key => Array.isArray(value[key]) && value[key].every(s => typeof s === 'string'))
    && typeof value.suffix === 'string' && value.suffix.length > 0
    && ['cap', 'floor', 'fallback'].every(key => Number.isFinite(value[key]) && value[key] > 0 && value[key] <= MAX_TOKENS);
}

export async function refreshHermesContextRegistry({ storage = null, fetchFn = globalThis.fetch?.bind(globalThis), refresh = false, now = Date.now(), timeoutMs = 3000 } = {}) {
  if (pending) return pending;
  pending = (async () => {
    let cached;
    try { cached = (await storage?.get(HERMES_CONTEXT_CACHE_KEY))?.[HERMES_CONTEXT_CACHE_KEY]; } catch { /* optional cache */ }
    if (validRegistry(cached?.registry)) registry = cached.registry;
    if (!refresh && cached?.savedAt <= now && now - cached.savedAt < TTL_MS) return { ok: true, source: 'cache' };
    if (!refresh && lastAttempt && now - lastAttempt < 60_000) return { ok: true, source: 'fallback' };
    lastAttempt = now;
    try {
      if (typeof fetchFn !== 'function') throw new Error('no-fetch');
      const response = await fetchFn(HERMES_CONTEXT_SOURCE_URL, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`context-source-${response.status}`);
      const next = parseHermesContextRegistry(await response.text());
      registry = next;
      try { await storage?.set({ [HERMES_CONTEXT_CACHE_KEY]: { registry: next, savedAt: now } }); } catch { /* memory fallback retained */ }
      return { ok: true, source: 'hermes-upstream' };
    } catch (error) {
      return { ok: false, source: 'fallback', error: error.message };
    }
  })();
  try { return await pending; } finally { pending = null; }
}

export function resetHermesContextRegistry() {
  registry = bundledRegistry;
  lastAttempt = 0;
  pending = null;
}
