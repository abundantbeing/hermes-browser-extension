import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MODEL_REASONING_EFFORTS,
  PERSISTENT_REASONING_EFFORT,
  REASONING_EFFORT_CHOICES,
  modelOffersPersistentReasoning,
  modelOptionsForModel,
  modelRuntimeCapabilities,
  modelRuntimeOptionsPayload,
  normalizeModelRuntimeOptions,
  reasoningEffortForModel,
  reasoningEffortMovesWithModel,
  reasoningEffortOptions,
} from '../extension/lib/model-runtime-options.mjs';

test('Hermes surfaces expose all seven reasoning effort levels and preserve distinct Extra High, Max, and Ultra values', () => {
  assert.deepEqual(
    MODEL_REASONING_EFFORTS.map((option) => option.label),
    ['Minimal', 'Low', 'Medium', 'High', 'Extra High', 'Max', 'Ultra'],
  );
  assert.equal(normalizeModelRuntimeOptions({ reasoningEffort: 'extra-high' }).reasoningEffort, 'xhigh');
  assert.equal(normalizeModelRuntimeOptions({ reasoningEffort: 'max' }).reasoningEffort, 'max');
  assert.equal(normalizeModelRuntimeOptions({ reasoningEffort: 'ultra' }).reasoningEffort, 'ultra');
  assert.deepEqual(modelRuntimeOptionsPayload({ reasoningEffort: 'ultra', thinkingEnabled: true, fastMode: true }), {
    reasoning: { enabled: true, effort: 'ultra' },
    fast: true,
    service_tier: 'priority',
  });
});

test('model runtime controls respect explicitly unavailable capabilities without hiding unknown-provider controls', () => {
  assert.deepEqual(modelRuntimeCapabilities({ reasoning: false, fast: false }), {
    reasoning: false,
    thinking: false,
    fast: false,
  });
  assert.deepEqual(modelRuntimeCapabilities({}), {
    reasoning: true,
    thinking: true,
    fast: true,
  });
});

test('Persistent is offered only for a model Hermes marks with persistent reasoning', () => {
  const astra = { rawModelId: 'gpt-6.3-astra', persistentReasoning: true };
  const relayAstra = { rawModelId: 'gpt-6.3-astra' };
  assert.equal(modelOffersPersistentReasoning(astra), true);
  assert.equal(modelOffersPersistentReasoning(relayAstra), false);
  assert.equal(modelOffersPersistentReasoning({ rawModelId: 'gpt-6.3-astra', persistentReasoning: 'true' }), false);
  assert.deepEqual(reasoningEffortOptions(astra).map((option) => option.value),
    [...MODEL_REASONING_EFFORTS.map((option) => option.value), 'persistent']);
  assert.equal(reasoningEffortOptions(relayAstra), MODEL_REASONING_EFFORTS);
  assert.equal(PERSISTENT_REASONING_EFFORT.label, 'Persistent');
});

test('a saved Persistent effort is kept, and sent as Ultra to a model that does not offer it', () => {
  assert.equal(normalizeModelRuntimeOptions({ reasoningEffort: 'persistent' }).reasoningEffort, 'persistent');
  assert.equal(reasoningEffortForModel('persistent', { persistentReasoning: true }), 'persistent');
  assert.equal(reasoningEffortForModel('persistent', {}), 'ultra');
  assert.equal(reasoningEffortForModel('persistent', null), 'ultra');
  assert.equal(reasoningEffortForModel('high', {}), 'high');
});

test('the model list keeps the Persistent mark from the catalog row', async () => {
  const { normalizeHermesModels } = await import('../extension/lib/common.mjs');
  const [astra, sol] = normalizeHermesModels({
    data: [
      { id: 'gpt-6.3-astra', provider: 'openai-codex', persistentReasoning: true },
      { id: 'gpt-6.1-sol', provider: 'openai-codex', persistentReasoning: 'yes' },
    ],
  }, 'openai-codex::gpt-6.3-astra');
  assert.equal(astra.persistentReasoning, true);
  assert.equal(Object.hasOwn(sol, 'persistentReasoning'), false);
});

test('Persistent from Hermes is shown as Persistent, and sent only where the model offers it', async () => {
  const common = await import('../extension/lib/common.mjs');
  assert.equal(common.normalizeReasoningEffort('persistent'), 'persistent');
  assert.equal(common.reasoningEffortLabel('persistent'), 'Persistent');
  assert.equal(common.reasoningEffortShortLabel('persistent'), 'Persist');
  assert.equal(common.normalizeAcknowledgedModelOptions({ reasoning: { enabled: true, effort: 'persistent' } }).reasoningEffort, 'persistent');
  assert.equal(common.buildHermesModelOptions({ reasoningEffort: 'persistent' }, { persistentReasoning: true }).reasoning_effort, 'persistent');
  assert.deepEqual(common.buildHermesModelOptions({ reasoningEffort: 'persistent' }, { rawModelId: 'gpt-6.1-sol' }).reasoning, { enabled: true, effort: 'ultra' });
  assert.equal(common.buildHermesModelOptions({ reasoningEffort: 'persistent', thinkingEnabled: false }).reasoning_effort, 'none');
});

test('options sent for a model carry the effort that model accepts', () => {
  const saved = { thinkingEnabled: true, reasoningEffort: 'persistent', fastMode: true, serviceTier: 'priority' };
  assert.deepEqual(modelOptionsForModel(saved, {}), { ...saved, reasoningEffort: 'ultra' });
  assert.equal(modelOptionsForModel(saved, { persistentReasoning: true }), saved);
  assert.equal(modelOptionsForModel(null, {}), null);
  assert.equal(saved.reasoningEffort, 'persistent');
});

test('a model switch moves the effort only when one model offers Persistent and the other does not', () => {
  const atlas = { persistentReasoning: true };
  assert.equal(reasoningEffortMovesWithModel('persistent', atlas, {}), true);
  assert.equal(reasoningEffortMovesWithModel('persistent', {}, atlas), true);
  assert.equal(reasoningEffortMovesWithModel('persistent', {}, null), false);
  assert.equal(reasoningEffortMovesWithModel('high', atlas, {}), false);
});

test('one frozen list holds every effort, Persistent last', () => {
  assert.ok(Object.isFrozen(REASONING_EFFORT_CHOICES));
  assert.deepEqual(REASONING_EFFORT_CHOICES.map((option) => option.value), [...MODEL_REASONING_EFFORTS.map((option) => option.value), 'persistent']);
  assert.equal(reasoningEffortOptions({ persistentReasoning: true }), REASONING_EFFORT_CHOICES);
});
