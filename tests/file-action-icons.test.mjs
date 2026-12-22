import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { artifactActionPlan } from '../extension/lib/artifact-actions.mjs';
import { buildArtifactFileCard } from '../extension/lib/artifact-card.mjs';
import { createFilePreview } from '../extension/lib/file-preview.mjs';
import {
  DRAWN_FILE_ACTION_GLYPHS,
  FILE_ACTION_GLYPHS,
  decorateFileActionButton,
  fileActionIconMarkup,
  fileActionIconPath,
} from '../extension/lib/file-action-icons.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const pathOf = (svg) => svg.match(/<path d="([^"]+)"/)[1];
const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { document } = window;

const LABELS = {
  preview: 'Aperçu',
  open: 'Ouvrir dans un nouvel onglet',
  'open-on-computer': 'Ouvrir sur l’ordinateur',
  save: 'Enregistrer',
};

function rectsOf(path) {
  const rects = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const tokens = path.match(/[MmHhVvZz]|-?\d+(?:\.\d+)?/g);
  let points = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const command = tokens[index];
    if (/[Zz]/.test(command)) {
      rects.push(points);
      x = startX;
      y = startY;
      points = [];
      continue;
    }
    const value = Number(tokens[index + 1]);
    if (command === 'M' || command === 'm') {
      const second = Number(tokens[index + 2]);
      x = command === 'M' ? value : x + value;
      y = command === 'M' ? second : y + second;
      startX = x;
      startY = y;
      points = [[x, y]];
      index += 2;
      continue;
    }
    if (command === 'H') x = value;
    else if (command === 'h') x += value;
    else if (command === 'V') y = value;
    else if (command === 'v') y += value;
    else throw new Error(`unexpected command ${command}`);
    points.push([x, y]);
    index += 1;
  }
  return rects;
}

test('drawn file action icons match their SVG sources and stay on the 24 unit pixel grid', () => {
  assert.deepEqual([...DRAWN_FILE_ACTION_GLYPHS].sort(), ['download', 'eye', 'open-tab', 'split-view']);
  for (const glyph of DRAWN_FILE_ACTION_GLYPHS) {
    const source = read(`extension/assets/icons/pixel/drawn/${glyph}.svg`);
    assert.match(source, /viewBox="0 0 24 24"/);
    assert.match(source, /fill="currentColor"/);
    assert.doesNotMatch(source, /stroke/);
    assert.equal(pathOf(source), fileActionIconPath(glyph), `${glyph} must match its drawn SVG`);
    for (const rect of rectsOf(fileActionIconPath(glyph))) {
      for (const [x, y] of rect) {
        assert.ok(Number.isInteger(x) && Number.isInteger(y), `${glyph} uses whole units`);
        assert.ok(x >= 0 && x <= 24 && y >= 0 && y <= 24, `${glyph} stays inside the grid`);
      }
      const xs = rect.map(([x]) => x);
      const ys = rect.map(([, y]) => y);
      assert.equal((Math.max(...xs) - Math.min(...xs)) % 2, 0, `${glyph} pixels are 2 units wide`);
      assert.equal((Math.max(...ys) - Math.min(...ys)) % 2, 0, `${glyph} pixels are 2 units tall`);
    }
  }
});

test('the borrowed file action icons are the unmodified vendored pixelarticons glyphs', () => {
  for (const glyph of ['monitor', 'close']) {
    assert.equal(fileActionIconPath(glyph), pathOf(read(`extension/assets/icons/pixel/${glyph}.svg`)));
  }
});

test('every file action maps to a 16 px fill-based pixel icon named by data-icon', () => {
  for (const [action, glyph] of Object.entries(FILE_ACTION_GLYPHS)) {
    const markup = fileActionIconMarkup(action);
    for (const attribute of ['viewBox="0 0 24 24"', 'width="16"', 'height="16"', 'fill="currentColor"', 'aria-hidden="true"', `data-icon="${glyph}"`]) {
      assert.ok(markup.includes(attribute), `${action}: missing ${attribute}`);
    }
  }
  assert.equal(fileActionIconMarkup('unknown'), '');
});

test('a decorated button shows only the icon and names itself through aria-label and the tooltip', () => {
  const button = document.createElement('button');
  button.textContent = 'Save';
  decorateFileActionButton(button, 'save', 'Enregistrer');
  assert.equal(button.textContent, '');
  assert.equal(button.getAttribute('aria-label'), 'Enregistrer');
  assert.equal(button.dataset.tip, 'Enregistrer');
  assert.ok(button.classList.contains('file-action-icon'));
  assert.equal(button.querySelector('svg').getAttribute('data-icon'), 'download');
  assert.equal(button.querySelector('svg').getAttribute('aria-hidden'), 'true');
});

test('file card actions are icon buttons with a translated aria-label and hover tooltip', () => {
  const card = buildArtifactFileCard(document, artifactActionPlan('/home/example/notes/plan.md', { readable: true }), { labels: LABELS, size: 395 });
  const buttons = [...card.querySelectorAll('button[data-artifact-action]')];
  assert.deepEqual(buttons.map((button) => button.dataset.artifactAction), ['preview', 'open', 'open-on-computer', 'save']);
  assert.deepEqual(buttons.map((button) => button.querySelector('svg')?.getAttribute('data-icon')), ['eye', 'open-tab', 'monitor', 'download']);
  for (const button of buttons) {
    const label = LABELS[button.dataset.artifactAction];
    assert.equal(button.textContent, '', 'no visible text label on the card');
    assert.equal(button.getAttribute('aria-label'), label);
    assert.equal(button.dataset.tip, label);
    assert.equal(button.hasAttribute('title'), false, 'one tooltip, not the native one on top of it');
  }
});

test('a blocked card icon still names its action and keeps the reason on hover', () => {
  const card = buildArtifactFileCard(document, artifactActionPlan('/home/example/b.zip', { readable: false, reason: 'http-404' }), { labels: LABELS });
  for (const button of card.querySelectorAll('button[data-artifact-action]')) {
    assert.equal(button.getAttribute('aria-label'), LABELS[button.dataset.artifactAction]);
    assert.match(button.title, /HTTP 404/);
  }
});

function openPreview(path, { content = 'hello', actions } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.Blob = dom.window.Blob;
  const preview = createFilePreview({
    documentRef: dom.window.document,
    plan: artifactActionPlan(path, { readable: true }),
    size: 2048,
    labels: { close: 'Fermer', openTab: 'Nouvel onglet', split: 'Écran partagé', openOnComputer: 'Sur l’ordinateur', save: 'Enregistrer' },
    load: async () => ({ blob: new dom.window.Blob([content]) }),
    actions: actions || { openTab: async () => {}, split: async () => {}, openOnComputer: async () => {}, save: async () => {} },
  });
  dom.window.document.body.append(preview.element);
  return preview;
}

test('the preview sheet puts its icon actions in the header beside an icon close button', async () => {
  const nodeBlob = globalThis.Blob;
  try {
    const preview = openPreview('/home/example/data/manifest.json', { content: '{"a":1}' });
    await preview.ready;
    const head = preview.element.querySelector('.file-preview-head');
    const buttons = [...head.querySelectorAll('[data-preview-action]')];
    assert.deepEqual(buttons.map((button) => button.dataset.previewAction), ['open-tab', 'split', 'open-on-computer', 'save']);
    assert.deepEqual(buttons.map((button) => button.querySelector('svg').getAttribute('data-icon')), ['open-tab', 'split-view', 'monitor', 'download']);
    assert.deepEqual(buttons.map((button) => button.getAttribute('aria-label')), ['Nouvel onglet', 'Écran partagé', 'Sur l’ordinateur', 'Enregistrer']);
    assert.deepEqual(buttons.map((button) => button.dataset.tip), ['Nouvel onglet', 'Écran partagé', 'Sur l’ordinateur', 'Enregistrer']);
    assert.ok(buttons.every((button) => button.textContent === ''));
    const close = head.querySelector('.file-preview-close');
    assert.equal(close.getAttribute('aria-label'), 'Fermer');
    assert.equal(close.dataset.tip, 'Fermer');
    assert.equal(close.querySelector('svg').getAttribute('data-icon'), 'close');
    assert.equal(head.lastElementChild, close, 'close stays at the far end');
    assert.equal(preview.element.querySelector('footer'), null, 'no footer bar left at the bottom');
    assert.equal(preview.element.querySelector('.file-preview-details'), null);
    preview.close();
  } finally {
    globalThis.Blob = nodeBlob;
  }
});

test('a file with no inline preview shows a centred details card that holds its actions', async () => {
  const nodeBlob = globalThis.Blob;
  try {
    const preview = openPreview('/home/example/builds/bundle.zip');
    assert.equal(await preview.ready, 'details');
    const details = preview.element.querySelector('.file-preview-body .file-preview-details');
    assert.ok(details);
    assert.equal(details.querySelector('.file-preview-details-kind').textContent, 'ARCHIVE');
    assert.equal(details.querySelector('.file-preview-details-name').textContent, 'bundle.zip');
    assert.deepEqual([...details.querySelectorAll('.file-preview-details-meta')].map((node) => node.textContent), ['2 KB', '/home/example/builds/bundle.zip']);
    assert.match(details.querySelector('.file-preview-status').textContent, /no preview/);
    const buttons = [...details.querySelectorAll('[data-preview-action]')];
    assert.deepEqual(buttons.map((button) => button.dataset.previewAction), ['open-on-computer', 'save']);
    assert.deepEqual(buttons.map((button) => button.getAttribute('aria-label')), ['Sur l’ordinateur', 'Enregistrer']);
    assert.equal(preview.element.querySelector('.file-preview-head [data-preview-action]'), null, 'the actions live in the card, not twice');
    preview.close();
  } finally {
    globalThis.Blob = nodeBlob;
  }
});

test('the icon tooltips are styled in the panel stylesheet for hover and keyboard focus', () => {
  const css = read('extension/sidepanel.css');
  assert.match(css, /\.file-action-icon\[data-tip\]::after\s*\{[^}]*content:\s*attr\(data-tip\)/s);
  assert.match(css, /\.file-action-icon\[data-tip\]:hover::after,\s*\.file-action-icon\[data-tip\]:focus-visible::after\s*\{[^}]*opacity:\s*1/s);
});
