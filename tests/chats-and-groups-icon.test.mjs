import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const GRID = [
  '............',
  '.######.....',
  '.#....#.....',
  '.#....#.....',
  '.######.....',
  '.#..........',
  '.....######.',
  '.....#....#.',
  '.....#....#.',
  '.....######.',
  '..........#.',
  '............',
];

function cells(d) {
  const on = new Set();
  for (const [, x, y, w, h] of d.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-\d+z/g)) {
    for (let col = Number(x); col < Number(x) + Number(w); col += 2) {
      for (let row = Number(y); row < Number(y) + Number(h); row += 2) on.add(`${col / 2},${row / 2}`);
    }
  }
  return on;
}

test('Chats and groups uses the two-bubble pixel glyph, drawn on the 12 by 12 grid at twice the size', () => {
  const asset = read('extension/assets/icons/pixel/drawn/chat-bubbles.svg').match(/ d="([^"]+)"/)[1];
  const header = read('extension/sidepanel.html');
  const button = header.match(/<button id="historyButton"[\s\S]*?<\/button>/)[0];
  assert.equal(button.match(/data-icon="chat-bubbles"><path d="([^"]+)"/)[1], asset, 'the top bar draws the drawn asset');
  const expected = new Set(GRID.flatMap((row, y) => [...row].flatMap((cell, x) => (cell === '#' ? [`${x},${y}`] : []))));
  assert.deepEqual([...cells(asset)].sort(), [...expected].sort());
});
