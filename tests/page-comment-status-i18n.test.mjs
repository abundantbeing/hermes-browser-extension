import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import english from '../extension/lib/locales/en.mjs';
import { createI18nRuntime } from '../extension/lib/i18n.mjs';
import { loadLocaleMessages, SUPPORTED_LOCALES } from '../extension/lib/i18n-registry.mjs';

const js = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const otherLocales = SUPPORTED_LOCALES.map((locale) => locale.id).filter((id) => id !== 'en');

const PAGE_COMMENT_FUNCTIONS = [
  'startElementPick',
  'applyPickedElementResult',
  'commitPageCommentFromCard',
  'cancelPageCommentCard',
  'startPageCommentOverlay',
  'sendPageComments',
  'startPageAnnotation',
  'cancelPageAnnotationSelection',
  'flushPageAnnotationsToComposer',
];

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function pageCommentStatusCopy() {
  const copy = new Set();
  for (const name of PAGE_COMMENT_FUNCTIONS) {
    const source = functionSource(name);
    for (const [, args] of source.matchAll(/setStatus\(\s*'(?:ok|warn|error)'\s*,([\s\S]*?)\);/g)) {
      for (const [, literal] of args.matchAll(/'([^'\\]*)'/g)) {
        if (/^[A-Z]/.test(literal)) copy.add(literal);
      }
    }
    for (const [, literal] of source.matchAll(/throw new Error\([^)]*'([A-Z][^']*)'\)/g)) copy.add(literal);
  }
  return [...copy];
}

async function runtimeFor(locale) {
  const runtime = createI18nRuntime({ documentRef: null, storageArea: null, storageEvents: null, loadMessages: loadLocaleMessages });
  await runtime.setLocale(locale);
  return runtime;
}

test('every page comment status line is in the catalog and reads in the chosen language', async () => {
  const copy = pageCommentStatusCopy();
  for (const expected of [
    'Page comments closed',
    'Comments queued',
    'Hermes will send them after the current turn finishes.',
    'Page comments are not available on this URL.',
    'Open a normal page tab first.',
    'Restricted page',
    'Chat only',
    'No tab',
    'Cancelled.',
    'Selection cancelled.',
    'Could not start page comments',
  ]) assert.ok(copy.includes(expected), `${expected} is found among the page comment statuses`);
  const englishValues = new Set(Object.values(english).filter((value) => typeof value === 'string'));
  const missing = copy.filter((line) => !englishValues.has(line));
  assert.deepEqual(missing, [], 'each status line has a catalog key, so the panel can translate it');
  for (const locale of otherLocales) {
    const runtime = await runtimeFor(locale);
    const untranslated = copy.filter((line) => runtime.translateText(line) === line);
    assert.deepEqual(untranslated, [], `${locale} shows these page comment statuses in English`);
  }
});

test('the page comment tray and its fallback message text are translated in every language', async () => {
  for (const key of ['ui.page.comments', 'ui.send.comments', 'ui.clear.comments', 'ui.comment.on.page', 'page_comments.count']) {
    assert.ok(Object.hasOwn(english, key), `${key} exists`);
  }
  for (const locale of otherLocales) {
    const runtime = await runtimeFor(locale);
    for (const key of ['ui.page.comments', 'ui.send.comments', 'ui.clear.comments', 'ui.comment.on.page']) {
      assert.notEqual(runtime.t(key), english[key], `${locale} translates ${key}`);
    }
    for (const count of [1, 2, 5]) {
      const text = runtime.t('page_comments.count', { count });
      assert.notEqual(text, '', `${locale} has text for ${count}`);
      assert.doesNotMatch(text, /page comment/, `${locale} does not fall back to English for ${count}`);
      if (count !== 2 || locale !== 'ar') assert.match(text, new RegExp(String(count)), `${locale} shows the number ${count}`);
    }
  }
  const english1 = await runtimeFor('en');
  assert.equal(english1.t('page_comments.count', { count: 1 }), '1 page comment');
  assert.equal(english1.t('page_comments.count', { count: 3 }), '3 page comments');
});

test('a turn sent with only page comments names them through the catalog', () => {
  assert.doesNotMatch(js, /'1 page comment'|`\$\{count\} page comments`/);
  assert.match(js, /displayUserText: visible \|\| t\('page_comments\.count', \{ count \}\)/);
});
