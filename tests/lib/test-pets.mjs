import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { PET_LEGACY_ROWS, PET_ROWS } from '../../extension/lib/pet-sheet.mjs';

const GRID_W = 24;
const GRID_H = 26;
const FRAMES = { idle: 6, 'running-right': 8, 'running-left': 8, waving: 4, wave: 4, jumping: 5, jump: 5, failed: 8, waiting: 6, running: 6, run: 6, review: 6 };

export const TEST_PETS = Object.freeze({
  sprout: { displayName: 'Sprout', body: '#5fb65a', shade: '#3d8443', belly: '#d8efb4', leaf: '#2f6d3a', cheek: '#f08a7a' },
  ember: { displayName: 'Ember', body: '#f08a3c', shade: '#bd5a24', belly: '#ffe3b8', leaf: '#d8412f', cheek: '#ffc2a0' },
  drift: { displayName: 'Drift', body: '#5b8fe8', shade: '#3a62b4', belly: '#dceaff', leaf: '#8ad3e8', cheek: '#f3a6c4' },
});

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

function drawCell(colors, state, frame) {
  const cell = new Array(GRID_W * GRID_H).fill(null);
  const put = (x, y, color) => {
    if (x >= 0 && y >= 0 && x < GRID_W && y < GRID_H) cell[y * GRID_W + x] = color;
  };
  const box = (x, y, w, h, color) => {
    for (let row = y; row < y + h; row += 1) for (let column = x; column < x + w; column += 1) put(column, row, color);
  };
  const jumping = state === 'jumping' || state === 'jump';
  const running = state.startsWith('run');
  const down = state === 'failed';
  const lift = jumping ? [0, 3, 6, 3, 0][frame] : running ? frame % 2 : ['idle', 'waiting', 'review'].includes(state) ? Number(frame === 2 || frame === 3) : 0;
  const top = 7 - lift + (down ? 4 : 0);
  const lean = state === 'running-right' ? 1 : state === 'running-left' ? -1 : 0;
  const outline = '#1d2430';
  box(6, top, 12, 14 - (down ? 3 : 0), outline);
  box(5, top + 2, 14, 10 - (down ? 3 : 0), outline);
  box(7, top + 1, 10, 12 - (down ? 3 : 0), colors.body);
  box(6, top + 3, 12, 8 - (down ? 3 : 0), colors.body);
  box(7, top + 9 - (down ? 2 : 0), 10, 3, colors.shade);
  box(9, top + 7, 6, 4 - (down ? 2 : 0), colors.belly);
  box(11, top - 4, 2, 4, outline);
  box(12, top - 5, 4, 2, colors.leaf);
  box(8, top - 4, 3, 2, colors.leaf);
  const eye = top + 4;
  if (down) {
    for (const x of [8, 14]) for (const [dx, dy] of [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]]) put(x + dx - 1, eye + dy - 1, outline);
  } else if (state === 'idle' && frame === 4) {
    box(8 + lean, eye + 1, 2, 1, outline);
    box(14 + lean, eye + 1, 2, 1, outline);
  } else {
    const look = state === 'review' ? [-1, -1, 0, 1, 1, 0][frame] : lean;
    box(8 + look, eye, 2, 2, outline);
    box(14 + look, eye, 2, 2, outline);
    put(8 + look, eye, '#ffffff');
    put(14 + look, eye, '#ffffff');
  }
  put(7, eye + 3, colors.cheek);
  put(16, eye + 3, colors.cheek);
  const feet = top + (down ? 11 : 14);
  const step = running ? frame % 2 : 0;
  box(8 - step, feet, 3, 2, outline);
  box(13 + step, feet, 3, 2, outline);
  if (state === 'waving' || state === 'wave') {
    box(19, top + (frame % 2 ? 0 : 2), 3, 2, outline);
    box(18, top + 3, 2, 2, outline);
  }
  if (state === 'waiting') for (let dot = 0; dot <= frame % 3; dot += 1) box(8 + dot * 4, 0, 2, 2, colors.shade);
  if (state === 'review') {
    box(18, top + 5, 5, 5, outline);
    box(19, top + 6, 3, 3, '#e9f6ff');
    box(17, top + 10, 2, 2, outline);
  }
  return cell;
}

export function testSheet(slug, { version = 1, scale = 8, legacy = false } = {}) {
  const colors = TEST_PETS[slug];
  const names = legacy ? PET_LEGACY_ROWS : PET_ROWS;
  const columns = legacy ? 9 : 8;
  const rows = legacy ? 8 : version === 2 ? 11 : 9;
  const width = columns * GRID_W * scale;
  const height = rows * GRID_H * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  names.forEach((state, row) => {
    for (let frame = 0; frame < (FRAMES[state] || 0); frame += 1) {
      drawCell(colors, state, frame).forEach((color, index) => {
        if (!color) return;
        const [r, g, b] = rgb(color);
        const left = (frame * GRID_W + (index % GRID_W)) * scale;
        const top = (row * GRID_H + Math.floor(index / GRID_W)) * scale;
        for (let y = top; y < top + scale; y += 1) {
          for (let x = left; x < left + scale; x += 1) data.set([r, g, b, 255], (y * width + x) * 4);
        }
      });
    }
  });
  return { width, height, data };
}

export function testFace(slug, { scale = 4 } = {}) {
  const sheet = testSheet(slug, { scale });
  const width = GRID_W * scale;
  const height = GRID_H * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) data.set(sheet.data.subarray(y * sheet.width * 4, (y * sheet.width + width) * 4), y * width * 4);
  return { width, height, data };
}

function chunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

export function encodePng({ width, height, data }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(rows, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

export function encodeZip(files, { store = false } = {}) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, body] of files) {
    const raw = Buffer.from(body);
    const packed = store ? raw : deflateRawSync(raw);
    const label = Buffer.from(name);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(store ? 0 : 8, 4);
    fields.writeUInt32LE(crc32(raw), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(raw.length, 18);
    fields.writeUInt16LE(label.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), fields, label, packed);
    const entry = Buffer.alloc(18);
    entry.writeUInt32LE(offset, 14);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), fields, entry.subarray(4), label);
    offset += 30 + label.length + packed.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(listing.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, listing, Buffer.from('PK\x05\x06', 'latin1'), end]);
}

export function testPetFiles(slug, options = {}) {
  const pet = { id: slug, displayName: TEST_PETS[slug].displayName, description: 'A drawn test pet.', spritesheetPath: 'spritesheet.png', spriteVersionNumber: options.version || 1 };
  return [['pet.json', JSON.stringify(pet, null, 2)], ['spritesheet.png', encodePng(testSheet(slug, options))]];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2] || 'artifacts/test-pets';
  const shapes = { sprout: { version: 1 }, ember: { version: 2 }, drift: { version: 1, scale: 4 } };
  for (const [slug, options] of Object.entries(shapes)) {
    const folder = join(out, slug);
    mkdirSync(folder, { recursive: true });
    const files = testPetFiles(slug, options);
    for (const [name, body] of files) writeFileSync(join(folder, name), body);
    writeFileSync(join(out, `${slug}.zip`), encodeZip(files));
  }
  console.log(`Test pets written to ${out}`);
}
