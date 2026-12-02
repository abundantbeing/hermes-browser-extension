// DOM builder for the per-message action rail (time, restore, edit, copy,
// and a copy menu on replies) and the day divider. All environment access is
// injected so it runs under linkedom.
import { messageDisplayText } from './common.mjs';
import { splitAdaptiveSegments } from './adaptive-ui.mjs';
import { formatMessageTime, formatMessageTimeFull, normalizeMessageTimestamp } from './message-meta.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RESET_MS = 1600;
// 24x24 viewBox, 1.6 stroke, round caps. Simple, consistent geometry.
const ICONS = {
  copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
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

// Show success or failure on a copy button, then restore its idle label.
function applyCopyFeedback(button, { document, ok, label, translate, kind, timerRef }) {
  button.classList.remove('is-copied', 'is-copy-failed');
  button.classList.add(ok ? 'is-copied' : 'is-copy-failed');
  const state = translate(ok ? 'Copied' : 'Copy failed');
  button.setAttribute('aria-label', state);
  button.setAttribute('title', state);
  button.title = state;
  const glyph = button.querySelector('svg');
  if (ok && glyph) glyph.replaceWith(icon(document, 'check'));
  clearTimeout(timerRef.id);
  timerRef.id = setTimeout(() => {
    button.classList.remove('is-copied', 'is-copy-failed');
    const base = translate(label);
    button.setAttribute('aria-label', base);
    button.setAttribute('title', base);
    button.title = base;
    const current = button.querySelector('svg');
    if (current) current.replaceWith(icon(document, kind));
  }, RESET_MS);
}

async function runCopyAction(button, { document, onCopy, label, translate, kind, timerRef, generationRef }) {
  const gen = (generationRef.value += 1);
  let ok = false;
  try {
    ok = (await Promise.resolve(onCopy?.())) === true;
  } catch {
    ok = false;
  }
  // A newer click superseded this one while it awaited: drop the stale result
  // so a slow failure can never overwrite a newer success (and vice versa).
  if (gen !== generationRef.value) return;
  applyCopyFeedback(button, { document, ok, label, translate, kind, timerRef });
}

function copyButton(document, { kind, label, translate, onCopy }) {
  const button = actionButton(document, { kind, label, translate, onClick: null });
  const timerRef = { id: 0 };
  const generationRef = { value: 0 };
  button.addEventListener('click', () => {
    if (button.disabled) return;
    void runCopyAction(button, { document, onCopy, label, translate, kind, timerRef, generationRef });
  });
  return button;
}

function closeCopyMenu(wrap) {
  const button = wrap?.querySelector?.('.message-action-copy');
  const menu = wrap?.querySelector?.('.message-copy-menu');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  menu.classList.remove('is-below');
  button?.setAttribute('aria-expanded', 'false');
  wrap._copyMenuCleanup?.();
  wrap._copyMenuCleanup = null;
}

function placeCopyMenu(menu) {
  menu.classList.remove('is-below');
  const rect = menu.getBoundingClientRect?.();
  if (rect && rect.top < 8) menu.classList.add('is-below');
}

// Assistant replies: one Copy button opens a short menu so Copy as text and
// Copy as Markdown share the rail instead of adding a second icon.
function copyMenuButton(document, { translate, onCopy, onCopyMarkdown }) {
  const wrap = document.createElement('div');
  wrap.className = 'message-copy-wrap';
  const button = actionButton(document, { kind: 'copy', label: 'Copy message', translate, onClick: null });
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');

  const menu = document.createElement('div');
  menu.className = 'message-copy-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  const makeItem = (label, which) => {
    const item = document.createElement('button');
    item.setAttribute('type', 'button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.className = `message-copy-menu-item message-copy-menu-item-${which}`;
    const text = translate(label);
    item.textContent = text;
    item.setAttribute('aria-label', text);
    return item;
  };
  const textItem = makeItem('Copy as text', 'text');
  const markdownItem = makeItem('Copy as Markdown', 'markdown');
  menu.append(textItem, markdownItem);
  const items = () => [textItem, markdownItem];

  const timerRef = { id: 0 };
  const generationRef = { value: 0 };

  function close({ restoreFocus = false } = {}) {
    const wasOpen = !menu.hidden;
    closeCopyMenu(wrap);
    if (wasOpen && restoreFocus) button.focus?.();
  }

  function open() {
    if (button.disabled) return;
    const root = document.querySelectorAll ? document : null;
    if (root) {
      for (const other of root.querySelectorAll('.message-copy-wrap')) {
        if (other !== wrap) closeCopyMenu(other);
      }
    }
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    placeCopyMenu(menu);
    items()[0].focus?.();

    const onDocClick = (event) => {
      if (!wrap.isConnected) { close({ restoreFocus: false }); return; }
      if (wrap.contains(event.target)) return;
      close({ restoreFocus: false });
    };
    const onDocKey = (event) => {
      if (!wrap.isConnected) { close({ restoreFocus: false }); return; }
      if (event.key === 'Escape') {
        event.preventDefault?.();
        close({ restoreFocus: true });
      }
    };
    // Capture, so a click on another action (which stops propagation) still dismisses the menu.
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onDocKey);
    wrap._copyMenuCleanup = () => {
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onDocKey);
    };
  }

  button.addEventListener('click', (event) => {
    event?.stopPropagation?.();
    if (button.disabled) return;
    if (menu.hidden) open();
    else close({ restoreFocus: true });
  });

  button.addEventListener('keydown', (event) => {
    if (button.disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault?.();
      if (menu.hidden) open();
      if (event.key === 'ArrowUp') items()[items().length - 1].focus?.();
    }
  });

  menu.addEventListener('keydown', (event) => {
    const list = items();
    const index = Math.max(0, list.indexOf(event.target));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault?.();
      const next = event.key === 'ArrowDown'
        ? list[(index + 1) % list.length]
        : list[(index - 1 + list.length) % list.length];
      next.focus?.();
    } else if (event.key === 'Home') {
      event.preventDefault?.();
      list[0].focus?.();
    } else if (event.key === 'End') {
      event.preventDefault?.();
      list[list.length - 1].focus?.();
    } else if (event.key === 'Escape') {
      event.preventDefault?.();
      close({ restoreFocus: true });
    } else if (event.key === 'Tab') {
      close({ restoreFocus: false });
    }
  });

  async function choose(which) {
    close({ restoreFocus: true });
    const onAction = which === 'markdown' ? onCopyMarkdown : onCopy;
    await runCopyAction(button, {
      document, onCopy: onAction, label: 'Copy message', translate, kind: 'copy',
      timerRef, generationRef,
    });
  }

  textItem.addEventListener('click', (event) => {
    event?.stopPropagation?.();
    void choose('text');
  });
  markdownItem.addEventListener('click', (event) => {
    event?.stopPropagation?.();
    void choose('markdown');
  });

  wrap.append(button, menu);
  return wrap;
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

  // Raw source is only useful for assistant replies: user messages are already
  // stored as the text the user typed, so their normal Copy keeps the source.
  if (!isUser && typeof onCopyMarkdown === 'function') {
    rail.append(copyMenuButton(document, { translate, onCopy, onCopyMarkdown }));
  } else {
    rail.append(copyButton(document, { kind: 'copy', label: 'Copy message', translate, onCopy }));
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

// Copy as Markdown: write the stored message text as written, so headings,
// emphasis, lists and code fences survive the paste (Vivid UI blocks excepted). The normal Copy writes a
// rendered payload instead. The clipboard is injected; a missing clipboard, a
// blank message or a rejected write reports false so the button shows failure.
// Cuts only the Vivid UI fences out of a reply. Everything else stays exactly as
// written, so indented code keeps its indentation; only the blank lines the cut
// leaves behind are dropped.
function withoutAdaptiveBlocks(text) {
  const blocks = splitAdaptiveSegments(text, { streaming: false }).filter((segment) => segment.kind === 'ui');
  if (!blocks.length) return text;
  const source = String(text).replace(/\r\n/g, '\n');
  const kept = [];
  let cursor = 0;
  for (const block of blocks) {
    const start = Number(String(block.id).slice(1));
    kept.push(source.slice(cursor, start));
    cursor = start + block.raw.length;
  }
  kept.push(source.slice(cursor));
  return kept.map((part) => part.replace(/^\n+|\n+$/g, '')).filter((part) => part.trim()).join('\n\n');
}

export async function copyMarkdownSource({ role = '', content = '', clipboard } = {}) {
  let source = messageDisplayText(role, content);
  // Vivid UI blocks are structured JSON the panel draws as cards; the reply's own
  // prose and code fences are the Markdown. A reply without blocks copies verbatim.
  if (role !== 'user') source = withoutAdaptiveBlocks(source);
  if (!source.trim() || typeof clipboard?.writeText !== 'function') return false;
  try {
    await clipboard.writeText(source);
    return true;
  } catch {
    return false;
  }
}

export function setRailCopyEnabled(rail, enabled) {
  const button = rail?.querySelector?.('.message-action-copy');
  if (button) button.disabled = !enabled;
  if (!enabled) {
    const wrap = rail?.querySelector?.('.message-copy-wrap');
    if (wrap) closeCopyMenu(wrap);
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