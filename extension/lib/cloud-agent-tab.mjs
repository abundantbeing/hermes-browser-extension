export class CloudAgentTabError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'CloudAgentTabError';
    this.code = String(code || 'cloud_agent_tab_error');
    this.detail = detail && typeof detail === 'object' ? detail : {};
  }
}

export function normalizeCloudAgentOrigin(raw = '') {
  let parsed;
  try {
    parsed = new URL(String(raw || '').trim());
  } catch {
    throw new CloudAgentTabError('invalid_url', 'The active tab does not have a valid Hermes Cloud URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new CloudAgentTabError('https_required', 'Hermes Cloud agent tabs must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new CloudAgentTabError('url_credentials_forbidden', 'The Hermes Cloud URL must not contain a username or password.');
  }
  return parsed.origin;
}

export function validateCloudAgentTab(tab = {}) {
  const tabId = Number(tab?.id);
  if (!Number.isInteger(tabId) || tabId <= 0) {
    throw new CloudAgentTabError('missing_tab', 'Open your signed-in Hermes Cloud agent in the active tab.');
  }
  if (tab.discarded) {
    throw new CloudAgentTabError('discarded_tab', 'Reload the Hermes Cloud agent tab before connecting.');
  }
  if (tab.pendingUrl || tab.status !== 'complete') {
    throw new CloudAgentTabError('tab_not_ready', 'Wait for the Hermes Cloud agent tab to finish loading, then connect again.');
  }
  return Object.freeze({
    tabId,
    origin: normalizeCloudAgentOrigin(tab.url),
    title: String(tab.title || 'Hermes Cloud agent').trim() || 'Hermes Cloud agent',
    windowId: Number.isInteger(Number(tab.windowId)) ? Number(tab.windowId) : null,
  });
}

export const HERMES_CLOUD_PORTAL_URL = 'https://portal.nousresearch.com/';

function cloudTabsQueryPattern(origin = '') {
  if (!origin) return 'https://*.agents.nousresearch.com/*';
  try {
    const parsed = new URL(origin);
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return 'https://*.agents.nousresearch.com/*';
  }
}

async function queryCloudTabs(tabsApi, origin = '') {
  if (!tabsApi?.query) return [];
  try {
    const tabs = await tabsApi.query({ url: cloudTabsQueryPattern(origin) });
    return Array.isArray(tabs) ? tabs : [];
  } catch {
    try {
      const tabs = await tabsApi.query({});
      return Array.isArray(tabs) ? tabs : [];
    } catch {
      return [];
    }
  }
}

export async function findCloudAgentTab({ tabsApi, origin = '' } = {}) {
  if (!tabsApi?.query) return null;
  let wanted = '';
  if (origin) {
    try {
      wanted = normalizeCloudAgentOrigin(origin);
    } catch {
      return null;
    }
  }
  const tabs = await queryCloudTabs(tabsApi, wanted);
  const ready = [];
  for (const tab of tabs) {
    try {
      const candidate = { active: Boolean(tab.active), ...validateCloudAgentTab(tab) };
      if (wanted && candidate.origin !== wanted) continue;
      ready.push(candidate);
    } catch {
      continue;
    }
  }
  if (wanted) return ready.find((tab) => tab.active) || ready[0] || null;
  const active = ready.find((tab) => tab.active);
  const origins = new Set(ready.map((tab) => tab.origin));
  return active || (origins.size === 1 ? ready[0] : null);
}

export async function findOpenCloudAgentTab({ tabsApi, origin = '' } = {}) {
  if (!tabsApi?.query) return null;
  let wanted = '';
  if (origin) {
    try {
      wanted = normalizeCloudAgentOrigin(origin);
    } catch {
      return null;
    }
  }
  const tabs = await queryCloudTabs(tabsApi, wanted);
  const found = [];
  for (const tab of tabs) {
    const tabId = Number(tab?.id);
    if (!Number.isInteger(tabId) || tabId <= 0) continue;
    let tabOrigin = '';
    try {
      tabOrigin = normalizeCloudAgentOrigin(tab.url);
    } catch {
      continue;
    }
    if (wanted && tabOrigin !== wanted) continue;
    const ready = !tab.discarded && tab.status === 'complete' && !tab.pendingUrl;
    found.push({
      tabId,
      id: tabId,
      origin: tabOrigin,
      active: Boolean(tab.active),
      ready,
      status: String(tab.status || ''),
      windowId: Number.isInteger(Number(tab.windowId)) ? Number(tab.windowId) : null,
    });
  }
  if (wanted) return found.find((tab) => tab.ready && tab.active) || found.find((tab) => tab.ready) || found.find((tab) => tab.active) || found[0] || null;
  const active = found.find((tab) => tab.active);
  if (active) return active;
  const ready = found.filter((tab) => tab.ready);
  const origins = new Set(found.map((tab) => tab.origin));
  if (origins.size === 1) return ready[0] || found[0] || null;
  return null;
}

export async function findPendingCloudAgentTab({ tabsApi, origin = '' } = {}) {
  const open = await findOpenCloudAgentTab({ tabsApi, origin });
  if (!open || open.ready) return null;
  return open;
}

export function cloudAgentOriginForConnection(settings = {}) {
  if (String(settings?.connectionMode || '').trim().toLowerCase() !== 'cloud') return '';
  try {
    return normalizeCloudAgentOrigin(settings.trustedDashboardOrigin || settings.gatewayUrl || '');
  } catch {
    return '';
  }
}

export async function resolveCloudAgentTabForConnect({ tabsApi, settings = {} } = {}) {
  const savedOrigin = cloudAgentOriginForConnection(settings);
  const rememberedTabId = Number(settings.trustedDashboardTabId);
  const rememberedOrigin = String(settings.trustedDashboardOrigin || '').trim();
  const expectedRemembered = savedOrigin || rememberedOrigin;
  if (Number.isFinite(rememberedTabId) && rememberedTabId > 0 && expectedRemembered) {
    try {
      const remembered = await assertCloudAgentTabStillMatches({
        tabsApi,
        tabId: rememberedTabId,
        expectedOrigin: expectedRemembered,
      });
      if (!savedOrigin || remembered.origin === savedOrigin) return { tab: remembered, pending: null, savedOrigin };
    } catch {
      await Promise.resolve();
    }
  }
  if (savedOrigin) {
    const exact = await findCloudAgentTab({ tabsApi, origin: savedOrigin });
    if (exact) return { tab: exact, pending: null, savedOrigin };
    const pending = await findPendingCloudAgentTab({ tabsApi, origin: savedOrigin });
    return { tab: null, pending, savedOrigin };
  }
  const any = await findCloudAgentTab({ tabsApi });
  if (any) return { tab: any, pending: null, savedOrigin: '' };
  try {
    const active = await resolveActiveCloudAgentTab({ tabsApi });
    return { tab: active, pending: null, savedOrigin: '' };
  } catch {
    const pending = await findPendingCloudAgentTab({ tabsApi });
    return { tab: null, pending, savedOrigin: '' };
  }
}

export async function resolveActiveCloudAgentTab({ tabsApi } = {}) {
  if (!tabsApi?.query) throw new CloudAgentTabError('tabs_api_unavailable', 'The browser tabs API is unavailable.');
  const tabs = await tabsApi.query({ active: true, currentWindow: true });
  return validateCloudAgentTab(Array.isArray(tabs) ? tabs[0] : null);
}

export async function assertCloudAgentTabStillMatches({ tabsApi, tabId, expectedOrigin } = {}) {
  if (!tabsApi?.get) throw new CloudAgentTabError('tabs_api_unavailable', 'The browser tabs API is unavailable.');
  let tab;
  try {
    tab = await tabsApi.get(Number(tabId));
  } catch {
    throw new CloudAgentTabError('tab_closed', 'The Hermes Cloud agent tab was closed while connecting.');
  }
  const current = validateCloudAgentTab(tab);
  if (current.origin !== normalizeCloudAgentOrigin(expectedOrigin)) {
    throw new CloudAgentTabError('tab_origin_changed', 'The active agent tab changed origin while connecting. Nothing was attached.', {
      expectedOrigin,
      actualOrigin: current.origin,
    });
  }
  return current;
}
