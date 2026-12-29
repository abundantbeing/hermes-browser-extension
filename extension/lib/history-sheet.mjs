import { createSessionDeleteDialog } from './session-delete-dialog.mjs';

export const HISTORY_TABS = Object.freeze(['sessions', 'bots', 'groups']);

const ICON_PATHS = Object.freeze({
  history: ['M8 0h10v2h-10zM6 2h2v2h-2zM18 2h2v2h-2zM0 4h2v2h-2zM4 4h2v2h-2zM20 4h2v2h-2zM0 6h4v2h-4zM12 6h2v2h-2zM22 6h2v2h-2zM0 8h6v2h-6zM12 8h2v2h-2zM22 8h2v2h-2zM12 10h2v2h-2zM22 10h2v2h-2zM0 12h2v2h-2zM12 12h6v2h-6zM22 12h2v2h-2zM0 14h2v2h-2zM22 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM4 18h2v2h-2zM18 18h2v2h-2zM6 20h12v2h-12z'],
  users: ['M4 2h4v2h-4zM16 2h4v2h-4zM2 4h2v2h-2zM8 4h2v2h-2zM14 4h2v2h-2zM20 4h2v2h-2zM2 6h2v2h-2zM8 6h2v2h-2zM14 6h2v2h-2zM20 6h2v2h-2zM4 8h4v2h-4zM16 8h4v2h-4zM4 12h6v2h-6zM14 12h6v2h-6zM2 14h2v2h-2zM10 14h4v2h-4zM20 14h2v2h-2zM0 16h2v2h-2zM10 16h4v2h-4zM22 16h2v2h-2zM0 18h2v2h-2zM10 18h4v2h-4zM22 18h2v2h-2zM0 20h2v2h-2zM10 20h4v2h-4zM22 20h2v2h-2z'],
  search: ['M6 2h8v2h-8zM4 4h2v2h-2zM14 4h2v2h-2zM2 6h2v2h-2zM16 6h2v2h-2zM2 8h2v2h-2zM16 8h2v2h-2zM2 10h2v2h-2zM16 10h2v2h-2zM2 12h2v2h-2zM16 12h2v2h-2zM4 14h2v2h-2zM14 14h2v2h-2zM6 16h8v2h-8zM16 16h2v2h-2zM16 18h4v2h-4zM18 20h4v2h-4z'],
  close: ['M7 19H5V17H7V19ZM19 19H17V17H19V19ZM9 15V17H7V15H9ZM17 17H15V15H17V17ZM11 15H9V13H11V15ZM15 15H13V13H15V15ZM13 13H11V11H13V13ZM11 11H9V9H11V11ZM15 11H13V9H15V11ZM9 9H7V7H9V9ZM17 9H15V7H17V9ZM7 7H5V5H7V7ZM19 7H17V5H19V7Z'],
  plus: ['M13 11h7v2h-7v7h-2v-7H4v-2h7V4h2v7Z'],
  'arrow-right': ['M4 11v2h16v-2zm12 2v2h2v-2zm-2 2v2h2v-2zm-2 2v2h2v-2zm4-6V9h2v2z', 'M14 15V7h2v8zm-2 2V5h2v12z'],
  robot: ['M5 7h14v2H5zm0 12h14v2H5zM3 9h2v10H3zm16 0h2v10h-2zM1 13h2v2H1zm20 0h2v2h-2zM11 5h2v2h-2zM7 3h4v2H7zm1 9h2v4H8zm6 0h2v4h-2z'],
  more: ['M2 10h4v2h-4zM10 10h4v2h-4zM18 10h4v2h-4zM2 12h4v2h-4zM10 12h4v2h-4zM18 12h4v2h-4z'],
  pencil: ['M4 16H6V18H8V20H10V22H2V14H4V16ZM12 20H10V18H12V20ZM14 18H12V16H14V18ZM10 16H8V14H10V16ZM16 16H14V14H16V16ZM6 14H4V12H6V14ZM12 14H10V12H12V14ZM18 14H16V12H18V14ZM8 12H6V10H8V12ZM14 12H12V10H14V12ZM20 12H18V10H20V12ZM10 10H8V8H10V10ZM18 10H16V8H18V10ZM22 10H20V8H22V10ZM12 8H10V6H12V8ZM16 8H14V6H16V8ZM20 8H18V6H20V8ZM14 6H12V4H14V6ZM18 6H16V4H18V6ZM16 4H14V2H16V4Z'],
  'settings-cog': ['M4 20h3v-2h4v4h2v-4h4v2h-2v4H9v-4H7v2H2v-5h2v3Zm18 2h-5v-2h3v-3h2v5ZM6 11H2v2h4v4H4v-2H0V9h4V7h2v4Zm14-2h4v6h-4v2h-2v-4h4v-2h-4V7h2v2Zm-6 7h-4v-2h4v2Zm-4-2H8v-4h2v4Zm6 0h-2v-4h2v4Zm-2-4h-4V8h4v2ZM7 4H4v3H2V2h5v2Zm8 0h2V2h5v5h-2V4h-3v2h-4V2h-2v4H7V4h2V0h6v4Z'],
  copy: ['M8 6h12v2H8zM4 2h12v2H4zm2 6h2v12H6zM2 4h2v12H2zm6 16h12v2H8zM20 8h2v12h-2zm-4-4h2v2h-2zM4 16h2v2H4z'],
  folder: ['M2 4h8v2h-8zM2 6h2v2h-2zM8 6h14v2h-14zM2 8h2v2h-2zM20 8h2v2h-2zM2 10h2v2h-2zM20 10h2v2h-2zM2 12h2v2h-2zM20 12h2v2h-2zM2 14h2v2h-2zM20 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM2 18h2v2h-2zM20 18h2v2h-2zM2 20h20v2h-20z'],
  'open-tab': ['M12 2h10v2H12zm8 2h2v8h-2zm-2 0h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zM2 4h8v2H2zm0 2h2v14H2zm0 14h20v2H2zm18-6h2v6h-2z'],
  'app-windows': ['M4 3h16v2H4zm0 16h16v2H4zM2 5h2v14H2zm18 0h2v14h-2zM4 7h16v2H4zm8-2h2v2h-2zm4 0h2v2h-2z'],
  pin: ['M6 2h10v2h-10zM8 4h2v2h-2zM12 4h2v2h-2zM8 6h2v2h-2zM12 6h2v2h-2zM8 8h2v2h-2zM12 8h2v2h-2zM6 10h2v2h-2zM14 10h2v2h-2zM4 12h14v2h-14zM10 14h2v2h-2zM10 16h2v2h-2zM10 18h2v2h-2zM10 20h2v2h-2z'],
  mail: ['M6 8h2v2H6zm2 2h2v2H8zm10-2h-2v2h2zm-2 2h-2v2h2zm-6 2h4v2h-4zM2 6h2v12H2zm18 0h2v12h-2zM4 4h16v2H4zm0 14h16v2H4z'],
  'mail-open': ['M4 8h2V6H4zm2 4h2v2H6zm-2-2h2v2H4zm14 0h2v2h-2zM6 6h2V4H6zm2 8h8v2H8zm12-6h-2V6h2zm-2 4h-2v2h2zm0-6h-2V4h2zM8 4h8V2H8zM2 8h2v12H2zm18 0h2v12h-2zM4 20h16v2H4z'],
  download: ['M11 3h2v14h-2zM7 11h2v2H7zm8 0h2v2h-2zm-6 2h2v2H9zm4 0h2v2h-2zM3 15h2v4H3zm16 0h2v4h-2zM3 19h18v2H3z'],
  archive: ['M3 2h18v2H3zm0 5h18v2H3zM1 4h2v3H1zm20 0h2v3h-2zm-2 5h2v11h-2zM3 9h2v11H3zm2 11h14v2H5zm4-9h6v2H9z'],
  trash: ['M18 22H6V20H18V22ZM9 6H15V4H17V6H22V8H20V20H18V8H6V20H4V8H2V6H7V4H9V6ZM15 4H9V2H15V4Z'],
  'arrow-left': ['M20 11v2H4v-2zM8 13v2H6v-2zm2 2v2H8v-2zm2 2v2h-2v-2zm-4-6V9H6v2z', 'M10 15V7H8v8zm2 2V5h-2v12z'],
});

export const HISTORY_SESSION_ACTIONS = Object.freeze([
  Object.freeze({ id: 'open-tab', group: 1, icon: 'open-tab', label: 'history.open_tab', handler: 'openSessionInTab' }),
  Object.freeze({ id: 'open-window', group: 1, icon: 'app-windows', label: 'history.open_window', handler: 'openSessionInWindow' }),
  Object.freeze({ id: 'rename', group: 2, icon: 'pencil', label: 'ui.rename', handler: 'renameSession' }),
  Object.freeze({ id: 'pin', group: 2, icon: 'pin', label: 'history.pin', handler: 'changeSession', live: true, flag: 'pinned', onLabel: 'history.unpin' }),
  Object.freeze({ id: 'unread', group: 2, icon: 'mail', label: 'history.mark_unread', handler: 'changeSession', live: true, flag: 'unread', onLabel: 'history.mark_read', onIcon: 'mail-open' }),
  Object.freeze({ id: 'copy-id', group: 2, icon: 'copy', label: 'ui.copy.session.id', handler: 'copySessionId' }),
  Object.freeze({ id: 'move', group: 2, icon: 'folder', label: 'projects.move.action_title', handler: 'moveSession', when: 'canMoveSession', live: true }),
  Object.freeze({ id: 'export', group: 3, icon: 'download', label: 'history.export', handler: 'exportSession' }),
  Object.freeze({ id: 'archive', group: 4, icon: 'archive', label: 'history.archive', handler: 'changeSession', flag: 'archived', onLabel: 'history.unarchive' }),
  Object.freeze({ id: 'delete', group: 4, icon: 'trash', label: 'history.delete', handler: 'deleteSession', danger: true }),
]);

export const HISTORY_ROOM_ACTIONS = Object.freeze([
  Object.freeze({ id: 'agents', icon: 'users', label: 'ui.room.bots.title', handler: 'openRoomAgents' }),
  Object.freeze({ id: 'settings', icon: 'settings-cog', label: 'ui.group.settings', handler: 'openRoomSettings' }),
]);

export function historyRoomActions(handlers = {}) {
  if (typeof handlers.canRoomActions === 'function' && handlers.canRoomActions() !== true) return [];
  return HISTORY_ROOM_ACTIONS.filter((action) => typeof handlers[action.handler] === 'function');
}

export function historySessionActions(handlers = {}, session = {}) {
  return HISTORY_SESSION_ACTIONS.filter((action) => typeof handlers[action.handler] === 'function'
    && !(action.live && session.archived === true)
    && (!action.when || (typeof handlers[action.when] === 'function' && handlers[action.when]() === true)));
}

function iconMarkup(name) {
  const paths = ICON_PATHS[name].map((d) => `<path d="${d}"/>`).join('');
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="${name}">${paths}</svg>`;
}

export const HISTORY_SHEET_ICONS = Object.freeze(Object.fromEntries(Object.keys(ICON_PATHS).map((name) => [name, iconMarkup(name)])));

const SOURCE_TAGS = Object.freeze({
  desktop: 'Desktop',
  gui: 'Desktop',
  local: 'Desktop',
  hermes_browser: 'Browser',
  hermes_browser_extension: 'Browser',
  hermes_web: 'Web',
  webui: 'Web',
  dashboard: 'Web',
  mobile: 'Mobile',
  cli: 'CLI',
  tui: 'TUI',
  api: 'API',
  api_server: 'API',
  cron: 'Cron',
  telegram: 'Telegram',
  discord: 'Discord',
  slack: 'Slack',
  whatsapp: 'WhatsApp',
  signal: 'Signal',
  email: 'Email',
  hermes_bot_mode: 'Bot',
  bot_mode: 'Bot',
});

const DAY_MS = 86_400_000;

function clean(value) {
  return String(value ?? '').trim();
}

export function timestampMs(value) {
  if (typeof value === 'string' && value && Number.isNaN(Number(value))) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number < 1_000_000_000_000 ? number * 1000 : number;
}

export function normalizeHistoryTab(value) {
  return HISTORY_TABS.includes(value) ? value : 'sessions';
}

export function sessionSourceTag(session = {}) {
  const source = clean(session.source).toLowerCase();
  if (SOURCE_TAGS[source]) return SOURCE_TAGS[source];
  const label = clean(session.sourceLabel);
  if (label) return label.replace(/^Hermes\s+/i, '');
  return source ? source.replace(/[_-]+/g, ' ') : '';
}

export function historySessions(sessions = [], { excludeIds = [] } = {}) {
  const excluded = new Set((excludeIds || []).map(clean).filter(Boolean));
  const seen = new Set();
  const rows = [];
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const id = clean(session?.id);
    if (!id || seen.has(id) || excluded.has(id)) continue;
    if (session.hidden === true || session.kind === 'group-thread') continue;
    seen.add(id);
    rows.push(session);
  }
  return rows.sort((a, b) => timestampMs(b.lastActive) - timestampMs(a.lastActive));
}

function haystackMatches(needle, ...values) {
  if (!needle) return true;
  return values.some((value) => String(value ?? '').toLowerCase().includes(needle));
}

export function filterHistorySessions(sessions = [], query = '') {
  const needle = clean(query).toLowerCase();
  if (!needle) return [...sessions];
  return sessions.filter((session) => haystackMatches(needle, session.title, session.preview, session.rootTitle, sessionSourceTag(session), session.sourceLabel));
}

export function historyBotChats(botChats = []) {
  const seen = new Set();
  const rows = [];
  for (const botChat of Array.isArray(botChats) ? botChats : []) {
    const profileName = clean(botChat?.profileName);
    if (!profileName || seen.has(profileName)) continue;
    seen.add(profileName);
    rows.push(botChat);
  }
  return rows.sort((a, b) => timestampMs(b.lastActive) - timestampMs(a.lastActive)
    || clean(a.agentName).localeCompare(clean(b.agentName)));
}

export function botRosterMatches(botChat, query = '') {
  if (!botChat) return false;
  const needle = clean(query).toLowerCase();
  return haystackMatches(needle, botChat.agentName, botChat.profileName, botChat.preview);
}

export function botChatMatches(botChat, query = '') {
  if (!botChat) return false;
  const needle = clean(query).toLowerCase();
  return haystackMatches(needle, botChat.title, botChat.agentName, botChat.preview);
}

function startOfDay(ms) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayDistance(ms, now) {
  return Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
}

export function historyDayLabel(ms, { now = Date.now(), locale = 'en', today = 'Today', yesterday = 'Yesterday' } = {}) {
  if (!ms) return '';
  const distance = dayDistance(ms, now);
  if (distance <= 0) return today;
  if (distance === 1) return yesterday;
  if (distance < 7) return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(ms);
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }).format(ms);
}

export function groupSessionsByDay(sessions = [], options = {}) {
  const groups = [];
  let current = null;
  for (const session of sessions) {
    const ms = timestampMs(session.lastActive);
    const key = ms ? String(startOfDay(ms)) : 'undated';
    if (!current || current.key !== key) {
      current = { key, label: ms ? historyDayLabel(ms, options) : (options.undated || ''), sessions: [] };
      groups.push(current);
    }
    current.sessions.push(session);
  }
  return groups;
}

export function clockTime(ms, locale = 'en') {
  if (!ms) return '';
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(ms);
}

export function compactAge(ms, { now = Date.now(), locale = 'en', nowLabel = 'now' } = {}) {
  if (!ms) return '';
  const delta = Math.max(0, now - ms);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return nowLabel;
  const [value, unit] = minutes < 60
    ? [minutes, 'minute']
    : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  try {
    return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'narrow' }).format(value);
  } catch {
    return `${value}${unit[0]}`;
  }
}

export function roomLastActive(room = {}) {
  const fromMessages = (Array.isArray(room.messages) ? room.messages : []).reduce((latest, message) => Math.max(latest, timestampMs(message?.at)), 0);
  return Math.max(timestampMs(room.activity?.lastActive), timestampMs(room.canonical?.lastActive), fromMessages);
}

export function roomPreview(room = {}, nameOf = (name) => name) {
  const messages = Array.isArray(room.messages) ? room.messages : [];
  const last = messages.reduce((latest, message) => (!latest || timestampMs(message?.at) >= timestampMs(latest.at) ? message : latest), null);
  if (last?.text) {
    const speaker = last.from?.kind === 'user' ? '' : clean(nameOf(clean(last.from?.name)));
    return { speaker, text: clean(last.text) };
  }
  const canonical = clean(room.canonical?.preview);
  return canonical ? { speaker: '', text: canonical } : null;
}

export function roomTagKey(room = {}) {
  if (room.sourceId === 'canonical') return 'history.tag_pending';
  if (room.syncState === 'local-only') return 'history.tag_local';
  if (room.syncState === 'sync-failed') return 'history.tag_failed';
  return 'history.tag_hosted';
}

export function filterHistoryRooms(rooms = [], query = '', nameOf = (name) => name) {
  const needle = clean(query).toLowerCase();
  const list = Array.isArray(rooms) ? rooms.filter((room) => room && room.type !== 'agent') : [];
  if (!needle) return list;
  return list.filter((room) => {
    const members = (room.members || []).map((member) => `${member} ${nameOf(member)}`).join(' ');
    const messages = (room.messages || []).map((message) => message?.text || '').join(' ');
    return haystackMatches(needle, room.displayName, room.id, members, messages, room.canonical?.preview);
  });
}

function svgIcon(doc, name) {
  const template = doc.createElement('template');
  template.innerHTML = HISTORY_SHEET_ICONS[name];
  return template.content.firstChild;
}

function h(doc, tag, attrs = {}, ...children) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else if (name.startsWith('on') && typeof value === 'function') node.addEventListener(name.slice(2).toLowerCase(), value);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(typeof child === 'string' ? doc.createTextNode(child) : child);
  }
  return node;
}

export function createHistorySheet({
  container,
  t = (key) => key,
  getLocale = () => 'en',
  now = () => Date.now(),
  renderFace = () => {},
  onClose = () => {},
  openSession = () => {},
  openBotChat = () => {},
  openRoom = () => {},
  newGroup = () => {},
  newBot = null,
  renameSession = null,
  copySessionId = null,
  moveSession = null,
  canMoveSession = null,
  openSessionInTab = null,
  openSessionInWindow = null,
  changeSession = null,
  exportSession = null,
  deleteSession = null,
  openRoomAgents = null,
  openRoomSettings = null,
  canRoomActions = null,
} = {}) {
  if (!container) throw new Error('A container is required.');
  const doc = container.ownerDocument;
  const handlers = {
    renameSession, copySessionId, moveSession, canMoveSession, openSessionInTab, openSessionInWindow, changeSession, exportSession, deleteSession, openRoomAgents, openRoomSettings, canRoomActions,
  };
  let tab = 'sessions';
  let query = '';
  let data = {};
  let rowMenu = null;
  let renaming = null;
  let pendingFocus = null;
  let archivedOpen = false;
  let noticeTimer = 0;
  const titleOverrides = new Map();

  const eyebrow = h(doc, 'span', { class: 'history-eyebrow' });
  const who = h(doc, 'strong', { class: 'history-who' });
  const closeButton = h(doc, 'button', { type: 'button', class: 'history-close', onClick: () => onClose() }, svgIcon(doc, 'close'));
  const tabButton = (name, icon) => {
    const label = h(doc, 'span', { class: 'history-tab-label' });
    const count = h(doc, 'span', { class: 'history-tab-count' });
    const button = h(doc, 'button', {
      type: 'button',
      role: 'tab',
      class: 'history-tab',
      'data-history-tab': name,
      onClick: () => setTab(name),
    }, svgIcon(doc, icon), label, count);
    return { button, label, count };
  };
  const sessionsTab = tabButton('sessions', 'history');
  const botsTab = tabButton('bots', 'robot');
  const groupsTab = tabButton('groups', 'users');
  const tabs = { sessions: sessionsTab, bots: botsTab, groups: groupsTab };
  const tabList = h(doc, 'div', { class: 'history-tabs', role: 'tablist' }, sessionsTab.button, botsTab.button, groupsTab.button);
  tabList.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const rtl = doc.documentElement?.dir === 'rtl' ? -1 : 1;
    const next = HISTORY_TABS[(HISTORY_TABS.indexOf(tab) + step * rtl + HISTORY_TABS.length) % HISTORY_TABS.length];
    setTab(next);
    tabs[next].button.focus();
  });
  const searchInput = h(doc, 'input', { type: 'search', class: 'history-search-input', autocomplete: 'off', spellcheck: 'false' });
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    renderList();
  });
  const list = h(doc, 'div', { class: 'history-list' });
  const noticeLine = h(doc, 'p', { class: 'history-notice', role: 'status', hidden: true });
  const deleteDialog = createSessionDeleteDialog({ container, t, deleteSession });
  list.addEventListener('scroll', () => closeRowMenu());
  container.addEventListener('pointerdown', (event) => {
    if (!rowMenu) return;
    if (rowMenu.node.contains(event.target) || rowMenu.anchor.contains(event.target)) return;
    closeRowMenu();
  });
  container.replaceChildren(
    h(doc, 'header', { class: 'history-head' },
      h(doc, 'div', { class: 'history-title' }, eyebrow, who),
      closeButton),
    tabList,
    h(doc, 'label', { class: 'history-search' }, svgIcon(doc, 'search'), searchInput),
    list,
    noticeLine,
  );

  function locale() {
    return getLocale() || 'en';
  }

  function nameOf(member) {
    return typeof data.memberName === 'function' ? data.memberName(member) || member : member;
  }

  function sessionTitle(session) {
    return titleOverrides.get(clean(session.id)) || clean(session.title) || t('history.untitled');
  }

  function closeRowMenu({ restoreFocus = false } = {}) {
    if (!rowMenu) return;
    const { node, anchor } = rowMenu;
    rowMenu = null;
    node.remove();
    anchor.setAttribute('aria-expanded', 'false');
    if (restoreFocus && anchor.isConnected) anchor.focus();
  }

  function moreButtonFor(sessionId) {
    return [...list.querySelectorAll('.history-row-more')].find((button) => button.dataset.sessionId === sessionId) || null;
  }

  function roomMoreButtonFor(roomId) {
    return [...list.querySelectorAll('.history-room-more')].find((button) => button.dataset.roomId === roomId) || null;
  }

  function placeRowMenu(node, anchor) {
    const host = container.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const height = node.offsetHeight || 0;
    const below = box.bottom - host.top + 4;
    const above = box.top - host.top - height - 4;
    const fitsBelow = below + height + 8 <= host.height;
    node.style.top = `${fitsBelow || !host.height ? below : above >= 8 ? above : Math.max(8, host.height - height - 8)}px`;
    node.style.insetInlineEnd = `${Math.max(8, host.right - box.right)}px`;
  }

  function startRename(session) {
    closeRowMenu();
    renaming = { id: clean(session.id), draft: sessionTitle(session), title: sessionTitle(session), session };
    renderList();
    const input = list.querySelector('.history-rename-input');
    input?.focus();
    input?.select();
  }

  function finishRename(commit) {
    const state = renaming;
    if (!state) return;
    renaming = null;
    const next = clean(state.draft);
    if (commit && next && next !== state.title && typeof renameSession === 'function') {
      titleOverrides.set(state.id, next);
      let saving;
      try {
        saving = Promise.resolve(renameSession(state.session, next));
      } catch {
        saving = Promise.resolve(false);
      }
      saving
        .catch(() => false)
        .then(() => {
          titleOverrides.delete(state.id);
          renderList();
        });
    }
    renderList();
    moreButtonFor(state.id)?.focus();
  }

  function notice(text = '', { kind = 'ok', duration = 6000 } = {}) {
    clearTimeout(noticeTimer);
    noticeLine.textContent = text;
    noticeLine.dataset.kind = kind;
    noticeLine.hidden = !text;
    if (text && duration > 0) {
      noticeTimer = setTimeout(() => notice(), duration);
      noticeTimer?.unref?.();
    }
  }

  function rowAfter(sessionId) {
    const ids = [...list.querySelectorAll('.history-row-more')].map((button) => button.dataset.sessionId);
    const index = ids.indexOf(sessionId);
    return ids[index + 1] || ids[index - 1] || '';
  }

  function focusRow(...sessionIds) {
    const button = sessionIds.map(moreButtonFor).find(Boolean) || list.querySelector('.history-archived-back') || searchInput;
    button.focus();
  }

  function changeFlag(action, session) {
    const id = clean(session.id);
    const next = rowAfter(id);
    notice();
    closeRowMenu();
    pendingFocus = action.flag === 'archived' ? [next, id] : [id, next];
    changeSession(session, { [action.flag]: session[action.flag] !== true });
    focusRow(id, next);
  }

  function askDelete(session) {
    const id = clean(session.id);
    const next = rowAfter(id);
    notice();
    closeRowMenu();
    deleteDialog.open(session, { title: sessionTitle(session), onClose: (deleted) => focusRow(...(deleted ? [next] : [id, next])) });
  }

  function runSessionAction(id, session) {
    const action = HISTORY_SESSION_ACTIONS.find((item) => item.id === id);
    if (action?.flag) {
      changeFlag(action, session);
      return;
    }
    if (id === 'delete') {
      askDelete(session);
      return;
    }
    if (['open-tab', 'open-window', 'export'].includes(id)) {
      notice();
      closeRowMenu({ restoreFocus: true });
      handlers[action.handler](session);
      return;
    }
    if (id === 'rename') {
      startRename(session);
      return;
    }
    if (id === 'copy-id') {
      closeRowMenu({ restoreFocus: true });
      copySessionId(session);
      return;
    }
    if (id === 'move') {
      closeRowMenu();
      moveSession(session);
    }
  }

  function menuKeydown(event) {
    const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')];
    const index = items.indexOf(doc.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeRowMenu({ restoreFocus: true });
      return;
    }
    if (event.key === 'Tab') {
      closeRowMenu({ restoreFocus: true });
      return;
    }
    const target = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (target === undefined || !items.length) return;
    event.preventDefault();
    items[target].focus();
  }

  function openRowMenu(session, anchor) {
    const sessionId = clean(session.id);
    const same = rowMenu?.sessionId === sessionId;
    closeRowMenu();
    if (same) return;
    const actions = historySessionActions(handlers, session);
    if (!actions.length) return;
    const actionLabel = (action) => {
      const label = t(action.flag && session[action.flag] === true ? action.onLabel : action.label);
      return action.id === 'rename' ? `${label}…` : label;
    };
    const items = actions.map((action) => h(doc, 'button', {
      type: 'button',
      role: 'menuitem',
      tabindex: '-1',
      class: action.danger ? 'history-menu-item is-danger' : 'history-menu-item',
      'data-history-action': action.id,
      onClick: (event) => {
        event.stopPropagation();
        runSessionAction(action.id, session);
      },
    }, svgIcon(doc, action.flag && action.onIcon && session[action.flag] === true ? action.onIcon : action.icon), h(doc, 'span', { text: actionLabel(action) })));
    const entries = items.flatMap((item, index) => (index && actions[index].group !== actions[index - 1].group
      ? [h(doc, 'div', { class: 'history-menu-line', role: 'separator' }), item]
      : [item]));
    const node = h(doc, 'div', {
      class: 'history-row-menu',
      role: 'menu',
      'aria-label': t('history.row_options', { title: sessionTitle(session) }),
      'data-menu-session': sessionId,
    }, ...entries);
    node.addEventListener('keydown', menuKeydown);
    container.append(node);
    placeRowMenu(node, anchor);
    anchor.setAttribute('aria-expanded', 'true');
    rowMenu = { node, anchor, sessionId, session };
    items[0].focus();
  }

  function openRoomMenu(room, anchor) {
    const roomId = clean(room.id);
    const same = rowMenu?.roomId === roomId;
    closeRowMenu();
    if (same) return;
    const actions = historyRoomActions(handlers);
    if (!actions.length) return;
    const items = actions.map((action) => h(doc, 'button', {
      type: 'button',
      role: 'menuitem',
      tabindex: '-1',
      class: 'history-menu-item',
      'data-history-room-action': action.id,
      onClick: (event) => {
        event.stopPropagation();
        closeRowMenu();
        handlers[action.handler](room);
      },
    }, svgIcon(doc, action.icon), h(doc, 'span', { text: t(action.label) })));
    const node = h(doc, 'div', {
      class: 'history-row-menu',
      role: 'menu',
      'aria-label': t('history.row_options', { title: room.displayName || room.id }),
      'data-menu-room': roomId,
    }, ...items);
    node.addEventListener('keydown', menuKeydown);
    container.append(node);
    placeRowMenu(node, anchor);
    anchor.setAttribute('aria-expanded', 'true');
    rowMenu = { node, anchor, roomId, room };
    items[0].focus();
  }

  function renameEditor(session) {
    const input = h(doc, 'input', {
      type: 'text',
      class: 'history-rename-input',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': t('session.rename_named', { title: renaming.title }),
    });
    input.value = renaming.draft;
    input.addEventListener('input', () => {
      if (renaming) renaming.draft = input.value;
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finishRename(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finishRename(false);
      }
    });
    input.addEventListener('blur', () => finishRename(true));
    return h(doc, 'div', { class: 'history-row-wrap is-renaming', 'data-session-row': session.id }, input);
  }

  function sessionRow(session, currentId) {
    if (renaming && renaming.id === clean(session.id)) return renameEditor(session);
    const ms = timestampMs(session.lastActive);
    const count = Number(session.messageCount || 0);
    const tag = sessionSourceTag(session) || clean(data.connectionName);
    const title = sessionTitle(session);
    const unread = session.unread === true;
    const button = h(doc, 'button', {
      type: 'button',
      class: unread ? 'history-row is-unread' : 'history-row',
      'data-session-id': session.id,
      'aria-current': session.id === currentId ? 'true' : undefined,
      onClick: () => openSession(session),
    },
    h(doc, 'span', { class: 'history-row-title', text: title }),
    h(doc, 'span', { class: 'history-row-time', text: clockTime(ms, locale()) }),
    h(doc, 'span', { class: 'history-row-meta' },
      unread ? h(doc, 'span', { class: 'history-unread', text: t('history.unread') }) : null,
      tag ? h(doc, 'span', { class: 'history-source-tag', text: tag }) : null,
      count ? h(doc, 'span', { class: 'history-row-count', text: t('history.message_count', { count }) }) : null));
    button.title = title;
    if (!historySessionActions(handlers, session).length) return h(doc, 'div', { class: 'history-row-wrap', 'data-session-row': session.id }, button);
    const label = t('history.row_options', { title });
    const more = h(doc, 'button', {
      type: 'button',
      class: 'history-row-more',
      'data-session-id': session.id,
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': label,
      title: label,
    }, svgIcon(doc, 'more'));
    more.addEventListener('click', (event) => {
      event.stopPropagation();
      openRowMenu(session, more);
    });
    const wrap = h(doc, 'div', { class: 'history-row-wrap', 'data-session-row': session.id }, button, more);
    wrap.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openRowMenu(session, more);
    });
    return wrap;
  }

  function botChatAge(botChat) {
    const started = timestampMs(botChat.startedAt) || timestampMs(botChat.lastActive);
    return compactAge(started, { now: now(), locale: locale(), nowLabel: t('history.now') });
  }

  function botChatCard(botChat) {
    const face = h(doc, 'span', { class: 'history-bot-face' });
    renderFace(face, botChat.profileName, botChat.agentName);
    const age = botChatAge(botChat);
    return h(doc, 'button', {
      type: 'button',
      class: 'history-bot-chat',
      'data-history-bot-chat': botChat.profileName,
      'aria-current': botChat.current ? 'true' : undefined,
      onClick: () => openBotChat(botChat),
    },
    face,
    h(doc, 'span', { class: 'history-bot-copy' },
      h(doc, 'span', { class: 'history-bot-name' },
        h(doc, 'strong', { text: t('agent_menu.bot_chat') }),
        h(doc, 'span', { class: 'history-agent-tag', text: botChat.agentName })),
      h(doc, 'span', { class: 'history-bot-meta', text: age ? `${t('history.bot_chat_meta')} · ${age}` : t('history.bot_chat_meta') })),
    h(doc, 'span', { class: 'history-bot-arrow' }, svgIcon(doc, 'arrow-right')));
  }

  function botRow(botChat) {
    const face = h(doc, 'span', { class: 'history-bot-face' });
    renderFace(face, botChat.profileName, botChat.agentName);
    const ms = timestampMs(botChat.lastActive) || timestampMs(botChat.startedAt);
    const button = h(doc, 'button', {
      type: 'button',
      class: 'history-bot-row',
      'data-history-bot-chat': botChat.profileName,
      'aria-current': botChat.current ? 'true' : undefined,
      onClick: () => openBotChat(botChat),
    },
    face,
    h(doc, 'span', { class: 'history-bot-copy' },
      h(doc, 'span', { class: 'history-bot-row-title' },
        h(doc, 'span', { class: 'history-bot-row-name', text: botChat.agentName || botChat.profileName }),
        clean(botChat.model) ? h(doc, 'span', { class: 'history-bot-row-model', text: clean(botChat.model) }) : null),
      h(doc, 'span', { class: 'history-bot-meta', text: clean(botChat.preview) || t('history.bot_chat_meta') })),
    h(doc, 'span', { class: 'history-room-side' },
      h(doc, 'span', { class: 'history-room-time', text: ms ? compactAge(ms, { now: now(), locale: locale(), nowLabel: t('history.now') }) : '' }),
      h(doc, 'span', { class: 'history-room-tag', text: t('agent_menu.bot_chat') })));
    button.title = botChat.agentName || botChat.profileName;
    return button;
  }

  function emptyLine(key) {
    return h(doc, 'p', { class: 'history-empty', text: t(key) });
  }

  function dayRows(sessions) {
    const groups = groupSessionsByDay(sessions, {
      now: now(),
      locale: locale(),
      today: t('history.today'),
      yesterday: t('history.yesterday'),
      undated: t('history.earlier'),
    });
    return groups.flatMap((group) => [
      h(doc, 'div', { class: 'history-day', role: 'presentation', text: group.label }),
      ...group.sessions.map((session) => sessionRow(session, data.currentSessionId)),
    ]);
  }

  function setArchivedOpen(open) {
    archivedOpen = open;
    closeRowMenu();
    notice();
    renderList();
    list.scrollTop = 0;
    (open ? list.querySelector('.history-archived-back') : list.querySelector('.history-archived-open') || searchInput)?.focus();
  }

  function renderArchived(archived) {
    const shown = filterHistorySessions(archived, query);
    return [
      h(doc, 'button', { type: 'button', class: 'history-archived-back', onClick: () => setArchivedOpen(false) },
        svgIcon(doc, 'arrow-left'), h(doc, 'span', { text: t('history.back_to_sessions') })),
      data.archivedPartial ? h(doc, 'p', { class: 'history-archived-note', text: t('history.archived_here') }) : null,
      ...dayRows(shown),
      shown.length ? null : emptyLine(query ? 'history.no_match' : 'history.no_archived'),
    ].filter(Boolean);
  }

  function renderSessions() {
    const excludeIds = data.botChat?.sessionId ? [data.botChat.sessionId] : [];
    const archived = historySessions(data.archived, { excludeIds });
    const sessions = historySessions(data.sessions, { excludeIds: [...excludeIds, ...archived.map((session) => session.id)] });
    if (archivedOpen) return { nodes: renderArchived(archived), count: sessions.length };
    const shown = filterHistorySessions(sessions, query);
    const nodes = [];
    if (data.botChat && botChatMatches(data.botChat, query)) nodes.push(botChatCard(data.botChat));
    const pinned = shown.filter((session) => session.pinned === true);
    if (pinned.length) {
      nodes.push(
        h(doc, 'div', { class: 'history-day history-pinned', role: 'presentation' }, svgIcon(doc, 'pin'), h(doc, 'span', { text: t('history.pinned') })),
        ...pinned.map((session) => sessionRow(session, data.currentSessionId)),
      );
    }
    nodes.push(...dayRows(shown.filter((session) => session.pinned !== true)));
    if (!shown.length) nodes.push(emptyLine(query ? 'history.no_match' : 'history.no_sessions'));
    const archivedShown = filterHistorySessions(archived, query);
    if (archivedShown.length) {
      nodes.push(h(doc, 'button', { type: 'button', class: 'history-archived-open', onClick: () => setArchivedOpen(true) },
        svgIcon(doc, 'archive'),
        h(doc, 'span', { class: 'history-archived-label', text: t('history.archived') }),
        h(doc, 'span', { class: 'history-archived-count', text: String(archivedShown.length) }),
        svgIcon(doc, 'arrow-right')));
    }
    return { nodes, count: sessions.length };
  }

  function renderBots() {
    const botChats = historyBotChats(data.botChats);
    const shown = botChats.filter((botChat) => botRosterMatches(botChat, query));
    const nodes = [];
    if (typeof newBot === 'function') {
      nodes.push(h(doc, 'button', {
        type: 'button',
        class: 'history-new-group history-new-bot',
        'data-history-new-bot': '',
        onClick: () => newBot(),
      }, h(doc, 'span', { class: 'history-new-group-plus' }, svgIcon(doc, 'plus')), h(doc, 'span', { text: t('agent_menu.new_agent') })));
    }
    for (const botChat of shown) nodes.push(botRow(botChat));
    if (!shown.length) nodes.push(emptyLine(query ? 'history.no_match' : 'agent_menu.none'));
    return { nodes, count: botChats.length };
  }

  function roomRow(room) {
    const faces = h(doc, 'span', { class: 'history-room-faces' });
    if (room.image) {
      faces.append(h(doc, 'img', { class: 'history-room-image', src: room.image, alt: '' }));
    } else {
      (room.members?.length ? room.members : ['default']).slice(0, 3).forEach((member) => {
        const face = h(doc, 'span', { class: 'history-room-face' });
        renderFace(face, member, nameOf(member));
        faces.append(face);
      });
    }
    const preview = roomPreview(room, nameOf);
    const count = room.members?.length || 0;
    const line = preview
      ? (preview.speaker ? `${preview.speaker}: ${preview.text}` : preview.text)
      : t('history.room_members', { count });
    const pending = room.sourceId === 'canonical';
    const button = h(doc, 'button', {
      type: 'button',
      class: 'history-room',
      'data-room-id': room.id,
      'aria-current': room.id === data.activeRoomId ? 'true' : undefined,
      disabled: pending ? true : undefined,
      onClick: () => openRoom(room),
    },
    faces,
    h(doc, 'span', { class: 'history-room-copy' },
      h(doc, 'span', { class: 'history-room-name', text: room.displayName || room.id }),
      h(doc, 'span', { class: 'history-room-line', text: line })),
    h(doc, 'span', { class: 'history-room-side' },
      h(doc, 'span', { class: 'history-room-time', text: compactAge(roomLastActive(room), { now: now(), locale: locale(), nowLabel: t('history.now') }) }),
      h(doc, 'span', { class: 'history-room-tag', text: t(roomTagKey(room)) })));
    button.title = room.displayName || room.id;
    if (pending || !historyRoomActions(handlers).length) return button;
    const label = t('history.row_options', { title: room.displayName || room.id });
    const more = h(doc, 'button', {
      type: 'button',
      class: 'history-row-more history-room-more',
      'data-room-id': room.id,
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': label,
      title: label,
    }, svgIcon(doc, 'more'));
    more.addEventListener('click', (event) => {
      event.stopPropagation();
      openRoomMenu(room, more);
    });
    const wrap = h(doc, 'div', { class: 'history-row-wrap history-room-wrap', 'data-room-row': room.id }, button, more);
    wrap.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openRoomMenu(room, more);
    });
    return wrap;
  }

  function renderGroups() {
    const rooms = filterHistoryRooms(data.rooms, '', nameOf);
    const shown = filterHistoryRooms(rooms, query, nameOf);
    const nodes = [h(doc, 'button', {
      type: 'button',
      class: 'history-new-group',
      'data-history-new-group': '',
      onClick: () => newGroup(),
    }, h(doc, 'span', { class: 'history-new-group-plus' }, svgIcon(doc, 'plus')), h(doc, 'span', { text: t('history.new_group') }))];
    for (const room of shown) nodes.push(roomRow(room));
    if (!shown.length) nodes.push(emptyLine(query ? 'history.no_match' : 'history.no_groups'));
    return { nodes, count: rooms.length };
  }

  function renderList() {
    const openMenu = rowMenu;
    if (openMenu) {
      rowMenu = null;
      openMenu.node.remove();
    }
    const rendered = { sessions: renderSessions(), bots: renderBots(), groups: renderGroups() };
    const active = doc.activeElement;
    const focusWasInList = Boolean(active && list.contains(active));
    const focusedSessionId = focusWasInList && active.classList.contains('history-row-more') ? active.dataset.sessionId : '';
    list.replaceChildren(...rendered[tab].nodes);
    if (focusWasInList && !active.isConnected) {
      const refocus = pendingFocus || (focusedSessionId ? [focusedSessionId] : null);
      pendingFocus = null;
      if (refocus) focusRow(...refocus);
    }
    list.dataset.tab = tab;
    for (const name of HISTORY_TABS) tabs[name].count.textContent = String(rendered[name].count);
    if (!openMenu) return;
    const anchor = openMenu.roomId
      ? (tab === 'groups' ? roomMoreButtonFor(openMenu.roomId) : null)
      : (tab === 'sessions' ? moreButtonFor(openMenu.sessionId) : null);
    if (!anchor) {
      if (openMenu.anchor.isConnected) openMenu.anchor.setAttribute('aria-expanded', 'false');
      return;
    }
    const focused = openMenu.node.contains(doc.activeElement) ? doc.activeElement?.dataset?.historyAction : '';
    container.append(openMenu.node);
    placeRowMenu(openMenu.node, anchor);
    anchor.setAttribute('aria-expanded', 'true');
    rowMenu = { ...openMenu, anchor };
    const focusedRoom = openMenu.node.contains(doc.activeElement) ? doc.activeElement?.dataset?.historyRoomAction : '';
    if (focused) openMenu.node.querySelector(`[data-history-action="${focused}"]`)?.focus();
    if (focusedRoom) openMenu.node.querySelector(`[data-history-room-action="${focusedRoom}"]`)?.focus();
  }

  function renderChrome() {
    container.dataset.tab = tab;
    const eyebrowKey = { sessions: 'history.eyebrow_sessions', bots: 'history.tab_bots', groups: 'history.eyebrow_groups' }[tab];
    eyebrow.textContent = t(eyebrowKey);
    who.textContent = clean(tab === 'sessions' ? data.agentName : data.connectionName) || 'Hermes';
    closeButton.setAttribute('aria-label', t('history.close'));
    closeButton.title = t('history.close');
    sessionsTab.label.textContent = t('history.tab_sessions');
    botsTab.label.textContent = t('history.tab_bots');
    groupsTab.label.textContent = t('history.tab_groups');
    for (const name of HISTORY_TABS) {
      tabs[name].button.setAttribute('aria-selected', String(name === tab));
      tabs[name].button.tabIndex = name === tab ? 0 : -1;
    }
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-label', t({ sessions: 'history.tab_sessions', bots: 'history.tab_bots', groups: 'history.tab_groups' }[tab]));
    const placeholder = t({ sessions: 'ui.search.sessions', bots: 'agent_menu.search', groups: 'history.search_groups' }[tab]);
    searchInput.placeholder = placeholder;
    searchInput.setAttribute('aria-label', placeholder);
  }

  function render(next = data) {
    data = next || {};
    renderChrome();
    renderList();
  }

  function setTab(next) {
    const value = normalizeHistoryTab(next);
    if (value === tab) return;
    closeRowMenu();
    notice();
    renaming = null;
    pendingFocus = null;
    archivedOpen = false;
    tab = value;
    query = '';
    searchInput.value = '';
    render();
  }

  return {
    render,
    setTab,
    get tab() { return tab; },
    get query() { return query; },
    get menuOpen() { return Boolean(rowMenu); },
    setQuery(value) {
      query = String(value ?? '');
      searchInput.value = query;
      renderList();
    },
    closeMenu() { closeRowMenu(); },
    notice,
    reset() {
      deleteDialog.close();
      closeRowMenu();
      notice();
      renaming = null;
      pendingFocus = null;
      archivedOpen = false;
    },
    focusSearch() { searchInput.focus(); },
  };
}
