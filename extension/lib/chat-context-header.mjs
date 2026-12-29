const FOLDER_PATH = 'M2 4h8v2h-8zM2 6h2v2h-2zM8 6h14v2h-14zM2 8h2v2h-2zM20 8h2v2h-2zM2 10h2v2h-2zM20 10h2v2h-2zM2 12h2v2h-2zM20 12h2v2h-2zM2 14h2v2h-2zM20 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM2 18h2v2h-2zM20 18h2v2h-2zM2 20h20v2h-20z';

function clean(value) {
  return String(value ?? '').trim();
}

export function chatContextFor({ projectChat = null, sessionId = '' } = {}) {
  const session = clean(sessionId);
  if (projectChat && session && clean(projectChat.sessionId) === session && clean(projectChat.name)) {
    return { kind: 'project', name: clean(projectChat.name), path: clean(projectChat.path) };
  }
  return null;
}

export const CHAT_CONTEXT_ICONS = Object.freeze({
  folder: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="folder"><path d="${FOLDER_PATH}"/></svg>`,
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
  const copy = span(doc, 'chat-context-copy');
  copy.append(span(doc, 'chat-context-eyebrow', t('project_chip.eyebrow')), span(doc, 'chat-context-name', context.name));
  const glyph = span(doc, 'chat-context-folder');
  glyph.append(icon(doc, 'folder'));
  button.append(glyph, copy);
  const label = t('project_chip.open', { name: context.name });
  button.setAttribute('aria-label', label);
  button.title = context.path ? `${label}\n${context.path}` : label;
  button.addEventListener('click', (event) => onProject(event));
  container.dataset.kind = context.kind;
  container.replaceChildren(button);
  container.hidden = false;
  return button;
}
