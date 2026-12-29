import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';
import english from '../extension/lib/locales/en.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const source = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');
const roomCss = read('extension/lib/room-agents.css');
const baseCss = read('extension/sidepanel.css');
const profileCss = read('extension/lib/agent-profile-dialog.css');

function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

const CHANGED = ['ui.room.bots.title', 'ui.room.member.now.uses', 'ui.room.model.note', 'bot_mode.group_delivery_unknown'];
const PLACEHOLDERS = ['ui.room.placeholder.all', 'ui.room.placeholder.reply', 'ui.room.placeholder.start'];

test('group chat surfaces say agents and group chat, never bots or room', () => {
  assert.equal(english['ui.room.bots.title'], 'Agents in this group chat');
  for (const [key, value] of Object.entries(english)) {
    if (!key.startsWith('ui.room.') && !CHANGED.includes(key)) continue;
    assert.doesNotMatch(value, /\b(bots?|rooms?)\b/i, `${key} reads "${value}"`);
  }
  assert.match(html, /data-i18n="ui\.room\.bots\.title">Agents in this group chat</);
  assert.match(html, /data-i18n="ui\.room\.model\.note">Model changes apply to this group chat only\.</);
});

test('the reworded and new group chat strings are translated in every locale', async () => {
  for (const { id: locale } of SUPPORTED_LOCALES) {
    if (locale === 'en') continue;
    const messages = await loadLocaleMessages(locale);
    for (const key of [...CHANGED, ...PLACEHOLDERS]) {
      assert.ok(messages[key], `${locale} has ${key}`);
      assert.notEqual(messages[key], english[key], `${locale} translates ${key}`);
    }
    assert.match(messages['ui.room.member.now.uses'], /\{name\}/);
    assert.match(messages['ui.room.member.now.uses'], /\{model\}/);
  }
});

test('the group chat composer hint is a short translated line that never wraps', () => {
  const label = functionSource('updateSessionLabel');
  for (const key of PLACEHOLDERS) assert.match(label, new RegExp(key.replaceAll('.', '\\.')));
  assert.doesNotMatch(label, /New thread in \$\{/);
  assert.match(label, /els\.input\.dataset\.roomPlaceholder = 'true'/);
  assert.match(label, /delete els\.input\.dataset\.roomPlaceholder/);
  for (const key of PLACEHOLDERS) assert.ok(english[key].length <= 32, `${key} fits one line at 320px`);
  assert.match(roomCss, /#promptInput\[data-room-placeholder\]::placeholder \{ white-space: nowrap; overflow: hidden; text-overflow: ellipsis; \}/);
});

test('Change buttons in the agent list are round in the new look and stay square in Classic', () => {
  assert.match(baseCss, /\.room-member-change \{[^}]*border-radius: 0;/);
  assert.match(roomCss, /html\[data-panel-style="new"\] \.room-member-change \{[^}]*border-radius: 999px;/);
  assert.match(roomCss, /\.room-member-change:disabled,\n\.room-member-change:disabled:hover \{\n {2}opacity: 0\.8;/);
});

test('the Edit profile avatar shows the avatar alone, with no ring, in both looks', () => {
  const rule = profileCss.match(/:is\(html, html\[data-panel-style="new"\]\) \.agent-profile-avatar-stage \.bot-mode-avatar-sheet:hover \{([^}]*)\}/)[1];
  assert.match(rule, /border: 0;/);
  assert.match(rule, /border-radius: 0;/);
  assert.match(rule, /background: transparent;/);
  assert.match(rule, /box-shadow: none;/);
  assert.doesNotMatch(profileCss, /agent-profile-avatar-stage \.bot-mode-avatar-sheet \{ border-radius: 50%/);
});
