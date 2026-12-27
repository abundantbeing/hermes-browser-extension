import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../extension/${path}`, import.meta.url), 'utf8');
const css = read('lib/classic-composer.css');
const html = read('sidepanel.html');
const js = read('sidepanel.js');
const toggle = read('lib/chat-only-toggle.mjs');
const STACK = 'html[data-panel-style="classic"] .composer > #composerStatusStack';
const EMPTY = `${STACK}:not(:has(> button:not([hidden])))`;
const block = (selector) => {
  const at = css.indexOf(`${selector} {`);
  assert.notEqual(at, -1, `missing ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};

test('Classic draws no empty band above the chat box when the page row has nothing to show', () => {
  assert.match(block(STACK), /margin:\s*8px 0;/, 'the page row keeps its space while it shows');
  assert.match(block(EMPTY), /margin:\s*0;/, 'an empty page row takes no space, so no strip and no second top line');
  assert.ok(css.indexOf(`${EMPTY} {`) > css.indexOf(`${STACK} {`), 'the empty rule comes after the spaced rule');
});

test('with the page row empty the chat box top line matches the collapsed look', () => {
  assert.match(block(`${EMPTY} ~ .composer-input-wrap`), /border-top-color:\s*var\(--composer-edge-top, var\(--composer-edge\)\);/);
  assert.match(block('html[data-panel-style="classic"] .composer.status-stack-collapsed > .composer-input-wrap'), /border-top-color:\s*var\(--composer-edge-top, var\(--composer-edge\)\);/);
});

test('chat only hides every button in the page row, so the empty rule applies', () => {
  const row = html.slice(html.indexOf('<div class="composer-header" id="composerStatusStack">'), html.indexOf('<div id="contextPreview"'));
  const kids = [...row.matchAll(/<(label|button)\b[^>]*\bid="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(kids, [['label', 'composerLabel'], ['button', 'contextChip'], ['button', 'contextScopeButton']], 'the page row holds only its screen reader label and buttons');
  assert.match(row, /<label class="composer-label sr-only"/, 'the label never shows');
  assert.match(js, /if \(contextScope\.mode === CONTEXT_SCOPE_MODES\.CHAT_ONLY\) \{\s*if \(els\.contextChip\) els\.contextChip\.hidden = true;/);
  assert.match(toggle, /if \(scopeButton\) scopeButton\.hidden = on;/);
});
