import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { loadPanelDom, setLook } from '../scripts/check-layout-guards.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const rules = read('DESIGN.md');
const scripts = JSON.parse(read('package.json')).scripts;
const codeSpans = [...rules.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);

const CARDS = [
  'attach-menu', 'model-menu', 'context-popover', 'session-menu', 'quick-more-menu', 'skill-menu', 'agent-menu', 'page-comment-tray',
  'connect-panel-card', 'update-dialog-card', 'browser-control-dialog', 'browser-control-tooltip', 'profile-switch-card', 'profile-switch-menu',
  'group-settings-card', 'agent-profile-card', 'group-dialog-frame', 'room-agent-menu', 'room-member-popover', 'message-copy-menu',
  'message-restore-popover', 'agent-prompt-card', 'session-ownership-notice', 'operation-toast', 'bot-mode-loading-card', 'side-question-card',
  'artifact-card', 'image-gen-placeholder', 'video-gen-card-ready', 'jump-to-latest',
];

test('the design rules are linked from the contributing guide and the review rules', () => {
  assert.match(read('CONTRIBUTING.md'), /\]\(DESIGN\.md\)/);
  assert.match(read('.cursorrules'), /DESIGN\.md/);
});

test('every command, file, class and token named in the design rules exists', () => {
  const files = readdirSync(path.join(root, 'extension'), { recursive: true })
    .map(String)
    .filter((file) => /\.(css|html|mjs|js)$/.test(file));
  const source = files.map((file) => read(path.join('extension', file))).join('\n');
  for (const span of codeSpans) {
    const command = /^npm run (\S+)$/.exec(span);
    if (command) assert.ok(scripts[command[1]], `npm run ${command[1]} is in package.json`);
    if (/^(extension|scripts|tests)\/[\w./-]+\.\w+$/.test(span)) assert.ok(existsSync(path.join(root, span)), `${span} exists`);
    if (/^\.[a-z][\w-]+$/.test(span) || /^--[a-z][\w-]+$/.test(span)) assert.ok(source.includes(span), `${span} is used in the extension`);
  }
});

test('the checks that guard a rule run in npm run verify, except the browser one', () => {
  const guards = [...new Set(codeSpans.map((span) => /^npm run (check:\S+)$/.exec(span)?.[1]).filter(Boolean))];
  assert.ok(guards.length >= 4);
  const reached = new Set();
  const visit = (name) => {
    if (reached.has(name)) return;
    reached.add(name);
    for (const match of String(scripts[name] || '').matchAll(/npm run ([\w:-]+)/g)) visit(match[1]);
  };
  visit('verify');
  for (const guard of guards) assert.ok(reached.has(guard), `${guard} runs in verify`);
});

test('cards, menus and pop-ups are round in the new look and square in Classic', () => {
  const { window } = loadPanelDom('extension/sidepanel.html');
  const { document } = window;
  const probes = CARDS.map((name) => {
    const probe = document.createElement('div');
    probe.className = name;
    document.body.append(probe);
    return [name, probe];
  });
  const radius = (el) => window.getComputedStyle(el).getPropertyValue('border-radius').trim();
  setLook(window, 'new');
  for (const [name, probe] of probes) assert.match(radius(probe), /^(var\(--look-radius(-lg)?(, \d+px)?\)|999px)$/, `.${name} in the new look`);
  setLook(window, 'classic');
  for (const [name, probe] of probes) assert.match(radius(probe), /^(0(px)?|var\(--radius\))?$/, `.${name} in Classic`);
  assert.match(read('extension/lib/design-tokens.css') + read('extension/sidepanel.css'), /--radius:\s*0(px)?;/);
  window.close();
});
