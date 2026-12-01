// DOM builder for the per-message action rail (time, restore, edit, copy,
// copy-as-markdown) and the day divider. All environment access is injected so
// it runs under linkedom.
import { messageDisplayText } from './common.mjs';
import { formatMessageTime, formatMessageTimeFull, normalizeMessageTimestamp } from './message-meta.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RESET_MS = 1600;
// 24x24 viewBox, 1.6 stroke, round caps. Simple, consistent geometry.
const ICONS = {
  copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
  'copy-markdown': ['M6 3h8l4 4v14H6z', 'M14 3v5h4', 'M9 12h6', 'M9 16h6'],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
  restore: ['M4 12a8 8 0 1 0 2.4-5.7', 'M4 4v5h5'],
  reply: ['M10 6L4 12l6 6', 'M4 12h10a6 6 0 0 1 6 6'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  speak: ['M4 9h3l4-3v12l-4-3H4z', 'M15 9v6', 'M18 7v10'],
  stop: ['M7 7h10v10H7z'],
};

function icon(document, name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('message-action-icon');
  for (const d of ICONS[name] || []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function actionButton(document, { kind, label, translate, onClick }) {
  const button = document.createElement('button');
  button.setAttribute('type', 'button');
  button.type = 'button';
  button.className = `message-action message-action-${kind}`;
  const text = translate(label);
  button.setAttribute('aria-label', text);
  button.setAttribute('title', text);
  button.title = text;
  button.append(icon(document, kind));
  button.addEventListener('click', (event) => {
    event?.stopPropagation?.(); // never toggles the bubble pin
    onClick?.(event);
  });
  return button;
}

// One click handler for every copy variant. The label is restored from the
// variant's own idle text, so "Copy as Markdown" never resets to "Copy message".
function copyButton(document, { kind, label, translate, onCopy }) {
  const button = actionButton(document, { kind, label, translate, onClick: null });
  let timer = 0;
  let generation = 0;
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    const gen = (generation += 1);
    let ok = false;
    try {
      ok = (await Promise.resolve(onCopy?.())) === true;
    } catch {
      ok = false;
    }
    // A newer click superseded this one while it awaited: drop the stale result
    // so a slow failure can never overwrite a newer success (and vice versa).
    if (gen !== generation) return;
    button.classList.remove('is-copied', 'is-copy-failed');
    button.classList.add(ok ? 'is-copied' : 'is-copy-failed');
    const state = translate(ok ? 'Copied' : 'Copy failed');
    button.setAttribute('aria-label', state);
    button.setAttribute('title', state);
    button.title = state;
    const glyph = button.querySelector('svg');
    if (ok && glyph) glyph.replaceWith(icon(document, 'check'));
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.classList.remove('is-copied', 'is-copy-failed');
      const base = translate(label);
      button.setAttribute('aria-label', base);
      button.setAttribute('title', base);
      button.title = base;
      const current = button.querySelector('svg');
      if (current) current.replaceWith(icon(document, kind));
    }, RESET_MS);
  });
  return button;
}

export function buildMessageRail({
  document, role, ts = null, now = Date.now(), locale, translate = (s) => s,
  showTime = true, canEdit = false, canRestore = false,
  replyLabel = '', durationLabel = '', canReadAloud = false, readAloudState = 'idle',
  onCopy, onCopyMarkdown, onEdit, onRestore, onReply, onReadAloud,
} = {}) {
  const rail = document.createElement('div');
  rail.className = 'message-rail';
  rail.dataset.role = role;
  const isUser = role === 'user';

  const timestamp = normalizeMessageTimestamp(ts, { now });
  const date = timestamp === null ? null : new Date(timestamp);
  if (showTime && date && Number.isFinite(date.getTime())) {
    const iso = date.toISOString();
    const time = document.createElement('time');
    time.className = 'message-time';
    time.setAttribute('datetime', iso);
    time.dateTime = iso;
    const full = formatMessageTimeFull(timestamp, { locale });
    time.setAttribute('title', full);
    time.title = full;
    time.textContent = formatMessageTime(timestamp, { now, locale });
    rail.append(time);
  }
  // How long the turn this reply ends took ("14s"), beside its time.
  if (durationLabel) {
    const duration = document.createElement('span');
    duration.className = 'message-duration';
    duration.textContent = durationLabel;
    rail.append(duration);
  }
  if (isUser && canRestore) {
    rail.append(actionButton(document, { kind: 'restore', label: 'Restore checkpoint: rerun from this prompt', translate, onClick: onRestore }));
  }
  if (isUser && canEdit) {
    rail.append(actionButton(document, { kind: 'edit', label: 'Edit message', translate, onClick: onEdit }));
  }

  // Room replies only: the caller passes the already-translated "Reply to @name".
  if (replyLabel && typeof onReply === 'function') {
    rail.append(actionButton(document, { kind: 'reply', label: replyLabel, translate: (text) => text, onClick: onReply }));
  }

  rail.append(copyButton(document, { kind: 'copy', label: 'Copy message', translate, onCopy }));
  // Raw source is only useful for assistant replies: user messages are already
  // stored as the text the user typed, so their normal Copy keeps the source.
  if (!isUser && typeof onCopyMarkdown === 'function') {
    rail.append(copyButton(document, {
      kind: 'copy-markdown',
      label: 'Copy as Markdown',
      translate,
      onCopy: onCopyMarkdown,
    }));
  }

  // Assistant replies only, and only once the reply is whole: the caller says so.
  if (!isUser && canReadAloud && typeof onReadAloud === 'function') {
    const speak = actionButton(document, { kind: 'speak', label: 'Read aloud', translate, onClick: onReadAloud });
    rail.append(speak);
    setReadAloudState(rail, readAloudState, { translate });
  }
  return rail;
}

// The speaker button while its reply is read: a stop control that says so
// (aria-pressed), with the row marked so the reply being read can be found.
export function setReadAloudState(rail, state = 'idle', { translate = (s) => s } = {}) {
  const button = rail?.querySelector?.('.message-action-speak');
  if (!button) return;
  const active = state === 'loading' || state === 'speaking';
  const text = translate(active ? 'Stop reading aloud' : 'Read aloud');
  button.setAttribute('aria-pressed', active ? 'true' : 'false');
  if (state === 'loading') button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
  button.setAttribute('aria-label', text);
  button.setAttribute('title', text);
  button.title = text;
  button.classList.toggle('is-reading', active);
  button.classList.toggle('is-loading', state === 'loading');
  const glyph = button.querySelector('svg');
  const document = button.ownerDocument;
  if (glyph && document) glyph.replaceWith(icon(document, active ? 'stop' : 'speak'));
  rail.parentElement?.classList?.toggle('is-being-read', active);
}

// Copy as Markdown: write the stored message text verbatim, so headings,
// emphasis, lists and code fences survive the paste. The normal Copy writes a
// rendered payload instead. The clipboard is injected; a missing clipboard, a
// blank message or a rejected write reports false so the button shows failure.
export async function copyMarkdownSource({ role = '', content = '', clipboard } = {}) {
  const source = messageDisplayText(role, content);
  if (!source.trim() || typeof clipboard?.writeText !== 'function') return false;
  try {
    await clipboard.writeText(source);
    return true;
  } catch {
    return false;
  }
}

export function setRailCopyEnabled(rail, enabled) {
  for (const selector of ['.message-action-copy', '.message-action-copy-markdown']) {
    const button = rail?.querySelector?.(selector);
    if (button) button.disabled = !enabled;
  }
}

export function buildDayDivider({ document, label }) {
  const divider = document.createElement('div');
  divider.className = 'message-day-divider';
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-label', label);
  const span = document.createElement('span');
  span.className = 'message-day-divider-label';
  span.textContent = label;
  divider.append(span);
  return divider;
}