import {
  createMutationRequestId,
  isMethodNotFound,
  normalizeCanonicalSession,
  refusalReason,
  SESSION_MUTATE_METHOD,
  SESSION_RESUME_METHOD,
} from './session-mutate.mjs';

export const SESSION_FLAGS = Object.freeze(['pinned', 'unread', 'archived']);
export const SESSION_MARKS_STORAGE_KEY = 'hermesBrowserSessionMarks';
export const SESSION_MARKS_LIMIT = 200;

const SESSION_DETACH_METHOD = 'session.detach';
const LEGACY_ARCHIVE_METHOD = 'session.archive';
const LEGACY_DELETE_METHOD = 'session.delete';
const RUNNING_REASONS = /session_busy|session_active_turn|unknown_execution|active session/i;
const STALE_REASONS = /revision_conflict|stale_generation/i;

function clean(value) {
  return String(value ?? '').trim();
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function sessionFlagChange(change = {}) {
  const flags = {};
  for (const name of SESSION_FLAGS) {
    if (typeof change[name] === 'boolean') flags[name] = change[name];
  }
  if (clean(change.title)) flags.title = clean(change.title);
  if (flags.archived === true) flags.pinned = false;
  return flags;
}

export function sessionPath(sessionId, suffix = '', query = {}) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(name, String(value));
  }
  const search = params.toString();
  return `/api/sessions/${encodeURIComponent(clean(sessionId))}${suffix}${search ? `?${search}` : ''}`;
}

function detailText(value) {
  if (typeof value === 'string') return value;
  const source = plainObject(value);
  return clean(source.code || source.reason || source.message || (typeof source.detail === 'string' ? source.detail : ''));
}

export function classifySessionFailure({ status = 0, detail = '' } = {}) {
  const text = clean(detail);
  if (RUNNING_REASONS.test(text)) return 'running';
  if (status === 404) return 'missing';
  if (status === 401 || status === 403) return 'refused';
  return 'failed';
}

function failure(route, { status = 0, detail = '', reason = '' } = {}) {
  return { ok: false, route, status, detail: clean(detail), reason: reason || classifySessionFailure({ status, detail }) };
}

function mutationQuery(fence, profile) {
  return { profile, ...fence };
}

export function createApiSessionRoute({ request } = {}) {
  const call = async (method, sessionId, body) => {
    const response = await request(sessionPath(sessionId), {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.json().catch(() => null);
    if (response.ok) return { ok: true, route: 'api', payload };
    return failure('api', { status: response.status, detail: detailText(payload?.error) });
  };
  return {
    id: 'api',
    change: (sessionId, flags) => call('PATCH', sessionId, flags),
    remove: (sessionId) => call('DELETE', sessionId),
  };
}

export function createDashboardSessionRoute({ request, fence = () => ({}), profile = () => '' } = {}) {
  const attempt = async (send) => {
    try {
      return { ok: true, route: 'dashboard', payload: await send() };
    } catch (error) {
      return failure('dashboard', { status: Number(error?.status) || 0, detail: error?.detail || error?.message });
    }
  };
  const fenceFor = async (sessionId) => fence(
    await request(sessionPath(sessionId, '/mutation-snapshot', { profile: profile() }), { method: 'GET' }).catch(() => null),
  );
  return {
    id: 'dashboard',
    change: (sessionId, flags) => attempt(async () => request(sessionPath(sessionId, '', { profile: profile() }), {
      method: 'PATCH',
      body: { ...flags, ...(profile() ? { profile: profile() } : {}), ...await fenceFor(sessionId) },
    })),
    remove: (sessionId) => attempt(async () => request(
      sessionPath(sessionId, '', mutationQuery(await fenceFor(sessionId), profile())),
      { method: 'DELETE' },
    )),
  };
}

export function createSocketSessionRoute({
  client = () => null,
  profile = () => '',
  newRequestId = () => createMutationRequestId('hbe-session'),
} = {}) {
  const ready = () => {
    const socket = client();
    return socket?.readyState === 1 && typeof socket.request === 'function' ? socket : null;
  };
  const mutate = async (sessionId, operation, payload) => {
    const socket = ready();
    if (!socket) return failure('socket', { reason: 'offline' });
    if (socket.readyPayload?.session_authority !== true) return legacy(socket, sessionId, operation, payload);
    let raw = null;
    try {
      raw = await socket.request(SESSION_RESUME_METHOD, { session_id: sessionId, omit_messages: true });
      const snapshot = normalizeCanonicalSession(raw);
      if (!snapshot) return failure('socket', { detail: 'malformed snapshot' });
      if (operation === 'delete' && snapshot.running) return failure('socket', { detail: 'session_busy' });
      const receipt = await socket.request(SESSION_MUTATE_METHOD, {
        session_id: snapshot.sessionId || sessionId,
        request_id: newRequestId(),
        expected_revision: snapshot.revision,
        expected_generation: snapshot.generation,
        operation,
        payload,
      });
      return { ok: true, route: 'socket', payload: receipt };
    } catch (error) {
      const reason = refusalReason(error);
      if (isMethodNotFound(error)) return failure('socket', { reason: 'unsupported', detail: reason });
      return failure('socket', { status: reason === 'not_found' || reason === 'session_not_found' ? 404 : 0, detail: reason || error?.message });
    } finally {
      const subscription = clean(raw?.subscription_id);
      if (subscription) {
        await socket.request(SESSION_DETACH_METHOD, { session_id: clean(raw.session_id) || sessionId, subscription_id: subscription })
          .catch(() => undefined);
      }
    }
  };
  const legacy = async (socket, sessionId, operation, payload) => {
    const scope = { session_id: sessionId, ...(profile() ? { profile: profile() } : {}) };
    const flags = Object.keys(payload);
    const archiveOnly = operation === 'sidebar' && typeof payload.archived === 'boolean' && flags.every((name) => name === 'archived' || name === 'pinned');
    if (operation !== 'delete' && !archiveOnly) return failure('socket', { reason: 'unsupported' });
    try {
      const receipt = operation === 'delete'
        ? await socket.request(LEGACY_DELETE_METHOD, scope)
        : await socket.request(LEGACY_ARCHIVE_METHOD, { ...scope, archived: payload.archived });
      return { ok: true, route: 'socket', payload: receipt };
    } catch (error) {
      if (isMethodNotFound(error)) return failure('socket', { reason: 'unsupported' });
      return failure('socket', { status: /not found/i.test(clean(error?.message)) ? 404 : 0, detail: error?.message });
    }
  };
  return {
    id: 'socket',
    change: (sessionId, flags) => mutate(sessionId, 'sidebar', flags),
    remove: (sessionId) => mutate(sessionId, 'delete', {}),
  };
}

export function createTabSessionRoute({ run } = {}) {
  const attempt = async (input) => {
    const result = await run(input);
    if (result?.ok) return { ok: true, route: 'tab', payload: result.payload };
    return failure('tab', { status: Number(result?.status) || 0, detail: result?.detail, reason: result?.reason === 'http' ? '' : clean(result?.reason) });
  };
  return {
    id: 'tab',
    change: (sessionId, flags) => attempt({ action: 'change', sessionId, flags }),
    remove: (sessionId) => attempt({ action: 'delete', sessionId }),
  };
}

export async function runSessionRoutes(routes = [], run) {
  const failures = [];
  const attempt = async (route) => {
    try {
      return await run(route);
    } catch (error) {
      return failure(route.id, { detail: error?.message || String(error) });
    }
  };
  for (const route of routes.filter(Boolean)) {
    let result = await attempt(route);
    if (!result?.ok && STALE_REASONS.test(clean(result?.detail))) result = await attempt(route);
    if (result?.ok) return { ...result, failures };
    failures.push(result);
    if (result?.reason === 'running') break;
  }
  return { ok: false, failures };
}

export async function changeSessionFlags(routes, sessionId, change) {
  const id = clean(sessionId);
  const flags = sessionFlagChange(change);
  if (!id || !Object.keys(flags).length) return { ok: false, failures: [] };
  return { flags, ...await runSessionRoutes(routes, (route) => route.change(id, flags)) };
}

export async function deleteSession(routes, sessionId) {
  const id = clean(sessionId);
  if (!id) return { ok: false, failures: [] };
  const result = await runSessionRoutes(routes, (route) => route.remove(id));
  if (result.ok) return result;
  const gone = result.failures.length > 0 && result.failures.every((entry) => entry.reason === 'missing');
  return gone ? { ok: true, alreadyGone: true, failures: result.failures } : result;
}

export function sessionFailureKey(failures = []) {
  const reasons = failures.map((entry) => clean(entry?.reason));
  if (reasons.includes('running')) return 'history.running';
  if (reasons.includes('no_dashboard_tab') || reasons.includes('not_signed_in')) return 'history.sign_in_tab';
  if (reasons.length && reasons.every((reason) => reason === 'unsupported')) return 'history.unsupported';
  return 'history.change_failed';
}

export function normalizeSessionMarks(value) {
  const source = plainObject(value);
  const marks = { unread: {}, pinned: {}, archived: {} };
  for (const [id, at] of Object.entries(plainObject(source.unread))) if (clean(id)) marks.unread[id] = Number(at) || 0;
  for (const [id, pinned] of Object.entries(plainObject(source.pinned))) if (clean(id) && typeof pinned === 'boolean') marks.pinned[id] = pinned;
  for (const [id, row] of Object.entries(plainObject(source.archived))) {
    if (!clean(id)) continue;
    const session = plainObject(row);
    marks.archived[id] = {
      id,
      title: clean(session.title).slice(0, 200),
      source: clean(session.source),
      messageCount: Number(session.messageCount) || 0,
      lastActive: Number(session.lastActive) || 0,
      at: Number(session.at) || 0,
    };
  }
  return marks;
}

function newestEntries(entries, stamp) {
  return Object.fromEntries(Object.entries(entries).sort(([, a], [, b]) => stamp(b) - stamp(a)).slice(0, SESSION_MARKS_LIMIT));
}

export function markSession(marks, session = {}, change = {}, now = Date.now()) {
  const next = normalizeSessionMarks(marks);
  const id = clean(session.id);
  if (!id) return next;
  if (change.deleted === true) {
    delete next.unread[id];
    delete next.pinned[id];
    delete next.archived[id];
    return next;
  }
  if (change.unread === true) next.unread[id] = now;
  if (change.unread === false) delete next.unread[id];
  if (typeof change.pinned === 'boolean') next.pinned[id] = change.pinned;
  if (change.archived === true) next.archived[id] = normalizeSessionMarks({ archived: { [id]: { ...session, at: now } } }).archived[id];
  if (change.archived === false) delete next.archived[id];
  next.unread = newestEntries(next.unread, (at) => at);
  next.archived = newestEntries(next.archived, (row) => row.at);
  next.pinned = Object.fromEntries(Object.entries(next.pinned).slice(-SESSION_MARKS_LIMIT));
  return next;
}

export function sessionFlagsFromRows(rows = []) {
  const flags = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = clean(row?.id || row?.session_id);
    if (!id) continue;
    flags.set(id, {
      ...(typeof row.pinned === 'boolean' ? { pinned: row.pinned } : {}),
      ...(typeof row.unread === 'boolean' ? { unread: row.unread } : {}),
    });
  }
  return flags;
}

export function applySessionFlags(sessions = [], { flags = new Map(), marks = {} } = {}) {
  const local = normalizeSessionMarks(marks);
  return sessions.map((session) => {
    const id = clean(session?.id);
    const reported = flags.get(id) || {};
    const pinned = [reported.pinned, session.pinned, local.pinned[id]].find((value) => typeof value === 'boolean') === true;
    const unread = [reported.unread, session.unread].find((value) => typeof value === 'boolean') ?? Object.hasOwn(local.unread, id);
    return { ...session, pinned, unread };
  });
}

export function archivedSessionRows({ rows = null, marks = {} } = {}) {
  if (Array.isArray(rows)) return { sessions: rows, partial: false };
  const sessions = Object.values(normalizeSessionMarks(marks).archived)
    .sort((a, b) => b.at - a.at)
    .map(({ at: _at, ...session }) => ({ ...session, archived: true }));
  return { sessions, partial: true };
}

export function sessionExportPayload({ sessionId = '', title = '', session = null, messages = [], now = new Date() } = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  return {
    exported_at: now.toISOString(),
    session_id: clean(sessionId),
    title: clean(title) || null,
    session,
    message_count: rows.length,
    messages: rows,
  };
}

function filePart(value) {
  return clean(value).toLowerCase().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 48);
}

export function sessionExportFilename(sessionId = '', title = '') {
  return `${filePart(title) || 'session'}-${filePart(sessionId).slice(-8) || 'chat'}.json`;
}
