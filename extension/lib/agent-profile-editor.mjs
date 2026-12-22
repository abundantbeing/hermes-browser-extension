export const AGENT_PROFILE_SECTIONS = Object.freeze(['profile', 'instructions', 'model', 'capabilities', 'settings']);

const keys = (...names) => Object.freeze(names);

const TTS_VOICES = Object.freeze({
  edge: 'voice', openai: 'voice', elevenlabs: 'voice_id', xai: 'voice_id', minimax: 'voice_id',
  mistral: 'voice_id', gemini: 'voice', kittentts: 'voice', piper: 'voice', deepinfra: 'voice',
});
const TTS_MODELS = Object.freeze({
  openai: 'model', elevenlabs: 'model_id', minimax: 'model', mistral: 'model', gemini: 'model',
  neutts: 'model', kittentts: 'model', deepinfra: 'model',
});
const STT_MODELS = Object.freeze({
  local: 'model', openai: 'model', groq: 'model', mistral: 'model', xai: 'model', deepinfra: 'model',
  gemini: 'model', elevenlabs: 'model_id',
});

function providerFields(prefix, leaves, label) {
  return Object.entries(leaves).map(([provider, leaf]) => [
    `${prefix}.${provider}.${leaf}`,
    Object.freeze({ kind: 'text', fallback: '', label, when: Object.freeze({ key: `${prefix}.provider`, value: provider }) }),
  ]);
}

const PROVIDER_FIELDS = Object.freeze(Object.fromEntries([
  ...providerFields('stt', STT_MODELS, 'stt_model'),
  ...providerFields('tts', TTS_VOICES, 'tts_voice'),
  ...providerFields('tts', TTS_MODELS, 'tts_model'),
]));

export const AGENT_SETTING_GROUPS = Object.freeze([
  Object.freeze({
    id: 'responses',
    keys: keys('display.personality', 'display.show_reasoning', 'agent.reasoning_effort'),
    more: keys('timezone', 'agent.image_input_mode'),
  }),
  Object.freeze({
    id: 'memory',
    keys: keys('memory.memory_enabled', 'memory.user_profile_enabled', 'memory.provider'),
    more: keys('memory.memory_char_limit', 'memory.user_char_limit'),
  }),
  Object.freeze({
    id: 'long_chats',
    keys: keys('context.engine', 'compression.enabled'),
    more: keys('compression.threshold', 'compression.target_ratio', 'compression.protect_last_n'),
  }),
  Object.freeze({
    id: 'voice',
    keys: keys('voice.voice_chat_mode', 'stt.enabled', 'stt.provider', 'voice.auto_tts', 'tts.provider'),
    more: keys(
      ...Object.keys(PROVIDER_FIELDS), 'stt.language', 'voice.greeting', 'voice.concise_responses',
      'voice.max_recording_seconds', 'voice.instructions',
    ),
  }),
  Object.freeze({
    id: 'safety',
    keys: keys('approvals.mode', 'checkpoints.enabled', 'security.redact_secrets'),
    more: keys('approvals.timeout', 'approvals.mcp_reload_confirm', 'security.allow_private_urls', 'command_allowlist'),
  }),
  Object.freeze({
    id: 'browser',
    keys: keys('browser.use_real_profile', 'browser.allow_private_urls', 'browser.auto_local_for_private_urls'),
    more: keys(),
  }),
  Object.freeze({
    id: 'workspace',
    keys: keys('terminal.cwd', 'code_execution.mode'),
    more: keys('terminal.persistent_shell', 'file_read_max_chars'),
  }),
  Object.freeze({
    id: 'execution',
    keys: keys('terminal.backend', 'agent.max_turns'),
    more: keys('terminal.timeout', 'agent.api_max_retries', 'tool_output.max_bytes', 'tool_output.max_lines', 'checkpoints.max_snapshots'),
  }),
  Object.freeze({
    id: 'subagents',
    keys: keys('delegation.provider', 'delegation.model', 'delegation.reasoning_effort', 'delegation.max_concurrent_children'),
    more: keys('delegation.max_iterations', 'delegation.child_timeout_seconds'),
  }),
]);

const EFFORTS = Object.freeze(['', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);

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
  'agent.reasoning_effort': Object.freeze({ kind: 'select', fallback: '', options: EFFORTS }),
  'agent.image_input_mode': Object.freeze({ kind: 'select', fallback: 'auto', options: Object.freeze(['auto', 'native', 'text']) }),
  timezone: Object.freeze({ kind: 'text', fallback: '' }),
  'memory.memory_char_limit': Object.freeze({ kind: 'number', fallback: null }),
  'memory.user_char_limit': Object.freeze({ kind: 'number', fallback: null }),
  'compression.threshold': Object.freeze({ kind: 'number', fallback: null, step: 0.05, max: 1 }),
  'compression.target_ratio': Object.freeze({ kind: 'number', fallback: null, step: 0.05, max: 1 }),
  'compression.protect_last_n': Object.freeze({ kind: 'number', fallback: null, min: 0 }),
  'stt.language': Object.freeze({ kind: 'text', fallback: '' }),
  'voice.greeting': Object.freeze({ kind: 'toggle', fallback: true }),
  'voice.concise_responses': Object.freeze({ kind: 'toggle', fallback: true }),
  'voice.max_recording_seconds': Object.freeze({ kind: 'number', fallback: null }),
  'voice.instructions': Object.freeze({ kind: 'note', fallback: '' }),
  'approvals.mode': Object.freeze({ kind: 'cards', fallback: 'smart', options: Object.freeze(['manual', 'smart', 'off']) }),
  'approvals.timeout': Object.freeze({ kind: 'number', fallback: null }),
  'approvals.mcp_reload_confirm': Object.freeze({ kind: 'toggle', fallback: true }),
  command_allowlist: Object.freeze({ kind: 'lines', fallback: Object.freeze([]) }),
  'security.redact_secrets': Object.freeze({ kind: 'toggle', fallback: true }),
  'security.allow_private_urls': Object.freeze({ kind: 'toggle', fallback: false }),
  'checkpoints.enabled': Object.freeze({ kind: 'toggle', fallback: false }),
  'checkpoints.max_snapshots': Object.freeze({ kind: 'number', fallback: null }),
  'browser.use_real_profile': Object.freeze({ kind: 'toggle', fallback: false }),
  'browser.allow_private_urls': Object.freeze({ kind: 'toggle', fallback: false }),
  'browser.auto_local_for_private_urls': Object.freeze({ kind: 'toggle', fallback: true }),
  'terminal.persistent_shell': Object.freeze({ kind: 'toggle', fallback: true }),
  'terminal.timeout': Object.freeze({ kind: 'number', fallback: null }),
  file_read_max_chars: Object.freeze({ kind: 'number', fallback: null }),
  'agent.api_max_retries': Object.freeze({ kind: 'number', fallback: null, min: 0 }),
  'tool_output.max_bytes': Object.freeze({ kind: 'number', fallback: null }),
  'tool_output.max_lines': Object.freeze({ kind: 'number', fallback: null }),
  'delegation.provider': Object.freeze({ kind: 'select', fallback: '', options: Object.freeze(['']) }),
  'delegation.model': Object.freeze({ kind: 'select', fallback: '', options: Object.freeze(['']) }),
  'delegation.reasoning_effort': Object.freeze({ kind: 'select', fallback: '', options: EFFORTS }),
  'delegation.max_concurrent_children': Object.freeze({ kind: 'number', fallback: null }),
  'delegation.max_iterations': Object.freeze({ kind: 'number', fallback: null }),
  'delegation.child_timeout_seconds': Object.freeze({ kind: 'number', fallback: null, min: 0 }),
  ...PROVIDER_FIELDS,
});

export const AGENT_SETTING_KEYS = Object.freeze(AGENT_SETTING_GROUPS.flatMap((group) => [...group.keys, ...group.more]));

export function agentSettingLabel(key) {
  return AGENT_SETTING_FIELDS[key]?.label || key;
}

const PLAIN_LABELS = Object.freeze([
  'memory.memory_char_limit', 'memory.user_char_limit', 'compression.threshold', 'compression.target_ratio',
  'compression.protect_last_n', 'stt_model', 'tts_voice', 'tts_model', 'voice.greeting', 'voice.concise_responses',
  'voice.max_recording_seconds', 'approvals.timeout', 'approvals.mcp_reload_confirm', 'checkpoints.max_snapshots',
  'terminal.timeout', 'file_read_max_chars', 'agent.api_max_retries', 'tool_output.max_bytes', 'tool_output.max_lines',
  'delegation.provider', 'delegation.model', 'delegation.reasoning_effort', 'delegation.max_concurrent_children',
  'delegation.max_iterations', 'delegation.child_timeout_seconds',
]);

export function agentSettingHasHint(key) {
  return !PLAIN_LABELS.includes(agentSettingLabel(key));
}

export function agentSettingShown(key, values = {}) {
  const when = AGENT_SETTING_FIELDS[key]?.when;
  return !when || values[when.key] === when.value;
}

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
    const min = field.min ?? 1;
    if (!Number.isFinite(number)) return null;
    if (field.step) return number > 0 && number <= field.max ? number : null;
    return Math.floor(number) >= min ? Math.floor(number) : null;
  }
  if (field.kind === 'lines') {
    const items = Array.isArray(value) ? value : String(value ?? '').split('\n');
    return items.map((item) => String(item).trim()).filter(Boolean);
  }
  if (value === null || value === undefined) return field.fallback;
  if (key === 'approvals.mode' && value === false) return 'off';
  return String(value).trim();
}

export function agentNumberValid(key, value) {
  if (AGENT_SETTING_FIELDS[key]?.kind !== 'number') return true;
  return value === null || value === undefined || String(value).trim() === '' || normalizeSettingValue(key, value) !== null;
}

export function agentSettingValues(config = {}) {
  const values = {};
  for (const key of AGENT_SETTING_KEYS) {
    const saved = readConfigPath(config, key);
    values[key] = saved === undefined ? AGENT_SETTING_FIELDS[key].fallback : normalizeSettingValue(key, saved);
  }
  return values;
}

export function pickAgentSettings(config = {}) {
  const picked = {};
  const put = (path, value) => {
    const parts = path.split('.');
    const leaf = parts.pop();
    let node = picked;
    for (const part of parts) node = node[part] ||= {};
    node[leaf] = value;
  };
  for (const key of AGENT_SETTING_KEYS) {
    const value = readConfigPath(config, key);
    if (value !== undefined) put(key, value);
  }
  for (const path of ['agent.personalities', 'personalities']) {
    const block = readConfigPath(config, path);
    if (isRecord(block)) put(path, Object.fromEntries(Object.keys(block).map((name) => [name, ''])));
  }
  return picked;
}

function customPersonalities(config = {}) {
  const names = [];
  for (const block of [readConfigPath(config, 'agent.personalities'), readConfigPath(config, 'personalities')]) {
    if (isRecord(block)) names.push(...Object.keys(block));
  }
  return names.map((name) => String(name).trim()).filter(Boolean);
}

export function agentSettingChoices(key, config = {}, current = undefined, { providers = [], values = {} } = {}) {
  const field = AGENT_SETTING_FIELDS[key];
  if (!field || !['select', 'cards'].includes(field.kind)) return [];
  const choices = [...field.options];
  if (key === 'display.personality') choices.push(...customPersonalities(config));
  if (key === 'delegation.provider') choices.push(...providers.map((entry) => entry.slug));
  if (key === 'delegation.model') choices.push(...(providers.find((entry) => entry.slug === values['delegation.provider'])?.models || []));
  const value = current === undefined ? agentSettingValues(config)[key] : current;
  if (typeof value === 'string') choices.push(value);
  return [...new Set(choices)];
}

function sameValue(left, right) {
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => item === right[index]);
  return left === right || (left == null && right == null);
}

export function agentSettingChanges(before = {}, after = {}) {
  const changes = [];
  for (const key of AGENT_SETTING_KEYS) {
    if (!Object.hasOwn(after, key)) continue;
    const next = normalizeSettingValue(key, after[key]);
    const previous = normalizeSettingValue(key, before[key]);
    if (sameValue(next, previous) || !agentNumberValid(key, after[key])) continue;
    changes.push({ key, value: next });
  }
  return changes;
}

export function agentSettingArgv(profileName, change = {}) {
  const profile = String(profileName || '').trim();
  const key = String(change.key || '');
  if (!profile || !AGENT_SETTING_FIELDS[key]) return null;
  if (change.value === null || change.value === undefined) return ['--profile', profile, 'config', 'unset', key];
  const text = Array.isArray(change.value) ? JSON.stringify(change.value) : String(change.value);
  return ['--profile', profile, 'config', 'set', key, text];
}

function cliSucceeded(result) {
  return Boolean(result) && result.blocked !== true && Number(result.code) === 0;
}

export const AGENT_SETTING_SECTIONS = Object.freeze([...new Set(AGENT_SETTING_KEYS.map((key) => key.split('.')[0]))]);

export function agentSettingSections(groupId) {
  const group = AGENT_SETTING_GROUPS.find((entry) => entry.id === groupId);
  return group ? [...new Set([...group.keys, ...group.more].map((key) => key.split('.')[0]))] : [];
}

export function parseCliValue(output = '') {
  const text = String(output || '').trim();
  for (const candidate of [text, text.slice(text.lastIndexOf('\n') + 1)]) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return parseCliJson(text) ?? undefined;
}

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

export async function loadAgentSettings(request, profileName, { sections = AGENT_SETTING_SECTIONS } = {}) {
  const profile = String(profileName || '').trim();
  const loaded = {};
  let read = 0;
  await Promise.all(sections.map(async (section) => {
    let result = null;
    try {
      result = await request('cli.exec', { argv: ['--profile', profile, 'config', 'get', section, '--json'] });
    } catch {
      result = null;
    }
    const value = cliSucceeded(result) ? parseCliValue(result.output) : undefined;
    if (value === undefined) return;
    loaded[section] = value;
    read += 1;
  }));
  if (!read) throw new Error('settings-unavailable');
  const config = pickAgentSettings(loaded);
  return { config, values: agentSettingValues(config), complete: read === sections.length };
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
      const result = await request('cli.exec', { argv });
      applied[change.key] = cliSucceeded(result) || (argv[3] === 'unset' && /not set/i.test(String(result?.output || '')));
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
