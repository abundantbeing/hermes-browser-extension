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

const VALID_REASONING_EFFORTS = new Set([...MODEL_REASONING_EFFORTS, PERSISTENT_REASONING_EFFORT].map((option) => option.value));

export function modelOffersPersistentReasoning(model = {}) {
  return model?.persistentReasoning === true;
}

export function reasoningEffortOptions(model = {}) {
  return modelOffersPersistentReasoning(model)
    ? Object.freeze([...MODEL_REASONING_EFFORTS, PERSISTENT_REASONING_EFFORT])
    : MODEL_REASONING_EFFORTS;
}

export function reasoningEffortForModel(effort, model = {}) {
  return effort === PERSISTENT_REASONING_EFFORT.value && !modelOffersPersistentReasoning(model) ? 'ultra' : effort;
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
    persistent: supportsReasoning && modelOffersPersistentReasoning(model),
  };
}
