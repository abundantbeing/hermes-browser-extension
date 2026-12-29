import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  CHECKS,
  applyAllowlist,
  auditPanelPage,
  countGridTracks,
  readAllowlist,
  runtimeLabelling,
  selectorSpecificity,
  validateAllowlist,
} from '../scripts/check-layout-guards.mjs';

function panel({ css = '', body = '', script = '' }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'layout-guard-test-'));
  mkdirSync(path.join(dir, 'extension'));
  writeFileSync(path.join(dir, 'extension', 'panel.css'), css);
  writeFileSync(path.join(dir, 'extension', 'sidepanel.html'), `<!doctype html><html><head><link rel="stylesheet" href="panel.css"></head><body>${body}</body></html>`);
  writeFileSync(path.join(dir, 'extension', 'sidepanel.js'), script);
  return {
    findings: () => auditPanelPage('extension/sidepanel.html', { rootDir: dir }),
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function audit(options) {
  const fixture = panel(options);
  try {
    return fixture.findings();
  } finally {
    fixture.done();
  }
}

const kinds = (findings, check) => findings.filter((finding) => finding.check === check).map((finding) => finding.target);

const CHIP_CSS = '.chip { display: grid; grid-template-columns: minmax(0, 1fr) auto; }';
const CHIP_BODY = '<button id="chip" class="chip" type="button"><span class="chip-icon"><svg></svg></span><span id="chipLabel">DOM · 93 chars</span><strong>preview</strong></button>';

test('countGridTracks counts fixed tracks and gives up on open-ended ones', () => {
  assert.equal(countGridTracks('minmax(0, 1fr) auto'), 2);
  assert.equal(countGridTracks('[start] 28px minmax(0, 1fr) [end] 28px'), 3);
  assert.equal(countGridTracks('repeat(3, minmax(0, 1fr))'), 3);
  assert.equal(countGridTracks('repeat(2, 20px 1fr) auto'), 5);
  assert.equal(countGridTracks('repeat(auto-fill, minmax(80px, 1fr))'), null);
  assert.equal(countGridTracks('var(--cols)'), null);
  assert.equal(countGridTracks('none'), null);
});

test('a grid row with more kinds of children than columns is flagged (the broken page chip)', () => {
  const findings = audit({ css: CHIP_CSS, body: CHIP_BODY });
  assert.deepEqual(kinds(findings, 'grid-overflow'), ['#chip']);
  assert.match(findings[0].detail, /2 columns .* 3 children/);
  assert.equal(findings[0].look, 'both');
});

test('the chip passes once its grid has a column for every child', () => {
  const findings = audit({ css: '.chip { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; }', body: CHIP_BODY });
  assert.deepEqual(kinds(findings, 'grid-overflow'), []);
});

test('a grid only flagged in one look names that look', () => {
  const css = `${CHIP_CSS} html[data-panel-style="new"] .chip { grid-template-columns: auto minmax(0, 1fr) auto; }`;
  const findings = audit({ css, body: CHIP_BODY });
  assert.deepEqual(findings.filter((finding) => finding.check === 'grid-overflow').map((finding) => finding.look), ['classic']);
});

test('card grids, stacks, placed children and multi-row templates are not flagged', () => {
  const findings = audit({
    css: [
      '.cards { display: grid; grid-template-columns: repeat(3, 1fr); }',
      '.stack { display: grid; grid-template-columns: minmax(0, 1fr); }',
      '.placed { display: grid; grid-template-columns: auto 1fr; } .placed > p { grid-column: 1 / -1; }',
      '.rows { display: grid; grid-template-columns: auto 1fr; grid-template-rows: auto auto; }',
      '.hidden-extra { display: grid; grid-template-columns: auto 1fr; } .hidden-extra > [hidden] { display: none; }',
    ].join('\n'),
    body: [
      '<div class="cards"><button>1</button><button>2</button><button>3</button><button>4</button></div>',
      '<div class="cards"><button class="pack selected">1</button><button class="pack">2</button><button class="pack">3</button><button class="pack">4</button></div>',
      '<div class="stack"><span>a</span><strong>b</strong></div>',
      '<div class="placed"><span>a</span><strong>b</strong><p>c</p></div>',
      '<div class="rows"><span>a</span><strong>b</strong><em>c</em></div>',
      '<div class="hidden-extra"><span>a</span><strong>b</strong><em hidden>c</em></div>',
    ].join(''),
  });
  assert.deepEqual(kinds(findings, 'grid-overflow'), []);
});

test('an absolutely positioned button in a flex row next to another control is flagged', () => {
  const css = '.row { display: flex; } .stop { position: absolute; right: 0; }';
  const flagged = audit({ css, body: '<div id="row" class="row"><button id="mic" aria-label="Voice" title="Voice">m</button><button id="stop" class="stop">Stop</button></div>' });
  assert.deepEqual(kinds(flagged, 'absolute-control-in-row'), ['#stop']);
  const alone = audit({ css, body: '<div class="row"><span>label</span><button id="stop" class="stop">Stop</button></div>' });
  assert.deepEqual(kinds(alone, 'absolute-control-in-row'), []);
});

test('text-overflow: ellipsis without a clip is flagged', () => {
  const findings = audit({
    css: '.label { white-space: nowrap; text-overflow: ellipsis; } .ok { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    body: '<span id="bad" class="label">Long label</span><span id="good" class="ok">Long label</span>',
  });
  assert.deepEqual(kinds(findings, 'ellipsis-without-clip'), ['#bad']);
});

test('an ellipsis label inside a flex item that cannot shrink is flagged until the item gets min-width: 0', () => {
  const body = '<div class="row"><button id="item" class="item"><span id="text" class="text">A long label</span></button><button aria-label="More" title="More">+</button></div>';
  const base = '.row { display: flex; } .item { display: block; } .text { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }';
  assert.deepEqual(kinds(audit({ css: base, body }), 'ellipsis-ancestor-min-width'), ['#text']);
  assert.deepEqual(kinds(audit({ css: `${base} .item { min-width: 0; }`, body }), 'ellipsis-ancestor-min-width'), []);
  assert.deepEqual(kinds(audit({ css: `${base} .item { overflow: hidden; }`, body }), 'ellipsis-ancestor-min-width'), []);
});

test('icon-only buttons need a name and a tooltip', () => {
  const svg = '<svg data-icon="close"></svg>';
  const findings = audit({
    body: [
      `<button id="bare">${svg}</button>`,
      `<button id="named" aria-label="Close">${svg}</button>`,
      `<button id="both" aria-label="Close" title="Close">${svg}</button>`,
      `<button id="srOnly" data-tip="Test"><span class="sr-only">Test</span>${svg}</button>`,
      `<button id="described" aria-label="Agents" aria-describedby="hint">${svg}</button><span id="hint" role="tooltip">Pick an agent</span>`,
      `<button id="wired">${svg}</button>`,
      `<button id="text">${svg}Close</button>`,
    ].join(''),
    script: "setPixelIconButton(els.wired, { icon: 'close', label: 'Close' });",
  });
  assert.deepEqual(kinds(findings, 'icon-only-button-label').sort(), ['#bare', '#named']);
  assert.match(findings.find((finding) => finding.target === '#named').detail, /tooltip/);
});

test('runtimeLabelling reads labels the panel script sets later', () => {
  const source = [
    'setPixelIconLabel(els.dismiss, label);',
    'els.live.title = text; els.live.setAttribute(\'aria-label\', text);',
    'els.only.title = text;',
  ].join('\n');
  assert.deepEqual(runtimeLabelling(source, 'dismiss'), { named: true, tipped: true });
  assert.deepEqual(runtimeLabelling(source, 'live'), { named: true, tipped: true });
  assert.deepEqual(runtimeLabelling(source, 'only'), { named: false, tipped: true });
  assert.deepEqual(runtimeLabelling(source, 'missing'), { named: false, tipped: false });
});

test('square boxed controls are flagged in the new look only', () => {
  const css = [
    '.boxed { border: 1px solid #fff; border-radius: 0; }',
    'html[data-panel-style="new"] .rounded { border: 1px solid #fff; border-radius: 8px; }',
    '.rounded { border: 1px solid #fff; border-radius: 0; }',
    '.ghost { border: 1px solid transparent; background: transparent; border-radius: 0; }',
  ].join('\n');
  const findings = audit({ css, body: '<button id="boxed" class="boxed">A</button><button id="rounded" class="rounded">B</button><button id="ghost" class="ghost">C</button>' });
  assert.deepEqual(kinds(findings, 'new-look-square-control'), ['#boxed']);
  assert.equal(findings.find((finding) => finding.target === '#boxed').look, 'new');
});

test('classic-round-corner flags a boxed control or menu that keeps rounded corners in Classic, and leaves the new look alone', () => {
  const css = [
    '.soft { border: 1px solid #fff; border-radius: 6px; }',
    '.corner { border: 1px solid #fff; border-top-left-radius: 4px; }',
    '.sharp { border: 1px solid #fff; border-radius: 8px; }',
    'html:not([data-panel-style="new"]) .sharp { border-radius: 0; }',
    '.plain { border: 0; background: transparent; border-radius: 8px; }',
  ].join('\n');
  const findings = audit({ css, body: '<button id="soft" class="soft">A</button><button id="corner" class="corner">B</button><button id="sharp" class="sharp">C</button><button id="plain" class="plain">D</button><div id="menu" class="soft" role="menu"></div>' });
  assert.deepEqual(kinds(findings, 'classic-round-corner'), ['#soft', '#corner', '#menu']);
  assert.equal(findings.find((finding) => finding.check === 'classic-round-corner').look, 'classic');
});

test('the allowlist needs a reason, a known check, and goes stale when the problem is gone', () => {
  assert.deepEqual(validateAllowlist([{ check: 'grid-overflow', target: '#chip', reason: 'two rows on purpose here' }]), []);
  assert.equal(validateAllowlist([{ check: 'nope', target: '#chip', reason: 'two rows on purpose here' }]).length, 1);
  assert.equal(validateAllowlist([{ check: 'grid-overflow', target: '#chip' }]).length, 1);
  const findings = [{ file: 'extension/sidepanel.html', check: 'grid-overflow', target: '#chip' }];
  const entries = [
    { check: 'grid-overflow', target: '#chip', reason: 'two rows on purpose here' },
    { check: 'grid-overflow', target: '#gone', reason: 'was fixed a while ago' },
  ];
  const { left, stale } = applyAllowlist(findings, entries);
  assert.deepEqual(left, []);
  assert.deepEqual(stale.map((entry) => entry.target), ['#gone']);
  assert.ok(CHECKS.includes('grid-overflow'));
});

test('the real side panel has no unlabelled icon button, stuck ellipsis, covering control, square new-look control or round Classic box', () => {
  const findings = auditPanelPage('extension/sidepanel.html');
  const blocking = applyAllowlist(findings, readAllowlist()).left.filter((finding) => finding.check !== 'grid-overflow');
  assert.deepEqual(blocking.map((finding) => `${finding.check} ${finding.target}`), []);
});

const CENTRAL_SCROLLBAR = ':root[data-panel-style="new"] ::-webkit-scrollbar { width: 10px; } :root[data-panel-style="new"] ::-webkit-scrollbar-thumb { background: blue padding-box; border: 3px solid transparent; }';

test('new-look-scrollbar: a scroller that styles its own scrollbar against the one new-look rule is reported', () => {
  const findings = audit({
    css: `${CENTRAL_SCROLLBAR}
      #settings .list::-webkit-scrollbar { width: 4px; }
      .menu::-webkit-scrollbar-thumb { outline: 1px solid red; }
      .strip { scrollbar-width: thin; scrollbar-color: red transparent; }`,
    body: '<div id="settings"><div class="list"></div></div><div class="menu"></div><div class="strip"></div>',
  });
  assert.deepEqual(kinds(findings, 'new-look-scrollbar').sort(), ['#settings .list::-webkit-scrollbar', '.menu::-webkit-scrollbar-thumb', '.strip'].sort());
});

test('new-look-scrollbar: hidden scrollbars, Classic-only rules, weaker old rules and Chrome resets pass', () => {
  const findings = audit({
    css: `${CENTRAL_SCROLLBAR}
      .messages::-webkit-scrollbar { width: 8px; height: 8px; }
      .messages::-webkit-scrollbar-thumb { background: grey; border: 1px solid black; }
      .tabs { scrollbar-width: none; } .tabs::-webkit-scrollbar { display: none; }
      html[data-panel-style="classic"] .messages::-webkit-scrollbar-thumb { outline: 1px solid red; }
      .tabs-list { scrollbar-width: thin; }
      @supports selector(::-webkit-scrollbar) { .tabs-list { scrollbar-width: auto; scrollbar-color: auto; } }
      @supports not selector(::-webkit-scrollbar) { :where(:root[data-panel-style="new"]) * { scrollbar-width: thin; } }`,
    body: '<div class="messages"></div><div class="tabs"></div><div class="tabs-list"></div>',
  });
  assert.deepEqual(kinds(findings, 'new-look-scrollbar'), []);
});

test('new-look-scrollbar: the side panel itself has every scroller under the one rule', () => {
  const findings = auditPanelPage('extension/sidepanel.html');
  assert.deepEqual(kinds(findings, 'new-look-scrollbar'), []);
});

test('selector specificity used by the scrollbar check', () => {
  assert.deepEqual(selectorSpecificity(':root[data-panel-style="new"] ::-webkit-scrollbar'), [0, 2, 1]);
  assert.deepEqual(selectorSpecificity('.message-content pre::-webkit-scrollbar'), [0, 1, 2]);
  assert.deepEqual(selectorSpecificity(':where(:root[data-panel-style="new"]) *'), [0, 0, 0]);
  assert.deepEqual(selectorSpecificity('#a .b:is(.c, #d)'), [2, 1, 0]);
});
