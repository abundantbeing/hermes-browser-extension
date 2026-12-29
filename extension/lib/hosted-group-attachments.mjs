import { imageTypeFromBytes, imageUploadName } from './attachment-limits.mjs';
import { gatewayRefusalText, isGatewayRefusal } from './gateway-ws.mjs';

const NAME_MAX = 255;
const MIME_RE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$/;
const OPAQUE_TYPE = 'application/octet-stream';
const MANIFEST_KEYS = Object.freeze(['attachment_id', 'kind', 'name', 'size', 'mime']);

function text(value) {
  return typeof value === 'string' ? value : '';
}

function baseName(value, fallback) {
  const name = Array.from(text(value).split(/[\\/]/).pop() || '')
    .filter((char) => char.charCodeAt(0) >= 32)
    .slice(0, NAME_MAX)
    .join('')
    .trim();
  return name && name !== '.' && name !== '..' ? name : fallback;
}

function decode(base64) {
  return Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0));
}

function isPlainText(bytes) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function fileType(declared, base64) {
  if (text(base64).startsWith('JVBERi0')) return { kind: 'pdf', mime: 'application/pdf' };
  const type = text(declared).split(';')[0].trim().toLowerCase();
  if (!MIME_RE.test(type) || type.startsWith('image/') || type === 'application/pdf') return { kind: 'file', mime: OPAQUE_TYPE };
  if (type.startsWith('text/') && !isPlainText(decode(base64))) return { kind: 'file', mime: OPAQUE_TYPE };
  return { kind: 'file', mime: type };
}

export function hostedUploadParams(item = {}, dataUrl = '') {
  const comma = text(dataUrl).indexOf(',');
  const data = comma < 0 ? '' : dataUrl.slice(comma + 1);
  if (!data) return null;
  if (item.kind === 'image') {
    const mime = imageTypeFromBytes(dataUrl);
    if (!mime) return null;
    return { kind: 'image', name: baseName(imageUploadName(item.label || item.name, dataUrl), 'image.png'), mime, data_base64: data };
  }
  return { ...fileType(item.mimeType || item.type, data), name: baseName(item.name || item.label, 'attachment'), data_base64: data };
}

export function hostedManifestEntry(result = {}) {
  return Object.fromEntries(MANIFEST_KEYS.map((key) => [key, result?.[key]]));
}

export async function uploadHostedAttachments({ upload, roomId, items = [], readDataUrl, randomId }) {
  const manifest = [];
  const sent = [];
  const refused = [];
  for (const item of items) {
    const dataUrl = item.kind === 'image' && item.dataUrl ? item.dataUrl : await readDataUrl(item);
    const params = hostedUploadParams(item, dataUrl);
    if (!params) {
      refused.push({ item, reason: 'unsupported file' });
      continue;
    }
    item.groupUploadId ||= randomId();
    try {
      const result = await upload({ room_id: roomId, upload_id: item.groupUploadId, ...params }, params.data_base64.length);
      manifest.push(hostedManifestEntry(result));
      sent.push(item);
    } catch (error) {
      if (!isGatewayRefusal(error)) throw error;
      delete item.groupUploadId;
      refused.push({ item, reason: gatewayRefusalText(error) });
    }
  }
  return { manifest, sent, refused };
}
