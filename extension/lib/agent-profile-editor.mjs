export const AGENT_PROFILE_SECTIONS = Object.freeze(['profile', 'instructions', 'model', 'capabilities', 'settings']);

export const AGENT_SETTING_GROUPS = Object.freeze([
  Object.freeze({ id: 'responses', keys: Object.freeze(['display.personality', 'display.show_reasoning']) }),
  Object.freeze({ id: 'memory', keys: Object.freeze(['memory.memory_enabled', 'memory.user_profile_enabled', 'memory.provider']) }),
  Object.freeze({ id: 'long_chats', keys: Object.freeze(['context.engine', 'compression.enabled']) }),
  Object.freeze({ id: 'voice', keys: Object.freeze(['voice.voice_chat_mode', 'stt.enabled', 'stt.provider', 'voice.auto_tts', 'tts.provider']) }),
  Object.freeze({ id: 'workspace', keys: Object.freeze(['terminal.cwd', 'code_execution.mode']) }),
  Object.freeze({ id: 'execution', keys: Object.freeze(['terminal.backend', 'agent.max_turns']) }),
]);

const BUILTIN_PERSONALITIES = Object.freeze([
  'helpful', 'concise', 'technical', 'creative', 'teacher', 'kawaii', 'catgirl', 'pirate',
  'shakespeare', 'surfer', 'noir', 'uwu', 'philosopher', 'hype',
]);

export const AGENT_SETTING_FIELDS = Object.freeze({
  'display.personality': Object.freeze({ kind: 'select', fallback: '', options: Object.freeze(['', ...BUILTIN_PERSONALITIES]) }),
  'display.show_reasoning': Object.freeze({ kind: 'toggle', fallback: true }),
  'memory.memory_enabled': Object.freeze({ kind: 'toggle', fallback: true }),
  'memory.user_profile_enabled': Object.freeze({ kind: 'toggle', fallback: true }),
  'memory.provider': Object.freeze({ kind: 'select', fallback: '', options: Object.freeze(['']) }),
  'context.engine': Object.freeze({ kind: 'select', fallback: 'compressor', options: Object.freeze(['compressor']) }),
  'compression.enabled': Object.freeze({ kind: 'toggle', fallback: true }),
  'voice.voice_chat_mode': Object.freeze({ kind: 'select', fallback: 'auto', options: Object.freeze(['auto', 'chained', 'gpt-live', 'grok-live', 'gemini-live', 'elevenlabs-live']) }),
  'stt.enabled': Object.freeze({ kind: 'toggle', fallback: true }),
  'stt.provider': Object.freeze({ kind: 'select', fallback: '', options: Object.freeze(['', 'local', 'groq', 'openai', 'nous', 'mistral', 'xai', 'elevenlabs', 'deepinfra', 'gemini']) }),
  'voice.auto_tts': Object.freeze({ kind: 'toggle', fallback: false }),
  'tts.provider': Object.freeze({ kind: 'select', fallback: 'edge', options: Object.freeze(['edge', 'elevenlabs', 'openai', 'xai', 'minimax', 'mistral', 'gemini', 'neutts', 'kittentts', 'piper', 'deepinfra']) }),
  'terminal.cwd': Object.freeze({ kind: 'text', fallback: '.' }),
  'code_execution.mode': Object.freeze({ kind: 'select', fallback: 'project', options: Object.freeze(['project', 'strict']) }),
  'terminal.backend': Object.freeze({ kind: 'select', fallback: 'local', options: Object.freeze(['local', 'docker', 'ssh', 'modal', 'daytona', 'vercel_sandbox']) }),
  'agent.max_turns': Object.freeze({ kind: 'number', fallback: null }),
});

export const AGENT_SETTING_KEYS = Object.freeze(AGENT_SETTING_GROUPS.flatMap((group) => group.keys));

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function readConfigPath(config, key) {
  let node = config;
  for (const part of String(key || '').split('.')) {
    if (!isRecord(node) || !Object.hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return node;
}

export function normalizeSettingValue(key, value) {
  const field = AGENT_SETTING_FIELDS[key];
  if (!field) return undefined;
  if (field.kind === 'toggle') {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === 1) return true;
    if (value === 'false' || value === 0) return false;
    return field.fallback;
  }
  if (field.kind === 'number') {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : null;
  }
  if (value === null || value === undefined) return field.fallback;
  return String(value).trim();
}

export function agentSettingValues(config = {}) {
  const values = {};
  for (const key of AGENT_SETTING_KEYS) {
    const saved = readConfigPath(config, key);
    values[key] = saved === undefined ? AGENT_SETTING_FIELDS[key].fallback : normalizeSettingValue(key, saved);
  }
  return values;
}

function customPersonalities(config = {}) {
  const names = [];
  for (const block of [readConfigPath(config, 'agent.personalities'), readConfigPath(config, 'personalities')]) {
    if (isRecord(block)) names.push(...Object.keys(block));
  }
  return names.map((name) => String(name).trim()).filter(Boolean);
}

export function agentSettingChoices(key, config = {}, current = undefined) {
  const field = AGENT_SETTING_FIELDS[key];
  if (!field || field.kind !== 'select') return [];
  const choices = [...field.options];
  if (key === 'display.personality') choices.push(...customPersonalities(config));
  const value = current === undefined ? agentSettingValues(config)[key] : current;
  if (typeof value === 'string') choices.push(value);
  return [...new Set(choices)];
}

function sameValue(left, right) {
  return left === right || (left == null && right == null);
}

export function agentSettingChanges(before = {}, after = {}) {
  const changes = [];
  for (const key of AGENT_SETTING_KEYS) {
    if (!Object.hasOwn(after, key)) continue;
    const next = normalizeSettingValue(key, after[key]);
    const previous = normalizeSettingValue(key, before[key]);
    if (sameValue(next, previous)) continue;
    changes.push({ key, value: next });
  }
  return changes;
}

export function agentSettingArgv(profileName, change = {}) {
  const profile = String(profileName || '').trim();
  const key = String(change.key || '');
  if (!profile || !AGENT_SETTING_FIELDS[key]) return null;
  if (change.value === null || change.value === undefined) return ['--profile', profile, 'config', 'unset', key];
  return ['--profile', profile, 'config', 'set', key, String(change.value)];
}

function cliSucceeded(result) {
  return Boolean(result) && result.blocked !== true && Number(result.code) === 0;
}

export const AGENT_SETTING_SECTIONS = Object.freeze([...new Set(AGENT_SETTING_KEYS.map((key) => key.split('.')[0]))]);

export function parseCliJson(output = '') {
  const text = String(output || '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function loadAgentSettings(request, profileName) {
  const profile = String(profileName || '').trim();
  const config = {};
  let read = 0;
  for (const section of AGENT_SETTING_SECTIONS) {
    let result = null;
    try {
      result = await request('cli.exec', { argv: ['--profile', profile, 'config', 'get', section, '--json'] });
    } catch {
      result = null;
    }
    const parsed = cliSucceeded(result) ? parseCliJson(result.output) : null;
    if (!parsed) continue;
    config[section] = parsed;
    read += 1;
  }
  if (!read) throw new Error('settings-unavailable');
  return { config, values: agentSettingValues(config), complete: read === AGENT_SETTING_SECTIONS.length };
}

export async function saveAgentSettings(request, profileName, changes = []) {
  const applied = {};
  for (const change of changes) {
    const argv = agentSettingArgv(profileName, change);
    if (!argv) {
      applied[change.key] = false;
      continue;
    }
    try {
      applied[change.key] = cliSucceeded(await request('cli.exec', { argv }));
    } catch {
      applied[change.key] = false;
    }
  }
  const failed = Object.keys(applied).filter((key) => !applied[key]);
  return { ok: failed.length === 0, applied, failed };
}

export function profileModelChange(before = {}, after = {}) {
  const provider = String(after.provider || '').trim();
  const model = String(after.model || '').trim();
  const previousProvider = String(before.provider || '').trim();
  const previousModel = String(before.model || '').trim();
  if (provider === previousProvider && model === previousModel) return { kind: 'none' };
  if (provider && model) return { kind: 'pin', provider, model };
  if (!provider && !model) return { kind: 'unset' };
  return { kind: 'incomplete' };
}

export async function applyProfileModel(request, profileName, change = {}, { confirmed = false } = {}) {
  const name = String(profileName || '').trim();
  if (!name || change.kind === 'none') return { ok: true };
  if (change.kind === 'incomplete') return { ok: false, reason: 'incomplete' };
  if (change.kind === 'unset') {
    try {
      const result = await request('cli.exec', { argv: ['--profile', name, 'config', 'unset', 'model'] });
      return cliSucceeded(result) ? { ok: true } : { ok: false, reason: 'rejected' };
    } catch {
      return { ok: false, reason: 'rejected' };
    }
  }
  const payload = { name, model: change.model, provider: change.provider };
  if (confirmed) payload.confirm_expensive_model = true;
  const result = await request('profiles.configure', payload);
  if (result?.confirm_required && !confirmed) {
    return { ok: false, reason: 'confirm', message: String(result.confirm_message || '') };
  }
  return result?.applied?.model === true ? { ok: true } : { ok: false, reason: 'rejected' };
}

export function profileManageArgv(action, profileName, nextName = '') {
  const name = String(profileName || '').trim();
  if (!name) return null;
  if (action === 'default') return ['profile', 'use', name];
  if (name.toLowerCase() === 'default') return null;
  if (action === 'delete') return ['profile', 'delete', name, '--yes'];
  if (action === 'rename') {
    const target = String(nextName || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(target) || target === name) return null;
    return ['profile', 'rename', name, target];
  }
  return null;
}

export async function runProfileManage(request, action, profileName, nextName = '') {
  const argv = profileManageArgv(action, profileName, nextName);
  if (!argv) return { ok: false, reason: 'invalid' };
  try {
    const result = await request('cli.exec', { argv });
    return cliSucceeded(result) ? { ok: true } : { ok: false, reason: result?.blocked ? 'blocked' : 'rejected', output: String(result?.output || '') };
  } catch (error) {
    return { ok: false, reason: 'unreachable', output: String(error?.message || '') };
  }
}
