import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHermesContextRegistry, contextFromHermesRegistry, refreshHermesContextRegistry, resetHermesContextRegistry } from '../extension/lib/hermes-context-sync.mjs';
import { normalizeHermesModels, contextAccountingSnapshot } from '../extension/lib/common.mjs';
import { modelsFromModelOptionsPayload } from '../extension/lib/model-discovery.mjs';
import { readFileSync } from 'node:fs';

const source = `
DEFAULT_CONTEXT_LENGTHS = {"future-model": 777000, "gpt-future": 1050000}
_CODEX_OAUTH_CONTEXT_FALLBACK: Dict[str, int] = {"gpt-future": 272000}
_CODEX_OAUTH_VERIFIED_ABOVE_ADVERTISED_PREFIXES: Dict[str, int] = {}
_CODEX_OAUTH_VERIFIED_ABOVE_ADVERTISED_EXACT: Dict[str, int] = {"gpt-future": 900000}
_CODEX_900K_SNAPSHOT_BASES = ("gpt-future",)
_CODEX_900K_ELIGIBLE_BASES = frozenset({*_CODEX_900K_SNAPSHOT_BASES})
CODEX_CONTEXT_VARIANT_SUFFIX = "-900k"
CONTEXT_PROBE_TIERS = [256000, 128000]
`;

test('unknown future models inherit Agent data without Browser code edits', () => {
  const registry = parseHermesContextRegistry(source);
  assert.equal(contextFromHermesRegistry({ rawModelId: 'future-model' }, registry), 777000);
  assert.equal(contextFromHermesRegistry({ rawModelId: 'gpt-future', provider: 'openai-codex' }, registry), 272000);
  assert.equal(contextFromHermesRegistry({ rawModelId: 'gpt-future-900k', provider: 'openai-codex', max_context_window: 872000 }, registry), 872000);
  assert.equal(contextFromHermesRegistry({ rawModelId: 'gpt-future-900k', provider: 'openai-codex' }, registry), 900000);
  assert.equal(contextFromHermesRegistry({ rawModelId: 'gpt-future', provider: 'openai' }, registry), 1050000);
});

test('invalid source never executes code and drops only the entries that are not literals', () => {
  assert.throws(() => parseHermesContextRegistry('DEFAULT_CONTEXT_LENGTHS = malicious()'));
  assert.throws(() => parseHermesContextRegistry('DEFAULT_CONTEXT_LENGTHS = {"a": evil()}'));
  assert.throws(() => parseHermesContextRegistry(source.replace('777000', 'evil()').replace('1050000', '1_050_000 * 2')));
  const partial = parseHermesContextRegistry(source.replace('777000', 'evil()'));
  assert.deepEqual(partial.defaults, { 'gpt-future': 1050000 });
  assert.equal(contextFromHermesRegistry({ rawModelId: 'future-model' }, partial), 0);
});

test('official refresh caches last-good data and tolerates network failure', async () => {
  resetHermesContextRegistry();
  let stored = {};
  const storage = { get: async () => stored, set: async (value) => { stored = value; } };
  const result = await refreshHermesContextRegistry({ storage, refresh: true, fetchFn: async () => ({ ok: true, text: async () => source }) });
  assert.equal(result.ok, true);
  assert.equal(contextFromHermesRegistry({ id: 'future-model' }), 777000);
  await refreshHermesContextRegistry({ storage, refresh: true, fetchFn: async () => { throw new Error('offline'); } });
  assert.equal(contextFromHermesRegistry({ id: 'future-model' }), 777000);
  resetHermesContextRegistry();
});

test('GPT 6.1 Codex base and opt-in variant use synchronized Agent rules', () => {
  const rows = ['gpt-6.1-sol', 'gpt-6.1-sol-900k'].map(id => ({ id, provider: 'openai-codex' }));
  const models = normalizeHermesModels(rows, rows[0].id);
  assert.equal(models[0].contextTokens, 500000);
  assert.equal(models[1].contextTokens, 900000);
});

test('gateway options numbers win over Browser stale-window heuristics across normalization', () => {
  const payload = { providers: [{ slug: 'openai-codex', models: [{ id: 'gpt-6-sol-900k', context_length: 272000 }] }] };
  const rows = modelsFromModelOptionsPayload(payload);
  assert.equal(normalizeHermesModels(rows, rows[0].id)[0].contextTokens, 272000);
  const capped = modelsFromModelOptionsPayload({ providers: [{ slug: 'openai-codex', models: [{ id: 'gpt-6.1-sol-900k', context_length: 872000 }] }] });
  assert.equal(normalizeHermesModels(capped, capped[0].id)[0].contextTokens, 872000);
});

test('live session effective context is never replaced by a Browser model-name heuristic', () => {
  assert.equal(contextAccountingSnapshot({ runtime: { model: 'gpt-6-sol-900k', provider: 'openai-codex', context_length: 272000 } }).contextLimitTokens, 272000);
  assert.equal(contextAccountingSnapshot({ runtime: { model: 'gpt-6.1-sol-900k', provider: 'openai-codex', context_length: 872000 } }).contextLimitTokens, 872000);
});

test('old inferred catalog cache is recalculated rather than keeping the old 256k guess', () => {
  const rows = [{ id: 'openai-codex::gpt-6.1-sol', rawModelId: 'gpt-6.1-sol', provider: 'openai-codex', source: 'cache', contextTokens: 256000 }];
  assert.equal(normalizeHermesModels(rows, rows[0].id)[0].contextTokens, 500000);
  rows[0].hermesContextTokens = 123456;
  assert.equal(normalizeHermesModels(rows, rows[0].id)[0].contextTokens, 123456);
  const reported = normalizeHermesModels([{ id: 'custom-model', provider: 'custom', context_length: 654321 }], 'custom-model');
  const cached = normalizeHermesModels(reported.map(row => ({ ...row, source: 'cache' })), 'custom-model');
  assert.equal(normalizeHermesModels(cached, 'custom-model')[0].contextTokens, 654321);
});

test('model switch reads effective window from status before falling back to catalog', () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  assert.match(source, /runtime\.context_length = runtimeContextTokens\(statusPayload\.runtime \|\| statusPayload\) \|\|/);
});

const hermesOneSource = `
DEFAULT_CONTEXT_LENGTHS = {
    "minimax-m4": 1000000, "minimax": 204800,
    "gpt-next": 1050000,  # a comment
}
_NEW_UNKNOWN_TABLE: dict[str, int] = {"anything": 1}
_CODEX_OAUTH_CONTEXT_FALLBACK: dict[str, int] = {
    "gpt-next-sol": 500_000, "gpt-next-astra": 272_000, "gpt-next-mini": 272_000,
}
CODEX_EXTENDED_CONTEXT_CAP = 900_000
_CODEX_OAUTH_STALE_ADVERTISED_FLOOR = 272_000  # lowest advertisement the offline bump may override
CODEX_CONTEXT_VARIANT_SUFFIX = "-900k"  # picker-only opt-in suffix; never sent on the wire
_CODEX_900K_SNAPSHOT_BASES = ("gpt-next-sol",)
_CODEX_900K_ELIGIBLE_BASES = frozenset({*_CODEX_900K_SNAPSHOT_BASES,
                                        "gpt-next-astra"})
CONTEXT_PROBE_TIERS = [256_000, 128_000]
`;

test('Hermes 1.0 metadata without the retired verified-bump tables still parses', () => {
  const registry = parseHermesContextRegistry(hermesOneSource);
  assert.equal(contextFromHermesRegistry({ id: 'minimax:MiniMax-M4' }, registry), 1000000);
  assert.equal(contextFromHermesRegistry({ id: 'MiniMax-M2.7', provider: 'minimax' }, registry), 204800);
  assert.equal(contextFromHermesRegistry({ id: 'gpt-next' }, registry), 1050000);
  assert.deepEqual(registry.eligibleBases, ['gpt-next-sol', 'gpt-next-astra']);
  assert.equal(registry.cap, 900000);
  assert.equal(registry.floor, 272000);
});

test('metadata missing every optional name falls back to Hermes defaults instead of throwing', () => {
  const registry = parseHermesContextRegistry('DEFAULT_CONTEXT_LENGTHS = {"brand-new-model": 2000000}');
  assert.equal(contextFromHermesRegistry({ id: 'brand-new-model' }, registry), 2000000);
  assert.deepEqual(registry.codex, {});
  assert.equal(registry.suffix, '-900k');
  assert.equal(registry.fallback, 256000);
  assert.equal(contextFromHermesRegistry({ id: 'gpt-next-sol-900k', provider: 'openai-codex' }, registry), 0);
});

test('Codex -900k variants follow the Hermes 1.0 extended-window rule', () => {
  const registry = parseHermesContextRegistry(hermesOneSource);
  const codex = (id, extra = {}) => contextFromHermesRegistry({ id, provider: 'openai-codex', ...extra }, registry);
  assert.equal(codex('gpt-next-sol'), 500000);
  assert.equal(codex('gpt-next-sol-900k'), 900000);
  assert.equal(codex('gpt-next-sol-2027-01-02-900k'), 900000);
  assert.equal(codex('gpt-next-astra-900k'), 900000);
  assert.equal(codex('gpt-next-mini-900k'), 272000);
  assert.equal(codex('gpt-next-sol-900k', { max_context_window: 872000 }), 872000);
  assert.equal(codex('gpt-next-mini-900k', { max_context_window: 872000 }), 272000);
  assert.equal(codex('gpt-next-mini-900k', { context_window: 272000, max_context_window: 872000 }), 872000);
  assert.equal(codex('gpt-next-sol-900k', { max_context_window: 400000 }), 400000);
});

test('a live refresh from Hermes 1.0 metadata replaces the bundled snapshot', async () => {
  resetHermesContextRegistry();
  const storage = { get: async () => ({}), set: async () => {} };
  const result = await refreshHermesContextRegistry({ storage, refresh: true, fetchFn: async () => ({ ok: true, text: async () => hermesOneSource }) });
  assert.equal(result.source, 'hermes-upstream');
  assert.equal(contextFromHermesRegistry({ id: 'gpt-next' }), 1050000);
  resetHermesContextRegistry();
});

test('the bundled snapshot carries the windows Hermes main ships for new models', () => {
  const rows = [
    { id: 'minimax::MiniMax-M4', rawModelId: 'MiniMax-M4', provider: 'minimax' },
    { id: 'openai::gpt-6.2-sol', rawModelId: 'gpt-6.2-sol', provider: 'openai' },
    { id: 'anthropic::claude-mythos-1', rawModelId: 'claude-mythos-1', provider: 'anthropic' },
    { id: 'openai-codex::gpt-6.2-astra-900k', rawModelId: 'gpt-6.2-astra-900k', provider: 'openai-codex' },
  ];
  assert.deepEqual(normalizeHermesModels(rows, rows[0].id).map(model => model.contextTokens), [1000000, 1050000, 1000000, 900000]);
});

test('model ids match Hermes keys the way Hermes does: dotted versions and boundary families', () => {
  const registry = parseHermesContextRegistry(`
DEFAULT_CONTEXT_LENGTHS = {"glm-5.3": 1048576, "glm": 128000, "solar-pro3": 131072, "solar-mini": 32768, "solar-": 524288}
_BOUNDARY_MATCHED_KEY_PREFIXES = ("solar-",)
`);
  assert.deepEqual(registry.boundaryPrefixes, ['solar-']);
  const window = id => contextFromHermesRegistry({ id }, registry);
  assert.equal(window('z-ai/glm-5-3'), 1048576);
  assert.equal(window('glm-5.3'), 1048576);
  assert.equal(window('upstage/solar-pro-3'), 131072);
  assert.equal(window('solar-mini'), 32768);
  assert.equal(window('solar-mini4'), 524288);
  assert.equal(window('glm-4'), 128000);
});

test('computed values with nested brackets are skipped without hiding later models', () => {
  const registry = parseHermesContextRegistry(`
DEFAULT_CONTEXT_LENGTHS = {
    "minimax": 204800,
    "computed": lookup({"limit": 123456}, [1, 2]),
    "minimax-m4": 1000000,  # a } in a comment
    "odd}key": 5, "tuple": (1, 2),
}
_CODEX_900K_SNAPSHOT_BASES = ("gpt-next-sol", helper("x)"), "gpt-next-luna")
`);
  assert.deepEqual(registry.defaults, { minimax: 204800, 'minimax-m4': 1000000, 'odd}key': 5 });
  assert.deepEqual(registry.snapshotBases, ['gpt-next-sol', 'gpt-next-luna']);
  assert.equal(contextFromHermesRegistry({ id: 'MiniMax-M4' }, registry), 1000000);
});

test('a Codex -900k window never exceeds the catalog ceiling, even when the static fallback is higher', () => {
  const ceiling = extra => contextFromHermesRegistry({ id: 'gpt-6.1-sol-900k', provider: 'openai-codex', ...extra });
  assert.ok(ceiling({ max_context_window: 400000 }) <= 400000);
  assert.equal(ceiling({ max_context_window: 400000 }), 400000);
  assert.equal(ceiling({ max_context_window: 872000 }), 872000);
  assert.equal(ceiling({ context_window: 272000, max_context_window: 872000 }), 872000);
  assert.equal(ceiling({ context_window: 500000, max_context_window: 400000 }), 400000);
  assert.equal(ceiling({ context_window: 500000, max_context_window: 872000 }), 872000);
  assert.equal(ceiling({}), 900000);
  assert.equal(contextFromHermesRegistry({ id: 'gpt-6.1-sol', provider: 'openai-codex', max_context_window: 400000 }), 500000);
});
