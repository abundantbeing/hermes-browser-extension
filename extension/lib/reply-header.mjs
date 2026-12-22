import { friendlyModelName } from './model-friendly-name.mjs';

const CLOCK_MS = 1000;

export function resolveReplyModel(record = {}, { sessionModel = '', selectedModel = '' } = {}) {
  const candidates = [record?.model, record?.runtime?.model, sessionModel, selectedModel];
  for (const value of candidates) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

export function resolveRoomReplyModel(record = {}, { boundModel = '', profileModel = '' } = {}) {
  const candidates = [record?.model, record?.runtime?.model, boundModel, profileModel];
  for (const value of candidates) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

export function roomReplyDuration(record = {}) {
  const ms = Number(record?.durationMs);
  return Number.isFinite(ms) && ms > 0 ? { ms, live: false } : { ms: null };
}

export function replyModelLabel(modelId = '') {
  const id = String(modelId || '').trim();
  return id ? friendlyModelName(id) : '';
}

export function formatLiveElapsed(ms) {
  const total = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

export function formatRunDuration(ms) {
  const value = Math.max(0, Number(ms) || 0);
  if (value < 1000) return `${Math.max(100, Math.round(value / 100) * 100)}ms`;
  const seconds = value / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`;
}

function metaNode(header, className) {
  let node = header.querySelector(`:scope > .${className}`);
  if (!node) {
    node = header.ownerDocument.createElement('span');
    node.className = className;
    node.hidden = true;
    header.append(node);
  }
  return node;
}

export function setReplyHeadModel(header, modelId = '') {
  if (!header?.ownerDocument) return null;
  const node = metaNode(header, 'reply-head-model');
  const id = String(modelId || '').trim();
  const label = replyModelLabel(id);
  if (node.textContent !== label) node.textContent = label;
  if (id) node.title = id; else node.removeAttribute('title');
  node.dataset.model = id;
  node.hidden = !label;
  header.querySelector(':scope > .reply-head-time')?.before(node);
  return node;
}

export function setReplyHeadTime(header, { ms = null, live = false, translate = (key) => key } = {}) {
  if (!header?.ownerDocument) return null;
  const node = metaNode(header, 'reply-head-time');
  const value = Number(ms);
  if (ms === null || ms === undefined || !Number.isFinite(value) || value < 0) {
    node.hidden = true;
    node.textContent = '';
    delete node.dataset.state;
    return node;
  }
  const text = live ? formatLiveElapsed(value) : translate('reply.ran', { time: formatRunDuration(value) });
  if (node.textContent !== text) node.textContent = text;
  node.dataset.state = live ? 'live' : 'done';
  node.title = translate(live ? 'reply.time_so_far' : 'reply.time_taken');
  node.setAttribute('role', live ? 'timer' : 'note');
  node.hidden = false;
  return node;
}

export function startReplyHeadClock(header, {
  startedAt = Date.now(), now = () => Date.now(), translate = (key) => key,
  setInterval: startInterval = globalThis.setInterval, clearInterval: stopInterval = globalThis.clearInterval,
} = {}) {
  let target = header;
  let timer = 0;
  const elapsed = () => Math.max(0, now() - startedAt);
  const stop = () => {
    if (timer) stopInterval?.(timer);
    timer = 0;
  };
  const tick = () => {
    if (!target?.isConnected) {
      stop();
      return;
    }
    setReplyHeadTime(target, { ms: elapsed(), live: true, translate });
  };
  setReplyHeadTime(target, { ms: elapsed(), live: true, translate });
  if (typeof startInterval === 'function') {
    timer = startInterval(tick, CLOCK_MS);
    timer?.unref?.();
  }
  return {
    rebind(next) {
      target = next || target;
      if (!timer && typeof startInterval === 'function') {
        timer = startInterval(tick, CLOCK_MS);
        timer?.unref?.();
      }
      tick();
    },
    finish(ms = elapsed()) {
      stop();
      setReplyHeadTime(target, { ms, live: false, translate });
    },
    stop,
    get running() { return Boolean(timer); },
  };
}

export function renderReplyHead(header, {
  document = header?.ownerDocument, identity, classicText = 'Hermes', renderAvatar = null,
  model, time, translate = (key) => key,
} = {}) {
  if (!header || !document || !identity) return null;
  const key = `${identity.profileName}|${identity.name}|${identity.avatarProfile || ''}|${identity.avatarName || ''}|${identity.mark ? 'mark' : 'face'}|${classicText}`;
  if (header.dataset.agentKey !== key || !header.querySelector('.reply-agent-avatar')) {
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
    const meta = [...header.querySelectorAll(':scope > .reply-head-model, :scope > .reply-head-time')];
    header.replaceChildren(text, avatar, name, ...meta);
  }
  if (model !== undefined) setReplyHeadModel(header, model);
  if (time !== undefined) setReplyHeadTime(header, { ...time, translate });
  return header;
}
