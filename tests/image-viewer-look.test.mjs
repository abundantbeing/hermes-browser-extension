import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { galleryStep } from '../extension/lib/composer-float-row.mjs';
import { createImageViewerState, imageViewerReducer } from '../extension/lib/image-viewer.mjs';
import { PIXEL_UI_ICONS, setPixelIconButton } from '../extension/lib/pixel-icon-button.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const lines = read('extension/sidepanel.js').split('\n');
function functionSource(name) {
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}[(]`).test(line));
  assert.ok(start >= 0, `${name} exists`);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end += 1;
  return lines.slice(start, end + 1).join('\n');
}
function rule(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `missing ${selector}`);
  return css.slice(start, css.indexOf('}', start));
}

function openViewer() {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  const context = vm.createContext({
    document: window.document,
    window,
    t: (key) => key,
    translateUiText: (text) => text,
    setPixelIconButton,
    createImageViewerState,
    imageViewerReducer,
    galleryStep,
  });
  const names = ['closeGeneratedImageLightbox', 'generatedImageDownloadName', 'attachmentDownloadName', 'openImageGallery', 'openGeneratedImageLightbox'];
  vm.runInContext([...names.map(functionSource), `this.api = { ${names.join(', ')} };`].join('\n'), context);
  context.api.openImageGallery([{ src: 'data:image/png;base64,AAA', name: 'a.png' }, { src: 'data:image/png;base64,BBB', name: 'b.png' }], 0);
  return window.document.querySelector('.generated-image-lightbox');
}

test('zoom out and zoom in are pixel icons with a label and a tooltip', () => {
  const dialog = openViewer();
  const [zoomOut, zoomIn] = dialog.querySelectorAll('.generated-image-lightbox-zoom');
  assert.equal(zoomOut.querySelector('svg').dataset.icon, 'minus-bold');
  assert.equal(zoomIn.querySelector('svg').dataset.icon, 'plus-bold');
  for (const [button, label] of [[zoomOut, 'Zoom out'], [zoomIn, 'Zoom in']]) {
    assert.equal(button.getAttribute('aria-label'), label);
    assert.equal(button.dataset.tip, label);
    assert.equal(button.textContent.trim(), '');
  }
  assert.ok(PIXEL_UI_ICONS['minus-bold'].includes('data-icon="minus-bold"'));
});

test('the picture sits in the middle of its frame', () => {
  assert.match(rule(read('extension/sidepanel.css'), '.generated-image-lightbox-stage'), /justify-self:\s*center/);
});

test('the backdrop is the theme blur, not a black wash', () => {
  const backdrop = rule(read('extension/sidepanel.css'), '.generated-image-lightbox');
  assert.doesNotMatch(backdrop, /rgba\(0,\s*0,\s*0/);
  assert.match(backdrop, /color-mix\(in srgb, var\(--hermes-app-bg\)/);
  assert.match(backdrop, /backdrop-filter:\s*blur/);
});

test('the new look writes Download and Close in sentence case', () => {
  const css = read('extension/lib/composer-float-row.css');
  const line = css.split('\n').find((row) => row.startsWith('html[data-panel-style="new"] .generated-image-lightbox-actions :is(a, button) {') && row.includes('text-transform'));
  assert.ok(line);
  assert.match(line, /text-transform:\s*none/);
  assert.match(line, /letter-spacing:\s*0/);
});
