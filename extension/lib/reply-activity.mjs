import { pixelGlyph } from './message-glyphs.mjs';

const PREVIEW_MAX = 140;

function glyph(document, name, className) {
  const span = document.createElement('span');
  span.className = className;
  span.setAttribute('aria-hidden', 'true');
  span.append(pixelGlyph(document, name, { size: 12, className: 'message-reasoning-icon' }));
  return span;
}

export function reasoningPreview(text = '', { live = false } = {}) {
  const lines = String(text || '').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return '';
  const source = live ? lines[lines.length - 1] : lines.join(' ');
  const plain = source
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^#+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > PREVIEW_MAX ? `${plain.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : plain;
}

const shownReasoning = new WeakMap();

export function reasoningNodes(document, text = '') {
  const nodes = [];
  String(text || '').split('\n').forEach((rawLine, index) => {
    if (index) nodes.push(document.createTextNode('\n'));
    const heading = /^#{1,6}\s+(.*)$/.exec(rawLine);
    const line = heading ? heading[1] : rawLine;
    const parts = [];
    const pattern = /\*\*([^*\n]+)\*\*|`([^`\n]+)`/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(line))) {
      if (match.index > last) parts.push(document.createTextNode(line.slice(last, match.index)));
      const element = document.createElement(match[1] !== undefined ? 'strong' : 'code');
      element.textContent = match[1] ?? match[2];
      parts.push(element);
      last = pattern.lastIndex;
    }
    if (last < line.length) parts.push(document.createTextNode(line.slice(last)));
    if (!heading) {
      nodes.push(...parts);
      return;
    }
    const strong = document.createElement('strong');
    strong.append(...parts);
    nodes.push(strong);
  });
  return nodes;
}

export function messageReasoningBox(node) {
  return node?.querySelector?.(':scope > .message-reasoning') || null;
}

export function renderReasoningBox(node, text = '', { document = node?.ownerDocument, translate = (value) => value, live = false } = {}) {
  let box = messageReasoningBox(node);
  const body = String(text || '').trim();
  if (!body) {
    box?.remove();
    return null;
  }
  if (!node?.querySelector || !document) return null;
  if (!box) {
    box = document.createElement('details');
    box.className = 'message-reasoning';
    const summary = document.createElement('summary');
    const title = document.createElement('span');
    title.className = 'message-reasoning-title';
    const label = document.createElement('span');
    label.className = 'message-reasoning-label';
    const preview = document.createElement('span');
    preview.className = 'message-reasoning-preview';
    summary.append(glyph(document, 'chevron-right', 'message-reasoning-chevron'), glyph(document, 'thought', 'message-reasoning-glyph'), title, label, preview);
    const content = document.createElement('div');
    content.className = 'message-reasoning-body';
    box.append(summary, content);
    box.open = live;
    const anchor = node.querySelector(':scope > .tool-call-group, :scope > .live-thinking-slot, :scope > .message-content');
    if (anchor) anchor.before(box); else node.append(box);
  }
  if (box.classList.contains('is-live') && !live) box.open = false;
  box.classList.toggle('is-live', live);
  const setText = (selector, value) => {
    const element = box.querySelector(selector);
    if (element && element.textContent !== value) element.textContent = value;
  };
  setText('.message-reasoning-title', translate(live ? 'Thinking' : 'Thoughts'));
  setText('.message-reasoning-label', translate(live ? 'Thinking' : 'Thought'));
  setText('.message-reasoning-preview', reasoningPreview(body, { live }));
  const content = box.querySelector('.message-reasoning-body');
  const following = content.scrollHeight - content.scrollTop - content.clientHeight < 24;
  if (shownReasoning.get(content) !== body) {
    shownReasoning.set(content, body);
    content.replaceChildren(...reasoningNodes(document, body));
  }
  if (live && following) content.scrollTop = content.scrollHeight;
  return box;
}

export function replyAgentIdentity({ profileName = '', row = null, displayName = '' } = {}) {
  const profile = String(profileName || '').trim();
  if (!profile || !row) return { name: 'Hermes', profileName: '', mark: true };
  const shown = String(displayName || '').trim();
  const plainDefault = profile.toLowerCase() === 'default' && (!shown || shown.toLowerCase() === 'default');
  return { name: plainDefault ? 'Hermes' : (shown || profile), profileName: profile, mark: false };
}

export function renderReplyAgentHeader(header, { document = header?.ownerDocument, identity, classicText = 'Hermes', renderAvatar = null } = {}) {
  if (!header || !document || !identity) return null;
  const key = `${identity.profileName}|${identity.name}|${classicText}`;
  if (header.dataset.agentKey === key && header.querySelector('.reply-agent-avatar')) return header;
  header.dataset.agentKey = key;
  const text = document.createElement('span');
  text.className = 'message-role-text';
  text.textContent = classicText;
  const avatar = document.createElement('span');
  avatar.className = 'reply-agent-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  if (identity.mark || typeof renderAvatar !== 'function') {
    const mark = document.createElement('span');
    mark.className = 'reply-agent-mark';
    avatar.append(mark);
  } else {
    renderAvatar(avatar, identity);
  }
  const name = document.createElement('span');
  name.className = 'reply-agent-name';
  name.textContent = identity.name;
  header.replaceChildren(text, avatar, name);
  return header;
}
