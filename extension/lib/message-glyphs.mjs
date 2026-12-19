const SVG_NS = 'http://www.w3.org/2000/svg';

const VENDORED = Object.freeze({
  copy: ['M8 6h12v2H8zM4 2h12v2H4zm2 6h2v12H6zM2 4h2v12H2zm6 16h12v2H8zM20 8h2v12h-2zm-4-4h2v2h-2zM4 16h2v2H4z'],
  check: ['M10 18H8v-2h2v2Zm-2-2H6v-2h2v2Zm4-2v2h-2v-2h2Zm-6 0H4v-2h2v2Zm8 0h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2V8h2v2Zm2-2h-2V6h2v2Z'],
  stop: ['M20 20H4V4H20V20ZM6 18H18V6H6V18ZM14 14H10V10H14V14Z'],
  'audio-waveform': ['M3 7h2v5H3zm4 0h2v13H7zm4-3h2v16h-2zm4 0h2v13h-2zM5 5h2v2H5zm4 15h2v2H9zm4-18h2v2h-2zm4 15h2v2h-2zm2-5h2v5h-2zm2-2h2v2h-2zM1 12h2v2H1z'],
  'message-reply': ['M4 18h2v2H4v2H2V4h2v14Zm6 0H6v-2h4v2Zm6-6h4v2h-4v4h-2v-2h-2v-2h-2v-2h2v-2h2V8h2v4Zm6 4h-2v-2h2v2Zm0-6h-2V4h2v6Zm-2-6H4V2h16v2Z'],
  reload: ['M16 4h2v6h-2zm-2-2h2v2h-2zm0 2h2v8h-2zM4 8H2v5h2z', 'M4 6h16v2H4zm4 14H6v-6h2zm2 2H8v-2h2zm0-2H8v-8h2zm10-4h2v-5h-2z', 'M20 18H4v-2h16z'],
  'magic-edit': ['M16 2h4v2h-4zm2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2H8zm-2 2h2v2H6zm-2 2h2v2H4zm-2-2h2v4H2zm2-2h2v2H4zm2-2h2v2H6zm2-2h2v2H8zm2-2h2v2h-2zm2-2h2v2h-2zm2-2h2v2h-2zm0 2h2v2h-2zm2-2h2v2h-2zm0 8h2v2h-2zm0 8h2v2h-2zm-4-4h2v2h-2zm8 0h2v2h-2zm-6-2h2v2h-2zm4 0h2v2h-2zm0 4h2v2h-2zm-4 0h2v2h-2zM4 2h2v2H4zM2 4h2v2H2zm2 2h2v2H4zm2-2h2v2H6zm14 6h2v2h-2zM8 20h2v2H8z'],
  terminal: ['M4 2h16v2H4zm0 18h16v2H4zM2 4h2v16H2zm18 0h2v16h-2zM6 16h2v2H6zm2-2h2v2H8zm-2-2h2v2H6z'],
});

const DRAWN = Object.freeze({
  'chevron-right': [
    '............',
    '............',
    '............',
    '....#.......',
    '.....#......',
    '......#.....',
    '......#.....',
    '.....#......',
    '....#.......',
    '............',
    '............',
    '............',
  ],
  thought: [
    '............',
    '.....##.....',
    '.....##.....',
    '....#..#....',
    '...#....#...',
    '.##......##.',
    '.##......##.',
    '...#....#...',
    '....#..#....',
    '.....##.....',
    '.....##.....',
    '............',
  ],
  branch: [
    '............',
    '.###....###.',
    '.#.#....#.#.',
    '.###....###.',
    '..#......#..',
    '..#......#..',
    '..#....##...',
    '..#..##.....',
    '..###.......',
    '.###........',
    '.#.#........',
    '.###........',
  ],
  clock: [
    '....####....',
    '..##....##..',
    '.#........#.',
    '.#...#....#.',
    '#....#.....#',
    '#....###...#',
    '#..........#',
    '.#........#.',
    '.#........#.',
    '..##....##..',
    '....####....',
    '............',
  ],
});

export function gridToPath(rows = []) {
  const parts = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] !== '#') { x += 1; continue; }
      let width = 1;
      while (row[x + width] === '#') width += 1;
      parts.push(`M${x * 2} ${y * 2}h${width * 2}v2h${-width * 2}z`);
      x += width;
    }
  });
  return parts.join('');
}

const DRAWN_PATHS = Object.freeze(Object.fromEntries(Object.entries(DRAWN).map(([name, rows]) => [name, [gridToPath(rows)]])));

export const MESSAGE_GLYPHS = Object.freeze({ ...VENDORED, ...DRAWN_PATHS });

export function pixelGlyph(document, name, { size = 16, className = 'message-glyph' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-icon', name);
  if (className) svg.setAttribute('class', className);
  for (const d of MESSAGE_GLYPHS[name] || MESSAGE_GLYPHS.thought) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
