import { validateBrowserControlUrl } from './browser-control-safety.mjs';
import { CONTROLLER_SESSION_PENDING, CONTROLLER_SOCKET_REFUSED_PREFIX, CONTROLLER_UNSUPPORTED_GATEWAY } from './controller-protocol.mjs';
import { isGatewayAuthRejection, isGatewayControlKeyUnconfigured, isMissingGatewayCredential } from './connection-modes.mjs';

const SOCKET_REFUSED_DETAIL = "The Control connection closed before it opened (code 1006). One possible cause: Hermes refused the Control connection. Add this extension's origin to API_SERVER_CORS_ORIGINS in the Hermes .env and restart the gateway. Check the gateway logs before changing the setting. Settings > About & Diagnostics > Copy Diagnostics lists the origin.";
const CONTROL_SCOPES = new Set(['this-tab', 'selected-tabs', 'task-set']);

const ACTION_LABELS = Object.freeze({
  browser_back: 'Going back',
  browser_batch: 'Running steps',
  browser_click: 'Clicking',
  browser_navigate: 'Navigating',
  browser_press: 'Pressing a key',
  browser_screenshot: 'Capturing the tab',
  browser_scroll: 'Scrolling',
  browser_snapshot: 'Reading the page',
  browser_tab_activate: 'Switching tabs',
  browser_tabs: 'Checking tabs',
  browser_type: 'Typing',
});

function tabIdsFrom(selectedTabs = []) {
  if (!Array.isArray(selectedTabs)) return [];
  return [...new Set(selectedTabs
    .map((tab) => Number(tab?.id ?? tab))
    .filter((tabId) => Number.isInteger(tabId) && tabId > 0))];
}

export function controlLeaseRequest({
  scope = 'this-tab',
  activeTab = null,
  selectedTabs = [],
  taskSetId = '',
} = {}) {
  const normalizedScope = CONTROL_SCOPES.has(scope) ? scope : 'this-tab';
  const activeTabId = Number(activeTab?.id);
  const windowId = Number(activeTab?.windowId) || null;
  if (normalizedScope === 'this-tab') {
    if (!Number.isInteger(activeTabId) || activeTabId <= 0) return { ok: false, error: 'active_tab_required' };
    return { ok: true, kind: 'this-tab', tabIds: [activeTabId], windowId };
  }
  const selectedTabIds = tabIdsFrom(selectedTabs);
  if (!selectedTabIds.length) return { ok: false, error: 'explicit_selection_required' };
  if (normalizedScope === 'task-set') {
    const normalizedTaskSetId = String(taskSetId || '').trim();
    if (!normalizedTaskSetId) return { ok: false, error: 'task_set_required' };
    return { ok: true, kind: 'task-set', tabIds: selectedTabIds, windowId, taskSetId: normalizedTaskSetId };
  }
  return { ok: true, kind: 'selected-tabs', tabIds: selectedTabIds, windowId };
}

// The attached tab the Show tab button brings forward. Hermes never picks this
// for the user: the button only switches tabs on an explicit click. The target
// is the tab an approval waits on, else the tab of the action running now, else
// the tab of Hermes's most recent action, else the only attached tab. Each
// candidate must be attached. Null when control is off or not connected, when
// no tab qualifies, or when the target is already the panel window's active tab.
export function showTabTargetId({ status = {}, activeTabId = null } = {}) {
  if (status?.connected !== true || status?.controlEnabled !== true) return null;
  const attached = new Set(tabIdsFrom(status?.leasedTabIds));
  const attachedId = (value) => {
    const tabId = Number(value);
    return Number.isInteger(tabId) && attached.has(tabId) ? tabId : null;
  };
  const targetTabId = attachedId(status?.pendingApproval?.tabId)
    ?? attachedId(status?.activeAction?.tabId)
    ?? attachedId(status?.lastActionTabId)
    ?? (attached.size === 1 ? [...attached][0] : null);
  if (targetTabId === null) return null;
  return targetTabId === Number(activeTabId) ? null : targetTabId;
}

export function currentTabLeaseReplacement({ status = {}, activeTab = null, allowLocalFiles = true } = {}) {
  if (status?.connected !== true || !String(status?.controllerId || '').trim()) {
    return { ok: false, error: 'controller_unavailable' };
  }
  if (status?.activeAction || Number(status?.pendingCommands) > 0 || status?.pendingApproval) {
    return { ok: false, error: 'controller_busy' };
  }
  const eligible = validateBrowserControlUrl(activeTab?.url, { allowLocalFiles });
  if (!eligible.ok) return { ok: false, error: eligible.error };
  const request = controlLeaseRequest({ scope: 'this-tab', activeTab });
  if (!request.ok) return request;
  const leaseRequest = {
    kind: request.kind,
    tabIds: request.tabIds,
    windowId: request.windowId,
  };
  const ownerId = String(status.controllerId).trim();
  const activeTabId = Number(activeTab.id);
  return {
    ok: true,
    ownerId,
    releaseTabIds: tabIdsFrom(status.leasedTabIds).filter((tabId) => tabId !== activeTabId),
    acquire: {
      ...leaseRequest,
      ownership: 'owned',
      ownerId,
    },
  };
}

// What the status line says after Hermes refused something for the person's safety, so a result the model alone
// saw is not a silent failure. Plain sentences with no page details; each is a catalogue message and translates.
export const CONTROL_NOTES = Object.freeze({
  screenshot_frame: 'Hermes did not take the screenshot: a frame on this page is on a page it cannot read.',
  action_frame: 'Hermes did not act there: the spot is inside a frame on a page it cannot read.',
  screenshot_page: 'Hermes did not take the screenshot: the page moved to one it will not capture.',
  screenshot_permission: 'Hermes did not take the screenshot: Firefox needs extra permission. Use Allow screenshots on Firefox.',
});

function baseView(overrides = {}) {
  return {
    state: 'off',
    tone: 'neutral',
    title: 'Control is off',
    detail: 'Hermes can read approved context but cannot operate tabs.',
    canEnable: true,
    canAttach: false,
    canAuthorize: false,
    canPause: false,
    canStop: false,
    canDetach: false,
    // True only when the person must act (approve, attach, authorize, or fix a blocker).
    attention: false,
    ...overrides,
  };
}

// The status light is on only while Hermes can act on the attached tab now: ready,
// working, or waiting for an approval that would let it act. Every other state is off.
// A pause blocks new actions, so the light is off while paused even if an approval waits.
const LIGHT_ON_STATES = new Set(['ready', 'active', 'approval']);

export function browserControlLightState(view = {}, { paused = false, enabled = true } = {}) {
  if (paused === true || enabled !== true) return 'off';
  return LIGHT_ON_STATES.has(String(view?.state || '')) ? 'on' : 'off';
}

// One line for the status light's tooltip and accessible name: the title, then the detail.
export function browserControlStatusLine({ title = '', detail = '' } = {}) {
  const head = String(title || '').trim();
  const body = String(detail || '').trim();
  if (!head) return body;
  if (!body) return head;
  return /[.!?。！？…]$/.test(head) ? `${head} ${body}` : `${head}. ${body}`;
}

// This Hermes has no extension control. Reached from the advertised capability
// (REST) or from the gateway's terminal answer to registration (sockets). There
// is nothing to enable and nothing to reconnect to; the person can only turn a
// stale "on" back off.
function unsupportedView({ enabled = false } = {}) {
  return baseView({
    state: 'unsupported',
    tone: 'neutral',
    title: "Hermes Control isn't available on this Hermes",
    detail: 'It needs a Hermes with browser extension control.',
    canEnable: false,
    canDetach: enabled,
  });
}

// `support` is the capability read: 'unsupported' when the gateway answered its
// capabilities without extension control, otherwise 'supported' or 'unknown'.
export function browserControlView({ settings = {}, status = {}, activeTab = null, currentTarget = null, support = 'unknown' } = {}) {
  const enabled = settings?.browserControlEnabled === true;
  const pendingApproval = status?.pendingApproval;
  if (pendingApproval) {
    // A background-task request must be answerable even if attached Control is
    // off or reconnecting. Pause/Resume/Stop stay available when Control is on
    // or already paused, so a pending card cannot hide Resume.
    const controlReady = enabled && status?.connected === true && status?.controlEnabled === true;
    return baseView({
      state: 'approval',
      tone: 'warn',
      title: 'Approval needed',
      titleKey: 'browser_control.approval_needed',
      // The reason arrives already formatted and translated (formatBrowserControlApprovalReason).
      detail: String(pendingApproval.reason || 'This browser action requires approval.'),
      canEnable: false,
      canPause: controlReady || status?.paused === true,
      canStop: controlReady,
      canDetach: enabled,
      attention: true,
      autoOpen: true,
      // The card auto-opens once per request; a person who closes it is not interrupted again.
      autoOpenKey: String(pendingApproval.approvalId || ''),
    });
  }
  if (support === 'unsupported') return unsupportedView({ enabled });
  if (!enabled) return baseView({ detailKey: 'browser_control.off_detail' });
  if (status?.connected !== true) {
    const failure = status?.lastConnectFailure;
    if (failure?.reason === CONTROLLER_UNSUPPORTED_GATEWAY) return unsupportedView({ enabled });
    // Not a fault: the gateway knows a chat only once its first message is sent, and control connects then.
    if (failure?.reason === CONTROLLER_SESSION_PENDING) {
      return baseView({
        state: 'waiting',
        tone: 'neutral',
        title: 'Waiting for this chat',
        detail: "Hermes Control connects after this chat's first message is sent.",
        canEnable: false,
        canDetach: true,
      });
    }
    let detail = 'Hermes Control is reconnecting. No tab actions can run yet.';
    let canAuthorize = false;
    let socketClosedBeforeOpen = false;
    if (failure?.reason === 'missing_session') {
      detail = 'No Hermes session is active yet. Start or select a session, then attach this tab.';
    } else if (failure?.reason === 'connect_failed' && isGatewayControlKeyUnconfigured(failure.detail)) {
      detail = 'This Hermes gateway has no Hermes Control API key configured. Set API_SERVER_KEY on the gateway, then reconnect.';
    } else if (failure?.reason === 'connect_failed' && isMissingGatewayCredential(failure.detail)) {
      // Tab control needs its own credential. The panel is already connected for
      // chat (often over the local Desktop dashboard), so never send the reader
      // back through the first-run connect flow; the control strip owns the one
      // action that fixes this.
      canAuthorize = true;
      detail = 'Hermes Control needs one authorization from Hermes before it can operate tabs.';
    } else if (failure?.reason === 'connect_failed' && isGatewayAuthRejection(failure.detail)) {
      canAuthorize = true;
      detail = "Hermes rejected this browser's saved control token. Authorize again to restore control.";
    } else if (failure?.reason === 'connect_failed' && String(failure?.detail || '').startsWith(CONTROLLER_SOCKET_REFUSED_PREFIX)) {
      detail = SOCKET_REFUSED_DETAIL;
      socketClosedBeforeOpen = true;
    } else if (failure?.reason === 'connect_failed' && failure?.detail) {
      detail = `Could not reach the controller. ${String(failure.detail).slice(0, 140)}`;
    }
    return baseView({
      state: 'reconnecting',
      tone: 'warn',
      title: 'Reconnecting control',
      detail,
      canEnable: false,
      canDetach: true,
      canAuthorize,
      attention: canAuthorize || socketClosedBeforeOpen || failure?.reason === 'missing_session',
    });
  }
  if (status?.controlEnabled !== true) {
    return baseView({
      state: 'unavailable',
      tone: 'warn',
      title: 'Control unavailable',
      detail: 'Chromium debugger access is not available for this browser profile, so Hermes cannot operate tabs.',
      canEnable: false,
      canDetach: true,
      attention: true,
    });
  }
  if (status?.paused === true) {
    return baseView({
      state: 'paused',
      tone: 'warn',
      title: 'Control paused',
      detail: `${tabIdsFrom(status.leasedTabIds).length} attached tab${tabIdsFrom(status.leasedTabIds).length === 1 ? '' : 's'} kept. New actions are blocked.`,
      canEnable: false,
      canPause: true,
      canStop: Number(status.pendingCommands) > 0,
      canDetach: true,
    });
  }
  const activeAction = status?.activeAction;
  if (activeAction) {
    const actionLabel = ACTION_LABELS[String(activeAction.action || '')] || 'Working';
    return baseView({
      state: 'active',
      tone: 'ok',
      title: `${actionLabel} in tab ${Number(activeAction.tabId)}`,
      detail: Number(status.pendingCommands) > 1
        ? `${Number(status.pendingCommands) - 1} more action${Number(status.pendingCommands) === 2 ? '' : 's'} queued.`
        : 'Hermes is using an attached tab now.',
      canEnable: false,
      canPause: true,
      canStop: true,
      canDetach: true,
    });
  }
  const leasedTabIds = tabIdsFrom(status.leasedTabIds);
  const leaseCount = leasedTabIds.length;
  const activeTabId = Number(activeTab?.id);
  const eligible = validateBrowserControlUrl(activeTab?.url, { allowLocalFiles: true });
  if (!Number.isInteger(activeTabId) || activeTabId <= 0 || !eligible.ok) {
    return baseView({
      state: 'unavailable',
      tone: 'warn',
      title: 'Unavailable on this page',
      detail: 'Open a normal HTTP or HTTPS page before attaching Hermes Control.',
      canEnable: false,
      canDetach: true,
      attention: true,
    });
  }
  if (!leasedTabIds.includes(activeTabId)) {
    return baseView({
      state: 'unattached',
      tone: 'warn',
      title: 'This tab is not attached',
      detail: leaseCount
        ? `Control is active on ${leaseCount} other tab${leaseCount === 1 ? '' : 's'}. Attach this tab before asking Hermes to operate it.`
        : 'Hermes Control is connected, but no tab is attached. Attach this tab before asking Hermes to operate it.',
      canEnable: false,
      canAttach: true,
      canDetach: true,
      attention: true,
    });
  }
  if (currentTarget?.availability !== 'available'
    || Number(currentTarget?.tabId) !== activeTabId
    || currentTarget?.leaseOwned !== true) {
    return baseView({
      state: 'preparing',
      tone: 'warn',
      title: 'Preparing this tab',
      detail: 'This tab is attached. Hermes is waiting for the exact page document to become ready.',
      canEnable: false,
      canPause: true,
      canDetach: true,
    });
  }
  const note = Object.hasOwn(CONTROL_NOTES, status?.lastNote?.code) ? CONTROL_NOTES[status.lastNote.code] : '';
  return baseView({
    state: 'ready',
    tone: note ? 'warn' : 'ok',
    title: 'This tab is ready',
    detail: note || 'This exact tab is attached. Hermes can operate it on the first controlled turn.',
    canEnable: false,
    canPause: true,
    canStop: Number(status.pendingCommands) > 0,
    canDetach: true,
  });
}

// Dedicated text-only summary next to the decision buttons, independent of translation.
export function renderRgzPlan(button,p,verifyOnly=false){
  const actions=button?.closest?.('.browser-control-strip-actions');
  const old=actions?.parentElement?.querySelector('.rgz-plan-preview');
  const grouped=String(p?.binding||'').includes('rgz-location:') || String(p?.reason||'').startsWith('RGZ Korak 1 - samo jednom:');
  if(!grouped){if(!verifyOnly)old?.remove();return true;}
  const full=p.reason==='RGZ Korak 1 - svi filteri, jednom. Bez slanja. Prekid može ostaviti deo izbora.';
  const fields=full && typeof p.detail==='string' ? p.detail.split(' | '):[];
  const names=['Opština','KO','Naselje','Ulice','Vrsta','Podvrste','Period','Površina (m²)'];
  const complete=full && fields.length===names.length && names.every((name,i)=>fields[i].startsWith(name+': ') && fields[i].length>name.length+2);
  const m=/^RGZ Korak 1 - samo jednom: opština ([^,]+), KO ([^,]+), naselje ([^,]+), ulice: (.+)\. Bez slanja\. Prekid može ostaviti deo izbora\. Odobriti\?$/.exec(p.reason);
  if(!actions||(!complete && (!m||p.detail!==p.reason))||p.action!=='browser_select'||!String(p.binding).includes('rgz-location:')){old?.remove();return false;}
  const text=complete ? `RGZ - kartica ${p.tabId}\n${fields.join('\n')}\nBez slanja. Prekid može ostaviti deo izbora.` : `RGZ - samo jedan izbor (kartica ${p.tabId})\nOpština: ${m[1]}\nKO: ${m[2]}\nNaselje: ${m[3]}\nUlice: ${m[4]}\nBez slanja. Prekid može ostaviti deo izbora.`;
  if(verifyOnly)return !!old && old.isConnected && old.textContent===text && old.dataset.request===p.approvalId && old.getClientRects().length>0 && old.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const card=old||button.ownerDocument.createElement('div');
  card.className='rgz-plan-preview';card.dataset.request=p.approvalId;
  if(card.textContent!==text)card.textContent=text;
  if(!old)actions.before(card);
  return true;
}

// Build the visible approval line from a message key when the panel can translate,
// and prefix a batch step only from the structured step fields so it stays translatable.
export function formatBrowserControlApprovalReason(pendingApproval, { t, translateText } = {}) {
  if (!pendingApproval || typeof pendingApproval !== 'object') return '';
  const fallback = String(pendingApproval.reason || 'This browser action requires approval.');
  const hasKey = Boolean(pendingApproval.reasonKey) && typeof t === 'function';
  let body = hasKey
    ? t(pendingApproval.reasonKey, pendingApproval.reasonParams || {})
    : (typeof translateText === 'function' ? translateText(fallback) : fallback);
  const step = Number(pendingApproval.stepNumber);
  const total = Number(pendingApproval.stepTotal);
  if (Number.isInteger(step) && step > 0 && Number.isInteger(total) && total > 0) {
    const prefix = typeof t === 'function'
      ? t('browser_control.approval.step_prefix', { current: step, total })
      : `Step ${step} of ${total}:`;
    body = `${prefix} ${body}`;
  }
  if (String(pendingApproval.controllerId || '').startsWith('background-')) {
    const tab = Number(pendingApproval.tabId);
    const tabLabel = Number.isInteger(tab) && tab > 0 ? String(tab) : '';
    return typeof t === 'function'
      ? t('browser_control.approval.background_task', { tab: tabLabel, reason: body })
      : (tabLabel ? `Background task tab ${tabLabel}: ${body}` : `Background task tab: ${body}`);
  }
  return body;
}
