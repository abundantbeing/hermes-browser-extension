const FOLDER_PATH = 'M2 4h8v2h-8zM2 6h2v2h-2zM8 6h14v2h-14zM2 8h2v2h-2zM20 8h2v2h-2zM2 10h2v2h-2zM20 10h2v2h-2zM2 12h2v2h-2zM20 12h2v2h-2zM2 14h2v2h-2zM20 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM2 18h2v2h-2zM20 18h2v2h-2zM2 20h20v2h-20z';
const CHEVRON_PATH = 'M13 16h-2v-2h2v2Zm-2-2H9v-2h2v2Zm4 0h-2v-2h2v2Zm-6-2H7v-2h2v2Zm8 0h-2v-2h2v2ZM7 10H5V8h2v2Zm12 0h-2V8h2v2Z';
const MAX_FACES = 4;

function clean(value) {
  return String(value ?? '').trim();
}

export function chatContextFor({ room = null, projectChat = null, sessionId = '' } = {}) {
  if (room && clean(room.id)) {
    const members = (Array.isArray(room.members) ? room.members : [])
      .map((member) => clean(typeof member === 'string' ? member : member?.name || member?.profile))
      .filter(Boolean);
    return { kind: 'room', id: clean(room.id), name: clean(room.displayName) || clean(room.id), members };
  }
  const session = clean(sessionId);
  if (projectChat && session && clean(projectChat.sessionId) === session && clean(projectChat.name)) {
    return { kind: 'project', name: clean(projectChat.name), path: clean(projectChat.path) };
  }
  return null;
}

export const CHAT_CONTEXT_ICONS = Object.freeze({
  folder: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="folder"><path d="${FOLDER_PATH}"/></svg>`,
  chevron: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="chevron-down"><path d="${CHEVRON_PATH}"/></svg>`,
});

function icon(doc, name) {
  const template = doc.createElement('template');
  template.innerHTML = CHAT_CONTEXT_ICONS[name];
  return template.content.firstChild;
}

function span(doc, className, text) {
  const node = doc.createElement('span');
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderChatContextHeader(container, context, {
  t = (key) => key,
  memberName = (name) => name,
  renderFace = () => {},
  onRoom = () => {},
  onProject = () => {},
} = {}) {
  if (!container) return null;
  const doc = container.ownerDocument;
  if (!context) {
    container.hidden = true;
    container.replaceChildren();
    delete container.dataset.kind;
    return null;
  }
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = `chat-context-button chat-context-${context.kind}`;
  if (context.kind === 'room') {
    const faces = span(doc, 'chat-context-faces');
    for (const member of context.members.slice(0, MAX_FACES)) {
      const face = span(doc, 'chat-context-face');
      face.title = memberName(member) || member;
      renderFace(face, member, memberName(member) || member);
      faces.append(face);
    }
    if (context.members.length > MAX_FACES) faces.append(span(doc, 'chat-context-more', `+${context.members.length - MAX_FACES}`));
    const copy = span(doc, 'chat-context-copy');
    copy.append(span(doc, 'chat-context-name', context.name), span(doc, 'chat-context-meta', t('history.room_members', { count: context.members.length })));
    button.append(faces, copy, span(doc, 'chat-context-chevron'));
    button.lastChild.append(icon(doc, 'chevron'));
    const label = t('room_header.members', { name: context.name });
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-haspopup', 'dialog');
    button.title = label;
    button.addEventListener('click', (event) => onRoom(event));
  } else {
    const copy = span(doc, 'chat-context-copy');
    copy.append(span(doc, 'chat-context-eyebrow', t('project_chip.eyebrow')), span(doc, 'chat-context-name', context.name));
    const glyph = span(doc, 'chat-context-folder');
    glyph.append(icon(doc, 'folder'));
    button.append(glyph, copy);
    const label = t('project_chip.open', { name: context.name });
    button.setAttribute('aria-label', label);
    button.title = context.path ? `${label}\n${context.path}` : label;
    button.addEventListener('click', (event) => onProject(event));
  }
  container.dataset.kind = context.kind;
  container.replaceChildren(button);
  container.hidden = false;
  return button;
}
