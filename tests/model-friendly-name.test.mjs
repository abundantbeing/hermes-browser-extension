import assert from 'node:assert/strict';
import { test } from 'node:test';

import { JSDOM } from 'jsdom';

import { modelDisplayName } from '../extension/lib/common.mjs';
import { modelLogoKey } from '../extension/lib/model-logos.mjs';
import { modelMenuSections, modelSearchText, renderModelMenuSections } from '../extension/lib/model-menu-list.mjs';
import {
  NAMED_GPT_MODELS,
  friendlyModelName,
  friendlyModelParts,
  isNamedGptModel,
  shortGptModelName,
  shownModelName,
} from '../extension/lib/model-friendly-name.mjs';
import { replyModelLabel } from '../extension/lib/reply-header.mjs';
import { buildRoomAgentMenu } from '../extension/lib/room-agent-menu.mjs';

test('the provider prefix and dashes never reach the friendly name', () => {
  assert.equal(
    friendlyModelName('claude-subscription-directsdk-experimental/claude-sonnet-5-5[1m]'),
    'Sonnet 5.5 1M',
  );
  assert.equal(friendlyModelName('claude-haiku-5-5[1m]'), 'Haiku 5.5 1M');
  assert.equal(friendlyModelName('claude-opus-5-5[1m]'), 'Opus 5.5 1M');
});

test('a date pin is dropped and the version keeps its dots', () => {
  assert.equal(friendlyModelName('claude-sonnet-4-5-20250929'), 'Sonnet 4.5');
});

test('the context window is a quiet tag, separate from the name', () => {
  assert.deepEqual(friendlyModelParts('claude-sonnet-5-5[1m]'), { name: 'Sonnet 5.5', tag: '1M' });
});

test('gemini, gpt, o-series and vendor casing read as people write them', () => {
  assert.equal(friendlyModelName('gemini-3.8-flash-high'), 'Gemini 3.8 Flash High');
  assert.equal(friendlyModelName('gpt-6.1-sol'), 'Sol 6.1');
  assert.equal(friendlyModelName('o4-mini'), 'o4 Mini');
  assert.equal(friendlyModelName('z-ai/glm-5.3-flash'), 'GLM 5.3 Flash');
});

test('an empty id reads as "No model" instead of an empty chip', () => {
  assert.equal(friendlyModelName(''), 'No model');
});

const NAMED = Object.freeze({
  'gpt-5.6-luna': 'Luna 5.6',
  'gpt-6.1-sol': 'Sol 6.1',
  'gpt-6.1-terra': 'Terra 6.1',
  'gpt-6-astra': 'Astra 6',
  'gpt-6.3-astra': 'Astra 6.3',
});

const RAW_OR_LONG = /gpt[- ]?\d+(?:\.\d+)?[- ](?:luna|terra|sol|astra)\b|gpt[- ](?:luna|terra|sol|astra)/i;

test('named GPT models show only their name and version', () => {
  assert.deepEqual(NAMED_GPT_MODELS, ['Luna', 'Terra', 'Sol', 'Astra']);
  for (const [id, name] of Object.entries(NAMED)) {
    assert.equal(friendlyModelName(id), name);
    assert.equal(shortGptModelName(id), name);
    assert.equal(isNamedGptModel(id), true);
  }
});

test('Hermes labels and provider-prefixed ids come out the same', () => {
  for (const label of ['GPT-6.3 Astra', 'gpt 6.3 astra', 'openai/gpt-6.3-astra', 'openai-codex::gpt-6.3-astra', 'openai: GPT-6.3 Astra']) {
    assert.equal(friendlyModelName(label), 'Astra 6.3', label);
    assert.equal(shownModelName(label), 'Astra 6.3', label);
  }
});

test('Bedrock ids drop their region, maker and version marks like any other provider prefix', () => {
  assert.equal(friendlyModelName('openai.gpt-6-astra'), 'Astra 6');
  assert.equal(shortGptModelName('openai.gpt-6.1-sol'), 'Sol 6.1');
  assert.equal(friendlyModelName('us.anthropic.claude-sonnet-5'), 'Sonnet 5');
  assert.equal(friendlyModelName('us.anthropic.claude-opus-4-6-v1:0'), 'Opus 4.6');
  assert.equal(friendlyModelName('us.anthropic.claude-haiku-4-5-20251001-v1:0'), 'Haiku 4.5');
  assert.equal(friendlyModelName('amazon.nova-pro-v1:0'), 'Nova Pro');
  assert.equal(friendlyModelName('deepseek-v3'), 'DeepSeek V3');
});

test('variant tags stay at the end of a short name', () => {
  assert.equal(friendlyModelName('gpt-6.1-sol-fast'), 'Sol 6.1 Fast');
  assert.equal(friendlyModelName('GPT-6.1 Sol Fast'), 'Sol 6.1 Fast');
  assert.equal(friendlyModelName('gpt-6.3-astra[1m]'), 'Astra 6.3 1M');
  assert.equal(friendlyModelName('gpt-5.6-luna-20260101'), 'Luna 5.6');
});

test('other GPT models and other makers keep their names', () => {
  assert.equal(friendlyModelName('gpt-5.5'), 'GPT 5.5');
  assert.equal(friendlyModelName('gpt-5.5-mini'), 'GPT 5.5 Mini');
  assert.equal(shortGptModelName('gpt-5.5'), '');
  assert.equal(shortGptModelName('gpt-solar-1'), '');
  assert.equal(shownModelName('claude-opus-5-5'), 'claude-opus-5-5');
  assert.equal(modelDisplayName({ label: 'Claude Opus 5.5', provider: 'anthropic' }), 'Claude Opus 5.5');
  assert.equal(modelDisplayName({ label: 'GPT 5.5 Mini', provider: 'openai' }), 'GPT 5.5 Mini');
});

test('every drawn model name uses the short form while ids, search and logos keep the full id', () => {
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  const models = Object.keys(NAMED).map((raw) => ({ id: `openai-codex::${raw}`, rawModelId: raw, label: `GPT-${raw.slice(4).replace(/-([a-z])/, (_, c) => ` ${c.toUpperCase()}`)}`, provider: 'openai-codex', providerLabel: 'OpenAI Codex' }));
  for (const model of models) {
    const expected = NAMED[model.rawModelId];
    assert.equal(modelDisplayName(model), expected);
    assert.equal(modelDisplayName({ ...model, label: '' }), expected);
    assert.equal(replyModelLabel(model.rawModelId), expected);
    assert.equal(replyModelLabel(model.id), expected);
    assert.equal(modelLogoKey(model), 'openai');
    assert.equal(modelLogoKey({ label: expected }), 'openai');
    assert.match(modelSearchText(model, friendlyModelName(model.rawModelId)), /gpt/);
    assert.match(modelSearchText(model, friendlyModelName(model.rawModelId)), /openai/);
  }
  const container = doc.createElement('div');
  const displayName = (model) => friendlyModelName(model.rawModelId || model.id);
  renderModelMenuSections({ doc, container, sections: modelMenuSections({ models, displayName }), displayName, selectedId: models[4].id });
  const text = container.textContent;
  for (const name of Object.values(NAMED)) assert.match(text, new RegExp(`${name.replace('.', '\\.')}(?![0-9.])`));
  assert.doesNotMatch(text, RAW_OR_LONG);
  assert.equal(container.querySelector('[data-model-id="openai-codex::gpt-6.3-astra"]').dataset.modelId, 'openai-codex::gpt-6.3-astra');
  assert.match(container.querySelector('[data-model-id="openai-codex::gpt-6.3-astra"] .model-row-pick').title, /gpt-6\.3-astra/);
  assert.equal(modelMenuSections({ models, displayName, query: 'gpt astra' })[0].rows.length, 2);
  const menu = buildRoomAgentMenu(doc, {
    member: { name: 'scout', title: 'Scout' },
    state: { model: 'openai/gpt-6.3-astra', scope: 'profile', enabled: true, reason: '', canReset: false },
    modelLabel: friendlyModelName,
  });
  assert.match(menu.textContent, /Astra 6\.3/);
  assert.doesNotMatch(menu.textContent, RAW_OR_LONG);
});

test('no panel source draws a named GPT model without the short-name rule', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  for (const pattern of [
    /option\(id, id\)/,
    /option\(selected, selected\)/,
    /\$\{read\.model\}/,
    /\$\{profile\.model\}/,
    /\$\{active\.model\}/,
    /meta\.textContent = \[profile\.model,/,
    /model: result\.model \|\| modelId \}\)/,
    /String\(settings\.model \|\| ''\)\.trim\(\);\n\s*nameEl\.textContent/,
  ]) assert.doesNotMatch(source, pattern, String(pattern));
});
