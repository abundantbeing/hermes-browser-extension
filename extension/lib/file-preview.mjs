import { artifactPreviewMode, isInlineViewableKind } from './artifact-actions.mjs';
import { formatArtifactBytes } from './artifact-card.mjs';
import { decorateFileActionButton } from './file-action-icons.mjs';

export const FILE_PREVIEW_TEXT_LIMIT = 200_000;
export const FILE_PREVIEW_BYTE_LIMIT = 25 * 1024 * 1024;
export const FILE_PREVIEW_MEDIA_LIMIT = 100 * 1024 * 1024;
export const FILE_PREVIEW_JSON_FORMAT_LIMIT = 1024 * 1024;
const UTF8_MAX_BYTES_PER_CHAR = 4;
const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

const DEFAULT_LABELS = Object.freeze({
  title: 'File preview',
  close: 'Close preview',
  openTab: 'Open in new tab',
  split: 'Split view',
  openOnComputer: 'Open on computer',
  save: 'Save',
  loading: 'Loading preview…',
  failed: 'Could not show this file.',
  noPreview: 'This kind of file has no preview in the panel.',
  tooLarge: 'This file is too large to preview in the panel.',
  truncated: 'Showing the first {count} characters.',
});

function previewByteLimit(mode) {
  return mode === 'media' ? FILE_PREVIEW_MEDIA_LIMIT : FILE_PREVIEW_BYTE_LIMIT;
}

function positive(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function whole(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? number : 0;
}

export function splitViewBounds(screen = {}, current = null) {
  let left = whole(screen.availLeft);
  let top = whole(screen.availTop);
  let width = positive(screen.availWidth) || 1280;
  let height = positive(screen.availHeight) || 800;
  const windowWidth = positive(current?.width);
  const windowHeight = positive(current?.height);
  if (windowWidth && windowHeight) {
    const centerX = whole(current.left) + windowWidth / 2;
    const centerY = whole(current.top) + windowHeight / 2;
    const onScreen = centerX >= left && centerX < left + width && centerY >= top && centerY < top + height;
    if (!onScreen) {
      left = whole(current.left);
      top = whole(current.top);
      width = windowWidth;
      height = windowHeight;
    }
  }
  const half = Math.floor(width / 2);
  return {
    current: { left, top, width: half, height },
    file: { left: left + half, top, width: width - half, height },
  };
}

export function previewText(text = '', mode = 'text', limit = FILE_PREVIEW_TEXT_LIMIT) {
  let body = String(text ?? '');
  if (mode === 'json') {
    try { body = JSON.stringify(JSON.parse(body), null, 2); }
    catch { body = String(text ?? ''); }
  }
  const truncated = body.length > limit;
  return { text: truncated ? body.slice(0, limit) : body, truncated, total: body.length };
}

export async function readPreviewText(blob, mode = 'text', {
  limit = FILE_PREVIEW_TEXT_LIMIT,
  formatLimit = FILE_PREVIEW_JSON_FORMAT_LIMIT,
} = {}) {
  const size = Number(blob?.size) || 0;
  if (mode === 'json' && size <= formatLimit) {
    const { text, truncated } = previewText(await blob.text(), 'json', limit);
    return { text, truncated };
  }
  const prefixBytes = limit * UTF8_MAX_BYTES_PER_CHAR;
  const part = size > prefixBytes ? blob.slice(0, prefixBytes) : blob;
  const raw = await part.text();
  const truncated = raw.length > limit || size > prefixBytes;
  return { text: raw.length > limit ? raw.slice(0, limit) : raw, truncated };
}

export function filePreviewLabels(labels = {}) {
  return { ...DEFAULT_LABELS, ...(labels && typeof labels === 'object' ? labels : {}) };
}

function linkProtocol(link) {
  try { return new URL(link.getAttribute('href') || '', 'https://preview.invalid/').protocol; }
  catch { return ''; }
}

function isExternalLink(link) {
  const href = String(link.getAttribute('href') || '').trim();
  return Boolean(href) && !href.startsWith('#') && /^[a-z][a-z0-9+.-]*:/i.test(href) && SAFE_LINK_PROTOCOLS.has(linkProtocol(link));
}

function fragmentTarget(root, link) {
  const href = String(link.getAttribute('href') || '').trim();
  if (!href.startsWith('#')) return null;
  let id = href.slice(1);
  try { id = decodeURIComponent(id); } catch { return null; }
  if (!id) return null;
  return [...root.querySelectorAll('[id], a[name]')].find((node) => node.id === id || (node.localName === 'a' && node.getAttribute('name') === id)) || null;
}

const TOP_LAYER_ATTRIBUTES = ['popover', 'popovertarget', 'popovertargetaction', 'command', 'commandfor'];

function keepOutOfTopLayer(root) {
  for (const node of root.querySelectorAll(TOP_LAYER_ATTRIBUTES.map((name) => `[${name}]`).join())) {
    TOP_LAYER_ATTRIBUTES.forEach((name) => node.removeAttribute(name));
  }
  for (const select of root.querySelectorAll('select')) {
    const options = [...select.querySelectorAll('option')].map((option) => option.textContent.trim());
    select.replaceWith(options.filter(Boolean).join(' / '));
  }
}

export function containPreviewLinks(host, root = host) {
  for (const link of root.querySelectorAll('a[href], area[href]')) {
    if (isExternalLink(link)) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    } else {
      link.removeAttribute('target');
    }
  }
  host.addEventListener('click', (event) => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    const link = path.find((node) => node?.matches?.('a[href], area[href]'));
    if (!link || isExternalLink(link)) return;
    event.preventDefault();
    fragmentTarget(root, link)?.scrollIntoView?.({ block: 'start' });
  });
}

const FOCUSABLE = 'button:not([disabled]), a[href], area[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])';

function focusables(root) {
  const found = [];
  const walk = (scope) => {
    for (const node of scope.querySelectorAll('*')) {
      if (node.matches(FOCUSABLE) && !node.hidden && !node.closest('[hidden]') && node.getAttribute('tabindex') !== '-1') found.push(node);
      if (node.shadowRoot) walk(node.shadowRoot);
    }
  };
  walk(root);
  return found;
}

function deepActiveElement(doc) {
  let active = doc.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function inertBackground(root, doc) {
  const marked = [];
  let node = root;
  while (node?.parentElement && node !== doc.body) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling.hasAttribute('inert')) continue;
      sibling.setAttribute('inert', '');
      marked.push(sibling);
    }
    node = node.parentElement;
  }
  return () => { for (const sibling of marked) sibling.removeAttribute('inert'); };
}

export function createFilePreview({
  documentRef = globalThis.document,
  plan,
  mode: requestedMode = '',
  size = null,
  prepare = null,
  labels = {},
  load,
  renderMarkdown = (value) => String(value ?? ''),
  sanitizeHtml = () => '',
  createObjectUrl = (blob) => globalThis.URL?.createObjectURL?.(blob) || '',
  revokeObjectUrl = (url) => globalThis.URL?.revokeObjectURL?.(url),
  actions = {},
  onClose = () => {},
} = {}) {
  const doc = documentRef;
  const text = filePreviewLabels(labels);
  let mode = requestedMode || artifactPreviewMode(plan?.kind);
  let knownSize = size;
  let excerptOnly = false;
  const objectUrls = [];
  const opener = doc.activeElement;
  const make = (tag, className, content) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  };

  const root = make('section', 'file-preview');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.dataset.previewMode = mode;
  root.dataset.previewState = 'loading';
  root.dataset.artifactFamily = plan?.family || 'unknown';
  const titleId = `filePreviewTitle-${Math.random().toString(36).slice(2, 10)}`;
  root.setAttribute('aria-labelledby', titleId);

  const head = make('header', 'file-preview-head');
  const badge = make('span', 'file-preview-kind', plan?.badge || '');
  badge.setAttribute('aria-hidden', 'true');
  const copy = make('div', 'file-preview-copy');
  const name = make('h2', 'file-preview-name', plan?.name || '');
  name.id = titleId;
  name.title = plan?.source || '';
  const metaText = () => [formatArtifactBytes(knownSize), plan?.local ? plan.source : ''].filter(Boolean).join(' · ');
  const meta = make('small', 'file-preview-meta', metaText());
  meta.title = plan?.source || '';
  copy.append(name, meta);
  const close = make('button', 'file-preview-close');
  close.type = 'button';
  decorateFileActionButton(close, 'close', text.close);

  const body = make('div', 'file-preview-body');
  body.tabIndex = 0;
  body.setAttribute('aria-label', text.title);
  const status = make('p', 'file-preview-status', text.loading);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  body.append(status);

  const bar = make('div', 'file-preview-actions');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', text.title);
  head.append(badge, copy, bar, close);
  const viewable = isInlineViewableKind(plan?.kind);
  const renderActions = (handlers = {}) => {
    bar.replaceChildren();
    const buttonSpecs = [
      ['open-tab', text.openTab, viewable && typeof handlers.openTab === 'function'],
      ['split', text.split, viewable && typeof handlers.split === 'function'],
      ['open-on-computer', text.openOnComputer, typeof handlers.openOnComputer === 'function'],
      ['save', text.save, typeof handlers.save === 'function'],
    ];
    const handlerFor = { 'open-tab': handlers.openTab, split: handlers.split, 'open-on-computer': handlers.openOnComputer, save: handlers.save };
    for (const [id, label, shown] of buttonSpecs) {
      if (!shown) continue;
      const button = make('button', 'file-preview-action');
      button.type = 'button';
      decorateFileActionButton(button, id, label);
      button.dataset.previewAction = id;
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        try { await handlerFor[id](plan); }
        catch (error) {
          status.textContent = String(error?.message || error || text.failed);
          status.hidden = false;
        } finally {
          button.disabled = false;
        }
      });
      bar.append(button);
    }
  };
  renderActions(actions);
  root.append(head, body);

  let closed = false;
  const loading = typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null;
  let releaseBackground = null;
  const holdBackground = () => {
    if (!closed && !releaseBackground && root.isConnected) releaseBackground = inertBackground(root, doc);
  };
  const onKeydown = (event) => {
    if (closed || !root.isConnected) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePreview();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables(root);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = deepActiveElement(doc);
    if (!active || !root.contains(doc.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const closePreview = () => {
    if (closed) return;
    closed = true;
    loading?.abort();
    doc.removeEventListener('keydown', onKeydown, true);
    root.remove();
    releaseBackground?.();
    releaseBackground = null;
    for (const url of objectUrls) {
      try { revokeObjectUrl(url); } catch { continue; }
    }
    if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus({ preventScroll: true });
    onClose();
  };
  close.addEventListener('click', closePreview);
  doc.addEventListener('keydown', onKeydown, true);

  const showMessage = (message, state) => {
    root.dataset.previewState = state;
    status.textContent = message;
    status.hidden = false;
  };

  const showDetails = (message) => {
    const card = make('div', 'file-preview-details');
    const kind = make('span', 'file-preview-details-kind', plan?.badge || '');
    kind.setAttribute('aria-hidden', 'true');
    const title = make('p', 'file-preview-details-name', plan?.name || '');
    const facts = [formatArtifactBytes(knownSize), plan?.local ? plan.source : ''].filter(Boolean);
    card.append(kind, title);
    for (const fact of facts) card.append(make('p', 'file-preview-details-meta', fact));
    card.append(status, bar);
    body.replaceChildren(card);
    showMessage(message, 'details');
  };

  const renderBlob = async (blob) => {
    if (mode === 'details') {
      showDetails(text.noPreview);
      return;
    }
    if (Number(blob?.size) > previewByteLimit(mode)) {
      showDetails(text.tooLarge);
      return;
    }
    if (mode === 'image' || mode === 'pdf' || mode === 'media') {
      const typed = plan?.mime && blob.type !== plan.mime ? new Blob([blob], { type: plan.mime }) : blob;
      const url = createObjectUrl(typed);
      if (!url) throw new Error(text.failed);
      objectUrls.push(url);
      if (mode === 'pdf') {
        const frame = make('iframe', 'file-preview-frame');
        frame.title = plan?.name || text.title;
        frame.src = url;
        body.append(frame);
      } else if (mode === 'media') {
        const player = make(plan?.kind === 'audio' ? 'audio' : 'video', 'file-preview-media');
        player.controls = true;
        player.preload = 'metadata';
        player.setAttribute('aria-label', plan?.name || text.title);
        player.addEventListener('error', () => { if (!closed) showMessage(text.failed, 'failed'); }, { once: true });
        player.src = url;
        body.append(player);
      } else {
        const image = make('img', 'file-preview-image');
        image.alt = plan?.name || '';
        image.src = url;
        body.append(image);
      }
    } else {
      const { text: shown, truncated } = await readPreviewText(blob, mode);
      if (mode === 'markdown') {
        const article = make('div', 'file-preview-markdown message-content');
        article.innerHTML = renderMarkdown(shown);
        body.append(article);
      } else if (mode === 'page') {
        const host = make('div', 'file-preview-page');
        const shadow = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : host;
        shadow.innerHTML = sanitizeHtml(shown);
        keepOutOfTopLayer(shadow);
        containPreviewLinks(host, shadow);
        const frame = make('div', 'file-preview-page-frame');
        frame.append(host);
        body.append(frame);
      } else {
        const pre = make('pre', 'file-preview-text');
        pre.append(make('code', '', shown));
        body.append(pre);
      }
      if (truncated) {
        body.append(make('p', 'file-preview-note', text.truncated.replace('{count}', FILE_PREVIEW_TEXT_LIMIT.toLocaleString())));
      }
    }
    status.hidden = true;
    root.dataset.previewState = 'ready';
  };

  const ready = (async () => {
    if (typeof prepare === 'function') {
      let prepared;
      try { prepared = await prepare(plan, { signal: loading?.signal }); }
      catch (error) {
        if (!closed) showMessage(String(error?.message || '') || text.failed, 'failed');
        return closed ? 'closed' : root.dataset.previewState;
      }
      if (closed) return 'closed';
      if (prepared?.mode) {
        mode = prepared.mode;
        root.dataset.previewMode = mode;
      }
      if (prepared && Object.hasOwn(prepared, 'size')) {
        knownSize = prepared.size;
        meta.textContent = metaText();
      }
      if (prepared?.actions) renderActions(prepared.actions);
      excerptOnly = prepared?.excerpt === true;
    }
    if (mode === 'details') {
      showDetails(text.noPreview);
      return root.dataset.previewState;
    }
    if (!excerptOnly && Number(knownSize) > previewByteLimit(mode)) {
      showDetails(text.tooLarge);
      return root.dataset.previewState;
    }
    try {
      const result = await load(plan, { signal: loading?.signal, maxBytes: previewByteLimit(mode) });
      if (closed) return 'closed';
      if (result?.tooLarge) {
        showDetails(text.tooLarge);
        return root.dataset.previewState;
      }
      if (!result?.blob) throw new Error(result?.message || text.failed);
      await renderBlob(result.blob);
      if (result.notice && !closed) body.prepend(make('p', 'file-preview-note', String(result.notice)));
    } catch (error) {
      if (!closed) showMessage(String(error?.message || '') || text.failed, 'failed');
    }
    return closed ? 'closed' : root.dataset.previewState;
  })();

  return {
    element: root,
    ready,
    close: closePreview,
    focus() {
      holdBackground();
      close.focus({ preventScroll: true });
    },
  };
}
