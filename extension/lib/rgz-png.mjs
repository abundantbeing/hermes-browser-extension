import { MAX_INLINE_SCREENSHOT_CHARS } from './screenshot-limits.mjs';
const prefix = 'data:image/png;base64,';
const fits = size => prefix.length + 4 * Math.ceil(size / 3) <= MAX_INLINE_SCREENSHOT_CHARS;
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
function chunk(tag, data) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(tag), 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const b of bytes.subarray(4, -4)) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
  view.setUint32(bytes.length - 4, ~crc);
  return bytes;
}
// No dithering or resampling. Reserve a separate grayscale ramp for small text.
async function indexed(pixels, width, height, levels) {
  const colors = levels ** 3, grays = 40;
  const palette = new Uint8Array((colors + grays) * 3);
  const step = 255 / (levels - 1);
  for (let i = 0; i < colors; i++) {
    for (let c = 0; c < 3; c++) palette[i * 3 + c] = Math.round((Math.floor(i / levels ** (2 - c)) % levels) * step);
  }
  for (let i = 0; i < grays; i++) palette.fill(Math.round(i * 255 / (grays - 1)), (colors + i) * 3, (colors + i + 1) * 3);
  const rows = new Uint8Array((width + 1) * height);
  let p = 0, offset = 0;
  for (let y = 0; y < height; y++) {
    offset++; // PNG filter 0
    for (let x = 0; x < width; x++, p += 4) {
      const r = pixels[p], g = pixels[p+1], b = pixels[p+2];
      if (pixels[p+3] !== 255) throw new Error('rgz_png_transparency');
      rows[offset++] = Math.max(r,g,b) - Math.min(r,g,b) < 12
        ? colors + Math.round((r + g + b) * (grays - 1) / 765)
        : (Math.round(r / step) * levels + Math.round(g / step)) * levels + Math.round(b / step);
    }
  }
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'));
  const body = new Uint8Array(await new Response(stream).arrayBuffer());
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height); header.set([8, 3], 8);
  return new Blob([Uint8Array.of(137,80,78,71,13,10,26,10), chunk('IHDR', header),
    chunk('PLTE', palette), chunk('IDAT', body), chunk('IEND', new Uint8Array())], {type:'image/png'});
}
async function encode(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.toBase64) return bytes.toBase64();
  let raw = '';
  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}
export async function fitRgzPng(data, size, signal) {
  if (!size || !size.width || !size.height || size.width * size.height > 16000000 || data.length > 90000000) throw new Error('screenshot_too_large');
  signal?.throwIfAborted();
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
  try {
    const {width,height} = image;
    if (width !== size.width || height !== size.height) throw new Error('rgz_png_dimensions');
    const canvas = new OffscreenCanvas(width,height);
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    ctx.drawImage(image,0,0);
    const plain = await canvas.convertToBlob({type:'image/png'});
    if (fits(plain.size)) return encode(plain);
    const pixels = ctx.getImageData(0,0,width,height).data;
    for (const levels of [6, 5, 4]) {
      signal?.throwIfAborted();
      const result = await indexed(pixels,width,height,levels);
      if (fits(result.size)) return encode(result);
    }
    throw new Error('screenshot_too_large');
  } finally { image.close?.(); }
}
