import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ru from '../extension/lib/locales/ru.mjs';
import uk from '../extension/lib/locales/uk.mjs';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');

test('the page title keeps room beside the preview word in the page row', () => {
  assert.match(css, /\.context-chip \.context-chip-title:not\(\[hidden\]\) \{ min-width: min\(7em, 45%\); \}/);
  for (const words of [ru, uk]) assert.ok(words['ui.preview.1aa787fe'].length <= 12, 'a short preview word');
});

test('the cron card heading stays on one line and shows its full name on hover', () => {
  assert.match(css, /\.bot-mode-cron-title h4 \{ overflow: hidden; text-overflow: ellipsis; white-space: nowrap;/);
  assert.match(html, /<h4 data-i18n="bot_mode.cron_title" data-i18n-title="bot_mode.cron_title"/);
});
