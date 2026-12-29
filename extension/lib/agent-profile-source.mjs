import { loadAgentSettings, parseCliJson, parseCliValue, saveAgentSettings } from './agent-profile-editor.mjs';
import { COMPANION_PLUGIN_NAME, COMPANION_STATUS_PATH } from './companion-plugin-status.mjs';

const text = (value) => String(value ?? '').trim();
const list = (value) => (Array.isArray(value) ? value : []);

function commandWorked(result) {
  return Boolean(result) && result.blocked !== true && Number(result.code) === 0;
}

export class AgentSourceError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'AgentSourceError';
    this.reason = reason;
  }
}

export function parsePluginRows(output = '') {
  const raw = String(output || '');
  const start = raw.indexOf('[');
  const parsed = start < 0 ? null : parseCliValue(raw.slice(start, raw.lastIndexOf(']') + 1));
  return list(parsed).filter((row) => row?.name && row.source !== 'bundled').map((row) => ({
    id: text(row.name),
    name: text(row.name),
    detail: text(row.description).split('\n')[0].slice(0, 240),
    enabled: row.status === 'enabled',
  }));
}

export function parseScheduleRows(output = '') {
  const rows = [];
  let row = null;
  for (const line of String(output || '').split('\n')) {
    const head = line.match(/^\s{0,4}([A-Za-z0-9_-]{4,64}) \[([a-z_ ]+)\]\s*$/);
    if (head) {
      row = { id: head[1], name: head[1], schedule: '', nextRunAt: '', paused: head[2] === 'paused', done: head[2] === 'completed' };
      rows.push(row);
      continue;
    }
    const field = row && line.match(/^\s+(Name|Schedule|Next run):\s+(.*)$/);
    if (!field) continue;
    if (field[1] === 'Name') row.name = text(field[2]) || row.id;
    if (field[1] === 'Schedule') row.schedule = text(field[2]);
    if (field[1] === 'Next run') row.nextRunAt = text(field[2]);
  }
  return rows;
}

export function scheduleRowsFromJobs(payload) {
  return list(payload?.jobs).filter((job) => job?.job_id || job?.id).map((job) => ({
    id: text(job.job_id || job.id),
    name: text(job.name) || text(job.job_id || job.id),
    schedule: text(job.schedule_display || job.schedule?.display || (typeof job.schedule === 'string' ? job.schedule : '')),
    nextRunAt: text(job.next_run_at),
    paused: job.state === 'paused' || (job.enabled === false && job.state !== 'completed'),
    done: job.state === 'completed',
  }));
}

export function parseStatusPlatforms(output = '') {
  const match = String(output || '').match(/^\s*Platforms:\s+(.+)$/m);
  if (!match) return null;
  const value = text(match[1]);
  return !value || /^none\b/i.test(value) ? [] : value.split(',').map(text).filter(Boolean);
}

export function readyProviders(payload) {
  return list(payload?.providers).filter((entry) => entry?.authenticated === true).map((entry) => text(entry.name || entry.slug)).filter(Boolean);
}

const APP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export function createSocketAgentSource(request) {
  const command = (name, ...argv) => request('cli.exec', { argv: ['--profile', name, ...argv] });
  const run = async (name, ...argv) => {
    try {
      return commandWorked(await command(name, ...argv));
    } catch {
      return false;
    }
  };
  const read = async (name, ...argv) => {
    const result = await command(name, ...argv);
    if (!commandWorked(result)) throw new AgentSourceError('refused');
    return String(result.output || '');
  };
  return Object.freeze({
    kind: 'socket',
    readOnly: false,
    can: Object.freeze({ plugins: true, apps: true, schedules: true, addSchedule: true, messaging: true, providers: true, logins: true }),
    readSettings: (name, sections) => loadAgentSettings(request, name, { sections }),
    saveSettings: (name, changes) => saveAgentSettings(request, name, changes),
    plugins: async (name) => parsePluginRows(await read(name, 'plugins', 'list', '--no-bundled', '--json')),
    setPlugin: (name, id, on) => run(name, 'plugins', on ? 'enable' : 'disable', id),
    async apps(name) {
      const [listed, tools] = await Promise.all([
        request('connectors.list', { owner: { type: 'account' } }),
        read(name, 'config', 'get', 'tools.connectors', '--json').then(parseCliJson, () => null),
      ]);
      const off = new Set(list(tools?.disabled_connectors).map(text));
      return list(listed?.connectors).filter((row) => row?.connected && APP_ID.test(text(row.connector))).map((row) => ({
        id: text(row.connector), name: text(row.connector), detail: '', enabled: tools?.enabled !== false && !off.has(text(row.connector)),
      }));
    },
    setApp: (name, id, on) => (APP_ID.test(id) ? run(name, 'connectors', on ? 'enable' : 'disable', id) : Promise.resolve(false)),
    schedules: async (name) => parseScheduleRows(await read(name, 'cron', 'list', '--all')),
    schedule: (name, id, action) => (['pause', 'resume', 'run', 'remove'].includes(action) ? run(name, 'cron', action, id) : Promise.resolve(false)),
    addSchedule: (name, { title, when, prompt }) => run(name, 'cron', 'add', `--name=${text(title)}`, '--', text(when), text(prompt)),
    async messaging(name) {
      const platforms = parseStatusPlatforms(await read(name, 'status'));
      if (!platforms) throw new AgentSourceError('unreadable');
      return platforms;
    },
    modelOptions: (name) => request('model.options', { profile: name }).catch(() => request('model.options', {})),
    async logins(name) {
      const payload = await request('vault.list', { profile: name });
      return list(payload?.items).filter((item) => item?.kind === 'login').map((item) => text(item.label || item.origin)).filter(Boolean);
    },
  });
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function openCompanionAgentSource(fetchPath, profileName) {
  const response = await fetchPath(`/api/plugins/${COMPANION_PLUGIN_NAME}/profiles/${encodeURIComponent(text(profileName))}/settings`, { method: 'GET' });
  const snapshot = await readJson(response);
  if (!response.ok || snapshot?.object !== 'hermes.browser_companion.agent_settings') {
    if (snapshot?.error?.code === 'agent_not_served') throw new AgentSourceError('not-served');
    if (response.status !== 404) throw new AgentSourceError('unavailable');
    const status = await fetchPath(COMPANION_STATUS_PATH, { method: 'GET' }).catch(() => null);
    throw new AgentSourceError(status?.ok ? 'plugin-old' : 'no-plugin');
  }
  const own = snapshot.own === true;
  return Object.freeze({
    kind: 'companion',
    readOnly: true,
    snapshot,
    can: Object.freeze({ plugins: false, apps: false, schedules: own, addSchedule: own, messaging: own, providers: own, logins: false }),
    async readSettings(name, sections) {
      const config = {};
      for (const section of sections) if (Object.hasOwn(snapshot.config || {}, section)) config[section] = snapshot.config[section];
      return { config, complete: true };
    },
    async schedules() {
      const response = await fetchPath('/api/jobs?include_disabled=true', { method: 'GET' });
      if (!response.ok) throw new AgentSourceError('unavailable');
      return scheduleRowsFromJobs(await readJson(response));
    },
    async schedule(name, id, action) {
      const path = `/api/jobs/${encodeURIComponent(id)}`;
      const response = action === 'remove'
        ? await fetchPath(path, { method: 'DELETE' })
        : await fetchPath(`${path}/${action}`, { method: 'POST' });
      return response.ok;
    },
    async addSchedule(name, { title, when, prompt }) {
      const response = await fetchPath('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: text(title), schedule: text(when), prompt: text(prompt) }),
      });
      return response.ok;
    },
    async messaging() {
      const response = await fetchPath('/health/detailed', { method: 'GET' });
      const payload = response.ok ? await readJson(response) : null;
      if (!payload?.platforms) throw new AgentSourceError('unavailable');
      return Object.keys(payload.platforms).filter((name) => !['api_server', 'webapp', 'webhook'].includes(name));
    },
    async modelOptions() {
      const response = await fetchPath('/api/model/options', { method: 'GET' });
      if (!response.ok) throw new AgentSourceError('unavailable');
      return readJson(response);
    },
  });
}
