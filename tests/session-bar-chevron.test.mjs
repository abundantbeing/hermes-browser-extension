import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const css = read('extension/sidepanel.css');
const newLook = read('extension/lib/new-look.css');

const ruleBody = (source, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(source);
  return match ? match[1] : '';
};

test('the session title bar ends in the pixel chevron right after the title', () => {
  const { document } = new JSDOM(html).window;
  const button = document.getElementById('sessionMenuButton');
  const children = [...button.children];
  assert.equal(children.length, 2);
  assert.equal(children[0].id, 'currentSessionName');
  const chevron = children[1];
  assert.equal(chevron.tagName.toLowerCase(), 'svg');
  assert.equal(chevron.getAttribute('data-icon'), 'chevron-down');
  assert.equal(chevron.getAttribute('aria-hidden'), 'true');
  assert.ok(chevron.classList.contains('session-menu-chevron'));
  assert.doesNotMatch(button.textContent, /⌄/);
});

test('the title and chevron sit together in the middle of the bar with even padding', () => {
  const own = /\.session-menu-button \{\n {2}position: relative;([^}]*)\}/.exec(css)?.[1] || '';
  assert.match(own, /justify-content:\s*center;/);
  assert.match(own, /padding-inline:\s*10px;/);
  assert.doesNotMatch(css, /\.session-menu-button::after\s*\{/, 'the drawn border chevron pinned to the right edge is gone');
  assert.match(ruleBody(css, '.session-menu-button > #currentSessionName'), /flex:\s*0 1 auto;/);
  assert.match(ruleBody(css, '.session-menu-chevron'), /flex:\s*0 0 auto;/);
  assert.match(ruleBody(css, '#currentSessionName'), /text-overflow:\s*ellipsis;[\s\S]*white-space:\s*nowrap;|white-space:\s*nowrap;[\s\S]*text-overflow:\s*ellipsis;/);
  assert.match(newLook, /html\[data-panel-style="new"\] \.topbar \.session-menu-button \{ border-radius: 999px; padding-inline: 14px; \}/);
});

test('a long title shrinks and ellipsizes while the chevron keeps its size', () => {
  const dom = new JSDOM(`<!doctype html><style>${css}</style><body>${/<button id="sessionMenuButton"[\s\S]*?<\/button>/.exec(html)[0]}</body>`);
  const { document } = dom.window;
  document.getElementById('currentSessionName').textContent = 'Launch plan for the Friday release with the full checklist and video notes';
  const style = dom.window.getComputedStyle(document.getElementById('currentSessionName'));
  assert.equal(style.textOverflow, 'ellipsis');
  assert.equal(style.whiteSpace, 'nowrap');
  assert.equal(style.overflow, 'hidden');
  assert.equal(dom.window.getComputedStyle(document.querySelector('.session-menu-chevron')).flexShrink, '0');
  assert.equal(dom.window.getComputedStyle(document.getElementById('sessionMenuButton')).justifyContent, 'center');
});
