const text = (value) => String(value ?? '').trim();
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const HELPER_TASKS = Object.freeze([
  'vision', 'compression', 'approval', 'mcp', 'title_generation', 'review', 'voice_chat',
  'triage_specifier', 'kanban_decomposer', 'profile_describer', 'curator',
]);

const ENDPOINT_FIELDS = Object.freeze(['base_url', 'api_key', 'api', 'key_env', 'api_key_env', 'api_mode']);
const CARRIED_FIELDS = Object.freeze([
  'base_url', 'api_mode', 'key_env', 'api_key_env', 'reasoning_effort', 'reasoning_echo', 'context_length', 'max_tokens', 'timeout', 'enabled',
]);
const MIX_FIELDS = Object.freeze([
  'enabled', 'reference_models', 'aggregator', 'reference_temperature', 'aggregator_temperature',
  'reference_timeout', 'degraded_reference_policy', 'fanout',
]);
const PLAIN_URL = /^https?:\/\/[^\s/@?#*]+(?:\/[^\s@?#*]*)?$/i;
const MASKED = /\*{3}|\.{3}|…/;

function carries(key, value) {
  if (!CARRIED_FIELDS.includes(key) || !['string', 'number', 'boolean'].includes(typeof value)) return false;
  if (typeof value === 'string' && MASKED.test(value)) return false;
  return key !== 'base_url' || PLAIN_URL.test(value);
}

function readRoute(item) {
  if (typeof item === 'string') {
    const slash = item.indexOf('/');
    return { route: slash > 0 ? { provider: text(item.slice(0, slash)), model: text(item.slice(slash + 1)) } : { provider: '', model: text(item) }, safe: slash > 0 };
  }
  if (!isRecord(item)) return { route: { provider: '', model: '' }, safe: false };
  const route = { provider: text(item.provider), model: text(item.model) };
  let safe = true;
  for (const [key, value] of Object.entries(item)) {
    if (key === 'provider' || key === 'model' || value === '' || value === null || value === undefined) continue;
    if (carries(key, value)) route[key] = value;
    else safe = false;
  }
  return { route, safe };
}

const blank = (route) => !route.provider && !route.model;
const complete = (route) => Boolean(route.provider && route.model);

export function readRouteList(value) {
  if (value === undefined || value === null || value === '') return { value: [], safe: true };
  const read = (Array.isArray(value) ? value : [value]).map(readRoute);
  return { value: read.map((entry) => entry.route).filter((route) => !blank(route)), safe: Array.isArray(value) && read.every((entry) => entry.safe) };
}

export function routeListValid(value) {
  return readRouteList(value).value.every(complete);
}

export function readMixes(value) {
  const mixes = {};
  let safe = value === undefined || value === null || isRecord(value);
  for (const [name, preset] of Object.entries(isRecord(value) ? value : {})) {
    if (!isRecord(preset)) {
      safe = false;
      continue;
    }
    const references = readRouteList(preset.reference_models);
    const aggregator = readRoute(preset.aggregator || {});
    const kept = {};
    for (const [key, entry] of Object.entries(preset)) {
      if (!MIX_FIELDS.includes(key)) safe = false;
      else if (key !== 'reference_models' && key !== 'aggregator') kept[key] = entry;
    }
    safe &&= references.safe && aggregator.safe;
    mixes[name] = { ...kept, reference_models: references.value, aggregator: aggregator.route };
  }
  return { value: mixes, safe };
}

export function mixesValid(value) {
  const mixes = Object.values(readMixes(value).value);
  return mixes.length > 0 && mixes.every((mix) => mix.reference_models.length > 0 && mix.reference_models.every(complete) && complete(mix.aggregator));
}

export function routeWithProvider(route, provider) {
  const next = { provider: text(provider), model: '' };
  if (Object.hasOwn(route || {}, 'enabled')) next.enabled = route.enabled;
  return next;
}

export function helperHasOwnRoute(slot) {
  return isRecord(slot) && ENDPOINT_FIELDS.some((key) => text(slot[key]) !== '');
}

export function helperOfKey(key) {
  const match = /^auxiliary\.([a-z_]+)\.(provider|model|reasoning_effort)$/.exec(String(key || ''));
  return match && HELPER_TASKS.includes(match[1]) ? { task: match[1], leaf: match[2] } : null;
}

export function mixNameValid(name, taken = []) {
  return /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(text(name)) && !taken.includes(text(name));
}
