import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const drawer = readFileSync(new URL('../extension/lib/composer-drawer.css', import.meta.url), 'utf8');

test('every plus drawer row icon takes the row text colour, present rows and later ones alike', () => {
  assert.match(drawer, /html\[data-panel-style\] \.attach-menu \.attach-menu-icon \{ color: inherit; \}/);
});

test('only a row that is switched on shows its icon in the accent colour', () => {
  const on = drawer.match(/html\[data-panel-style\] \.attach-menu :is\(([^)]*)\) > \.attach-menu-icon \{ color: var\(--hermes-accent\); \}/);
  assert.ok(on, 'an on state turns the icon blue');
  assert.match(on[1], /\[aria-pressed="true"\]/);
  assert.match(on[1], /\[aria-checked="true"\]/);
  assert.doesNotMatch(on[1], /aria-expanded/, 'an open sub-menu is not a switched-on row');
});

test('the shared rule outranks the per-row accent rules, so a later row cannot bring the blue back', () => {
  const specificity = (selector) => {
    const ids = (selector.match(/#[\w-]+/g) || []).length;
    const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!is|not|where)[\w-]+/g) || []).length;
    const types = (selector.replace(/\[[^\]]+\]|\.[\w-]+|#[\w-]+|:[\w-]+(\([^)]*\))?/g, ' ').match(/\b[a-z][\w-]*\b/g) || []).length;
    return ids * 10000 + classes * 100 + types;
  };
  const ours = specificity('html[data-panel-style] .attach-menu .attach-menu-icon');
  for (const theirs of ['.attach-page-row > svg', '.attach-comment-row > svg.attach-menu-icon', '.attach-tabs-row > svg.attach-menu-icon', '.attach-snap-option > svg.attach-menu-icon']) {
    assert.ok(ours > specificity(theirs), `${theirs} must not win`);
  }
});
