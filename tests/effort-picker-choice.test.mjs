import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EFFORT_PICKER_CHOICES,
  EFFORT_PRESENTATION_STORAGE_KEY,
  EFFORT_SLIDER_STYLES,
  EFFORT_STYLE_STORAGE_KEY,
  effortPickerChoice,
  effortPickerPreferences,
  normalizeEffortStyle,
} from '../extension/lib/effort-control.mjs';

test('Settings offers the line slider, five drawn styles and Buttons', () => {
  assert.deepEqual(EFFORT_PICKER_CHOICES.map((choice) => choice.value), ['line', 'sparks', 'wave', 'dither', 'bars', 'stars', 'buttons']);
  assert.deepEqual(EFFORT_SLIDER_STYLES, ['line', 'sparks', 'wave', 'dither', 'bars', 'stars']);
});

test('an unknown or missing style keeps today\u2019s line slider', () => {
  for (const value of [undefined, null, '', 'menu', 'buttons', 'slider']) assert.equal(normalizeEffortStyle(value), 'line');
  assert.equal(normalizeEffortStyle('stars'), 'stars');
});

test('the picker choice reads both saved values', () => {
  assert.equal(effortPickerChoice({}), 'line');
  assert.equal(effortPickerChoice({ presentation: 'slider', style: 'wave' }), 'wave');
  assert.equal(effortPickerChoice({ presentation: 'buttons', style: 'wave' }), 'buttons');
});

test('choosing Buttons keeps the saved slider style for later', () => {
  assert.deepEqual(effortPickerPreferences('buttons'), { [EFFORT_PRESENTATION_STORAGE_KEY]: 'buttons' });
  assert.deepEqual(effortPickerPreferences('dither'), { [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'dither' });
  assert.deepEqual(effortPickerPreferences('nonsense'), { [EFFORT_PRESENTATION_STORAGE_KEY]: 'slider', [EFFORT_STYLE_STORAGE_KEY]: 'line' });
});
