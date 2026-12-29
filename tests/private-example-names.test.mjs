import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { groupProjectionEntryFromDisplayMessage } from '../extension/lib/bot-group-runtime.mjs';
import { resolveRoomSpeaker } from '../extension/lib/bot-identity.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const decode = (value) => Buffer.from(value, 'base64').toString('utf8');
const OWNER_NAMES = ['cm94YXM=', 'bmFtaW5l', 'bmFtaW7DqQ==', 'cmlrdQ==', 'bHV4b3Jk', 'a2luZ2RvbSBoZWFydHM='].map(decode);
const OWNER_JOBS = ['cmV2aWV3LXdhdGNo', 'c2NvdXRz'].map(decode);
const pattern = (words) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  if (statSync(full).isDirectory()) return walk(full);
  return /\.(mjs|js|json|html|css)$/.test(name) && name !== 'build-info.json' ? [full] : [];
});

test('the shipped panel, its strings and its locales carry no private agent or job names', () => {
  const names = pattern([...OWNER_NAMES, ...OWNER_JOBS]);
  const files = [...walk(path.join(ROOT, 'extension')), ...walk(path.join(ROOT, '_locales'))];
  assert.ok(files.length > 50);
  const found = files.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, index) => (names.test(line) ? [`${path.relative(ROOT, file)}:${index + 1}`] : [])));
  assert.deepEqual(found, []);
});

const scan = (files, words) => {
  const names = pattern(words);
  return files.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, index) => (names.test(line) ? [`${path.relative(ROOT, file)}:${index + 1}`] : [])));
};
const filesIn = (dir, extension) => readdirSync(path.join(ROOT, dir), { recursive: true })
  .filter((name) => name.endsWith(extension) && statSync(path.join(ROOT, dir, name)).isFile())
  .map((name) => path.join(ROOT, dir, name));

test('the changelog and the Hermes plugin carry no private agent or job names', () => {
  const files = [path.join(ROOT, 'CHANGELOG.md'), ...filesIn('companion-plugin', '.py')];
  assert.ok(files.length > 5);
  assert.deepEqual(scan(files, [...OWNER_NAMES, ...OWNER_JOBS]), []);
});

test('the build scripts and package.json carry no private agent names', () => {
  const files = [path.join(ROOT, 'package.json'), ...filesIn('scripts', '.mjs')];
  assert.ok(files.length > 5);
  assert.deepEqual(scan(files, OWNER_NAMES), []);
});

test('the cron jobs hint uses general examples, translated in every language', async () => {
  const english = (await loadLocaleMessages('en'))['bot_mode.cron_copy'];
  assert.match(english, /daily digest, reminders/);
  for (const locale of SUPPORTED_LOCALES) {
    const copy = (await loadLocaleMessages(locale.id))['bot_mode.cron_copy'];
    assert.ok(copy, `${locale.id} has the cron hint`);
    assert.doesNotMatch(copy, pattern(OWNER_JOBS), `${locale.id} still names a private job`);
    if (locale.id !== 'en') assert.notEqual(copy, english, `${locale.id} is translated`);
  }
});

test('a group reply from the default profile is labelled Hermes, never a private agent name', () => {
  const entry = groupProjectionEntryFromDisplayMessage({ role: 'assistant', roleLabel: 'default', content: 'On it', ts: 1 });
  assert.equal(entry.from.name, 'Hermes');
  const members = [{ name: 'default', title: 'Atlas' }, { name: 'scout', title: 'Scout' }];
  assert.equal(resolveRoomSpeaker({ roleLabel: 'Hermes' }, members).name, 'default');
});
