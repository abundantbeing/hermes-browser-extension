export const SESSION_SURFACE_SOURCES = Object.freeze({
  SIDE_PANEL: 'hermes_browser',
  FULL_TAB: 'hermes_web',
});

function clean(value = '') {
  return String(value || '').trim();
}

function normalized(value = '') {
  return clean(value).toLowerCase();
}

function sessionObject(session) {
  return session && typeof session === 'object' ? session : {};
}

export function sessionMessageCount(session = {}) {
  const value = sessionObject(session);
  const direct = [value.message_count, value.messageCount, value.messages_count]
    .map(Number)
    .find((value) => Number.isInteger(value) && value >= 0);
  if (direct !== undefined) return direct;
  if (Array.isArray(value.messages)) return value.messages.length;
  return null;
}

const SESSION_SOURCE_LABELS = Object.freeze({
  api: 'API',
  api_server: 'API',
  bot_room: 'Bot Room',
  cli: 'CLI',
  cron: 'Cron',
  dashboard: 'Dashboard',
  desktop: 'Hermes Desktop',
  gui: 'Hermes Desktop',
  hermes_browser: 'Hermes Browser Extension',
  hermes_web: 'Hermes Web',
  local: 'Hermes Desktop / TUI / CLI',
  telegram: 'Telegram',
  tui: 'TUI',
  webui: 'Hermes Web',
});

export function knownSessionSourceLabel(source = '') {
  return SESSION_SOURCE_LABELS[normalized(source)] || '';
}

export function foreignSessionSourceLabel(session = {}) {
  const value = sessionObject(session);
  return knownSessionSourceLabel(value.source) || clean(value.sourceLabel || value.source) || 'another Hermes surface';
}

// Ids the side panel's surfaces mint: its own chats and Hermes Assist drafts
// (background.js assistSessionId). Over the API server these sessions are stored
// as api_server, so the id is what marks them as the Browser's.
export function isSidePanelSessionId(sessionId = '') {
  const id = normalized(sessionId);
  return id === 'hermes-browser-extension'
    || id.startsWith('hermes-browser-extension-')
    || id.startsWith('hermes-assist-');
}

export function sessionOwnedBySurface(session = {}, expectedSource = '') {
  const value = sessionObject(session);
  const sessionId = normalized(value.id);
  const source = normalized(value.source);
  const expected = normalized(expectedSource);
  if (!sessionId || !expected) return false;
  if (source === expected || source === 'hermes_bot_mode' || source === 'bot_mode') return true;
  if (sessionId.startsWith('canonical_') || sessionId.startsWith('bot_') || sessionId.startsWith('room-')) return true;
  if (expected === SESSION_SURFACE_SOURCES.SIDE_PANEL) return isSidePanelSessionId(sessionId);
  if (expected === SESSION_SURFACE_SOURCES.FULL_TAB) {
    return sessionId.startsWith('hermes-web-');
  }
  return false;
}

export function requiresSessionOwnershipConfirmation({
  session = {},
  expectedSource = '',
  approvedSessionIds = [],
} = {}) {
  const value = sessionObject(session);
  const sessionId = clean(value.id);
  if (!sessionId || sessionOwnedBySurface(value, expectedSource)) return false;
  if (approvedSessionIds instanceof Set) return !approvedSessionIds.has(sessionId);
  return !Array.from(approvedSessionIds || []).some((id) => clean(id) === sessionId);
}

export function sessionOwnershipNotice({ session = {}, expectedSource = '' } = {}) {
  const sourceLabel = foreignSessionSourceLabel(session);
  const count = sessionMessageCount(session);
  const countDetail = count === null
    ? 'Its message count is unavailable.'
    : count === 1
      ? 'It already contains 1 message.'
      : `It already contains ${count} messages.`;
  const newChatLabel = normalized(expectedSource) === SESSION_SURFACE_SOURCES.FULL_TAB
    ? 'New Hermes Web chat'
    : 'New chat';
  return Object.freeze({
    sourceLabel,
    messageCount: count,
    title: `${sourceLabel} session selected`,
    detail: `${countDetail} Two apps writing to the same session can overwrite or reorder each other’s updates. Start a new chat, or continue here intentionally.`,
    newChatLabel,
    continueLabel: `Continue in ${sourceLabel}`,
  });
}
