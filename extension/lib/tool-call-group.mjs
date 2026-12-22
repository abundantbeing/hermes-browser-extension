import { sanitizeToolPreview } from './common.mjs';
import { isReasoningPseudoTool } from './turn-activity.mjs';
import { pixelGlyph } from './message-glyphs.mjs';
import { activeActivityPack, activityIconsOn, createActivityIcon, setActivityIcon } from './activity-icon.mjs';
import { activityKindLabelKey, toolCallActivityKind } from './activity-packs.mjs';

function glyphSpan(document, name, className) {
  const span = document.createElement('span');
  span.className = className;
  span.setAttribute('aria-hidden', 'true');
  span.append(pixelGlyph(document, name, { size: 12, className: 'tool-call-glyph-icon' }));
  return span;
}

export function toolCallState(call = {}, running = false) {
  if (['failed', 'error'].includes(call.status)) return 'failed';
  if (['completed', 'done'].includes(call.status)) return 'done';
  return running ? 'running' : 'done';
}

export function toolCallDurationMs(call = {}, { running = false, now = Date.now() } = {}) {
  const started = Number(call.startedAt);
  if (!Number.isFinite(started) || started <= 0) return null;
  const ended = Number(call.endedAt);
  if (Number.isFinite(ended) && ended >= started) return ended - started;
  if (running && toolCallState(call, running) === 'running' && now >= started) return now - started;
  return null;
}

export { CLASSIC_THINKING_FACES, classicThinkingFace } from './thinking-faces.mjs';

export function syncToolCallActivity(slot, { kind = 'calling', running = false, label = '' } = {}) {
  if (!slot) return null;
  const document = slot.ownerDocument;
  const pack = activeActivityPack(document);
  if (!activityIconsOn(document)) {
    slot.replaceChildren();
    slot.hidden = true;
    return null;
  }
  let icon = slot.querySelector('.activity-icon');
  if (icon) {
    setActivityIcon(icon, { kind, pack, still: !running, label });
    return icon;
  }
  icon = createActivityIcon(document, { kind, pack, size: 14, still: !running, label });
  if (!icon) return null;
  slot.replaceChildren(icon);
  slot.hidden = false;
  return icon;
}

export function mergeToolCallActivity(calls = [], activity = {}) {
  const id = activity.activityId || activity.tool_call_id || '';
  const name = activity.rawName || activity.tool_name || activity.name || 'Hermes tool';
  // Hermes sends a model step's reasoning as a "_thinking" progress row; it is
  // shown as reasoning, never counted as a tool.
  if (isReasoningPseudoTool(name)) return calls;
  const next = [...calls];
  let index = id ? next.findIndex(call => (call.activityId || call.tool_call_id) === id) : -1;
  const done = ['completed', 'failed', 'done', 'error'].includes(activity.status) || activity.type === 'tool.complete';
  if (index < 0 && done) {
    index = next.findLastIndex(call => (call.rawName || call.tool_name || call.name) === name && !['completed', 'failed', 'done', 'error'].includes(call.status));
  }
  const at = Number(activity.ts);
  const entry = { ...activity, rawName: name, status: done ? (activity.status || 'completed') : 'progress' };
  const before = index >= 0 ? next[index] : null;
  const startedAt = Number(before?.startedAt) || (!done && Number.isFinite(at) ? at : null);
  if (startedAt) entry.startedAt = startedAt;
  if (done && startedAt && Number.isFinite(at) && at >= startedAt) entry.endedAt = at;
  if (before) next[index] = { ...before, ...entry, preview: entry.preview || before.preview };
  else next.push(entry);
  return next;
}

export function groupToolHistoryMessages(messages = []) {
  const output = [];
  let group = null;
  for (const message of messages) {
    if (message.role === 'user') group = null;
    if (!message.toolActivity) { output.push(message); continue; }
    if (!group) { group = { role: 'tool-group', calls: [] }; output.push(group); }
    group.calls.push(message.toolActivity);
  }
  return output;
}

export function createToolCallGroup({ document, calls = [], running = false, open = false, translate = value => value, formatCountLabel = null, formatDuration = null, now = Date.now } = {}) {
  const root = document.createElement('details');
  root.className = 'tool-call-group';
  root.open = open;
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'tool-call-group-title';
  const state = document.createElement('span');
  state.className = 'tool-call-group-state';
  const activity = document.createElement('span');
  activity.className = 'tool-call-activity';
  activity.hidden = true;
  summary.append(glyphSpan(document, 'chevron-right', 'tool-call-chevron'), glyphSpan(document, 'terminal', 'tool-call-glyph'), activity, title, state);
  const list = document.createElement('ol');
  list.className = 'tool-call-list';
  root.append(summary, list);
  updateToolCallGroup(root, { calls, running, translate, formatCountLabel, formatDuration, now });
  return root;
}

export function refreshToolCallActivities(document, translateKey = null) {
  for (const item of document.querySelectorAll('.tool-call-list > li[data-activity]')) {
    const kind = item.dataset.activity;
    syncToolCallActivity(item.querySelector('.tool-call-activity'), { kind, running: item.dataset.status === 'running', label: typeof translateKey === 'function' ? translateKey(activityKindLabelKey(kind), {}) : '' });
  }
  for (const root of document.querySelectorAll('.tool-call-group[data-activity]')) {
    const kind = root.dataset.activity;
    if (!kind) continue;
    const icon = syncToolCallActivity(root.querySelector(':scope > summary > .tool-call-activity'), { kind, running: true, label: typeof translateKey === 'function' ? translateKey(activityKindLabelKey(kind), {}) : '' });
    const glyph = root.querySelector(':scope > summary > .tool-call-glyph');
    if (glyph) glyph.hidden = Boolean(icon);
  }
}

function syncGroupActivity(root, calls, running, formatCountLabel) {
  const slot = root.querySelector(':scope > summary > .tool-call-activity');
  const glyph = root.querySelector(':scope > summary > .tool-call-glyph');
  if (!slot) return;
  const live = running ? [...calls].reverse().find((call) => toolCallState(call, running) === 'running') : null;
  const kind = live ? toolCallActivityKind(live, 'running') : '';
  const icon = kind ? syncToolCallActivity(slot, { kind, running: true, label: typeof formatCountLabel === 'function' ? formatCountLabel(activityKindLabelKey(kind), {}) : '' }) : null;
  slot.hidden = !icon;
  if (glyph) glyph.hidden = Boolean(icon);
  root.dataset.activity = kind;
}

export function refreshToolCallDurations(root, calls = [], { running = false, now = Date.now, formatDuration = null } = {}) {
  if (typeof formatDuration !== 'function') return;
  const items = root?.querySelectorAll?.(':scope > .tool-call-list > li') || [];
  calls.forEach((call, index) => {
    const node = items[index]?.querySelector('.tool-call-duration');
    if (!node) return;
    const ms = toolCallDurationMs(call, { running, now: now() });
    const label = ms === null ? '' : formatDuration(ms);
    if (node.textContent !== label) node.textContent = label;
    node.toggleAttribute('hidden', !label);
  });
}

// The turn's length beside the tool count ("Used 3 tools · 14s"): live while
// it runs, final once it ends. '' removes it. Kept apart from
// updateToolCallGroup so a tick never touches the list.
export function setToolCallGroupTime(root, label = '') {
  const summary = root?.querySelector?.(':scope > summary');
  if (!summary) return;
  let time = summary.querySelector('.tool-call-group-time');
  if (!label) {
    time?.remove();
    return;
  }
  if (!time) {
    time = root.ownerDocument.createElement('span');
    time.className = 'tool-call-group-time';
    summary.querySelector('.tool-call-group-title')?.after(time);
  }
  if (time.textContent !== label) time.textContent = label;
}

// Update existing disclosure nodes. Never replace them on a tool event or
// snapshot: open state, pointer interaction and native scroll belong to the user.
export function updateToolCallGroup(root, { calls = [], running = false, translate = value => value, formatCountLabel = null, formatDuration = null, now = Date.now } = {}) {
  const document = root.ownerDocument;
  root.dataset.running = String(running);
  root.querySelector('.tool-call-group-title').textContent = formatCountLabel
    ? formatCountLabel(running ? 'live_tools.using_count' : 'live_tools.used_count', { count: calls.length })
    : `${translate(running ? 'Using' : 'Used')} ${calls.length} ${translate(calls.length === 1 ? 'tool' : 'tools')}`;
  const names = [...new Set(calls.map(call => call.rawName || call.tool_name || call.name || 'Hermes tool'))];
  root.querySelector('.tool-call-group-state').textContent = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
  const list = root.querySelector('.tool-call-list');
  const previousScroll = list.scrollTop;
  const entries = [...list.children];
  calls.forEach((call, index) => {
    let item = entries[index];
    if (!item) {
      item = document.createElement('li');
      const detail = document.createElement('details');
      detail.className = 'tool-call-entry';
      const header = document.createElement('summary');
      const name = document.createElement('span');
      name.className = 'tool-call-name';
      const target = document.createElement('span');
      target.className = 'tool-call-preview';
      const duration = document.createElement('span');
      duration.className = 'tool-call-duration';
      duration.setAttribute('hidden', '');
      const status = document.createElement('span');
      status.className = 'tool-call-status';
      const activity = document.createElement('span');
      activity.className = 'tool-call-activity';
      activity.hidden = true;
      header.append(glyphSpan(document, 'chevron-right', 'tool-call-chevron'), activity, name, target, duration, status);
      detail.append(header);
      item.append(detail);
      list.append(item);
    }
    const name = call.rawName || call.tool_name || call.name || 'Hermes tool';
    const callState = toolCallState(call, running);
    const label = translate(callState === 'failed' ? 'Failed' : callState === 'running' ? 'Running' : 'Completed');
    const nameNode = item.querySelector('.tool-call-name');
    const statusNode = item.querySelector('.tool-call-status');
    if (nameNode.textContent !== name) nameNode.textContent = name;
    if (statusNode.textContent !== label) statusNode.textContent = label;
    if (statusNode.dataset.status !== callState) statusNode.dataset.status = callState;
    item.dataset.status = callState;
    const kind = toolCallActivityKind(call, callState);
    item.dataset.activity = kind;
    syncToolCallActivity(item.querySelector('.tool-call-activity'), { kind, running: callState === 'running', label: typeof formatCountLabel === 'function' ? formatCountLabel(activityKindLabelKey(kind), {}) : '' });
    const short = sanitizeToolPreview(call.preview || '', 80);
    const targetNode = item.querySelector('.tool-call-preview');
    if (targetNode && targetNode.textContent !== short) targetNode.textContent = short;
    const preview = sanitizeToolPreview(call.preview || call.details || '', 4000);
    if (preview) {
      let pre = item.querySelector('pre');
      if (!pre) { pre = document.createElement('pre'); item.querySelector('details').append(pre); }
      if (pre.textContent !== preview) pre.textContent = preview;
    }
  });
  entries.slice(calls.length).forEach(item => item.remove());
  syncGroupActivity(root, calls, running, formatCountLabel);
  refreshToolCallDurations(root, calls, { running, now, formatDuration });
  list.scrollTop = previousScroll;
}
