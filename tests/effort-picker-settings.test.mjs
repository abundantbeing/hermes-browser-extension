import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { EFFORT_PICKER_CHOICES } from '../extension/lib/effort-control.mjs';

const html = readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/lib/effort-control.css', import.meta.url), 'utf8');

test('Settings > Models lists one card per effort picker choice', () => {
  const pane = html.slice(html.indexOf('id="settingsPane-models"'), html.indexOf('id="settingsPane-sessions"'));
  const cards = [...pane.matchAll(/data-effort-picker="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(cards, EFFORT_PICKER_CHOICES);
  assert.match(pane, /role="radiogroup" aria-labelledby="modelsEffortPickerLegend"/);
});

test('a card writes both saved values and every open picker follows the change', () => {
  assert.match(sidepanel, /const preferences = effortPickerPreferences\(choice\);[\s\S]*?await browserApi\.storage\.local\.set\(preferences\)/);
  assert.match(sidepanel, /void selectSettingsEffortPicker\(picker\.dataset\.effortPicker\)/);
  assert.match(sidepanel, /Object\.hasOwn\(changes, EFFORT_STYLE_STORAGE_KEY\)\)\) adoptSettingsEffortPickerChange\(changes\)/);
});

test('a drawn style hides the line lane and thumb but never the range', () => {
  assert.match(css, /\.effort-control:not\(\[data-effort-style="line"\]\) :is\(\.effort-control-lane, \.effort-control-sparks\) \{ display: none; \}/);
  assert.match(css, /\.effort-control-canvas \{[^}]*pointer-events: none;/);
  assert.doesNotMatch(css, /data-effort-style[^{]*\.effort-control-range \{[^}]*display: none/);
  assert.match(css, /@media \(forced-colors: active\) \{[\s\S]*\.effort-control-canvas \{ display: none; \}|\.effort-control-sparks, \.effort-control-canvas \{ display: none; \}/);
});

test('the saved effort picker card shows as chosen', () => {
  const panelCss = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  assert.match(panelCss, /\.effort-picker-choice\[aria-checked="true"\] \.settings-choice-mark \{[^}]*background: var\(--hermes-primary-bg\)/);
  assert.match(panelCss, /\.effort-picker-choice\[aria-checked="true"\] \.settings-choice-mark::after \{ content: "";/);
  assert.match(panelCss, /\.settings-dialog \.effort-picker-choice\[aria-checked="true"\] \{[^}]*border-color/);
});
