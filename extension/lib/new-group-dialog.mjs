import { createModalLayer } from './modal-layer.mjs';
import { pixelUiIcon } from './pixel-icon-button.mjs';
import { HISTORY_SHEET_ICONS } from './history-sheet.mjs';

export const GROUP_MIN = 2;
export const GROUP_MAX = 6;
export const GROUP_NAME_MAX = 64;
const SEARCH_FROM = 9;

const CHECK_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true" data-icon="check"><path d="M10 18H8v-2h2v2Zm-2-2H6v-2h2v2Zm4-2v2h-2v-2h2Zm-6 0H4v-2h2v2Zm8 0h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2V8h2v2Zm2-2h-2V6h2v2Z"/></svg>';

function clean(value) {
  return String(value ?? '').trim();
}

export function newGroupRoomName(name, displayNames = []) {
  return clean(name).slice(0, GROUP_NAME_MAX) || displayNames.map(clean).filter(Boolean).join(', ');
}

export function newGroupCanCreate(count) {
  return count >= GROUP_MIN && count <= GROUP_MAX;
}

export function newGroupAgents(agents = []) {
  const seen = new Set();
  const rows = [];
  for (const agent of Array.isArray(agents) ? agents : []) {
    const profileName = clean(agent?.profileName);
    if (!profileName || seen.has(profileName) || agent.type === 'group') continue;
    seen.add(profileName);
    rows.push({ profileName, name: clean(agent.name) || profileName });
  }
  return rows;
}

function fromMarkup(doc, markup) {
  const template = doc.createElement('template');
  template.innerHTML = markup;
  return template.content.firstChild;
}

function h(doc, tag, attrs = {}, ...children) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(typeof child === 'string' ? doc.createTextNode(child) : child);
  }
  return node;
}

function iconButton(doc, icon, className) {
  return h(doc, 'button', { type: 'button', class: `${className} pixel-icon-button` }, pixelUiIcon(doc, icon));
}

function labelIconButton(button, label) {
  button.setAttribute('aria-label', label);
  button.dataset.tip = label;
  button.removeAttribute('title');
}

export function createNewGroupDialog({
  root,
  t = (key) => key,
  renderFace = () => {},
  renderCrest = () => {},
  readImage = null,
  generateImage = null,
  onCreate = async () => null,
  onClose = () => {},
} = {}) {
  if (!root) throw new Error('A root element is required.');
  const doc = root.ownerDocument;
  let agents = [];
  let selected = [];
  let image = null;
  let query = '';
  let busy = false;
  let generating = false;
  let error = '';
  let returnFocus = null;

  const title = h(doc, 'h2', { class: 'group-dialog-title', id: 'newGroupDialogTitle' });
  const closeButton = iconButton(doc, 'close', 'group-dialog-close');
  const nameLabel = h(doc, 'label', { class: 'group-dialog-label', for: 'newGroupNameInput' });
  const nameInput = h(doc, 'input', {
    id: 'newGroupNameInput',
    class: 'group-dialog-input',
    type: 'text',
    maxlength: String(GROUP_NAME_MAX),
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const crest = h(doc, 'span', { class: 'group-dialog-crest', 'aria-hidden': 'true' });
  const uploadButton = iconButton(doc, 'upload', 'group-dialog-picture');
  const generateButton = iconButton(doc, 'magic-edit', 'group-dialog-picture');
  const removeButton = iconButton(doc, 'trash', 'group-dialog-picture');
  const fileInput = h(doc, 'input', { type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  uploadButton.dataset.groupPicture = 'upload';
  generateButton.dataset.groupPicture = 'generate';
  removeButton.dataset.groupPicture = 'remove';
  const agentsLabelText = h(doc, 'span', { id: 'newGroupAgentsLabel' });
  const count = h(doc, 'b', { class: 'group-dialog-count' });
  const searchInput = h(doc, 'input', { type: 'search', class: 'group-dialog-input group-dialog-search', autocomplete: 'off', spellcheck: 'false' });
  const searchWrap = h(doc, 'label', { class: 'group-dialog-search-wrap' }, pixelUiIcon(doc, 'search'), searchInput);
  const grid = h(doc, 'div', { class: 'group-dialog-agents', role: 'group', 'aria-labelledby': 'newGroupAgentsLabel' });
  const status = h(doc, 'p', { class: 'group-dialog-status', role: 'status', 'aria-live': 'polite' });
  const cancelButton = h(doc, 'button', { type: 'button', class: 'group-dialog-cancel' });
  const createLabel = h(doc, 'span');
  const createButton = h(doc, 'button', { type: 'button', class: 'group-dialog-create' }, fromMarkup(doc, HISTORY_SHEET_ICONS.users), createLabel);

  const frame = h(doc, 'div', { class: 'group-dialog-frame', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'newGroupDialogTitle' },
    h(doc, 'header', { class: 'group-dialog-art' }, h(doc, 'span', { class: 'group-dialog-dither', 'aria-hidden': 'true' }), title, closeButton),
    h(doc, 'div', { class: 'group-dialog-body' },
      h(doc, 'div', { class: 'group-dialog-field' },
        nameLabel,
        h(doc, 'div', { class: 'group-dialog-name-row' }, crest, nameInput,
          h(doc, 'span', { class: 'group-dialog-picture-actions' }, uploadButton, generateButton, removeButton),
          fileInput)),
      h(doc, 'div', { class: 'group-dialog-field' },
        h(doc, 'div', { class: 'group-dialog-label' }, agentsLabelText, count),
        searchWrap,
        grid)),
    h(doc, 'footer', { class: 'group-dialog-foot' }, status, cancelButton, createButton));
  root.replaceChildren(frame);
  root.hidden = true;

  const layer = createModalLayer({
    dialog: frame,
    onEscape: () => close(),
    onOutsidePointer: (event) => {
      if (event.target === root) close();
    },
  });

  function shownAgents() {
    const needle = clean(query).toLowerCase();
    if (!needle) return agents;
    return agents.filter((agent) => `${agent.name} ${agent.profileName}`.toLowerCase().includes(needle));
  }

  function statusText() {
    if (error) return error;
    if (generating) return t('bot_mode.picture_generating');
    if (!agents.length) return t('agent_menu.none');
    if (selected.length < GROUP_MIN) return t('group_dialog.pick_range', { min: GROUP_MIN, max: GROUP_MAX });
    return '';
  }

  function renderAgents() {
    const full = selected.length >= GROUP_MAX;
    const shown = shownAgents();
    const cards = shown.map((agent) => {
      const on = selected.includes(agent.profileName);
      const face = h(doc, 'span', { class: 'group-dialog-face' });
      renderFace(face, agent.profileName, agent.name);
      const card = h(doc, 'button', {
        type: 'button',
        class: 'group-dialog-agent',
        'data-profile': agent.profileName,
        'aria-pressed': String(on),
        disabled: (!on && full) || busy ? true : undefined,
        title: agent.name,
      }, face, h(doc, 'span', { class: 'group-dialog-agent-name', text: agent.name }), h(doc, 'span', { class: 'group-dialog-tick', 'aria-hidden': 'true' }, on ? fromMarkup(doc, CHECK_ICON) : null));
      card.addEventListener('click', () => toggle(agent.profileName));
      return card;
    });
    if (!cards.length && agents.length) cards.push(h(doc, 'p', { class: 'group-dialog-empty', text: t('agent_menu.no_matches') }));
    const focused = grid.contains(doc.activeElement) ? doc.activeElement?.dataset?.profile : '';
    grid.replaceChildren(...cards);
    if (focused) [...grid.querySelectorAll('[data-profile]')].find((node) => node.dataset.profile === focused)?.focus();
  }

  function renderCrestNow() {
    renderCrest(crest, selected.length ? [...selected] : [], image);
    removeButton.hidden = !image;
  }

  function render() {
    title.textContent = t('history.new_group');
    labelIconButton(closeButton, t('ui.close'));
    nameLabel.textContent = t('ui.name');
    nameInput.placeholder = t('group_dialog.name_placeholder');
    labelIconButton(uploadButton, t('bot_mode.picture_upload'));
    labelIconButton(generateButton, t(generating ? 'bot_mode.picture_generating' : 'bot_mode.picture_generate'));
    labelIconButton(removeButton, t('bot_mode.picture_remove'));
    uploadButton.hidden = typeof readImage !== 'function';
    generateButton.hidden = typeof generateImage !== 'function';
    generateButton.disabled = generating || busy;
    generateButton.classList.toggle('is-generating', generating);
    uploadButton.disabled = busy;
    agentsLabelText.textContent = t('agent_menu.title');
    count.textContent = `${selected.length} / ${GROUP_MAX}`;
    searchInput.placeholder = t('agent_menu.search');
    searchInput.setAttribute('aria-label', t('agent_menu.search'));
    searchWrap.hidden = agents.length < SEARCH_FROM;
    cancelButton.textContent = t('ui.cancel');
    createLabel.textContent = t('group_dialog.create');
    createButton.disabled = busy || !newGroupCanCreate(selected.length);
    createButton.setAttribute('aria-busy', String(busy));
    status.textContent = statusText();
    status.classList.toggle('is-error', Boolean(error));
    nameInput.disabled = busy;
    renderAgents();
    renderCrestNow();
  }

  function toggle(profileName) {
    if (busy) return;
    if (selected.includes(profileName)) selected = selected.filter((name) => name !== profileName);
    else if (selected.length < GROUP_MAX) selected = [...selected, profileName];
    error = '';
    render();
  }

  async function create() {
    if (busy || !newGroupCanCreate(selected.length)) return false;
    busy = true;
    error = '';
    render();
    const members = [...selected];
    const displayNames = members.map((profileName) => agents.find((agent) => agent.profileName === profileName)?.name || profileName);
    let created = null;
    try {
      created = await onCreate({ name: newGroupRoomName(nameInput.value, displayNames), members, image });
    } catch {
      busy = false;
      error = t('group_dialog.create_failed');
      render();
      return false;
    }
    busy = false;
    close({ created: created || true });
    return true;
  }

  async function pickedFile() {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || typeof readImage !== 'function') return;
    try {
      image = await readImage(file);
      error = '';
    } catch {
      error = t('group_dialog.picture_failed');
    }
    render();
  }

  async function generate() {
    if (generating || typeof generateImage !== 'function') return;
    generating = true;
    error = '';
    render();
    try {
      const members = [...selected];
      const names = members.map((profileName) => agents.find((agent) => agent.profileName === profileName)?.name || profileName);
      image = await generateImage(clean(nameInput.value), names);
    } catch {
      error = t('group_dialog.picture_failed');
    }
    generating = false;
    render();
  }

  closeButton.addEventListener('click', () => close());
  cancelButton.addEventListener('click', () => close());
  createButton.addEventListener('click', () => { void create(); });
  nameInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    void create();
  });
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    renderAgents();
  });
  uploadButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { void pickedFile(); });
  generateButton.addEventListener('click', () => { void generate(); });
  removeButton.addEventListener('click', () => {
    image = null;
    render();
    nameInput.focus();
  });

  function open({ agents: nextAgents = [], focusAfter = null } = {}) {
    agents = newGroupAgents(nextAgents);
    selected = [];
    image = null;
    query = '';
    busy = false;
    generating = false;
    error = '';
    nameInput.value = '';
    searchInput.value = '';
    fileInput.value = '';
    returnFocus = focusAfter;
    render();
    root.hidden = false;
    layer.open();
    nameInput.focus();
  }

  function close({ created = null } = {}) {
    if (root.hidden) return;
    layer.close();
    root.hidden = true;
    const back = returnFocus;
    returnFocus = null;
    onClose({ created });
    if (!created) {
      const target = typeof back === 'function' ? back() : back;
      if (target?.isConnected && !target.closest('[hidden]')) target.focus();
    }
  }

  return {
    open,
    close,
    create,
    render() { if (!root.hidden) render(); },
    setAgents(next = []) {
      agents = newGroupAgents(next);
      selected = selected.filter((name) => agents.some((agent) => agent.profileName === name));
      if (!root.hidden) render();
    },
    get isOpen() { return !root.hidden; },
    get selected() { return [...selected]; },
    get image() { return image; },
  };
}
