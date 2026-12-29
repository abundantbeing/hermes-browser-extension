import { test } from 'node:test';
import assert from 'node:assert/strict';

import { RAW_MARKUP, judgeLayout, normalizeUiText } from './helpers/layout-guard-judge.mjs';

const viewport = { width: 420, height: 760 };
const rect = (left, right, top = 0, bottom = 20) => ({ left, right, top, bottom });
const snapshot = (parts) => ({ viewport, documentScrollWidth: 420, controls: [], overlaps: [], texts: [], markup: [], scrollers: [], icons: [], placeholders: [], ...parts });
const kinds = (findings) => findings.map((finding) => `${finding.kind} ${finding.target}`);

const text = (over) => ({
  target: '#label',
  text: 'Send',
  length: 4,
  whiteSpace: 'nowrap',
  textOverflow: 'clip',
  overflowX: 'visible',
  blockish: true,
  scrollWidth: 30,
  clientWidth: 30,
  lines: 1,
  inControl: true,
  textBox: rect(10, 40),
  ownerBox: rect(10, 40),
  clip: null,
  inSidewaysScroller: false,
  ownEllipsis: false,
  ...over,
});

test('the stop button sitting on the mic is an overlap; neighbours that only touch are not', () => {
  const findings = judgeLayout(snapshot({
    overlaps: [
      { a: '#voiceButton', b: '#stopButton', width: 18, height: 22, sameLayer: true },
      { a: '#attachMenuButton', b: '#modelMenuButton', width: 1, height: 24, sameLayer: true },
      { a: '#agentMenuRow', b: '#sendButton', width: 40, height: 30, sameLayer: false },
    ],
  }));
  assert.deepEqual(kinds(findings), ['overlap #voiceButton × #stopButton']);
});

test('a placeholder wider than its box is clipped', () => {
  const findings = judgeLayout(snapshot({
    placeholders: [
      { target: '#promptInput', text: 'Message everyone, or @ an agent to start a thread with them', textWidth: 410, available: 300 },
      { target: '#search', text: 'Search', textWidth: 40, available: 200 },
    ],
  }));
  assert.deepEqual(kinds(findings), ['clipped-placeholder #promptInput']);
});

test('labels: cut, spilling and wrapped are flagged; a UI string that only fits with "…" is truncated', () => {
  const uiStrings = new Set(['neue gruppenunterhaltung', 'senden'].map(normalizeUiText));
  const findings = judgeLayout(snapshot({
    texts: [
      text({ target: '#cut', overflowX: 'hidden', scrollWidth: 90, clientWidth: 60 }),
      text({ target: '#spill', textBox: rect(10, 80), ownerBox: rect(10, 50) }),
      text({ target: '#wrap', text: 'Senden', length: 6, whiteSpace: 'normal', lines: 2 }),
      text({ target: '#dots', text: 'Neue Gruppenunterhaltung', length: 24, ownEllipsis: true, textOverflow: 'ellipsis', overflowX: 'hidden', scrollWidth: 140, clientWidth: 90 }),
      text({ target: '#title', text: 'read_file, terminal, web_search', length: 31, ownEllipsis: true, textOverflow: 'ellipsis', overflowX: 'hidden', scrollWidth: 217, clientWidth: 205 }),
      text({ target: '#heading', text: 'Neue Gruppenunterhaltung', length: 24, inControl: false, heading: true, ownEllipsis: true, textOverflow: 'ellipsis', overflowX: 'hidden', scrollWidth: 140, clientWidth: 90 }),
      text({ target: '#fits', text: 'Senden' }),
      text({ target: '#hint', text: 'Hermes reads this tab', length: 21, whiteSpace: 'normal', lines: 2, descriptive: true }),
      text({ target: '#sentence', text: 'Hermes will not read your tabs or this page', length: 43, whiteSpace: 'normal', lines: 2 }),
    ],
  }), { uiStrings });
  assert.deepEqual(kinds(findings), ['clipped-label #cut', 'label-spills #spill', 'wrapped-label #wrap', 'truncated-label #dots', 'truncated-label #heading']);
});

test('long mock texts may end in "…" but may not be cut without one', () => {
  const long = 'Compare the hosting quotes for the analytics platform migration and list every hidden fee';
  const findings = judgeLayout(snapshot({
    texts: [
      text({ target: '#row', text: long, length: long.length, ownEllipsis: true, textOverflow: 'ellipsis', overflowX: 'hidden', scrollWidth: 600, clientWidth: 200 }),
      text({ target: '#bar', text: long, length: long.length, overflowX: 'hidden', scrollWidth: 600, clientWidth: 200 }),
    ],
  }), { longTexts: [long], uiStrings: new Set() });
  assert.deepEqual(kinds(findings), ['clipped-label #bar']);
});

test('a label cut by a clipping ancestor is flagged', () => {
  const findings = judgeLayout(snapshot({
    texts: [text({ target: '#chipLabel', textBox: rect(10, 140), ownerBox: rect(10, 140), clip: { target: '#chip', ...rect(0, 100) } })],
  }));
  assert.deepEqual(kinds(findings), ['clipped-label #chipLabel']);
});

test('controls outside the panel, cut by their box or sticking out of their row are flagged', () => {
  const findings = judgeLayout(snapshot({
    controls: [
      { target: '#send', visible: rect(380, 420), full: rect(380, 450), rowParent: null, clip: null, inSidewaysScroller: false },
      { target: '#voice', visible: rect(300, 330), full: rect(300, 350), rowParent: null, clip: { target: '#composer', ...rect(0, 330) }, inSidewaysScroller: false },
      { target: '#stop', visible: rect(250, 290), full: rect(250, 290), rowParent: { target: '#actions', ...rect(100, 280) }, clip: null, inSidewaysScroller: false },
      { target: '#tab', visible: rect(380, 420), full: rect(380, 520), rowParent: null, clip: null, inSidewaysScroller: true },
      { target: '#fine', visible: rect(10, 40), full: rect(10, 40), rowParent: { target: '#row', ...rect(0, 420) }, clip: null, inSidewaysScroller: false },
    ],
  }));
  assert.deepEqual(kinds(findings), ['outside-viewport #send', 'cut-off #voice', 'outside-row #stop']);
});

test('sideways scrolling is flagged except for code, tables and tab strips', () => {
  const findings = judgeLayout(snapshot({
    documentScrollWidth: 470,
    scrollers: [
      { target: '#messages', scrollWidth: 500, clientWidth: 420, allowed: false },
      { target: '#messages pre', scrollWidth: 900, clientWidth: 380, allowed: true },
    ],
  }));
  assert.deepEqual(kinds(findings), ['page-scrolls-sideways document', 'sideways-scroll #messages']);
});

test('raw markdown and html in visible text are flagged', () => {
  for (const sample of ['**Reading the notes**', 'Hello <strong>there</strong>', 'a &amp; b', '```js', '[docs](https://example.com)', '## Plan']) {
    assert.ok(RAW_MARKUP.test(sample), sample);
  }
  for (const sample of ['Reading the notes', '3 * 4 = 12', 'a < b and c > d', 'Ask @scout', '#launch-crew', 'C# tips']) {
    assert.ok(!RAW_MARKUP.test(sample), sample);
  }
  const findings = judgeLayout(snapshot({ markup: [{ target: '#thought', text: '**Reading the notes** The notes list three steps.' }, { target: '#ok', text: 'Reading the notes' }] }));
  assert.deepEqual(kinds(findings), ['raw-markup #thought']);
});

test('icon-only buttons need a label and a tooltip', () => {
  const findings = judgeLayout(snapshot({
    icons: [
      { target: '#a', name: 'Close', tip: 'Close' },
      { target: '#b', name: 'Close', tip: '' },
      { target: '#c', name: '', tip: '' },
    ],
  }));
  assert.deepEqual(kinds(findings), ['icon-button-unlabelled #b', 'icon-button-unlabelled #c']);
  assert.match(findings[1].detail, /label or a tooltip/);
});

test('a grid with more kinds of children than columns wraps (the broken page chip); card grids do not', () => {
  const findings = judgeLayout(snapshot({
    grids: [
      { target: '#contextChip', columns: 2, items: 3, placed: false, mixed: true, children: ['#contextChip span.context-chip-icon', '#contextChipLabel', '#contextChip strong'] },
      { target: '#themeGrid', columns: 3, items: 9, placed: false, mixed: false, children: [] },
      { target: '#statusCard', columns: 2, items: 3, placed: true, mixed: true, children: [] },
    ],
  }));
  assert.deepEqual(kinds(findings), ['grid-wrap #contextChip']);
});
