import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panelCss = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const newLookCss = readFileSync(new URL('../extension/lib/new-look.css', import.meta.url), 'utf8');
const botModeCss = readFileSync(new URL('../extension/lib/new-look-bot-mode.css', import.meta.url), 'utf8');
const topbarCss = readFileSync(new URL('../extension/lib/new-look-topbar.css', import.meta.url), 'utf8');

function block(css, startsWith) {
  const start = css.indexOf(startsWith);
  assert.ok(start >= 0, `${startsWith} has a rule`);
  return css.slice(start, css.indexOf('}', start));
}

function assertBare(body, label) {
  assert.doesNotMatch(body, /border-radius:\s*(50%|[1-9]\d*px)/, `${label} is not clipped round`);
  assert.doesNotMatch(body, /overflow:\s*hidden/, `${label} shows the whole avatar`);
  assert.doesNotMatch(body, /background:\s*rgba/, `${label} has no disc behind it`);
  assert.doesNotMatch(body, /box-shadow:\s*inset/, `${label} has no ring`);
}

test('a reply shows the agent avatar as it is, with no circle, in the new look', () => {
  assertBare(block(newLookCss, 'html[data-panel-style="new"] .message.assistant .message-role .reply-agent-avatar,'), 'reply avatar');
});

test('group and bot chat replies show the avatar as it is in both looks', () => {
  assertBare(block(panelCss, '.message.assistant .message-role .room-avatar {'), 'room reply avatar');
  assertBare(block(panelCss, '.message-row.room-message .room-avatar {'), 'room message avatar');
});

test('the group chat button at the top left shows its agents without circles in the new look', () => {
  const face = block(topbarCss, 'html[data-panel-style="new"] .agent-menu-group-face {');
  assert.match(face, /border-radius:\s*0/);
  assert.match(face, /border:\s*0/);
  assert.match(face, /background:\s*transparent/);
  assert.match(botModeCss, /html\[data-panel-style="new"\] \.face-stack > span \{ border-radius: 0; box-shadow: none; overflow: visible; \}/);
});

test('the Bot chats and Group chats lists show agent avatars without circles', () => {
  const botFace = block(botModeCss, 'html[data-panel-style] .history-bot-face {');
  const roomFace = block(botModeCss, 'html[data-panel-style] .history-room-face {');
  for (const [label, body] of [['bot chat face', botFace], ['group chat face', roomFace]]) {
    assert.match(body, /border-radius:\s*0/, label);
    assert.match(body, /background:\s*transparent/, label);
    assert.match(body, /overflow:\s*visible/, label);
  }
});
