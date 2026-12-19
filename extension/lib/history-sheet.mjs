export const HISTORY_TABS = Object.freeze(['sessions', 'groups']);

const ICONS = Object.freeze({
  history: 'M8 0h10v2h-10zM6 2h2v2h-2zM18 2h2v2h-2zM0 4h2v2h-2zM4 4h2v2h-2zM20 4h2v2h-2zM0 6h4v2h-4zM12 6h2v2h-2zM22 6h2v2h-2zM0 8h6v2h-6zM12 8h2v2h-2zM22 8h2v2h-2zM12 10h2v2h-2zM22 10h2v2h-2zM0 12h2v2h-2zM12 12h6v2h-6zM22 12h2v2h-2zM0 14h2v2h-2zM22 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM4 18h2v2h-2zM18 18h2v2h-2zM6 20h12v2h-12z',
  users: 'M4 2h4v2h-4zM16 2h4v2h-4zM2 4h2v2h-2zM8 4h2v2h-2zM14 4h2v2h-2zM20 4h2v2h-2zM2 6h2v2h-2zM8 6h2v2h-2zM14 6h2v2h-2zM20 6h2v2h-2zM4 8h4v2h-4zM16 8h4v2h-4zM4 12h6v2h-6zM14 12h6v2h-6zM2 14h2v2h-2zM10 14h4v2h-4zM20 14h2v2h-2zM0 16h2v2h-2zM10 16h4v2h-4zM22 16h2v2h-2zM0 18h2v2h-2zM10 18h4v2h-4zM22 18h2v2h-2zM0 20h2v2h-2zM10 20h4v2h-4zM22 20h2v2h-2z',
  search: 'M6 2h8v2h-8zM4 4h2v2h-2zM14 4h2v2h-2zM2 6h2v2h-2zM16 6h2v2h-2zM2 8h2v2h-2zM16 8h2v2h-2zM2 10h2v2h-2zM16 10h2v2h-2zM2 12h2v2h-2zM16 12h2v2h-2zM4 14h2v2h-2zM14 14h2v2h-2zM6 16h8v2h-8zM16 16h2v2h-2zM16 18h4v2h-4zM18 20h4v2h-4z',
  close: 'M7 19H5V17H7V19ZM19 19H17V17H19V19ZM9 15V17H7V15H9ZM17 17H15V15H17V17ZM11 15H9V13H11V15ZM15 15H13V13H15V15ZM13 13H11V11H13V13ZM11 11H9V9H11V11ZM15 11H13V9H15V11ZM9 9H7V7H9V9ZM17 9H15V7H17V9ZM7 7H5V5H7V7ZM19 7H17V5H19V7Z',
  plus: 'M13 11h7v2h-7v7h-2v-7H4v-2h7V4h2v7Z',
  arrowRight: 'M4 11v2h16v-2zm12 2v2h2v-2zm-2 2v2h2v-2zm-2 2v2h2v-2zm4-6V9h2v2zM14 15V7h2v8zm-2 2V5h2v12z',
});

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
  return value === 'groups' ? 'groups' : 'sessions';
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

function svgIcon(doc, name, size = 16) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('data-icon', name === 'arrowRight' ? 'arrow-right' : name);
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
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
} = {}) {
  if (!container) throw new Error('A container is required.');
  const doc = container.ownerDocument;
  let tab = 'sessions';
  let query = '';
  let data = {};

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
    }, svgIcon(doc, icon, 14), label, count);
    return { button, label, count };
  };
  const sessionsTab = tabButton('sessions', 'history');
  const groupsTab = tabButton('groups', 'users');
  const searchInput = h(doc, 'input', { type: 'search', class: 'history-search-input', autocomplete: 'off', spellcheck: 'false' });
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    renderList();
  });
  const list = h(doc, 'div', { class: 'history-list' });
  container.replaceChildren(
    h(doc, 'header', { class: 'history-head' },
      h(doc, 'div', { class: 'history-title' }, eyebrow, who),
      closeButton),
    h(doc, 'div', { class: 'history-tabs', role: 'tablist' }, sessionsTab.button, groupsTab.button),
    h(doc, 'label', { class: 'history-search' }, svgIcon(doc, 'search', 14), searchInput),
    list,
  );

  function locale() {
    return getLocale() || 'en';
  }

  function nameOf(member) {
    return typeof data.memberName === 'function' ? data.memberName(member) || member : member;
  }

  function sessionRow(session, currentId) {
    const ms = timestampMs(session.lastActive);
    const count = Number(session.messageCount || 0);
    const tag = sessionSourceTag(session);
    const title = clean(session.title) || t('history.untitled');
    const button = h(doc, 'button', {
      type: 'button',
      class: 'history-row',
      'data-session-id': session.id,
      'aria-current': session.id === currentId ? 'true' : undefined,
      onClick: () => openSession(session),
    },
    h(doc, 'span', { class: 'history-row-title', text: title }),
    h(doc, 'span', { class: 'history-row-time', text: clockTime(ms, locale()) }),
    h(doc, 'span', { class: 'history-row-meta' },
      tag ? h(doc, 'span', { class: 'history-source-tag', text: tag }) : null,
      count ? h(doc, 'span', { class: 'history-row-count', text: t('history.message_count', { count }) }) : null));
    button.title = title;
    return button;
  }

  function botChatCard(botChat) {
    const face = h(doc, 'span', { class: 'history-bot-face' });
    renderFace(face, botChat.profileName, botChat.agentName);
    const started = timestampMs(botChat.startedAt) || timestampMs(botChat.lastActive);
    const age = compactAge(started, { now: now(), locale: locale(), nowLabel: t('history.now') });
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
    h(doc, 'span', { class: 'history-bot-arrow' }, svgIcon(doc, 'arrowRight', 14)));
  }

  function emptyLine(key) {
    return h(doc, 'p', { class: 'history-empty', text: t(key) });
  }

  function renderSessions() {
    const sessions = historySessions(data.sessions, { excludeIds: data.botChat?.sessionId ? [data.botChat.sessionId] : [] });
    const shown = filterHistorySessions(sessions, query);
    const nodes = [];
    if (data.botChat && botChatMatches(data.botChat, query)) nodes.push(botChatCard(data.botChat));
    const groups = groupSessionsByDay(shown, {
      now: now(),
      locale: locale(),
      today: t('history.today'),
      yesterday: t('history.yesterday'),
      undated: t('history.earlier'),
    });
    for (const group of groups) {
      nodes.push(h(doc, 'div', { class: 'history-day', role: 'presentation', text: group.label }));
      for (const session of group.sessions) nodes.push(sessionRow(session, data.currentSessionId));
    }
    if (!groups.length) nodes.push(emptyLine(query ? 'history.no_match' : 'history.no_sessions'));
    return { nodes, count: sessions.length };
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
    return button;
  }

  function renderGroups() {
    const rooms = filterHistoryRooms(data.rooms, '', nameOf);
    const shown = filterHistoryRooms(rooms, query, nameOf);
    const nodes = [h(doc, 'button', {
      type: 'button',
      class: 'history-new-group',
      'data-history-new-group': '',
      onClick: () => newGroup(),
    }, h(doc, 'span', { class: 'history-new-group-plus' }, svgIcon(doc, 'plus', 14)), h(doc, 'span', { text: t('history.new_group') }))];
    for (const room of shown) nodes.push(roomRow(room));
    if (!shown.length) nodes.push(emptyLine(query ? 'history.no_match' : 'history.no_groups'));
    return { nodes, count: rooms.length };
  }

  function renderList() {
    const sessions = renderSessions();
    const groups = renderGroups();
    const active = tab === 'groups' ? groups : sessions;
    list.replaceChildren(...active.nodes);
    list.dataset.tab = tab;
    sessionsTab.count.textContent = String(sessions.count);
    groupsTab.count.textContent = String(groups.count);
  }

  function renderChrome() {
    const groupsActive = tab === 'groups';
    container.dataset.tab = tab;
    eyebrow.textContent = t(groupsActive ? 'history.eyebrow_groups' : 'history.eyebrow_sessions');
    who.textContent = clean(groupsActive ? data.connectionName : data.agentName) || 'Hermes';
    closeButton.setAttribute('aria-label', t('history.close'));
    closeButton.title = t('history.close');
    sessionsTab.label.textContent = t('history.tab_sessions');
    groupsTab.label.textContent = t('history.tab_groups');
    sessionsTab.button.setAttribute('aria-selected', String(!groupsActive));
    groupsTab.button.setAttribute('aria-selected', String(groupsActive));
    sessionsTab.button.tabIndex = groupsActive ? -1 : 0;
    groupsTab.button.tabIndex = groupsActive ? 0 : -1;
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-label', t(groupsActive ? 'history.tab_groups' : 'history.tab_sessions'));
    const placeholder = t(groupsActive ? 'history.search_groups' : 'ui.search.sessions');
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
    setQuery(value) {
      query = String(value ?? '');
      searchInput.value = query;
      renderList();
    },
    focusSearch() { searchInput.focus(); },
  };
}
