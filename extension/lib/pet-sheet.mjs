export const PET_FRAME_W = 192;
export const PET_FRAME_H = 208;
export const PET_BLANK_ALPHA = 8;

export const PET_ROWS = Object.freeze(['idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review']);
export const PET_LEGACY_ROWS = Object.freeze(['idle', 'wave', 'run', 'failed', 'review', 'jump', 'extra1', 'extra2']);

export const PET_STATES = Object.freeze({
  idle: Object.freeze({ rows: Object.freeze(['idle']), frames: 6, loopMs: 1100 }),
  running: Object.freeze({ rows: Object.freeze(['running', 'run']), frames: 6, loopMs: 820 }),
  review: Object.freeze({ rows: Object.freeze(['review']), frames: 6, loopMs: 1030 }),
  waiting: Object.freeze({ rows: Object.freeze(['waiting']), frames: 6, loopMs: 1010 }),
  waving: Object.freeze({ rows: Object.freeze(['waving', 'wave']), frames: 4, loopMs: 700 }),
  jumping: Object.freeze({ rows: Object.freeze(['jumping', 'jump']), frames: 5, loopMs: 840 }),
  failed: Object.freeze({ rows: Object.freeze(['failed']), frames: 8, loopMs: 1220 }),
});

const LAYOUTS = Object.freeze([
  Object.freeze({ version: 1, columns: 8, rows: 9, names: PET_ROWS }),
  Object.freeze({ version: 2, columns: 8, rows: 11, names: PET_ROWS }),
  Object.freeze({ version: 0, columns: 9, rows: 8, names: PET_LEGACY_ROWS }),
]);
const RATIO_TOLERANCE = 0.02;
const HINTED_RATIO_TOLERANCE = 0.06;

const cellRatio = PET_FRAME_W / PET_FRAME_H;

function layoutError(layout, ratio) {
  return Math.abs(Math.log(ratio / ((layout.columns / layout.rows) * cellRatio)));
}

export function petSheetLayout({ width = 0, height = 0, version = 0 } = {}) {
  const sheetW = Math.floor(Number(width) || 0);
  const sheetH = Math.floor(Number(height) || 0);
  if (sheetW < 1 || sheetH < 1) return null;
  const ratio = sheetW / sheetH;
  const build = (columns, rows, names, sheetVersion) => ({
    width: sheetW,
    height: sheetH,
    columns,
    rows,
    frameW: sheetW / columns,
    frameH: sheetH / rows,
    names,
    version: sheetVersion,
  });
  const hinted = LAYOUTS.find((layout) => layout.version === Number(version) && layout.version > 0);
  if (hinted && layoutError(hinted, ratio) <= HINTED_RATIO_TOLERANCE) return build(hinted.columns, hinted.rows, hinted.names, hinted.version);
  const [best] = [...LAYOUTS].sort((left, right) => layoutError(left, ratio) - layoutError(right, ratio));
  if (layoutError(best, ratio) <= RATIO_TOLERANCE) return build(best.columns, best.rows, best.names, best.version);
  if (sheetW % PET_FRAME_W === 0 && sheetH % PET_FRAME_H === 0) {
    const rows = sheetH / PET_FRAME_H;
    return build(sheetW / PET_FRAME_W, rows, rows >= PET_ROWS.length ? PET_ROWS : PET_LEGACY_ROWS, 0);
  }
  return build(1, 1, Object.freeze(['idle']), 0);
}

export function petFrameRect(layout, row, column) {
  const x = Math.round(column * layout.frameW);
  const y = Math.round(row * layout.frameH);
  return {
    x,
    y,
    w: Math.min(layout.width, Math.round((column + 1) * layout.frameW)) - x,
    h: Math.min(layout.height, Math.round((row + 1) * layout.frameH)) - y,
  };
}

export function petStateRow(layout, state) {
  const names = PET_STATES[state]?.rows || [];
  for (const name of names) {
    const index = layout.names.indexOf(name);
    if (index >= 0 && index < layout.rows) return index;
  }
  return -1;
}

export function petStateFrameLimit(layout, state) {
  return Math.min(layout.columns, PET_STATES[state]?.frames || 1);
}

export function leadingFrames(maxAlphas = []) {
  let count = 0;
  for (const alpha of maxAlphas) {
    if (!(Number(alpha) > PET_BLANK_ALPHA)) break;
    count += 1;
  }
  return count;
}

export function petFrameAt({ frames = 1, loopMs = 1100, elapsed = 0 } = {}) {
  const count = Math.max(1, Math.floor(frames));
  const step = loopMs / count;
  const passed = Math.max(0, elapsed);
  const index = Math.floor(passed / step);
  return { frame: index % count, nextIn: count > 1 ? step - (passed - index * step) : Infinity };
}

export function derivePetState({ failed = false, celebrate = false, finished = false, awaiting = false, tool = false, reasoning = false, busy = false } = {}) {
  if (failed) return 'failed';
  if (celebrate) return 'jumping';
  if (finished) return 'waving';
  if (awaiting) return 'waiting';
  if (tool) return 'running';
  if (reasoning) return 'review';
  if (busy) return 'running';
  return 'idle';
}
