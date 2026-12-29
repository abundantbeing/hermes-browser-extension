// Friendly model names for the chip, session rows, and headers. Ported from the
// Hermes mobile app's ModelNames.displayParts (core/model/ModelNames.kt) so the
// two clients read the same. The provider prefix, dashes, and date pins are
// dropped; the context window becomes a quiet tag; variant tags are kept so
// distinct ids never collapse.

const DATE_PIN = /-\d{8}$/;
const DATE_SUFFIX = /-(\d{8}|\d{4}-\d{2}-\d{2})$/;
const CONTEXT_TAG = /\[(\d+[mk])]$/i;
const VARIANT_TAGS = [
  [/-fast$/i, 'Fast'],
  [/-flash$/i, 'Flash'],
  [/-thinking$/i, 'Thinking'],
  [/-preview$/i, 'Preview'],
  [/-latest$/i, 'Latest'],
];
const QUANT = /-(?:UD-)?(Q\d(?:_[A-Z0-9]+)*|IQ\d(?:_[A-Z0-9]+)*|F16|BF16)$/i;
const INSTRUCT_MARKER = /-(?:Instruct|Chat)(?:-\d{4})?$/i;
const VENDOR_CASING = [
  [/\bDeepseek\b/g, 'DeepSeek'],
  [/\bGlm\b/g, 'GLM'],
  [/\bMinimax\b/g, 'MiniMax'],
  [/\bOpenai\b/g, 'OpenAI'],
  [/\bErnie\b/g, 'ERNIE'],
  [/\bMimo\b/g, 'MiMo'],
  [/\bBge\b/g, 'BGE'],
  [/\bVl\b/g, 'VL'],
  [/\bIt\b/g, 'IT'],
  [/\bFp8\b/g, 'FP8'],
  [/\bAi\b/g, 'AI'],
];
const PARAMETER_COUNT = /\b(a?)(\d+(?:\.\d+)?)b\b/gi;

export const NAMED_GPT_MODELS = Object.freeze(['Luna', 'Terra', 'Sol', 'Astra']);
const NAMED_GPT_WORDS = NAMED_GPT_MODELS.map((name) => name.toLowerCase()).join('|');
const NAMED_GPT_VERSION_FIRST = new RegExp(`^gpt-?(\\d+(?:\\.\\d+)*)-(${NAMED_GPT_WORDS})(?=[-[]|$)`, 'i');
const NAMED_GPT_NAME_FIRST = new RegExp(`^gpt-(${NAMED_GPT_WORDS})-(\\d+(?:\\.\\d+)*)(?=[-[]|$)`, 'i');

const BEDROCK_REGIONS = new Set(['us', 'eu', 'apac', 'ap', 'au', 'ca', 'jp', 'global', 'us-gov']);
const BEDROCK_MAKERS = new Set(['ai21', 'amazon', 'anthropic', 'cohere', 'deepseek', 'google', 'meta', 'minimax', 'mistral', 'moonshot', 'nvidia', 'openai', 'qwen', 'stability', 'twelvelabs', 'writer']);

function withoutBedrockMarks(id) {
  const parts = id.split('.');
  const [first = '', second = ''] = parts;
  const start = parts.length > 2 && BEDROCK_REGIONS.has(first.toLowerCase()) ? 1 : 0;
  const maker = start ? second : first;
  if (parts.length - start < 2 || !BEDROCK_MAKERS.has(maker.toLowerCase())) return id;
  const model = parts.slice(start + 1).join('.');
  const colon = model.lastIndexOf(':');
  const unrevised = colon > 0 && /^\d+$/.test(model.slice(colon + 1)) ? model.slice(0, colon) : model;
  return unrevised.replace(/-v\d+$/i, '');
}

function baseModelId(id) {
  const text = String(id || '').trim();
  const slash = text.lastIndexOf('/');
  const bare = slash >= 0 ? text.slice(slash + 1) : text;
  const tail = withoutBedrockMarks(bare);
  const colon = tail.lastIndexOf(':');
  const base = colon >= 0 && /^gpt/i.test(tail.slice(colon + 1).trim()) ? tail.slice(colon + 1).trim() : tail;
  return /^gpt[\s-]/i.test(base) ? base.replace(/\s+/g, '-') : base;
}

function namedGptParts(base) {
  const versionFirst = base.match(NAMED_GPT_VERSION_FIRST);
  if (versionFirst) return { name: versionFirst[2], version: versionFirst[1], rest: base.slice(versionFirst[0].length) };
  const nameFirst = base.match(NAMED_GPT_NAME_FIRST);
  if (nameFirst) return { name: nameFirst[1], version: nameFirst[2], rest: base.slice(nameFirst[0].length) };
  return null;
}

function namedGptName(base) {
  const parts = namedGptParts(base);
  if (!parts) return '';
  const name = NAMED_GPT_MODELS.find((entry) => entry.toLowerCase() === parts.name.toLowerCase()) || parts.name;
  const rest = applyVendorCasing(titleCaseWords(parts.rest.replace(/-/g, ' ')));
  return [name, parts.version, rest].filter(Boolean).join(' ');
}

function titleCaseWords(text) {
  return text.replace(/\b\w/g, (ch) => ch.toUpperCase()).trim();
}

function applyVendorCasing(text) {
  let cased = text.replace(PARAMETER_COUNT, (_, a, n) => `${a.toUpperCase()}${n}B`);
  for (const [pattern, replacement] of VENDOR_CASING) cased = cased.replace(pattern, replacement);
  return cased;
}

function prettifyModelBase(base) {
  if (/^claude-/i.test(base)) {
    // Anthropic ids spell the version with hyphens (haiku-4-5); the name is dotted.
    const rest = base.replace(/^claude-/i, '').replace(/(\d)-(?=\d)/g, '$1.').replace(/-/g, ' ');
    return applyVendorCasing(titleCaseWords(rest));
  }
  if (/^gpt-/i.test(base)) {
    const named = namedGptName(base);
    if (named) return named;
    return applyVendorCasing(titleCaseWords(`GPT ${base.replace(/^gpt-/i, '').replace(/-/g, ' ')}`));
  }
  if (/^o\d/i.test(base)) {
    return `o${applyVendorCasing(titleCaseWords(base.slice(1).replace(/-/g, ' ')))}`;
  }
  if (/^gemini-/i.test(base)) {
    return applyVendorCasing(titleCaseWords(`Gemini ${base.replace(/^gemini-/i, '')}`.replace(/-/g, ' ')));
  }
  return applyVendorCasing(titleCaseWords(base.replace(/-/g, ' ')));
}

// Returns { name, tag } so a row can show the tag quieter than the name.
export function friendlyModelParts(id) {
  let base = baseModelId(id);
  const tags = [];
  for (const [pattern, label] of VARIANT_TAGS) {
    if (pattern.test(base)) {
      tags.push(label);
      base = base.replace(pattern, '');
      break;
    }
  }
  const quant = base.match(QUANT);
  if (quant) {
    tags.push(quant[1].split('_')[0].toUpperCase());
    base = base.slice(0, quant.index);
    base = base.replace(INSTRUCT_MARKER, '');
  }
  const context = base.match(CONTEXT_TAG);
  if (context) {
    tags.push(context[1].toUpperCase());
    base = base.slice(0, context.index);
  }
  base = base.replace(DATE_PIN, '').replace(DATE_SUFFIX, '');
  const name = prettifyModelBase(base) || String(id || '').trim() || 'No model';
  return { name, tag: tags.join(' ') };
}

export function friendlyModelName(id) {
  const { name, tag } = friendlyModelParts(id);
  return tag ? `${name} ${tag}` : name;
}

export function isNamedGptModel(id) {
  return Boolean(namedGptParts(baseModelId(id)));
}

export function shortGptModelName(id) {
  return isNamedGptModel(id) ? friendlyModelName(id) : '';
}

export function shownModelName(id) {
  return shortGptModelName(id) || String(id || '').trim();
}
