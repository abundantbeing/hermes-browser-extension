import assert from 'node:assert/strict';
import test from 'node:test';

import english from '../extension/lib/locales/en.mjs';
import { loadLocaleMessages, SUPPORTED_LOCALES } from '../extension/lib/i18n-registry.mjs';
import { codeTextErrors, findCodeTexts } from '../scripts/i18n-code-texts.mjs';
import { findUntranslated, readSameAsEnglishList } from '../scripts/i18n-translated.mjs';

const sameAsEnglish = readSameAsEnglishList();
const others = SUPPORTED_LOCALES.map((locale) => locale.id).filter((id) => id !== 'en');

test('no language is missing a text or still shows it in English', async () => {
  assert.equal(others.length, 20);
  for (const locale of others) {
    const { problems } = findUntranslated({ english, catalog: await loadLocaleMessages(locale), locale, sameAsEnglish });
    assert.deepEqual(problems, [], `${locale} has texts to translate`);
  }
});

test('the check finds missing, English and wrong-script texts and lets names through', () => {
  const run = (locale, source, catalog) => findUntranslated({
    english: source,
    catalog,
    locale,
    sameAsEnglish: { names: ['Hermes Web'], words: { de: ['Browser'] } },
  }).problems.map(({ key, problem }) => `${key} ${problem}`);

  assert.deepEqual(run('de', { a: 'Save changes' }, { a: 'Änderungen speichern' }), []);
  assert.deepEqual(run('de', { a: 'Save changes' }, { a: 'Save changes' }), ['a still English']);
  assert.deepEqual(run('de', { a: 'Save changes' }, { a: 'SAVE CHANGES…' }), ['a still English']);
  assert.deepEqual(run('de', { a: 'Save changes' }, {}), ['a missing']);
  assert.deepEqual(run('de', { a: 'Save changes' }, { a: ' ' }), ['a missing']);
  assert.deepEqual(run('de', { a: 'Browser', b: 'HERMES WEB' }, { a: 'Browser', b: 'HERMES WEB' }), []);
  assert.deepEqual(run('fr', { a: 'Browser' }, { a: 'Browser' }), ['a still English']);
  assert.deepEqual(run('ru', { a: 'New bot' }, { a: 'New agent' }), ['a not in this language']);
  assert.deepEqual(run('de', { a: '{count}%' }, { a: '{count}%' }), []);
});

test('the check asks only for the plural forms a language has', () => {
  const source = { a: { one: '{count} new message', other: '{count} new messages' } };
  const run = (locale, a) => findUntranslated({ english: source, catalog: { a }, locale, sameAsEnglish: {} }).problems.map(({ key }) => key);
  assert.deepEqual(run('ja', { other: '新着メッセージ {count} 件' }), []);
  assert.deepEqual(run('de', { other: '{count} neue Nachrichten' }), ['a#one']);
  assert.deepEqual(run('de', { one: '{count} new message', other: '{count} neue Nachrichten' }), ['a#one']);
});

test('the New group chat labels sit on the right parts in every language', async () => {
  for (const locale of others) {
    const texts = await loadLocaleMessages(locale);
    assert.equal(texts['bot_mode.group_cancel'], texts['ui.cancel'], `${locale} group chat Cancel`);
    assert.notEqual(texts['bot_mode.group_create'], texts['ui.cancel'], `${locale} group chat Create`);
    for (const key of ['bot_mode.group_members_required', 'bot_mode.group_title_required']) {
      assert.ok(texts[key].length > texts['bot_mode.group_cancel'].length, `${locale} ${key}`);
    }
  }
});

test('the panel writes no English text straight into the page', () => {
  assert.deepEqual(codeTextErrors(new URL('..', import.meta.url).pathname), []);
  const texts = findCodeTexts([
    "a.textContent = 'Save changes';",
    "a.title = on ? `Stop ${name}` : t('ui.start');",
    "a.setAttribute('aria-label', `Open ${name}`);",
    "a.textContent = t('ui.save');",
    "a.textContent = `${count} · ${name}`;",
    "a.textContent = 'Hermes';",
  ].join('\n')).map(({ text }) => text);
  assert.deepEqual(texts, ['Save changes', 'Stop {}', 'Open {}']);
});
