const FINISHED = /^(completed|finished|done|success|error|failed)$/i;
const FAILED = /^(error|failed)$/i;

export function isVideoGenerationTool(name = '') {
  return /video_generate/i.test(String(name || ''));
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

function parsedResult(result) {
  if (result && typeof result === 'object') return result;
  const text = String(result ?? '').trim();
  if (!text.startsWith('{')) return null;
  try { return JSON.parse(text); }
  catch { return null; }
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

export function videoGenerationOutcome({ status = '', result = null } = {}) {
  const payload = parsedResult(result);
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
  if (payload?.success === false || FAILED.test(String(status || ''))) {
    return { state: 'failed', error: String(payload?.error || '').trim() };
  }
  return { state: isFinishedVideoStatus(status) ? 'failed' : 'running', error: '' };
}
