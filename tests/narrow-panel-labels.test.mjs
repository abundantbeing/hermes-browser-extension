import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Back to top in Settings keeps its name out of sight and shows a tooltip', () => {
  const { document } = new JSDOM(read('extension/sidepanel.html')).window;
  const button = document.getElementById('settingsBackToTop');
  assert.equal(button.dataset.i18nTip, 'settings.back_to_top');
  assert.equal(button.getAttribute('aria-label'), 'Back to top');
  assert.ok(button.querySelector('span').classList.contains('sr-only'));
});

test('Edit profile buttons move to a second line instead of being cut', () => {
  const css = read('extension/lib/agent-profile-dialog.css');
  assert.match(css, /\.agent-profile-foot-actions \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.agent-profile-foot-actions > button \{[^}]*flex: 0 0 auto;[^}]*max-width: 100%;/);
});

test('Follow active tab fits the Classic page row in German and Russian', async () => {
  for (const locale of ['de', 'ru']) {
    const label = (await loadLocaleMessages(locale))['context.follow_active_tab'];
    assert.ok(label.length <= 20, `${locale}: ${label}`);
  }
});
