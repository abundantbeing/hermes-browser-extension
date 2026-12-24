import { hydrateHermesBrowserSettingsFromStorage, SAVED_CONNECTION_SECRETS_STORAGE_KEY } from './saved-connections.mjs';
import { BACKGROUND_BROWSER_SESSION, CONTROLLER_METHODS } from './controller-protocol.mjs';
import { createLoadWaiter } from './browser-control-browser-adapters.mjs';
import { sha256Hex } from './browser-control-artifacts.mjs';
import { validateBrowserControlUrl } from './browser-control-safety.mjs';
import { safeNetworkUrl } from './browser-control-executor.mjs';
import { redactSensitiveText } from './browser-context-protocol.mjs';

export const BACKGROUND_BROWSER_CONSENT = 'hermesBackgroundBrowserConsent';
export const BACKGROUND_BROWSER_GRANT_OWNER = 'hermesBackgroundBrowserGrantOwner';
export const BACKGROUND_SESSION_ENDED_METHOD = 'browser.controller.session_ended';
export const BACKGROUND_BROWSER_REVOKED_OWNER = 'hermesBackgroundBrowserRevokedOwner';
export const BACKGROUND_BROWSER_ALARM = 'hermes-background-browser-reconnect';
// Opt-in. Off keeps Background task tabs in the background and refuses tab switches.
export const ACTIVE_TASK_TABS = 'hermesActiveTaskTabs';
const COMMAND_BUDGET_MS = 33_000;
const TITLE_GRACE_MS = 1_000;

function backgroundBrowserGateway(settings = {}) {
  try {
    const url = new URL(settings.gatewayUrl);
    if (settings.connectionTransport !== 'local-api' || !backgroundBrowserApiKey(settings)
      || !['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return '';
    return JSON.stringify([url.href, String(settings.activeProfile || '')]);
  } catch {
    return '';
  }
}

function backgroundBrowserApiKey(settings) {
  return String(settings?.apiKey || '').trim();
}

export async function backgroundBrowserConsentIdentity(settings) {
  const gateway = backgroundBrowserGateway(settings);
  if (!gateway) return '';
  const fingerprint = await sha256Hex(backgroundBrowserApiKey(settings));
  return JSON.stringify([gateway, fingerprint]);
}

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

function tabView(tab) {
  const urls = [tab.url, tab.pendingUrl].filter(Boolean);
  const restricted = !urls.length || urls.some((url) => !validateBrowserControlUrl(url).ok);
  return {
    id: tab.id,
    windowId: tab.windowId,
    ...(restricted ? { title: 'Restricted page' } : {
      title: redactSensitiveText(String(tab.title || '').slice(0, 500)),
      url: safeNetworkUrl(tab.url || tab.pendingUrl),
    }),
    active: tab.active === true,
    loading: tab.status === 'loading',
  };
}

const PAGE_ACTIONS = new Set([
  'browser_back', 'browser_click', 'browser_fill', 'browser_navigate', 'browser_press',
  'browser_scroll', 'browser_scroll_to', 'browser_select', 'browser_snapshot', 'browser_type',
]);
const TAB_GONE_RE = /no tab with id/i;

function tabGone(error) {
  return TAB_GONE_RE.test(String(error?.message || error));
}

function tabsReachableFrom(tabs, roots) {
  const reached = new Set(roots);
  let growing = true;
  while (growing) {
    growing = false;
    for (const tab of tabs) {
      if (!reached.has(tab.id) && reached.has(tab.openerTabId)) {
        reached.add(tab.id);
        growing = true;
      }
    }
  }
  return reached;
}

export const BACKGROUND_BROWSER_ACTIONS = [
  ...PAGE_ACTIONS, 'browser_tabs', 'browser_tab_close', 'browser_tab_create', 'browser_tab_group',
];

export function createBackgroundTaskBrowser({ browserApi, connector, runtime, product, approvalSurface = null }) {
  const { tabs, windows, tabGroups, storage, alarms } = browserApi;
  const { waitForLoad } = createLoadWaiter({ browserApi });
  const sessions = new Map();
  const pending = new Map();
  const controllerId = `background-${crypto.randomUUID()}`;
  let connection;
  let route;
  /** Consent identity background task tab leases were opened under. */
  let sessionRoute;
  let revision = 0;
  let sync = Promise.resolve();
  const sessionQueues = new Map();
  // One lock per window so two task sessions cannot hide each other's tab mid-action.
  const windowLocks = new Map();
  // Read at connect time. Off is the original background-tab behavior.
  let activeTaskTabs = false;
  let grant = null;
  let grantOwner = null;
  let grantOwnerSaved = false;
  let revokedOwner = null;
  const pendingSessions = new Map();
  const pendingCloses = new Map();

  async function claimGrant(sessionId) {
    if (!grant) return false;
    if (grantOwner && grantOwner !== sessionId) return false;
    if (grantOwner === sessionId && grantOwnerSaved) return true;
    const claimedGrant = grant;
    grantOwner = sessionId;
    try {
      await storage.local.set?.({ [BACKGROUND_BROWSER_GRANT_OWNER]: { grant: claimedGrant, session: sessionId } });
    } catch {
      return false;
    }
    if (grant !== claimedGrant || grantOwner !== sessionId) {
      const stored = (await storage.local.get?.(BACKGROUND_BROWSER_GRANT_OWNER)?.catch?.(() => ({})))?.[BACKGROUND_BROWSER_GRANT_OWNER];
      if (stored?.grant === claimedGrant && stored?.session === sessionId && grantOwner !== sessionId) {
        await storage.local.remove?.(BACKGROUND_BROWSER_GRANT_OWNER)?.catch?.(() => {});
      }
      return false;
    }
    grantOwnerSaved = true;
    return true;
  }

  async function releaseSession(sessionId) {
    for (const [id, session] of pendingSessions) {
      if (session === sessionId) pending.get(id)?.abort();
    }
    const state = sessions.get(sessionId);
    if (!state) return;
    sessions.delete(sessionId);
    for (const id of state.tabs.keys()) {
      state.tabs.get(id)?.abort?.();
      for (const request of runtime.approvals?.pending?.() || []) {
        if (request.controllerId === controllerId && request.tabId === id) {
          runtime.approvals.cancelRequest(request.approvalId, 'approval_cancelled');
        }
      }
      await runtime.releaseTab?.(id);
    }
  }

  function releaseLease(id) {
    for (const [session, state] of sessions) {
      state.tabs.get(id)?.abort?.();
      for (const request of runtime.approvals?.pending?.() || []) {
        if (request.controllerId === controllerId && request.tabId === id) {
          runtime.approvals.cancelRequest(request.approvalId, 'approval_cancelled');
        }
      }
      if (state.tabs.delete(id) && !state.tabs.size) sessions.delete(session);
    }
  }

  function forgetTab(id) {
    for (const state of sessions.values()) {
      if (state.lastTab === id) state.lastTab = null;
    }
    releaseLease(id);
  }

  function heldLease(tabId, leaseId) {
    const lease = [...sessions.values()].map((state) => state.tabs.get(tabId)).find((item) => item?.leaseId === leaseId);
    if (lease) return lease;
    const closing = pendingCloses.get(tabId);
    return closing?.leaseId === leaseId ? closing : null;
  }

  async function sessionEnded(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return;
    const held = Boolean(grant) && grantOwner === sessionId;
    const ended = held ? { grant, session: sessionId } : null;
    if (held) {
      revokedOwner = ended;
      grantOwner = null;
      grant = null;
      grantOwnerSaved = false;
    }
    if (ended) await revokeEndedOwner(ended);
    await releaseSession(sessionId);
  }

  async function revokeEndedOwner(ended) {
    const saved = await storage.local.get?.(BACKGROUND_BROWSER_GRANT_OWNER)?.catch?.(() => null);
    const stored = saved?.[BACKGROUND_BROWSER_GRANT_OWNER];
    if (saved && (stored?.grant !== ended.grant || stored?.session !== ended.session)) {
      if (revokedOwner === ended) revokedOwner = null;
      await storage.session?.remove?.(BACKGROUND_BROWSER_REVOKED_OWNER)?.catch?.(() => {});
      return true;
    }
    try {
      await storage.local.remove?.([BACKGROUND_BROWSER_CONSENT, BACKGROUND_BROWSER_GRANT_OWNER]);
    } catch {
      await storage.session?.set?.({ [BACKGROUND_BROWSER_REVOKED_OWNER]: ended })?.catch?.(() => {});
      return false;
    }
    if (revokedOwner === ended) revokedOwner = null;
    await storage.session?.remove?.(BACKGROUND_BROWSER_REVOKED_OWNER)?.catch?.(() => {});
    return true;
  }

  async function savedRevokedOwner() {
    if (revokedOwner) return revokedOwner;
    const saved = await storage.session?.get?.(BACKGROUND_BROWSER_REVOKED_OWNER)?.catch?.(() => ({}));
    return saved?.[BACKGROUND_BROWSER_REVOKED_OWNER] || null;
  }

  function taskCapabilities() {
    return activeTaskTabs
      ? [...BACKGROUND_BROWSER_ACTIONS, 'browser_tab_activate', 'browser_screenshot', 'browser_hover']
      : BACKGROUND_BROWSER_ACTIONS;
  }

  function needsVisibleTab(action, args = {}) {
    if (action === 'browser_screenshot' || action === 'browser_hover') return true;
    if (action !== 'browser_click') return false;
    if (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))) return true;
    return /^@xy:/i.test(String(args.ref || ''));
  }

  function withWindowLock(windowId, task) {
    const key = Number(windowId) || 0;
    const previous = windowLocks.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const settled = run.then(() => {}, () => {});
    windowLocks.set(key, settled);
    settled.finally(() => {
      if (windowLocks.get(key) === settled) windowLocks.delete(key);
    });
    return run;
  }

  function waitFor(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason || new Error('cancelled'));
        return;
      }
      const timer = setTimeout(finish, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason || new Error('cancelled'));
      };
      function finish() {
        signal?.removeEventListener?.('abort', onAbort);
        resolve();
      }
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  }


  // A task-tab switch asks under its own command id (`<command>:switch`) so it is a
  // separate approval from the action it brings the tab forward for. Both belong to
  // the one background command that is running.
  function sourceCommandId(commandId) {
    return String(commandId || '').endsWith(':switch')
      ? String(commandId).slice(0, -':switch'.length)
      : String(commandId || '');
  }

  // The approval card and the approval window show the request; this notifies both.
  function announceApproval(approval, settled) {
    // An open panel refreshes its card; with no panel open, the approval window asks instead.
    void browserApi.runtime?.sendMessage({ type: 'HERMES_BACKGROUND_APPROVAL_CHANGED' })?.catch(() => {});
    approvalSurface?.show(approval, settled);
  }

  // View changes go through the executor so the approval is bound to this tab, and
  // ask on the same card (or approval window) as every other background-task request.
  async function isInFront(tab) {
    if (tab?.active !== true) return false;
    const window = await windows.get(tab.windowId).catch(() => null);
    return Boolean(window && window.type === 'normal' && window.focused === true && window.state !== 'minimized');
  }

  async function approvedFocus(tabId, lease, params, controller, scope) {
    lease.abort = () => controller.abort();
    if (controller.signal.aborted) return failure('cancelled', 'The background command was cancelled.');
    if (await isInFront(await getTab(tabId))) return { ok: true, alreadyInFront: true };
    const approved = await runtime.execute({
      action: 'browser_tab_activate',
      arguments: { tab_id: tabId },
      command_id: `${params.command_id || 'focus'}:switch`,
      tab_id: tabId,
      frame_id: 0,
      document_generation: lease.document,
    }, {
      scope: { ...scope, tabId },
      signal: controller.signal,
      backgroundTask: true,
      onApprovalRequest: announceApproval,
      leasedTabIds: [tabId],
      ownedTabIds: [tabId],
      currentWindowId: scope.windowId,
      currentDocumentGeneration: () => lease.document,
      controlHalted: () => controller.signal.aborted,
    }, { browserControlEnabled: true });
    if (!approved?.ok) return approved;
    if (controller.signal.aborted) return failure('cancelled', 'The background command was cancelled.');
    await focusTaskTab(tabId);
    return approved;
  }

  async function focusTaskTab(tabId) {
    const activated = await tabs.update(tabId, { active: true });
    const windowId = Number(activated?.windowId);
    if (windowId && typeof windows.update === 'function') {
      try {
        await windows.update(windowId, { focused: true });
      } catch {
        // The tab is in front in its own window either way.
      }
    }
    return activated;
  }

  async function getTab(id) {
    try {
      return await tabs.get(id);
    } catch {
      return null;
    }
  }

  async function removeTab(id) {
    try {
      await tabs.remove(id);
    } catch (error) {
      if (!tabGone(error)) throw error;
    }
  }

  async function closeUnownedTab(tab, params, signal) {
    const id = tab.id;
    const lease = { document: 1, leaseId: crypto.randomUUID(), url: tab.url };
    pendingCloses.set(id, lease);
    try {
      const closed = await runtime.execute({
        action: 'browser_tab_close',
        arguments: { tab_id: id },
        command_id: params.command_id,
        tab_id: id,
        frame_id: 0,
        document_generation: lease.document,
      }, {
        scope: {
          controllerId, leaseOwnerId: controllerId, leaseId: lease.leaseId, leaseGeneration: 1,
          tabId: id, frameId: 0, documentGeneration: lease.document,
        },
        signal,
        backgroundTask: true,
        onApprovalRequest: announceApproval,
        leasedTabIds: [],
        ownedTabIds: [],
        currentWindowId: tab.windowId,
        controlHalted: () => signal.aborted,
      }, { browserControlEnabled: true });
      if (!closed?.ok) {
        if (closed?.error?.code !== 'command_error') return closed;
        if (!tabGone(closed.error)) return failure('tab_close_failed', 'The tab could not be closed.');
      }
      forgetTab(id);
      await runtime.releaseTab?.(id)?.catch?.(() => {});
      return { ok: true, result: { status: 'tab-closed', tab_id: id } };
    } finally {
      pendingCloses.delete(id);
    }
  }

  async function groupTab(state, tab, signal) {
    const members = state.groupId === null ? [] : await tabs.query({ groupId: state.groupId });
    signal.throwIfAborted();
    // A person may move their own tab into the group. Leave that group alone.
    if (members.length && members.every((member) => (
      state.tabs.has(member.id) && member.windowId === tab.windowId
    ))) {
      return tabs.group({ tabIds: [tab.id], groupId: state.groupId });
    }
    const groupId = await tabs.group({ tabIds: [tab.id] });
    signal.throwIfAborted();
    await tabGroups.update(groupId, { title: 'Hermes', color: 'blue' });
    return groupId;
  }

  async function createTab(state, rawUrl, signal, raise = null) {
    const destination = validateBrowserControlUrl(rawUrl);
    if (!destination.ok) return failure('restricted_url', 'The destination is restricted.');
    const owner = state.lastTab ? await getTab(state.lastTab) : null;
    const window = owner
      ? await windows.get(owner.windowId)
      : await windows.getLastFocused({ windowTypes: ['normal'] });
    if (window.incognito || window.type !== 'normal') {
      return failure('no_normal_window', 'Open a regular Chrome window for Hermes background tasks.');
    }
    signal.throwIfAborted();
    const tab = await tabs.create({ windowId: window.id, url: 'about:blank', active: false });
    const previousLastTab = state.lastTab;
    const stop = new AbortController();
    try {
      signal.throwIfAborted();
      state.groupId = await groupTab(state, tab, signal);
      signal.throwIfAborted();
      const updated = await tabs.update(tab.id, { url: destination.url });
      const lease = { document: 1, leaseId: crypto.randomUUID(), url: updated.url || 'about:blank', first: { status: false, url: false } };
      state.tabs.set(tab.id, lease);
      state.lastTab = tab.id;
      const loading = waitForLoad(tab.id, {
        signal, startUrl: 'about:blank', sawLoading: updated.status === 'loading', timeoutMs: 10_000,
      });
      loading.catch(() => stop.abort());
      const raising = raise
        ? Promise.race([
          loading.then(() => 'loaded', () => 'failed'),
          waitFor(TITLE_GRACE_MS, signal).then(() => 'grace'),
        ]).then((winner) => {
          if (winner === 'failed') throw signal.reason || new Error('load failed');
          signal.throwIfAborted();
          stop.signal.throwIfAborted();
          return getTab(tab.id).then((current) => {
            if (!current) throw signal.reason || new Error('tab closed');
            return raise(tab.id, lease, window.id, stop.signal);
          });
        }).then((value) => ({ value }), (error) => ({ error }))
        : null;
      const { timedOut } = await loading;
      const loaded = await tabs.get(tab.id);
      signal.throwIfAborted();
      lease.url = loaded.url;
      delete lease.first;
      const settled = raising ? await raising : null;
      if (settled?.error) throw settled.error;
      return {
        ok: true,
        raised: settled?.value,
        result: { tab: { ...tabView(loaded), loading: timedOut || loaded.status === 'loading' }, groupId: state.groupId },
      };
    } catch (error) {
      stop.abort();
      state.tabs.get(tab.id)?.abort?.();
      for (const request of runtime.approvals?.pending?.() || []) {
        if (request.controllerId === controllerId && request.tabId === tab.id) {
          runtime.approvals.cancelRequest(request.approvalId, 'approval_cancelled');
        }
      }
      state.tabs.delete(tab.id);
      state.lastTab = previousLastTab;
      await tabs.remove(tab.id).catch(() => {});
      throw error;
    }
  }

  async function execute(params, controller) {
    const { signal } = controller;
    const { action, arguments: args = {}, background_session: sessionId } = params;
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) {
      return failure('no_session', 'The background command has no Hermes session.');
    }
    if (!(await claimGrant(sessionId))) {
      if (grant && grantOwner === sessionId) {
        return failure('grant_not_saved', 'Chrome could not save which chat owns Background task tabs. Try again.');
      }
      return failure(
        'grant_other_chat',
        'Background task tabs are granted to another Hermes chat. Only the chat that first used them after '
        + 'they were turned on can open or drive task tabs. Ask the person to finish that chat or to turn '
        + 'Background task tabs off and on again for this one. Do not retry.',
      );
    }
    const state = sessions.get(sessionId) || { tabs: new Map(), groupId: null, lastTab: null };
    signal.throwIfAborted();
    if (action === 'browser_tabs') {
      const owned = await Promise.all([...state.tabs.keys()].map(getTab));
      const open = (await tabs.query({})).filter((tab) => !tab.incognito);
      const reached = tabsReachableFrom(open, state.tabs.keys());
      const leased = new Set([...sessions.values()].flatMap((other) => [...other.tabs.keys()]));
      const otherTabs = open.filter((tab) => reached.has(tab.id) && !state.tabs.has(tab.id) && !leased.has(tab.id));
      return { ok: true, result: { tabs: owned.filter(Boolean).map(tabView), other_tabs: otherTabs.map(tabView) } };
    }
    if (action === 'browser_tab_group') {
      const ids = args.tab_ids;
      if (!Array.isArray(ids) || !ids.length || ids.some((id) => !state.tabs.has(Number(id)))) {
        return failure('lease_not_owned', 'Every tab must have been opened by this Hermes session.');
      }
      const members = await Promise.all(ids.map((id) => getTab(Number(id))));
      if (state.groupId !== null && members.every((tab) => tab?.groupId === state.groupId)) {
        return { ok: true, result: { status: 'tabs-grouped', groupId: state.groupId } };
      }
      return failure('group_changed', 'Chrome tabs opened by Hermes are grouped automatically.');
    }
    if (action === 'browser_tab_create' || (action === 'browser_navigate' && !state.tabs.size && args.tab_id == null)) {
      const raise = activeTaskTabs
        ? (createdId, lease, windowId, stopSignal) => {
          sessions.set(sessionId, state);
          const branch = new AbortController();
          const end = () => branch.abort();
          for (const source of [controller.signal, stopSignal]) {
            if (source.aborted) end();
            else source.addEventListener('abort', end, { once: true });
          }
          return withWindowLock(windowId, () => approvedFocus(createdId, lease, params, branch, {
            controllerId, leaseOwnerId: controllerId, leaseId: lease.leaseId, leaseGeneration: 1,
            tabId: createdId, frameId: 0, documentGeneration: lease.document, windowId,
          }));
        }
        : null;
      let created;
      try {
        created = await createTab(state, args.url, signal, raise);
      } catch (error) {
        if (!state.tabs.size && sessions.get(sessionId) === state) sessions.delete(sessionId);
        throw error;
      }
      const { raised, ...result } = created;
      if (result.ok) {
        sessions.set(sessionId, state);
        if (raise) {
          const createdId = result.result.tab.id;
          const lease = state.tabs.get(createdId);
          if (lease) delete lease.abort;
          if (!raised?.ok) {
            return {
              ok: true,
              result: {
                ...result.result,
                focus_error: raised?.error || { code: 'approval_required', message: 'The tab was created, but bringing it forward was not approved.' },
              },
            };
          }
          const shown = await getTab(createdId);
          if (shown) result.result.tab = { ...tabView(shown), loading: result.result.tab.loading };
        }
      }
      return result;
    }
    if (action === 'browser_tab_close') {
      const id = Number(args.tab_id);
      if (!Number.isInteger(id) || id <= 0) {
        return failure('invalid_arguments', 'tab_id is required.');
      }
      const tab = await getTab(id);
      if (!tab) return failure('tab_not_found', 'No tab with that id.');
      if (tab.incognito) return failure('tab_incognito', 'Incognito tabs cannot be closed.');
      if (state.tabs.has(id)) {
        try {
          forgetTab(id);
          await runtime.releaseTab?.(id);
          await removeTab(id);
        } catch {
          return failure('tab_close_failed', 'The tab could not be closed.');
        }
        return { ok: true, result: { status: 'tab-closed', tab_id: id } };
      }
      return closeUnownedTab(tab, params, signal);
    }
    if (action === 'browser_tab_activate') {
      if (!activeTaskTabs) {
        return failure('background_action_unavailable', 'This action is unavailable in background task tabs.');
      }
      const activateId = Number(args.tab_id);
      const lease = state.tabs.get(activateId);
      if (!lease) return failure('lease_not_owned', 'Use tab_create to open a tab owned by this Hermes session.');
      const target = await getTab(activateId);
      if (!target) return failure('lease_not_owned', 'The task tab is no longer available.');
      return withWindowLock(target.windowId, async () => {
        const raised = await approvedFocus(activateId, lease, params, controller, {
          controllerId, leaseOwnerId: controllerId, leaseId: lease.leaseId, leaseGeneration: 1,
          tabId: activateId, frameId: 0, documentGeneration: lease.document, windowId: target.windowId,
        });
        if (!raised?.ok) return raised;
        if (!state.tabs.has(activateId)) return failure('lease_not_owned', 'The task tab is no longer available.');
        const activated = await getTab(activateId);
        if (!activated) return failure('lease_not_owned', 'The task tab is no longer available.');
        state.lastTab = activateId;
        return { ok: true, result: { status: 'tab-activated', tab: tabView(activated) } };
      });
    }
    if (!PAGE_ACTIONS.has(action) && !(activeTaskTabs && (action === 'browser_screenshot' || action === 'browser_hover'))) {
      return failure('background_action_unavailable', 'This action is unavailable in background task tabs.');
    }

    const id = Number(args.tab_id ?? (state.tabs.has(state.lastTab) ? state.lastTab : state.tabs.keys().next().value));
    const lease = state.tabs.get(id);
    if (!lease) return failure('lease_not_owned', 'Use tab_create to open a tab owned by this Hermes session.');
    const tab = await getTab(id);
    if (!tab || tab.incognito || !state.tabs.has(id)) return failure('lease_not_owned', 'The task tab is no longer available.');
    if (lease.url !== tab.url) {
      lease.url = tab.url;
      lease.document += 1;
    }
    signal.throwIfAborted();
    const scope = {
      controllerId, leaseOwnerId: controllerId, leaseId: lease.leaseId, leaseGeneration: 1,
      tabId: id, frameId: 0, documentGeneration: lease.document, windowId: tab.windowId,
    };
    // Installed before any wait so cancelling the debugger banner aborts the command.
    lease.abort = () => controller.abort();
    const runPageAction = async () => {
      if (activeTaskTabs && needsVisibleTab(action, args)) {
        const raised = await approvedFocus(id, lease, params, controller, scope);
        if (!raised?.ok) return raised;
        if (!raised.alreadyInFront) await waitFor(300, signal);
        if (signal.aborted || !state.tabs.has(id)) {
          return failure('lease_not_owned', 'The task tab is no longer available.');
        }
      }
      if (!state.tabs.has(id)) return failure('lease_not_owned', 'The task tab is no longer available.');
      const result = await runtime.execute({
        ...params, tab_id: id, frame_id: 0, document_generation: lease.document,
      }, {
        scope, signal, backgroundTask: true, leasedTabIds: [id], ownedTabIds: [id],
        onApprovalRequest: announceApproval,
        currentWindowId: tab.windowId,
        currentDocumentGeneration: () => lease.document,
        controlHalted: () => signal.aborted || !state.tabs.has(id),
      }, { browserControlEnabled: true });
      if (result.ok) state.lastTab = id;
      return result;
    };
    try {
      // The window lock is only for work that must keep a tab visible. Background-only
      // page actions in the same window must not wait behind each other.
      if (activeTaskTabs && needsVisibleTab(action, args)) {
        return await withWindowLock(tab.windowId, runPageAction);
      }
      return await runPageAction();
    } finally {
      delete lease.abort;
    }
  }

  function onFrame(frame, socket, connectionRevision) {
    const params = frame?.params || {};
    if (connectionRevision !== revision) return;
    if (frame?.method === BACKGROUND_SESSION_ENDED_METHOD) return sessionEnded(params.background_session);
    const id = params.command_id;
    if (!id) return;
    if (frame.method === CONTROLLER_METHODS.cancel) {
      pending.get(id)?.abort();
      return;
    }
    if (frame.method !== CONTROLLER_METHODS.command || pending.has(id)) return;
    const controller = new AbortController();
    pending.set(id, controller);
    pendingSessions.set(id, params.background_session);
    const timer = setTimeout(() => controller.abort(), COMMAND_BUDGET_MS);
    const sessionId = params.background_session;
    const queue = (sessionQueues.get(sessionId) || Promise.resolve()).then(async () => {
      let outcome;
      try {
        controller.signal.throwIfAborted();
        outcome = await execute(params, controller);
      } catch {
        outcome = controller.signal.aborted
          ? failure('cancelled', 'The background command was cancelled.')
          : failure('background_browser_error', 'Chrome could not complete the background command.');
      } finally {
        clearTimeout(timer);
        pending.delete(id);
        pendingSessions.delete(id);
      }
      await socket()?.send({ method: CONTROLLER_METHODS.result, params: { command_id: id, ...outcome } });
    }).catch(() => {}).finally(() => {
      if (sessionQueues.get(sessionId) === queue) sessionQueues.delete(sessionId);
    });
    sessionQueues.set(sessionId, queue);
  }

  function close() {
    revision += 1;
    for (const controller of pending.values()) controller.abort();
    connection?.close();
    connection = null;
  }

  async function reconcile() {
    const readRevision = revision;
    const saved = await storage.local.get([
      'hermesBrowserSettings', SAVED_CONNECTION_SECRETS_STORAGE_KEY, BACKGROUND_BROWSER_CONSENT,
      ACTIVE_TASK_TABS, BACKGROUND_BROWSER_GRANT_OWNER,
    ]);
    const settings = await hydrateHermesBrowserSettingsFromStorage(saved);
    const consentIdentity = await backgroundBrowserConsentIdentity(settings);
    if (readRevision !== revision) return;
    activeTaskTabs = saved[ACTIVE_TASK_TABS] === true;
    const savedOwner = saved[BACKGROUND_BROWSER_GRANT_OWNER];
    const consented = Boolean(consentIdentity && saved[BACKGROUND_BROWSER_CONSENT] === consentIdentity);
    const revoked = consented ? await savedRevokedOwner() : null;
    if (readRevision !== revision) return;
    const stillRevoked = Boolean(revoked && savedOwner?.grant === revoked.grant && savedOwner?.session === revoked.session);
    if (stillRevoked) await revokeEndedOwner(revoked);
    if (readRevision !== revision) return;
    const enabled = consented && !stillRevoked;
    const nextRoute = enabled ? consentIdentity : null;
    const nextOwner = enabled && savedOwner?.grant === consentIdentity && typeof savedOwner.session === 'string'
      ? savedOwner.session : null;
    if (nextRoute !== grant || nextOwner) {
      grantOwner = nextOwner;
      grantOwnerSaved = Boolean(nextOwner);
    }
    grant = nextRoute;
    if (nextRoute !== route) {
      const releaseSessions = sessionRoute !== undefined && nextRoute !== sessionRoute;
      if (releaseSessions) {
        close();
        const resetRevision = revision;
        for (const state of sessions.values()) {
          for (const id of state.tabs.keys()) await runtime.releaseTab(id);
        }
        sessions.clear();
        if (resetRevision !== revision) return;
      }
      route = nextRoute;
      if (releaseSessions || sessionRoute === undefined) sessionRoute = nextRoute;
    }
    if (!enabled) {
      if (savedOwner && !stillRevoked) await storage.local.remove?.(BACKGROUND_BROWSER_GRANT_OWNER)?.catch?.(() => {});
      await alarms.clear(BACKGROUND_BROWSER_ALARM);
      return;
    }
    const alarmRevision = revision;
    await alarms.create(BACKGROUND_BROWSER_ALARM, { periodInMinutes: 0.5 });
    if (alarmRevision !== revision) return;
    if (connection) {
      try {
        await connection.heartbeat();
        return;
      } catch {
        if (alarmRevision !== revision) return;
        close();
      }
    }
    const connectionRevision = revision;
    let candidate;
    candidate = await connector.connect({
      settings,
      identity: { controllerId, browserProfileId: controllerId, hermesSessionId: BACKGROUND_BROWSER_SESSION,
        product, capabilities: taskCapabilities() },
      onFrame: (frame) => onFrame(frame, () => candidate, connectionRevision),
      onClose: () => { if (connection === candidate) close(); },
    });
    if (connectionRevision !== revision) {
      candidate.close();
      return;
    }
    connection = candidate;
  }

  return {
    /** The pending request one approval window shows; never another controller's. */
    backgroundApproval(approvalId) {
      const id = String(approvalId || '');
      return runtime.approvals.pending()
        .find((entry) => entry.approvalId === id && entry.controllerId === controllerId) || null;
    },
    async decideBackgroundApproval(message, approved) {
      if (message.controllerId !== controllerId) return null;
      const request = runtime.approvals.pending().find((entry) => entry.approvalId === message.approvalId);
      if (!request) {
        // A later navigation may already have ended the card. A refusal still succeeds;
        // an approval of a page that moved on is stale, not a missing click.
        if (!approved) return { ok: true };
        const moved = [...sessions.values()]
          .map((state) => state.tabs.get(message.tabId))
          .find((item) => item?.leaseId === message.leaseId);
        if (moved && moved.document !== message.documentGeneration) {
          return { ok: false, error: 'stale_document' };
        }
        return { ok: false, error: 'approval_missing' };
      }
      if (!request
        || request.controllerId !== controllerId || request.commandId !== message.commandId
        || request.approvalNonce !== message.approvalNonce || request.action !== message.action
        || request.leaseId !== message.leaseId || request.leaseGeneration !== message.leaseGeneration
        || request.tabId !== message.tabId || request.frameId !== message.frameId
        || request.documentGeneration !== message.documentGeneration) return { ok: false, error: 'approval_missing' };
      // A refusal never acts on the page, so it ends this exact request even after the tab
      // navigated, the command ended, or the lease went away. Otherwise the request would wait
      // until timeout and hold the window lock for other tasks in that window.
      if (!approved) {
        runtime.approvals.cancelRequest(request.approvalId, 'approval_denied');
        return { ok: true };
      }
      if (request.state !== 'paused' || request.state !== message.state) return { ok: false, error: 'approval_missing' };
      const command = pending.get(sourceCommandId(message.commandId));
      if (!command || command.signal.aborted) {
        // No command is waiting on it any more; clear the card instead of leaving it until timeout.
        runtime.approvals.cancelRequest(request.approvalId, 'approval_cancelled');
        return { ok: false, error: 'approval_missing' };
      }
      const lease = heldLease(request.tabId, request.leaseId);
      const tab = await getTab(request.tabId);
      // Chrome can commit the opening address before the lease sees the event. Accept that
      // one missed first navigation. A page that has already moved on is not that commit.
      if (lease?.first && !lease.first.url && tab && tab.url !== lease.url && lease.document === request.documentGeneration) {
        lease.first.url = true;
        lease.url = tab.url;
      }
      if (!lease || !tab || tab.incognito || command.signal.aborted || lease.document !== request.documentGeneration
        || tab.url !== lease.url) {
        // The page it was asked for is gone, so this request can never be granted. End it now;
        // the agent gets the refusal and can ask again on the current page.
        runtime.approvals.cancelRequest(request.approvalId, 'stale_document');
        return { ok: false, error: 'stale_document' };
      }
      return runtime.approvals.grant(request);
    },
    /** Ends every running or queued task command and its waiting requests, for Stop and Pause. */
    stopCommands() {
      let cancelled = 0;
      for (const controller of pending.values()) {
        if (controller.signal.aborted) continue;
        controller.abort();
        cancelled += 1;
      }
      for (const request of runtime.approvals?.pending?.() || []) {
        if (request.controllerId === controllerId) runtime.approvals.cancelRequest(request.approvalId, 'approval_cancelled');
      }
      return { cancelled };
    },
    settingsChanged(changes) {
      const consentChange = changes[BACKGROUND_BROWSER_CONSENT];
      const ownerChange = changes[BACKGROUND_BROWSER_GRANT_OWNER];
      if ((consentChange && consentChange.newValue == null) || (ownerChange && ownerChange.newValue == null)) {
        grantOwner = null;
        grantOwnerSaved = false;
      }
      if (consentChange && consentChange.newValue == null) {
        grant = null;
        revokedOwner = null;
        void storage.session?.remove?.(BACKGROUND_BROWSER_REVOKED_OWNER)?.catch?.(() => {});
      }
      const change = changes.hermesBrowserSettings;
      if (changes[ACTIVE_TASK_TABS] || changes[BACKGROUND_BROWSER_CONSENT] || changes[SAVED_CONNECTION_SECRETS_STORAGE_KEY] || (change && (
        backgroundBrowserGateway(change.oldValue) !== backgroundBrowserGateway(change.newValue)
        || backgroundBrowserApiKey(change.oldValue) !== backgroundBrowserApiKey(change.newValue)
      ))) {
        // Invalidate before the reconcile queue can wait on an older handshake.
        close();
        route = undefined;
      }
      return this.sync();
    },
    sync() {
      sync = sync.catch(() => {}).then(reconcile);
      return sync;
    },
    tabUpdated(id, change) {
      if (change.status !== 'loading' && change.url === undefined) return;
      for (const state of sessions.values()) {
        const lease = state.tabs.get(id);
        if (lease) {
          const first = lease.first;
          const startsLoading = change.status === 'loading';
          const urlChange = change.url !== undefined;
          // Only the first address and the first loading start of a new tab are the page
          // the switch card named. Any later navigation is a different page.
          if (first && urlChange && !first.url) {
            first.url = true;
            if (startsLoading) first.status = true;
          } else if (first && startsLoading && !first.status && !urlChange) {
            first.status = true;
          } else {
            lease.document += 1;
            for (const request of runtime.approvals?.pending?.() || []) {
              if (request.controllerId === controllerId && request.tabId === id) {
                runtime.approvals.cancelRequest(request.approvalId, 'stale_document');
              }
            }
          }
          if (urlChange) lease.url = change.url;
        }
      }
    },
    releaseTab(id) {
      releaseLease(id);
    },
  };
}
