import assert from 'node:assert/strict';
import test from 'node:test';

import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

test('the Edit profile Save button is translated in every language', async () => {
  const english = (await loadLocaleMessages('en'))['bot_mode.save_profile'];
  assert.equal(english, 'Save changes');
  for (const locale of SUPPORTED_LOCALES) {
    const id = locale.id || locale;
    if (id === 'en') continue;
    const label = (await loadLocaleMessages(id))['bot_mode.save_profile'];
    assert.ok(label && label !== english, `${id} has its own Save changes`);
  }
});
