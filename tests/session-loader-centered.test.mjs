import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const replyCss = read('extension/lib/reply-header.css');
const activityCss = read('extension/lib/activity-icon.css');
const panelCss = read('extension/sidepanel.css');

function rule(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `${selector} has a rule`);
  return css.slice(start, css.indexOf('}', start));
}

test('the new session loader fills the empty chat area and sits in its middle', () => {
  assert.match(rule(replyCss, '.messages:has(> .new-session-loading)'), /flex: 1 0 auto;/, 'the thread grows to the free height while it holds only the loader');
  const loader = rule(replyCss, '.messages > .new-session-loading');
  assert.match(loader, /flex: 1 1 auto;/);
  assert.match(loader, /min-height: 100%;/);
  const base = rule(activityCss, '.new-session-loading');
  assert.match(base, /display: grid;/);
  assert.match(base, /place-items: center;/, 'centered both ways inside that height');
  assert.match(rule(panelCss, '.app-scroll'), /display: flex;\s*flex-direction: column;/, 'the chat scroller is the column the thread grows in');
});

test('opening a session or a bot chat shows its loader centered over the panel', () => {
  const overlay = rule(panelCss, '.bot-mode-loading-overlay');
  assert.match(overlay, /position: fixed;\s*inset: 0;/);
  assert.match(overlay, /align-items: center;\s*justify-content: center;/);
  assert.match(rule(panelCss, '.bot-mode-loading-card'), /align-items: center;\s*text-align: center;/);
});
