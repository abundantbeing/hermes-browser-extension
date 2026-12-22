import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const localeFiles = readdirSync(new URL('../extension/lib/locales/', import.meta.url)).filter((name) => name.endsWith('.mjs'));
const locales = await Promise.all(localeFiles.map(async (name) => [name.replace('.mjs', ''), (await import(`../extension/lib/locales/${name}`)).default]));

const WIDE = /[\u1100-\u11ff\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/u;
const NO_ADVANCE = /[\p{Mn}\p{Me}\p{Cf}]/u;
const textWidth = (text, size, tracking = 0) => [...String(text)].reduce((total, letter) => (
  NO_ADVANCE.test(letter) ? total : total + size * ((WIDE.test(letter) ? 1 : 0.6) + tracking)
), 0);
const longestWord = (text) => String(text).split(/[\s-]+|(?<=[\u3040-\u30ff\u4e00-\u9fff])/u).reduce((longest, word) => (textWidth(word, 1) > textWidth(longest, 1) ? word : longest), '');

const PANEL = 320;

test('every search and name hint fits a 320px panel, in the widest font a theme uses', () => {
  const sheetSearch = PANEL - 2 * 18 - 2 * 12 - 2 - 16 - 8;
  const groupName = PANEL - 2 * 12 - 2 - 2 * 18 - 2 * 12 - 2;
  for (const [locale, messages] of locales) {
    for (const key of ['ui.search.sessions', 'agent_menu.search', 'history.search_groups']) {
      const width = textWidth(messages[key], 12.5);
      assert.ok(width <= sheetSearch, `${locale} ${key} "${messages[key]}" needs ${Math.round(width)}px of ${sheetSearch}px`);
    }
    const width = textWidth(messages['group_dialog.name_placeholder'], 14);
    assert.ok(width <= groupName, `${locale} group name hint needs ${Math.round(width)}px of ${groupName}px`);
  }
});

test('the three tabs of Chats and groups always have room for their longest word beside the count', () => {
  const row = PANEL - 2 * 18 - 2;
  const besideLabel = 2 * 3 + 3 + 2 * 6;
  for (const [locale, messages] of locales) {
    const words = ['history.tab_sessions', 'history.tab_bots', 'history.tab_groups'].map((key) => longestWord(messages[key]));
    const width = words.reduce((total, word) => total + textWidth(word, 11) + besideLabel, 0);
    assert.ok(width <= row, `${locale} tabs need ${Math.round(width)}px of ${row}px for ${words.join(', ')}`);
  }
});

test('the Create group chat button and the Panel style titles fit a 320px panel on one line', () => {
  const button = PANEL - 2 * 12 - 2 - 2 * 18 - 2 * 10 - 2 - 14 - 8;
  const card = (PANEL - 2 * 20 - 2 * 16 - 8) / 2 - 2 * 10;
  for (const [locale, messages] of locales) {
    const create = textWidth(messages['group_dialog.create'], 11, 0.04);
    assert.ok(create <= button, `${locale} create button needs ${Math.round(create)}px of ${button}px`);
    for (const key of ['panel_style.new', 'panel_style.classic']) {
      const width = textWidth(messages[key], 11);
      assert.ok(width <= card + 1, `${locale} ${key} needs ${Math.round(width)}px of ${card}px`);
    }
  }
});

test('narrow panels wrap these labels instead of cutting them off', () => {
  const sheet = read('extension/lib/new-look-bot-mode.css');
  assert.match(sheet, /@media \(max-width: 460px\) \{\s*html\[data-panel-style\] \.history-tabs \{ grid-template-columns: repeat\(3, minmax\(0, auto\)\); \}/);
  assert.match(sheet, /\.history-tab-label \{\s*overflow: visible;\s*line-height: 1\.15;\s*white-space: normal;\s*text-overflow: clip;/);
  assert.match(read('extension/lib/classic-history-sheet.css'), /@media \(max-width: 460px\) \{\s*html\[data-panel-style="classic"\] \.history-tab \{ height: auto; min-height: 38px;/);
  const dialog = read('extension/lib/group-dialog.css');
  assert.match(dialog, /grid-template-areas: "crest actions" "name name";/);
  assert.match(dialog, /grid-template-areas: "status" "create" "cancel";/);
});

test('Edit profile labels are translated everywhere', () => {
  const english = locales.find(([locale]) => locale === 'en')[1];
  for (const [locale, messages] of locales) {
    if (locale === 'en') continue;
    for (const key of ['bot_mode.avatar_preview', 'bot_mode.blobatar_title', 'bot_mode.choose_image']) assert.notEqual(messages[key], english[key], `${locale} ${key}`);
  }
});
