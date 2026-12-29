import { isBrowserDisplayMessageVisible } from './web-run-state.mjs';

const FINISHED = /^(completed|finished|done|success|error|failed)$/i;
const FAILED = /^(error|failed)$/i;

const VIDEO_TOOL_NAMES = new Set(['xai_video_edit', 'xai_video_extend']);
const VIDEO_EXTENSION = '(?:mp4|webm|mov|mkv|m4v)';
export const REMOTE_VIDEO_MAX_BYTES = 200 * 1024 * 1024;

export function isVideoGenerationTool(name = '') {
  const value = String(name || '').trim();
  return /video_generate/i.test(value) || VIDEO_TOOL_NAMES.has(value.toLowerCase());
}

export function isFinishedVideoStatus(status = '') {
  return FINISHED.test(String(status || ''));
}

export function videoAspectClass(value = '') {
  const match = String(value || '').trim().match(/^(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)$/i);
  if (!match) return 'landscape';
  const ratio = Number(match[1]) / Number(match[2]);
  if (!Number.isFinite(ratio) || ratio <= 0) return 'landscape';
  if (Math.abs(ratio - 1) < 0.05) return 'square';
  return ratio < 1 ? 'portrait' : 'landscape';
}

function looseField(text, name) {
  const quoted = text.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
  if (quoted) {
    try { return JSON.parse(`"${quoted[1]}"`); }
    catch { return quoted[1]; }
  }
  const bare = text.match(new RegExp(`"${name}"\\s*:\\s*(true|false|null|-?\\d+(?:\\.\\d+)?)`));
  return bare ? JSON.parse(bare[1]) : undefined;
}

function looseResult(text) {
  const payload = {};
  for (const name of ['success', 'video', 'error', 'aspect_ratio', 'duration']) {
    const value = looseField(text, name);
    if (value !== undefined) payload[name] = value;
  }
  return Object.keys(payload).length ? payload : null;
}

function parsedResult(result) {
  if (Array.isArray(result)) return null;
  if (result && typeof result === 'object') return result;
  const text = String(result ?? '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return looseResult(text);
  }
}

function remoteVideoHost(video) {
  if (!/^https?:\/\//i.test(video)) return null;
  try {
    const url = new URL(video);
    return /^https?:$/.test(url.protocol) && url.host ? url.host : '';
  } catch {
    return '';
  }
}

export function videoGenerationOutcome({ status = '', result = null, preview = '' } = {}) {
  const payload = parsedResult(result) || parsedResult(preview);
  const video = typeof payload?.video === 'string' ? payload.video.trim() : '';
  const host = remoteVideoHost(video);
  if (payload?.success !== false && video && host !== '') {
    return {
      state: 'ready',
      video,
      remote: host !== null,
      host: host || '',
      aspectRatio: String(payload.aspect_ratio || ''),
      duration: Number(payload.duration) > 0 ? Number(payload.duration) : 0,
    };
  }
  const error = typeof payload?.error === 'string' ? payload.error.trim() : '';
  if (payload?.success === false || error || FAILED.test(String(status || ''))) {
    return { state: 'failed', error };
  }
  if (!isFinishedVideoStatus(status)) return { state: 'running', error: '' };
  const answered = payload || (typeof result === 'string' && result.trim());
  return answered ? { state: 'failed', error: '' } : { state: 'awaiting', error: '' };
}

export function videoReferencesInText(text = '') {
  const source = String(text || '');
  const pattern = new RegExp([
    `MEDIA:\\s*["'\`]?([^\\s"'\`]+?\\.${VIDEO_EXTENSION})(?=$|[\\s"'\`)\\].,])`,
    `(https:\\/\\/[^\\s"'\`<>()\\]]+?\\.${VIDEO_EXTENSION}(?:\\?[^\\s"'\`<>()\\]]*[^\\s"'\`<>()\\].,])?)(?=$|[\\s"'\`<>()\\].,])`,
    `(?:^|[\\s"'\`(])((?:[A-Za-z]:[\\\\/]|\\/|~\\/)[^\\s"'\`<>()]*?\\.${VIDEO_EXTENSION})(?=$|[\\s"'\`<>()\\].,])`,
  ].join('|'), 'gi');
  const found = [];
  for (const match of source.matchAll(pattern)) {
    const reference = (match[1] || match[2] || match[3] || '').trim();
    if (reference && !found.includes(reference)) found.push(reference);
  }
  return found;
}

function decodedPath(value) {
  try {
    return decodeURIComponent(String(value).replace(/%(2f|5c|3f|23)/gi, (_, hex) => `%25${hex.toUpperCase()}`));
  } catch {
    return value;
  }
}

export function videoSourceKey(value = '') {
  let path = String(value || '').trim();
  const remote = path.match(/^(https?:)\/\/([^/?#]*)([^#]*)/i);
  if (remote) return `${remote[1].toLowerCase()}//${remote[2].toLowerCase()}${decodedPath(remote[3])}`;
  if (/^file:\/\//i.test(path)) path = decodedPath(path.replace(/^file:\/\/(?:localhost)?/i, '')).replace(/^\/(?=[a-z]:[\\/])/i, '');
  else if (/%[0-9a-f]{2}/i.test(path)) path = decodedPath(path);
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(path) || (path.startsWith('~') && path.includes('\\'));
  if (windows) path = path.replace(/\\/g, '/');
  return windows ? path.toLowerCase() : path;
}

function homeRelativeKey(key) {
  const home = key.match(/^(?:\/home\/[^/]+|\/Users\/[^/]+|\/root|[a-z]:\/users\/[^/]+)(?=\/)/i);
  return home ? `~${key.slice(home[0].length)}` : '';
}

export function sameVideoSource(a = '', b = '') {
  const left = videoSourceKey(a);
  const right = videoSourceKey(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.startsWith('~/')) return homeRelativeKey(right) === left;
  if (right.startsWith('~/')) return homeRelativeKey(left) === right;
  return false;
}

async function readCappedVideoBody(response, maxBytes, type) {
  const reader = response.body?.getReader?.();
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value?.byteLength || 0;
    if (total > maxBytes) {
      await Promise.resolve(reader.cancel?.()).catch(() => {});
      return null;
    }
    if (value) chunks.push(value);
  }
  return total > 0 ? new Blob(chunks, { type: type || 'video/mp4' }) : null;
}

export async function fetchRemoteVideoObjectUrl(url = '', {
  fetchFn = globalThis.fetch?.bind(globalThis),
  createObjectUrl = (blob) => globalThis.URL?.createObjectURL?.(blob),
  maxBytes = REMOTE_VIDEO_MAX_BYTES,
  timeoutMs = 120_000,
} = {}) {
  const address = String(url || '').trim();
  if (!/^https:\/\//i.test(address) || !remoteVideoHost(address) || typeof fetchFn !== 'function') return '';
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchFn(address, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: controller?.signal,
    });
    if (!response?.ok) return '';
    const landed = String(response.url || address);
    if (!/^https:\/\//i.test(landed) || !remoteVideoHost(landed)) return '';
    const type = String(response.headers?.get?.('content-type') || '').toLowerCase();
    if (type && !/^(video\/|application\/octet-stream|binary\/octet-stream)/.test(type)) return '';
    const declared = Number(response.headers?.get?.('content-length') || 0);
    if (declared > maxBytes) return '';
    const blob = await readCappedVideoBody(response, maxBytes, type);
    if (!blob) return '';
    const objectUrl = String(createObjectUrl(blob) || '');
    return objectUrl.startsWith('blob:') ? objectUrl : '';
  } catch {
    return '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function videoFileName(video = '') {
  const value = String(video || '').trim();
  let path = value;
  if (/^https?:\/\//i.test(value)) {
    try { path = decodeURIComponent(new URL(value).pathname); }
    catch { path = ''; }
  }
  const name = path.split(/[\\/]/).pop() || '';
  return new RegExp(`\\.${VIDEO_EXTENSION}$`, 'i').test(name) ? name : 'video.mp4';
}

export function finishedVideosByReply(rows = []) {
  const replies = new Map();
  if (!Array.isArray(rows)) return replies;
  const names = new Map();
  let waiting = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const call of Array.isArray(row.tool_calls) ? row.tool_calls : []) {
      const id = String(call?.id || call?.call_id || '');
      if (id) names.set(id, String(call?.function?.name || call?.name || ''));
    }
    const role = String(row.role || '').toLowerCase();
    if (role === 'user') {
      waiting = [];
    } else if (role === 'tool' && row.display_kind !== 'hidden') {
      const id = String(row.tool_call_id || '');
      const rawName = names.get(id) || String(row.tool_name || row.name || '');
      const result = row.result ?? row.content;
      const state = isVideoGenerationTool(rawName) ? videoGenerationOutcome({ status: 'completed', result }).state : '';
      if (state === 'ready' || state === 'failed') {
        waiting.push({ rawName, activityId: id, status: 'completed', result });
      }
    } else if (role === 'assistant' && waiting.length && isBrowserDisplayMessageVisible(row)) {
      replies.set(row, waiting);
      waiting = [];
    }
  }
  return replies;
}

function plainReplyText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function rowCallIds(row) {
  const ids = (Array.isArray(row?.tool_calls) ? row.tool_calls : []).map((call) => String(call?.id || call?.call_id || ''));
  return [...ids, String(row?.tool_call_id || '')].filter(Boolean);
}

function rowRole(row) {
  return String(row?.role || '').toLowerCase();
}

export function currentTurnRows(rows = [], { reply = '', earlierReply = '', callIds = [] } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const said = plainReplyText(reply);
  if (!said) return null;
  const known = new Set((Array.isArray(callIds) ? callIds : []).map(String).filter(Boolean));
  const anchor = known.size ? list.findLastIndex((row) => rowCallIds(row).some((id) => known.has(id))) : -1;
  if (anchor < 0 && plainReplyText(earlierReply) === said) return null;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (rowRole(list[index]) !== 'assistant' || plainReplyText(list[index].content) !== said) continue;
    const start = list.slice(0, index).findLastIndex((row) => rowRole(row) === 'user');
    const after = list.slice(index + 1).findIndex((row) => rowRole(row) === 'user');
    const end = after < 0 ? list.length : index + 1 + after;
    if (anchor >= 0 && (anchor < start || anchor >= end)) continue;
    return list.slice(Math.max(start, 0), end);
  }
  return null;
}
