const END_SIGNATURE = 0x06054b50;
const ENTRY_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ENTRY_BYTES = 24 * 1024 * 1024;

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new globalThis.DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function listZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.byteLength - 22; at >= 0 && at >= bytes.byteLength - 65_557; at -= 1) {
    if (view.getUint32(at, true) === END_SIGNATURE) {
      end = at;
      break;
    }
  }
  if (end < 0) return [];
  const total = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = [];
  for (let index = 0; index < total && at + 46 <= bytes.byteLength; index += 1) {
    if (view.getUint32(at, true) !== ENTRY_SIGNATURE) break;
    const nameLength = view.getUint16(at + 28, true);
    entries.push({
      name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: view.getUint16(at + 10, true),
      packedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

export async function readZipEntry(bytes, entry) {
  if (!entry || entry.size > MAX_ENTRY_BYTES || entry.packedSize > MAX_ENTRY_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.byteLength || view.getUint32(entry.offset, true) !== LOCAL_SIGNATURE) return null;
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const packed = bytes.subarray(start, start + entry.packedSize);
  if (entry.method === 0) return packed.slice();
  if (entry.method === 8) return inflateRaw(packed);
  return null;
}

function declaredSheet(text) {
  try {
    return String(JSON.parse(text)?.spritesheetPath || '').split('/').pop();
  } catch {
    return '';
  }
}

export async function readPetSheetFromZip(bytes) {
  const entries = listZipEntries(bytes);
  const byName = new Map(entries.map((entry) => [entry.name.split('/').pop().toLowerCase(), entry]));
  const manifest = byName.get('pet.json') ? await readZipEntry(bytes, byName.get('pet.json')) : null;
  const declared = manifest ? declaredSheet(new TextDecoder().decode(manifest)) : '';
  const name = [declared.toLowerCase(), 'spritesheet.webp', 'spritesheet.png', 'sprite.webp', 'sprite.png'].find((candidate) => candidate && byName.has(candidate));
  const sheet = name ? await readZipEntry(bytes, byName.get(name)) : null;
  return sheet ? new Blob([sheet], { type: name.endsWith('.png') ? 'image/png' : 'image/webp' }) : null;
}
