import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MODEL_REASONING_EFFORTS,
  clampReasoningEffort,
  declaredReasoningEfforts,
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

const values = (options) => options.map((option) => option.value);
const ledger = Object.freeze({ id: 'ledger', reasoningEfforts: ['none', 'low', 'medium', 'high'] });
const quill = Object.freeze({ id: 'quill', reasoningEfforts: ['low', 'high', 'max'] });
const scout = Object.freeze({ id: 'scout', reasoningEfforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] });
const astra = Object.freeze({ id: 'astra', persistentReasoning: true });

test('declared levels are read in Hermes ladder order, without the Thinking-off value or unknown names', () => {
  assert.deepEqual(declaredReasoningEfforts(['MAX', ' low ', 'none', 'xhigh', 'turbo', 'low', 'minimal']), ['minimal', 'low', 'xhigh', 'max']);
  assert.deepEqual(declaredReasoningEfforts(undefined), []);
  assert.deepEqual(declaredReasoningEfforts('low,high'), []);
});

test('a model that declares its levels offers exactly those, Minimal to Ultra order', () => {
  assert.deepEqual(values(reasoningEffortOptions(ledger)), ['low', 'medium', 'high']);
  assert.deepEqual(values(reasoningEffortOptions(quill)), ['low', 'high', 'max']);
  assert.deepEqual(values(reasoningEffortOptions(scout)), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(values(reasoningEffortOptions({ reasoningEfforts: ['max', 'minimal', 'medium'] })), ['minimal', 'medium', 'max']);
});

test('a model with no declared levels offers the full ladder, as the Hermes desktop picker does', () => {
  assert.equal(reasoningEffortOptions({ id: 'muse' }), MODEL_REASONING_EFFORTS);
  assert.equal(reasoningEffortOptions({ reasoningEfforts: [] }), MODEL_REASONING_EFFORTS);
  assert.equal(reasoningEffortOptions({ reasoningEfforts: ['none'] }), MODEL_REASONING_EFFORTS);
  assert.deepEqual(values(MODEL_REASONING_EFFORTS), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
});

test('Persistent stays on GPT 6.3 Astra alone, even when another model lists it', () => {
  assert.deepEqual(values(reasoningEffortOptions(astra)), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
  assert.deepEqual(values(reasoningEffortOptions({ reasoningEfforts: ['low', 'high', 'persistent'] })), ['low', 'high']);
  assert.deepEqual(values(reasoningEffortOptions({ ...ledger, persistentReasoning: true, reasoningEfforts: ['low', 'high', 'persistent'] })), ['low', 'high', 'persistent']);
});

test('a level above the model\'s top drops to its highest one', () => {
  assert.equal(reasoningEffortForModel('max', ledger), 'high');
  assert.equal(reasoningEffortForModel('ultra', ledger), 'high');
  assert.equal(reasoningEffortForModel('persistent', ledger), 'high');
  assert.equal(reasoningEffortForModel('ultra', scout), 'max');
  assert.equal(reasoningEffortForModel('persistent', {}), 'ultra');
});

test('a level below the model\'s floor rises to its lowest one', () => {
  assert.equal(reasoningEffortForModel('minimal', ledger), 'low');
  assert.equal(reasoningEffortForModel('minimal', quill), 'low');
  assert.equal(reasoningEffortForModel('minimal', { reasoningEfforts: ['high', 'max'] }), 'high');
});

test('a level inside a gap takes the nearest weaker level, never a costlier one', () => {
  assert.equal(reasoningEffortForModel('medium', quill), 'low');
  assert.equal(reasoningEffortForModel('xhigh', quill), 'high');
  assert.equal(clampReasoningEffort('xhigh', reasoningEffortOptions({ reasoningEfforts: ['low', 'medium', 'max'] })), 'medium');
});

test('a level the model has is sent as is', () => {
  for (const level of ['low', 'medium', 'high']) assert.equal(reasoningEffortForModel(level, ledger), level);
  assert.equal(reasoningEffortForModel('minimal', scout), 'minimal');
  assert.equal(reasoningEffortForModel('ultra', {}), 'ultra');
});

test('the saved pick comes back on a model that has it, and the switch writes only when the sent level changes', () => {
  const saved = { thinkingEnabled: true, reasoningEffort: 'max', fastMode: false, serviceTier: null };
  assert.equal(modelOptionsForModel(saved, ledger).reasoningEffort, 'high');
  assert.equal(saved.reasoningEffort, 'max');
  assert.equal(modelOptionsForModel(saved, scout), saved);
  assert.equal(reasoningEffortMovesWithModel('max', scout, ledger), true);
  assert.equal(reasoningEffortMovesWithModel('max', ledger, scout), true);
  assert.equal(reasoningEffortMovesWithModel('high', scout, ledger), false);
  assert.equal(reasoningEffortMovesWithModel('max', ledger, { reasoningEfforts: ['low', 'high'] }), false);
});

test('the model list keeps the declared reasoning levels from the catalog row', async () => {
  const { normalizeHermesModels } = await import('../extension/lib/common.mjs');
  const [ledgerRow, museRow] = normalizeHermesModels({
    data: [
      { id: 'ledger-7b', provider: 'local', reasoningEfforts: ['low', 'medium', 'high'] },
      { id: 'muse-1', provider: 'local', reasoningEfforts: 'low' },
    ],
  }, 'local::ledger-7b');
  assert.deepEqual(ledgerRow.reasoningEfforts, ['low', 'medium', 'high']);
  assert.equal(Object.hasOwn(museRow, 'reasoningEfforts'), false);
});

test('options built for a declared model send the level its picker shows', async () => {
  const common = await import('../extension/lib/common.mjs');
  const built = common.buildHermesModelOptions({ reasoningEffort: 'max', thinkingEnabled: true }, ledger);
  assert.equal(built.reasoning_effort, 'high');
  assert.deepEqual(built.reasoning, { enabled: true, effort: 'high' });
  assert.equal(built.reasoning_effort, reasoningEffortForModel('max', ledger));
});

test('a model marked with persistent reasoning keeps Persistent when its declared levels leave it out', () => {
  const model = { rawModelId: 'gpt-6.3-astra', persistentReasoning: true, reasoningEfforts: ['low', 'high', 'ultra'] };
  assert.deepEqual(reasoningEffortOptions(model).map((option) => option.value), ['low', 'high', 'ultra', 'persistent']);
  assert.equal(reasoningEffortForModel('persistent', model), 'persistent');
  assert.equal(reasoningEffortForModel('max', model), 'high');
  const unmarked = { rawModelId: 'orbit', reasoningEfforts: ['low', 'high', 'persistent'] };
  assert.deepEqual(reasoningEffortOptions(unmarked).map((option) => option.value), ['low', 'high']);
  assert.equal(reasoningEffortForModel('persistent', unmarked), 'high');
});
