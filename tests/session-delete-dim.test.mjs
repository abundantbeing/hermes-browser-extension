import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const options = readFileSync(new URL('../extension/lib/session-options.css', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('../extension/lib/new-look-bot-mode.css', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const rule = (source, selector) => {
  const at = source.indexOf(`${selector} {`);
  assert.notEqual(at, -1, `missing ${selector}`);
  return source.slice(at, source.indexOf('}', at));
};
const value = (block, property) => block.match(new RegExp(`(?:^|[\\s;{])${property}:\\s*([^;]+);`))?.[1]?.trim();

test('the session Delete pop-up dims and blurs the whole panel, top bar included, like the picture viewer', () => {
  const overlay = rule(options, 'html[data-panel-style] .history-confirm');
  assert.equal(value(overlay, 'position'), 'fixed', 'a fixed layer covers the top bar, not only the list');
  assert.equal(value(overlay, 'inset'), '0');
  const viewer = rule(panel, '.generated-image-lightbox');
  assert.equal(value(overlay, 'background'), value(viewer, 'background'));
  assert.equal(value(overlay, 'backdrop-filter'), value(viewer, 'backdrop-filter'));
});

test('nothing on the sheet traps the fixed layer inside the list', () => {
  const host = rule(sheet, 'html[data-panel-style] .history-sheet');
  assert.ok(Number(value(host, 'z-index')) > 20, 'the sheet sits above the top bar, so its pop-up does too');
  for (const property of ['transform', 'filter', 'backdrop-filter', 'perspective', 'contain', 'will-change']) {
    assert.equal(value(host, property), undefined, `${property} on the sheet would make the pop-up layer stop at the sheet`);
  }
});
