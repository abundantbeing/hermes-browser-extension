import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { loadLocaleMessages, SUPPORTED_LOCALES } from '../extension/lib/i18n-registry.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');

test('Settings names the agents section for what it holds, in every language', async () => {
  const english = await loadLocaleMessages('en');
  for (const key of ['settings.categories.agents.title', 'bot_mode.settings_title']) {
    assert.equal(english[key], 'Agents & Bot chats');
    for (const locale of SUPPORTED_LOCALES) {
      const text = (await loadLocaleMessages(locale.id))[key];
      assert.ok(text, `${key} in ${locale.id}`);
      assert.doesNotMatch(text, /Bot[ -]?(Mode|mode|modus|Modus|tilstand)|モード|模式|режим|모드|โหมด/u, `${key} in ${locale.id} no longer names Bot Mode`);
    }
  }
  assert.doesNotMatch(html, /Bot Mode<\/(strong|h3)>/);
});

test('the pet hint is plain help text, not a Classic eyebrow', () => {
  const { document } = new JSDOM(html).window;
  const hint = document.querySelector('[data-i18n="bot_mode.pet_picker_moved"]');
  assert.ok(!hint.classList.contains('hint'));
  assert.ok(hint.classList.contains('settings-help-text'));
  const rule = css.match(/\.settings-help-text \{[^}]*\}/)[0];
  assert.match(rule, /text-transform:\s*none/);
  assert.match(rule, /letter-spacing:\s*0/);
  assert.match(rule, /font-weight:\s*400/);
});
