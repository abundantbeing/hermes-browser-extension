import fs from 'node:fs';
import path from 'node:path';

export const NATIVE_SCRIPTS = Object.freeze({
  ar: /\p{Script=Arabic}/u,
  hi: /\p{Script=Devanagari}/u,
  ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko: /\p{Script=Hangul}/u,
  ru: /\p{Script=Cyrillic}/u,
  th: /\p{Script=Thai}/u,
  uk: /\p{Script=Cyrillic}/u,
  'zh-CN': /\p{Script=Han}/u,
  'zh-TW': /\p{Script=Han}/u,
});

export function readSameAsEnglishList() {
  return JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'i18n-same-as-english.json'), 'utf8'));
}

export function comparableText(value) {
  return String(value ?? '')
    .replace(/\{[A-Za-z][A-Za-z0-9_]*\}/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function flattenMessages(catalog) {
  const flat = {};
  for (const [key, value] of Object.entries(catalog || {})) {
    if (typeof value === 'string') flat[key] = value;
    else for (const [part, text] of Object.entries(value || {})) flat[`${key}#${part}`] = text;
  }
  return flat;
}

function isWords(text) {
  return /\p{L}{2}/u.test(text);
}

export function findUntranslated({ english, catalog, locale, sameAsEnglish }) {
  const source = flattenMessages(english);
  const translated = flattenMessages(catalog);
  const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  const names = new Set((sameAsEnglish.names || []).map(comparableText));
  const words = new Set((sameAsEnglish.words?.[locale] || []).map(comparableText));
  const used = new Set();
  const problems = [];
  const allowed = (text) => {
    const plain = comparableText(text);
    if (names.has(plain) || words.has(plain)) {
      used.add(plain);
      return true;
    }
    return false;
  };
  for (const [key, text] of Object.entries(source)) {
    const plural = key.split('#')[1];
    const value = translated[key];
    if (value === undefined || !String(value).trim()) {
      if (plural && !forms.includes(plural)) continue;
      problems.push({ key, text, problem: 'missing' });
      continue;
    }
    if (!isWords(comparableText(value)) || allowed(value)) continue;
    if (comparableText(value) === comparableText(text)) problems.push({ key, text, problem: 'still English' });
    else if (NATIVE_SCRIPTS[locale] && !NATIVE_SCRIPTS[locale].test(value)) problems.push({ key, text: value, problem: 'not in this language' });
  }
  return { problems, used };
}
