export const MODEL_REASONING_EFFORTS = Object.freeze([
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra High' },
  { value: 'max', label: 'Max' },
  { value: 'ultra', label: 'Ultra' },
]);

export const PERSISTENT_REASONING_EFFORT = Object.freeze({ value: 'persistent', label: 'Persistent' });

export const REASONING_EFFORT_CHOICES = Object.freeze([...MODEL_REASONING_EFFORTS, PERSISTENT_REASONING_EFFORT]);

const VALID_REASONING_EFFORTS = new Set(REASONING_EFFORT_CHOICES.map((option) => option.value));

const EFFORT_LADDER = Object.freeze(REASONING_EFFORT_CHOICES.map((option) => option.value));

export function declaredReasoningEfforts(value) {
  if (!Array.isArray(value)) return [];
  const declared = new Set(value.map((level) => String(level ?? '').trim().toLowerCase()));
  return EFFORT_LADDER.filter((level) => declared.has(level));
}

export function modelOffersPersistentReasoning(model = {}) {
  return model?.persistentReasoning === true;
}

export function reasoningEffortOptions(model = {}) {
  const persistent = modelOffersPersistentReasoning(model);
  const declared = declaredReasoningEfforts(model?.reasoningEfforts);
  const offered = REASONING_EFFORT_CHOICES.filter((option) => (option.value === PERSISTENT_REASONING_EFFORT.value
    ? persistent && declared.length > 0
    : declared.includes(option.value)));
  if (offered.length) return offered;
  return persistent ? REASONING_EFFORT_CHOICES : MODEL_REASONING_EFFORTS;
}

export function clampReasoningEffort(effort, options = MODEL_REASONING_EFFORTS) {
  const values = (Array.isArray(options) ? options : []).map((option) => option.value);
  if (!values.length || values.includes(effort)) return effort;
  const rank = EFFORT_LADDER.indexOf(effort);
  if (rank < 0) return effort;
  const weaker = values.filter((value) => EFFORT_LADDER.indexOf(value) < rank);
  return weaker.length ? weaker.at(-1) : values[0];
}

export function reasoningEffortForModel(effort, model = {}) {
  return clampReasoningEffort(effort, reasoningEffortOptions(model));
}

export function modelOptionsForModel(options, model) {
  if (!options || typeof options !== 'object') return options;
  const reasoningEffort = reasoningEffortForModel(options.reasoningEffort, model);
  return reasoningEffort === options.reasoningEffort ? options : { ...options, reasoningEffort };
}

export function reasoningEffortMovesWithModel(effort, fromModel, toModel) {
  return reasoningEffortForModel(effort, fromModel) !== reasoningEffortForModel(effort, toModel);
}

export function normalizeModelRuntimeOptions(value = {}) {
  const rawEffort = String(value?.reasoningEffort || '').trim().toLowerCase();
  const reasoningEffort = ['extra-high', 'extra_high', 'extra high'].includes(rawEffort)
    ? 'xhigh'
    : (VALID_REASONING_EFFORTS.has(rawEffort) ? rawEffort : 'medium');
  const fastMode = Boolean(value?.fastMode);
  const requestedTier = String(value?.serviceTier || '').trim().toLowerCase();
  return {
    thinkingEnabled: value?.thinkingEnabled !== false,
    reasoningEffort,
    fastMode,
    serviceTier: requestedTier === 'priority' || fastMode ? 'priority' : null,
  };
}

export function modelRuntimeOptionsPayload(value = {}) {
  const options = normalizeModelRuntimeOptions(value);
  return {
    reasoning: options.thinkingEnabled
      ? { enabled: true, effort: options.reasoningEffort }
      : { enabled: false },
    fast: options.fastMode,
    service_tier: options.serviceTier,
  };
}

export function modelRuntimeCapabilities(model = {}) {
  const supportsReasoning = model?.reasoning !== false && model?.supportsReasoning !== false;
  return {
    reasoning: supportsReasoning,
    thinking: supportsReasoning,
    fast: model?.fast !== false && model?.supportsFast !== false,
  };
}
