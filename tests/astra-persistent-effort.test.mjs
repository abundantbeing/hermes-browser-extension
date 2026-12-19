import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

test('every chat create and options write sends an effort the selected model accepts', () => {
  assert.doesNotMatch(sidepanel, /reasoning_effort: normalizeReasoningEffort\(settings\.reasoningEffort\)/);
  assert.equal((sidepanel.match(/reasoning_effort: reasoningEffortForModel\(normalizeReasoningEffort\(settings\.reasoningEffort\), currentSelectedModel\(\)\)/g) || []).length, 2);
  assert.match(sidepanel, /reasoning_effort: preferredOptions\.thinkingEnabled \? reasoningEffortForModel\(preferredOptions\.reasoningEffort, preferredModel\) : 'none'/);
  assert.match(sidepanel, /model_options: buildHermesModelOptions\(preferredOptions, preferredModel\)/);
  assert.match(sidepanel, /return buildHermesModelOptions\(settings, currentSelectedModel\(\)\);/);
  assert.doesNotMatch(sidepanel, /buildHermesModelOptions\((settings|preferredOptions)\)/);
});

test('the model menu offers Persistent only for the main chat on a model that offers it', () => {
  assert.match(sidepanel, /const effortOptions = roomTarget \|\| assistTarget \? MODEL_EFFORTS : reasoningEffortOptions\(currentSelectedModel\(\)\);/);
  assert.match(sidepanel, /const effortRows = effortOptions\.map\(/);
  assert.match(sidepanel, /options: effortOptions,/);
});

test('Settings keeps a Persistent card hidden until the selected model offers it', () => {
  assert.match(html, /data-runtime-effort="persistent" hidden>/);
  assert.match(sidepanel, /const offersPersistent = modelOffersPersistentReasoning\(runtimeModel\);/);
  assert.match(sidepanel, /if \(card\.dataset\.runtimeEffort === 'persistent'\) card\.hidden = !offersPersistent;/);
});
