import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Refresh models in Settings is a small icon button beside the catalog heading, named and tooltipped', async () => {
  const { document } = new JSDOM(read('extension/sidepanel.html')).window;
  const button = document.getElementById('settingsRefreshModelsButton');
  assert.equal(button.parentElement.className, 'settings-section-head', 'it sits in the heading row, not on a row of its own');
  assert.equal(button.previousElementSibling.querySelector('h3').id, 'modelsCatalogTitle');
  assert.ok(button.classList.contains('pixel-icon-button'));
  assert.equal(button.textContent.trim(), '', 'no text beside the glyph');
  assert.ok(button.querySelector('svg[data-icon="reload"]'));
  assert.equal(button.dataset.i18nAriaLabel, 'settings.models.refresh');
  assert.equal(button.dataset.i18nTip, 'settings.models.refresh');
  for (const file of readdirSync(new URL('../extension/lib/locales/', import.meta.url))) {
    const catalog = (await import(`../extension/lib/locales/${file}`)).default;
    assert.ok(String(catalog['settings.models.refresh'] || '').trim(), `${file} names it`);
  }
  const css = read('extension/sidepanel.css');
  const rule = css.match(/\n\.models-refresh-row \{([^}]*)\}/)[1];
  assert.match(rule, /inline-size: 34px;/);
  assert.match(rule, /block-size: 34px;/);
  assert.doesNotMatch(rule, /inline-size: 100%/);
  assert.match(css, /\.models-catalog-settings > \.settings-section-head \{ display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; \}/);
});
