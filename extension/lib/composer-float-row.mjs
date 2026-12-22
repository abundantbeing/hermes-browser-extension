export function allGoPlan(items = []) {
  const rows = items.map((item) => ({ id: item.id, goes: true, reason: '', text: '' }));
  return { rows, going: rows.length, held: 0, summary: '' };
}

export function planRows(plan, items = []) {
  const byId = new Map();
  for (const row of plan?.rows || []) {
    if (row && row.id != null) byId.set(String(row.id), row);
  }
  return items.map((item) => byId.get(String(item.id)) || { id: item.id, goes: true, reason: '', text: '' });
}

export function attachmentDisplayName(item = {}) {
  return String(item.label || item.name || item.savedFilename || '').trim();
}

export function imageGallery(items = []) {
  return items
    .filter((item) => item && item.kind === 'image' && item.dataUrl)
    .map((item) => ({ id: item.id, src: item.dataUrl, name: attachmentDisplayName(item) }));
}

export function galleryStep(index, length, direction) {
  if (!length) return 0;
  return (((index + direction) % length) + length) % length;
}

function isRtl(element) {
  const view = element?.ownerDocument?.defaultView;
  try {
    return view?.getComputedStyle(element).direction === 'rtl';
  } catch {
    return false;
  }
}

export function hiddenPastEdge(track) {
  const counts = { before: 0, after: 0 };
  if (!track) return counts;
  const box = track.getBoundingClientRect();
  if (!box.width) return counts;
  const rtl = isRtl(track);
  for (const item of track.children) {
    const rect = item.getBoundingClientRect();
    if (!rect.width) continue;
    const pastRight = rect.right > box.right + 1;
    const pastLeft = rect.left < box.left - 1;
    if (rtl ? pastLeft : pastRight) counts.after += 1;
    else if (rtl ? pastRight : pastLeft) counts.before += 1;
  }
  return counts;
}

function setBadge(badge, count, describe) {
  if (!badge) return;
  badge.hidden = count === 0;
  badge.textContent = count ? `+${count}` : '';
  if (count) {
    const text = describe(count);
    badge.title = text;
    badge.setAttribute('aria-label', text);
  } else {
    badge.removeAttribute('title');
    badge.removeAttribute('aria-label');
  }
}

export function updateOverflowBadges(track, { before = null, after = null } = {}, describe = (count) => String(count)) {
  const counts = hiddenPastEdge(track);
  if (track) {
    const sides = [counts.before ? 'start' : '', counts.after ? 'end' : ''].filter(Boolean).join(' ');
    if (sides) track.dataset.overflow = sides;
    else delete track.dataset.overflow;
  }
  setBadge(before, counts.before, describe);
  setBadge(after, counts.after, describe);
  return counts;
}

export function revealItem(track, item, { smooth = false } = {}) {
  if (!track || !item) return;
  const box = track.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  if (!box.width || !rect.width) return;
  let delta = 0;
  if (rect.right > box.right) delta = rect.right - box.right + 4;
  else if (rect.left < box.left) delta = rect.left - box.left - 4;
  if (!delta) return;
  if (typeof track.scrollBy === 'function') track.scrollBy({ left: delta, behavior: smooth ? 'smooth' : 'auto' });
  else track.scrollLeft += delta;
}

function heldTitle(name, row) {
  return row && !row.goes && row.text ? `${name}\n${row.text}` : name;
}

export function renderAttachmentPill({
  track,
  items = [],
  plan = null,
  previousIds = new Set(),
  iconFor = () => null,
  closeIcon = () => null,
  labels = {},
  onOpen = () => {},
  onRemove = () => {},
} = {}) {
  if (!track) return { added: [] };
  const doc = track.ownerDocument;
  const rows = planRows(plan, items);
  const removeLabel = labels.remove || ((name) => name);
  track.replaceChildren();
  track.setAttribute('role', 'list');
  const added = [];
  items.forEach((item, index) => {
    const row = rows[index];
    const name = attachmentDisplayName(item) || String(item.kind || '');
    const image = item.kind === 'image' && item.dataUrl;
    const entry = doc.createElement('div');
    entry.className = `attachment-float-item${image ? ' is-image' : ''}${row.goes ? '' : ' is-held'}`;
    entry.setAttribute('role', 'listitem');
    entry.dataset.attachmentId = String(item.id);
    entry.dataset.kind = String(item.kind || 'file');
    if (!row.goes) entry.dataset.heldReason = String(row.reason || 'held');

    const open = doc.createElement('button');
    open.type = 'button';
    open.className = 'attachment-float-open';
    open.setAttribute('aria-label', row.goes || !row.text ? name : `${name}. ${row.text}`);
    open.title = heldTitle(name, row);
    if (image) {
      const thumb = doc.createElement('img');
      thumb.className = 'attachment-float-thumb';
      thumb.src = item.dataUrl;
      thumb.alt = '';
      thumb.draggable = false;
      open.append(thumb);
    } else {
      const glyph = doc.createElement('span');
      glyph.className = 'attachment-float-icon';
      glyph.setAttribute('aria-hidden', 'true');
      const icon = iconFor(item.kind);
      if (icon) glyph.append(icon);
      const text = doc.createElement('span');
      text.className = 'attachment-float-name';
      text.setAttribute('aria-hidden', 'true');
      text.textContent = name;
      open.append(glyph, text);
    }
    open.addEventListener('click', () => onOpen(item));
    open.addEventListener('keydown', (event) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      event.preventDefault();
      onRemove(item, { viaKeyboard: true });
    });

    const remove = doc.createElement('button');
    remove.type = 'button';
    remove.className = 'attachment-float-remove';
    const label = removeLabel(name);
    remove.setAttribute('aria-label', label);
    remove.title = label;
    const cross = closeIcon();
    if (cross) remove.append(cross);
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      onRemove(item, { viaKeyboard: event.detail === 0 });
    });

    entry.append(open, remove);
    track.append(entry);
    if (!previousIds.has(String(item.id))) added.push(entry);
  });
  return { added };
}

export function focusAfterRemoval(track, removedIndex, fallback) {
  const items = [...(track?.querySelectorAll('.attachment-float-open') || [])];
  const next = items[Math.min(removedIndex, items.length - 1)];
  (next || fallback)?.focus?.({ preventScroll: true });
}

export function fitTwoRows(list, rowsShown = 2) {
  if (!list) return 0;
  const rows = [...list.children].filter((child) => child.getBoundingClientRect().height > 0);
  if (rows.length <= rowsShown) {
    list.style.removeProperty('max-height');
    return 0;
  }
  const view = list.ownerDocument.defaultView;
  const cs = view.getComputedStyle(list);
  const padding = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const first = rows[0].getBoundingClientRect();
  const last = rows[rowsShown - 1].getBoundingClientRect();
  const height = Math.ceil(last.bottom - first.top + padding);
  list.style.maxHeight = `${height}px`;
  return height;
}
