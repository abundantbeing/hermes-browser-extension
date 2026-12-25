import {
  applySessionFlags,
  archivedSessionRows,
  changeSessionFlags,
  deleteSession,
  markSession,
  normalizeSessionMarks,
  sessionFlagsFromRows,
} from './session-options.mjs';

const ARCHIVE_CHECK_LIMIT = 40;

function clean(value) {
  return String(value ?? '').trim();
}

export function createSessionOptions({
  routes = () => [],
  scope = () => '',
  storageKey = () => '',
  storage = null,
  readRows = async () => null,
  readSession = async () => undefined,
  patchSession = () => {},
  dropSession = () => {},
  currentSessionId = () => '',
  onChange = () => {},
  now = () => Date.now(),
} = {}) {
  let scopeKey = null;
  let loading = null;
  let marks = normalizeSessionMarks();
  let flags = new Map();
  let archived = null;
  const seen = new Map();
  const reading = new Set();
  const pending = new Set();
  const note = (key, redo) => reading.forEach((read) => { if (read.key === key) read.edits.add(redo); });

  function ready() {
    const key = scope();
    if (key === scopeKey) return loading;
    scopeKey = key;
    marks = normalizeSessionMarks();
    flags = new Map();
    archived = null;
    seen.clear();
    const name = storageKey();
    loading = Promise.resolve(storage?.get?.(name))
      .then((stored) => {
        if (scopeKey === key) marks = normalizeSessionMarks(stored?.[name]);
      })
      .catch(() => undefined);
    return loading;
  }

  function saveMarks(next) {
    marks = next;
    void Promise.resolve(storage?.set?.({ [storageKey()]: marks })).catch(() => undefined);
  }

  function setFlags(id, values) {
    const next = { ...flags.get(id) };
    for (const name of ['pinned', 'unread']) {
      if (typeof values[name] === 'boolean') next[name] = values[name];
      else if (Object.hasOwn(values, name)) delete next[name];
    }
    flags.set(id, next);
  }

  function apply(session, change) {
    const id = clean(session.id);
    setFlags(id, change);
    patchSession(id, change);
    if (typeof change.archived === 'boolean' && Array.isArray(archived)) {
      archived = archived.filter((row) => clean(row.id) !== id);
      if (change.archived) archived = [{ ...session, archived: true, pinned: false }, ...archived];
    }
  }

  function archivedView() {
    void ready();
    return archivedSessionRows({ rows: archived, marks });
  }

  function decorate(sessions = []) {
    void ready();
    const hidden = new Set(archivedView().sessions.map((session) => clean(session.id)));
    const current = clean(currentSessionId());
    return applySessionFlags(sessions.filter((session) => session.archived !== true && !hidden.has(clean(session.id))), { flags, marks })
      .map((session) => (session.unread && !Object.hasOwn(marks.unread, clean(session.id)) && (clean(session.id) === current || seenSince(session))
        ? { ...session, unread: false }
        : session));
  }

  function seenSince(session) {
    const at = seen.get(clean(session.id));
    if (!at) return false;
    const active = Number(session.lastActive) || 0;
    return (active < 1_000_000_000_000 ? active * 1000 : active) <= at;
  }

  async function change(session, values, { quiet = false } = {}) {
    await ready();
    const key = scopeKey;
    const id = clean(session?.id);
    const before = { flags: flags.has(id) ? { ...flags.get(id) } : null, archived, marks };
    const known = { pinned: session?.pinned, unread: session?.unread, archived: session?.archived === true };
    const wanted = values.archived === true ? { ...values, pinned: false } : values;
    const redo = () => apply(session, wanted);
    const waiting = { key, redo };
    pending.add(waiting);
    note(key, redo);
    redo();
    saveMarks(markSession(marks, session, wanted, now()));
    if (!quiet) onChange();
    const result = await changeSessionFlags(routes(), id, values).finally(() => pending.delete(waiting));
    if (!result.ok) reading.forEach((read) => read.edits.delete(redo));
    if (scopeKey !== key) return result;
    if (!result.ok) {
      if (before.flags) flags.set(id, before.flags);
      else flags.delete(id);
      archived = before.archived;
      patchSession(id, Object.fromEntries(Object.keys(values).filter((name) => name in known).map((name) => [name, known[name]])));
      saveMarks(before.marks);
      onChange();
    }
    return result;
  }

  async function remove(session) {
    await ready();
    const key = scopeKey;
    const id = clean(session?.id);
    const result = await deleteSession(routes(), id);
    if (!result.ok) return result;
    const forget = () => {
      flags.delete(id);
      if (Array.isArray(archived)) archived = archived.filter((row) => clean(row.id) !== id);
      dropSession(id);
    };
    note(key, forget);
    if (scopeKey !== key) return result;
    seen.delete(id);
    forget();
    saveMarks(markSession(marks, { id }, { deleted: true }));
    onChange();
    return result;
  }

  async function checkArchivedMarks(key) {
    const ids = Object.keys(marks.archived).slice(0, ARCHIVE_CHECK_LIMIT);
    const answers = await Promise.all(ids.map((id) => Promise.resolve(readSession(id)).catch(() => undefined)));
    if (scopeKey !== key) return;
    const gone = ids.filter((_id, index) => answers[index] === null || answers[index]?.archived === false);
    if (!gone.length) return;
    let next = marks;
    for (const id of gone) next = markSession(next, { id }, { archived: false });
    saveMarks(next);
  }

  async function refresh() {
    await ready();
    const key = scopeKey;
    const read = { key, edits: new Set([...pending].filter((waiting) => waiting.key === key).map((waiting) => waiting.redo)) };
    reading.add(read);
    const [rows, archivedRows] = await Promise.all([
      Promise.resolve(readRows({ archived: false })).catch(() => null),
      Promise.resolve(readRows({ archived: true })).catch(() => null),
    ]);
    reading.delete(read);
    if (scopeKey !== key) return;
    if (Array.isArray(rows)) {
      flags = sessionFlagsFromRows(rows);
      const read = Object.keys(marks.unread).filter((id) => flags.get(id)?.unread === false);
      if (read.length) saveMarks(read.reduce((next, id) => markSession(next, { id }, { unread: false }), marks));
    }
    archived = Array.isArray(archivedRows) ? archivedRows.map((row) => ({ ...row, archived: true })) : null;
    read.edits.forEach((redo) => redo());
    if (!archived) await checkArchivedMarks(key);
    if (scopeKey !== key) return;
    onChange();
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = clean(row.id);
      if (row.unread !== true || Object.hasOwn(marks.unread, id)) continue;
      if (id === clean(currentSessionId()) || seenSince(row)) void change(row, { unread: false }, { quiet: true });
    }
  }

  async function opened(session) {
    await ready();
    const id = clean(session?.id);
    const previous = clean(currentSessionId());
    if (previous) seen.set(previous, now());
    if (!id) return;
    seen.set(id, now());
    const unread = flags.get(id)?.unread ?? session.unread ?? Object.hasOwn(marks.unread, id);
    if (unread === true || Object.hasOwn(marks.unread, id)) await change({ ...session, unread: true }, { unread: false }, { quiet: true });
  }

  return { ready, decorate, archived: archivedView, change, remove, refresh, opened };
}
