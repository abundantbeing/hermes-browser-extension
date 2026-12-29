import { isDefaultBrowserSessionTitle } from './common.mjs';

const MAX_NUMBERED_TITLES = 4;

export function sessionCreateTitle(title = '', { letHermesName = true } = {}) {
  const clean = String(title || '').trim();
  if (!clean) return undefined;
  if (letHermesName && isDefaultBrowserSessionTitle(clean)) return undefined;
  return clean;
}

export function hermesChosenTitle(session = null) {
  const clean = String(session?.title || '').trim();
  if (!clean || isDefaultBrowserSessionTitle(clean)) return '';
  return clean;
}

export function numberedTitleCandidates(title = '', count = MAX_NUMBERED_TITLES) {
  const clean = String(title || '').trim();
  if (!clean) return [];
  const total = Math.max(1, Math.floor(Number(count) || 1));
  return [clean, ...Array.from({ length: total - 1 }, (_, index) => `${clean} (${index + 2})`)];
}

export function autoNameStillAllowed({ sessionId = '', activeSessionId = '', editingSessionId = '', title = '' } = {}) {
  const id = String(sessionId || '').trim();
  if (!id || String(activeSessionId || '').trim() !== id) return false;
  if (String(editingSessionId || '').trim() === id) return false;
  return isDefaultBrowserSessionTitle(String(title || '').trim());
}

export function isTitleTakenFailure(failure = null) {
  if (!failure || typeof failure !== 'object') return false;
  if (String(failure.code || '') === 'invalid_title') return true;
  return /\bsession_title\b/.test(String(failure.detail || ''));
}

export function renameFailedBecauseTitleTaken(error = null) {
  const failures = Array.isArray(error?.renameFailures) ? error.renameFailures : [];
  return failures.some(isTitleTakenFailure);
}
