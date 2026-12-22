import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildContextUsageView } from '../extension/lib/context-usage-view.mjs';
import { compactControlState } from '../extension/lib/capability-view.mjs';
import english from '../extension/lib/locales/en.mjs';
import { loadLocaleMessages, SUPPORTED_LOCALES } from '../extension/lib/i18n-registry.mjs';

const keyOnly = (channel) => buildContextUsageView({ local: { usedTokens: 3_400, limitTokens: 128_000 }, channel });
const developerWords = /socket|WebSocket|session authority|compact route|REST|dashboard/i;

test('with only an API key the card gives one plain note and no second Estimate line', () => {
  for (const channel of ['sign-in', 'none']) {
    const view = keyOnly(channel);
    assert.equal(view.insights.length, 1);
    assert.equal(view.insights[0].id, 'api-key');
    assert.doesNotMatch(view.insights[0].text, developerWords);
    assert.equal(view.showSource, false);
  }
  assert.equal(keyOnly('sign-in').insights[0].text, english['context.card.api_key_sign_in']);
  assert.equal(keyOnly('none').insights[0].text, english['context.card.api_key']);
});

test('an open session socket keeps the estimate note and the source line', () => {
  const view = keyOnly('open');
  assert.equal(view.insights.find((row) => row.id === 'api-key'), undefined);
  assert.notEqual(view.showSource, false);
});

test('no context card note uses developer words', () => {
  for (const channel of ['sign-in', 'none']) {
    const view = buildContextUsageView({ local: { usedTokens: 10, limitTokens: 100, source: 'runtime' }, channel });
    for (const insight of view.insights) assert.doesNotMatch(insight.text, developerWords);
  }
});

test('the API key notes are translated in every locale', async () => {
  for (const key of ['context.card.api_key', 'context.card.api_key_sign_in', 'context.card.no_socket', 'context.card.sign_in']) {
    for (const locale of SUPPORTED_LOCALES) {
      const text = (await loadLocaleMessages(locale.id))[key];
      assert.ok(text, `${key} in ${locale.id}`);
      if (locale.id !== 'en') assert.notEqual(text, english[key], `${key} translated in ${locale.id}`);
    }
  }
});

test('a compaction the card already explains leaves no developer status line', () => {
  const t = (key, params = {}) => (key === 'compact.status.unavailable' ? `Compaction unavailable: ${params.reason}` : key);
  const note = english['context.card.api_key_sign_in'];
  const verdict = { allowed: false, reasonCode: 'rest-no-compress' };
  const plain = compactControlState({ hasSession: true, verdict, explained: note }, { t });
  assert.equal(plain.status, '');
  assert.equal(plain.title, note);
  assert.equal(plain.disabled, true);
  const other = compactControlState({ hasSession: true, verdict }, { t });
  assert.match(other.status, /^Compaction unavailable/);
});

test('the page refresh is a normal icon button with a tooltip, not a wide one', () => {
  const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  const { document } = new JSDOM(html).window;
  const refresh = document.querySelector('#contextPageRefreshButton');
  assert.ok(refresh.classList.contains('pixel-icon-button'));
  assert.ok(!refresh.classList.contains('context-compact-button'));
  assert.ok(refresh.getAttribute('data-i18n-tip'));
  assert.ok(refresh.getAttribute('data-i18n-aria-label'));
  const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  const actions = css.match(/\.context-control-actions \{[^}]*\}/)[0];
  assert.match(actions, /grid-template-columns:\s*auto minmax\(0, 1fr\)/);
  const button = css.match(/\.context-page-refresh-button \{[^}]*\}/)[0];
  assert.match(button, /width:\s*30px/);
});
