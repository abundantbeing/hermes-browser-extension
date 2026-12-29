import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const pick = (selector) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] || '';

test('the last agent in a group chat list has no line of its own above the note', () => {
  const rows = pick('.room-member-row');
  assert.match(rows, /border-bottom:\s*1px solid/);
  assert.match(pick('.room-member-popover-list > .room-member-row:last-child'), /border-bottom:\s*0/);
  assert.match(css, /\.room-member-popover-note \{[^}]*border-top:\s*1px solid/);
  const { window } = new JSDOM(`<style>${css.match(/\.room-member-popover-list > \.room-member-row:last-child \{[^}]*\}/)[0]}\n.room-member-row {${rows}}</style><div class="room-member-popover-list"><div class="room-member-row"></div><div class="room-member-row" id="last"></div></div>`);
  assert.equal(window.getComputedStyle(window.document.getElementById('last')).borderBottomWidth, '0px');
});
