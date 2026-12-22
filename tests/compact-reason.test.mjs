import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { applyCompactControl, compactControlState } from '../extension/lib/capability-view.mjs';
import { buildContextUsageView } from '../extension/lib/context-usage-view.mjs';
import { installPixelIconTips } from '../extension/lib/pixel-icon-button.mjs';
import english from '../extension/lib/locales/en.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const t = (key) => key;
const keyOnlyReason = (channel) => buildContextUsageView({ local: { usedTokens: 3_400, limitTokens: 128_000 }, channel }).insights.find((row) => row.id === 'api-key').reason;

function panel() {
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const { document } = dom.window;
  return { dom, document, button: document.querySelector('#contextCompactButton'), reason: document.querySelector('#contextCompactReason') };
}

test('with only an API key the card says in plain words why Compact is off', () => {
  assert.equal(keyOnlyReason('sign-in'), english['context.card.compact_needs_sign_in']);
  assert.equal(keyOnlyReason('none'), english['context.card.compact_key_only']);
});

test('the reason is translated in every locale', async () => {
  for (const key of ['context.card.compact_needs_sign_in', 'context.card.compact_key_only']) {
    for (const locale of SUPPORTED_LOCALES) {
      const text = (await loadLocaleMessages(locale.id))[key];
      assert.ok(text, `${key} in ${locale.id}`);
      if (locale.id !== 'en') assert.notEqual(text, english[key], `${key} translated in ${locale.id}`);
    }
  }
});

test('an unavailable Compact stays focusable and gives its reason to the tooltip and to a screen reader', () => {
  const { button, reason } = panel();
  const why = keyOnlyReason('sign-in');
  const view = compactControlState({ hasSession: true, verdict: { allowed: false, reasonCode: 'rest-no-compress' }, explained: why }, { t });
  applyCompactControl(button, view, { reason, statusId: 'contextControlStatus' });
  assert.equal(button.disabled, false, 'a disabled button cannot take focus, so it uses aria-disabled');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  assert.equal(button.dataset.reasonTip, why);
  assert.equal(button.getAttribute('title'), null, 'one tooltip, not the native one as well');
  assert.equal(button.getAttribute('aria-describedby'), reason.id);
  assert.equal(reason.textContent, why);
});

test('once Compact can run, the reason goes away and the status line describes it again', () => {
  const { button, reason } = panel();
  applyCompactControl(button, { disabled: true, label: 'compact.button', title: 'why' }, { reason, statusId: 'contextControlStatus' });
  applyCompactControl(button, { disabled: false, label: 'compact.button', title: 'compact.status.ready' }, { reason, statusId: 'contextControlStatus' });
  assert.equal(button.getAttribute('aria-disabled'), null);
  assert.equal(button.dataset.reasonTip, undefined);
  assert.equal(button.getAttribute('aria-describedby'), 'contextControlStatus');
  assert.equal(reason.textContent, '');
});

test('hovering the unavailable button shows the reason and keeps its description', async () => {
  const { dom, document, button, reason } = panel();
  applyCompactControl(button, { disabled: true, label: 'compact.button', title: 'Sign in first.' }, { reason, statusId: 'contextControlStatus' });
  installPixelIconTips(document);
  button.dispatchEvent(new dom.window.Event('pointerover', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 320));
  const tip = document.querySelector('#pixelIconTip');
  assert.equal(tip.hidden, false);
  assert.equal(tip.textContent, 'Sign in first.');
  assert.equal(button.getAttribute('aria-describedby'), reason.id);
  document.dispatchEvent(new dom.window.Event('pointerdown'));
  assert.equal(tip.hidden, true);
  assert.equal(button.getAttribute('aria-describedby'), reason.id);
});

test('a press on the unavailable button does nothing', () => {
  const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf("els.contextCompactButton?.addEventListener('click'"));
  assert.match(handler.slice(0, 300), /getAttribute\('aria-disabled'\) === 'true'\) return;/);
});

test('hovering or focusing the unavailable button never lights it up like a button that works', () => {
  const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  const rule = css.match(/\.context-compact-button\[aria-disabled="true"\],\n\.context-compact-button\[aria-disabled="true"\]:is\(:hover, :focus-visible, :active\) \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /background:\s*var\(--hermes-paper\)/);
  assert.match(rule, /opacity:\s*0\.55/);
  assert.match(rule, /cursor:\s*not-allowed/);
  assert.match(css, /\.context-compact-button\[aria-disabled="true"\]:focus-visible \{ outline: 2px solid/);
});
