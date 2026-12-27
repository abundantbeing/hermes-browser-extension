import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(root, 'extension', file), 'utf8');
const sidepanelCss = read('sidepanel.css');
const themeBundle = [sidepanelCss, read('sidepanel-themes.css')];
const sidepanelJs = read('sidepanel.js');

const THEMES = ['nous', 'midnight', 'ember', 'mono', 'cyberpunk', 'slate', 'senter-space', 'aurora', 'solstice', 'everforest', 'classic', 'anti-nous'];
const LABELS = [
  '.video-gen-placeholder .image-gen-chrome strong',
  '.video-gen-placeholder .video-gen-meta',
  '.video-gen-placeholder .image-gen-phase-track span',
  '.video-gen-placeholder .video-gen-elapsed',
];

function rules(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let index = 0;
  let selectorStart = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '{') {
      const selector = source.slice(selectorStart, index).trim().replace(/\s+/g, ' ');
      let depth = 1;
      let end = index + 1;
      while (end < source.length && depth > 0) {
        if (source[end] === '{') depth += 1;
        else if (source[end] === '}') depth -= 1;
        end += 1;
      }
      out.push({ selector, parts: selector.split(',').map((part) => part.trim()), body: source.slice(index + 1, end - 1) });
      index = end;
      selectorStart = index;
      continue;
    }
    if (char === '}') selectorStart = index + 1;
    index += 1;
  }
  return out;
}

function declarations(body) {
  const out = new Map();
  for (const match of body.matchAll(/([-a-zA-Z0-9_]+)\s*:\s*([^;{}]+)/g)) out.set(match[1].trim().toLowerCase(), match[2].trim());
  return out;
}

function palette(theme, mode) {
  const tokens = new Map();
  for (const css of themeBundle) {
    for (const rule of rules(css)) {
      if (rule.selector !== ':root' && !/^html\[data-hermes-theme/.test(rule.selector)) continue;
      if (rule.selector !== ':root' && /[.:#\s>]/.test(rule.selector.replace(/^html(\[[^\]]*\])*$/, ''))) continue;
      const ruleTheme = /data-hermes-theme(?:="([^"]*)")?/.exec(rule.selector)?.[1] ?? '';
      const ruleMode = /data-hermes-mode="([^"]+)"/.exec(rule.selector)?.[1] ?? '';
      if (rule.selector === ':root' || (ruleTheme === theme && (ruleMode === mode || ruleMode === ''))) {
        for (const [key, value] of declarations(rule.body)) tokens.set(key, value);
      }
    }
  }
  return tokens;
}

function resolve(tokens, value, depth = 0) {
  const reference = /^var\(\s*(--[-a-zA-Z0-9_]+)\s*(?:,([\s\S]*))?\)$/.exec(String(value).trim());
  if (!reference || depth > 8) return value;
  const next = tokens.get(reference[1]);
  if (next !== undefined) return resolve(tokens, next, depth + 1);
  return reference[2] === undefined ? undefined : resolve(tokens, reference[2].trim(), depth + 1);
}

function rgb(value) {
  const text = String(value ?? '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].replace(/(.)/g, '$1$1') : hex[1];
    return [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16));
  }
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(text);
  if (!match || (match[4] !== undefined && Number(match[4]) < 1)) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function luminance(color) {
  const [r, g, b] = color.map((value) => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function labelRule(selector) {
  const merged = new Map();
  for (const rule of rules(sidepanelCss)) if (rule.parts.includes(selector)) for (const [key, value] of declarations(rule.body)) merged.set(key, value);
  return merged;
}

test('the running video card still renders the labels this guard covers', () => {
  for (const name of ['image-gen-chrome', 'image-gen-phase-track', 'video-gen-meta', 'video-gen-elapsed']) {
    assert.match(sidepanelJs, new RegExp(`['"\`]${name}['"\`]`), `${name} should still be drawn by the panel`);
  }
});

test('every filmstrip label sits on a solid theme-token plate in a theme-token color', () => {
  for (const selector of LABELS) {
    const rule = labelRule(selector);
    assert.match(rule.get('background') || '', /^var\(--hermes-[-a-z]+\)$/, `${selector} should paint a plate from one theme token`);
    assert.match(rule.get('color') || '', /^var\(--hermes-[-a-z]+\)$/, `${selector} should take its color from one theme token`);
    assert.ok(!rule.has('box-shadow') && !rule.has('text-shadow') && !rule.has('opacity'), `${selector} should stay flat and fully opaque`);
  }
});

test('the filmstrip label rows drop the glow they used to lean on', () => {
  for (const selector of ['.video-gen-placeholder .image-gen-chrome', '.video-gen-placeholder .image-gen-status']) {
    assert.equal(labelRule(selector).get('text-shadow'), 'none', `${selector} should not glow`);
  }
});

test('the theme palettes this guard reads differ from theme to theme', () => {
  const plates = new Set(THEMES.flatMap((theme) => ['light', 'dark'].map((mode) => String(rgb(resolve(palette(theme, mode), 'var(--hermes-paper)'))))));
  assert.ok(plates.size >= THEMES.length, `expected a distinct paper per palette, got ${plates.size}`);
});

test('every filmstrip label reads at 4.5:1 or better on its plate in every theme, light and dark', () => {
  for (const selector of LABELS) {
    const rule = labelRule(selector);
    for (const theme of THEMES) {
      for (const mode of ['light', 'dark']) {
        const tokens = palette(theme, mode);
        const plate = rgb(resolve(tokens, rule.get('background')));
        const text = rgb(resolve(tokens, rule.get('color')));
        assert.ok(plate && text, `${theme}/${mode}: ${selector} should resolve to solid colors`);
        const ratio = contrast(plate, text);
        assert.ok(ratio >= 4.5, `${theme}/${mode}: ${selector} reads at ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test('the New look rounds the filmstrip label plates into pills and Classic keeps them square', () => {
  const newLook = read('lib/new-look.css');
  const pill = rules(newLook).find((rule) => rule.selector.startsWith('html[data-panel-style="new"] .video-gen-placeholder :is('));
  assert.ok(pill, 'the New look should style the filmstrip label plates');
  for (const label of ['.image-gen-chrome strong', '.video-gen-meta', '.image-gen-phase-track span', '.video-gen-elapsed']) {
    assert.ok(pill.selector.includes(label), `the New look pill rule should cover ${label}`);
  }
  assert.equal(declarations(pill.body).get('border-radius'), '999px');
  for (const selector of LABELS) assert.ok(!labelRule(selector).has('border-radius'), `${selector} should stay square in Classic`);
});
