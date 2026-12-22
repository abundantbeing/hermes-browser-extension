import { pixelUiIcon } from './pixel-icon-button.mjs';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function roomAgentModelState({ runtime = null, binding = null, profileModel = '', busy = false } = {}) {
  const chatModel = clean(binding?.model);
  const base = { model: chatModel || clean(profileModel), scope: chatModel ? 'chat' : 'profile', canReset: false };
  if (!runtime) return { ...base, enabled: false, reason: 'offline' };
  if (runtime.hosted === true) return { ...base, scope: 'profile', model: clean(profileModel), enabled: false, reason: 'hosted' };
  if (busy) return { ...base, enabled: false, reason: 'busy', canReset: false };
  return { ...base, enabled: true, reason: '', canReset: Boolean(chatModel) };
}

export function roomMemberModelText(read = null, { boundModel = '', profileModel = '', replyModel = '', modelLabel = (id) => id, t = (key) => key } = {}) {
  if (read?.state === 'ok' && clean(read.model)) {
    return `${modelLabel(clean(read.model))}${clean(read.provider) ? ` · ${clean(read.provider)}` : ''}`;
  }
  const known = clean(boundModel) || clean(replyModel) || clean(profileModel);
  if (known) return modelLabel(known);
  return t(read?.state === 'no-session' ? 'ui.room.profile.default' : 'ui.room.unknown');
}

const REASON_KEYS = Object.freeze({
  hosted: 'ui.room.agent.model.hosted',
  offline: 'ui.room.agent.model.offline',
  busy: 'ui.room.busy',
});

function item(doc, { action, icon, label, disabled = false, note = '' }) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'room-agent-item';
  button.setAttribute('role', 'menuitem');
  button.dataset.roomAgentAction = action;
  const glyph = pixelUiIcon(doc, icon);
  const text = doc.createElement('span');
  text.className = 'room-agent-item-label';
  text.textContent = label;
  button.append(glyph, text);
  if (disabled) {
    button.disabled = true;
    button.setAttribute('aria-disabled', 'true');
  }
  if (!note) return [button];
  const line = doc.createElement('p');
  line.className = 'room-agent-note';
  line.id = `room-agent-note-${action}`;
  line.textContent = note;
  button.setAttribute('aria-describedby', line.id);
  return [button, line];
}

export function buildRoomAgentMenu(doc, {
  member = {},
  state = roomAgentModelState(),
  modelLabel = (id) => id,
  t = (key) => key,
  renderAvatar = null,
  onChangeModel = () => undefined,
  onReset = () => undefined,
  onMention = () => undefined,
} = {}) {
  const title = clean(member.title) || clean(member.name);
  const menu = doc.createElement('div');
  menu.className = 'room-agent-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t('ui.room.agent.options', { name: title }));
  menu.dataset.roomAgent = clean(member.name);

  const head = doc.createElement('div');
  head.className = 'room-agent-head';
  const avatar = doc.createElement('span');
  avatar.className = 'room-agent-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  if (typeof renderAvatar === 'function') renderAvatar(avatar, member);
  const copy = doc.createElement('span');
  copy.className = 'room-agent-copy';
  const name = doc.createElement('strong');
  name.className = 'room-agent-name';
  name.textContent = title;
  const model = doc.createElement('span');
  model.className = 'room-agent-model';
  model.dataset.scope = state.scope;
  const shown = state.model ? modelLabel(state.model) : '';
  const scope = t(state.scope === 'chat' ? 'ui.room.agent.chat.model' : 'ui.room.profile.default');
  model.textContent = shown ? `${shown} · ${scope}` : scope;
  copy.append(name, model);
  head.append(avatar, copy);
  menu.append(head);

  if (state.reason !== 'hosted') {
    const reason = state.reason ? t(REASON_KEYS[state.reason] || 'ui.room.unknown') : '';
    const [change, note] = item(doc, {
      action: 'model', icon: 'cpu', label: t('ui.room.agent.change.model'), disabled: !state.enabled, note: reason,
    });
    change.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!change.disabled) onChangeModel(member);
    });
    menu.append(change);
    if (note) menu.append(note);
  }
  if (state.canReset) {
    const [reset] = item(doc, { action: 'reset', icon: 'undo', label: t('ui.room.reset.default') });
    reset.addEventListener('click', (event) => {
      event.stopPropagation();
      onReset(member);
    });
    menu.append(reset);
  }
  const [mention] = item(doc, { action: 'mention', icon: 'message', label: t('ui.room.agent.mention', { name: title }) });
  mention.addEventListener('click', (event) => {
    event.stopPropagation();
    onMention(member);
  });
  menu.append(mention);
  return menu;
}

export function placeRoomAgentMenu(menu, anchorRect, view = { innerWidth: 0, innerHeight: 0 }) {
  const margin = 8;
  const width = menu.offsetWidth || 240;
  const height = menu.offsetHeight || 160;
  const viewWidth = view.innerWidth || width + margin * 2;
  const viewHeight = view.innerHeight || height + margin * 2;
  const below = anchorRect.bottom + 6 + height <= viewHeight - margin;
  const top = below ? anchorRect.bottom + 6 : Math.max(margin, anchorRect.top - 6 - height);
  const left = Math.min(Math.max(margin, anchorRect.left), Math.max(margin, viewWidth - margin - width));
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(left)}px`;
  menu.dataset.side = below ? 'below' : 'above';
  return { top: Math.round(top), left: Math.round(left), below };
}
