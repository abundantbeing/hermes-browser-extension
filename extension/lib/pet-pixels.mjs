import { PET_BLANK_ALPHA } from './pet-sheet.mjs';

export function opaqueBounds({ data, width, height }) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let maxAlpha = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > maxAlpha) maxAlpha = alpha;
      if (alpha <= PET_BLANK_ALPHA) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? { empty: true, maxAlpha } : { empty: false, maxAlpha, x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

export function unionBounds(boxes = []) {
  const filled = boxes.filter((box) => box && !box.empty);
  if (!filled.length) return null;
  const x = Math.min(...filled.map((box) => box.x));
  const y = Math.min(...filled.map((box) => box.y));
  const right = Math.max(...filled.map((box) => box.x + box.w));
  const bottom = Math.max(...filled.map((box) => box.y + box.h));
  return { x, y, w: right - x, h: bottom - y };
}

export function containSize(sourceW, sourceH, boxW, boxH) {
  const scale = Math.min(boxW / sourceW, boxH / sourceH);
  const w = Math.max(1, Math.min(boxW, Math.round(sourceW * scale)));
  const h = Math.max(1, Math.min(boxH, Math.round(sourceH * scale)));
  return { w, h, x: Math.floor((boxW - w) / 2), y: boxH - h };
}

export function resampleArea({ data, width, height }, outW, outH, Pixels = Uint8ClampedArray) {
  const out = new Pixels(outW * outH * 4);
  const stepX = width / outW;
  const stepY = height / outH;
  for (let oy = 0; oy < outH; oy += 1) {
    const y0 = oy * stepY;
    const y1 = Math.min(height, y0 + stepY);
    for (let ox = 0; ox < outW; ox += 1) {
      const x0 = ox * stepX;
      const x1 = Math.min(width, x0 + stepX);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let area = 0;
      for (let sy = Math.floor(y0); sy < y1; sy += 1) {
        const coverY = Math.min(y1, sy + 1) - Math.max(y0, sy);
        if (coverY <= 0) continue;
        for (let sx = Math.floor(x0); sx < x1; sx += 1) {
          const cover = coverY * (Math.min(x1, sx + 1) - Math.max(x0, sx));
          if (cover <= 0) continue;
          const at = (sy * width + sx) * 4;
          const alpha = data[at + 3] * cover;
          r += data[at] * alpha;
          g += data[at + 1] * alpha;
          b += data[at + 2] * alpha;
          a += alpha;
          area += cover;
        }
      }
      if (!a || !area) continue;
      const to = (oy * outW + ox) * 4;
      out[to] = r / a;
      out[to + 1] = g / a;
      out[to + 2] = b / a;
      out[to + 3] = a / area;
    }
  }
  return { data: out, width: outW, height: outH };
}
