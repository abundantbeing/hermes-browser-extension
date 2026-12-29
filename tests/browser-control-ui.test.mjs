import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';

async function uiModule() {
  try {
    return await import('../extension/lib/browser-control-ui.mjs');
  } catch (error) {
    assert.fail(`Phase 6 browser-control UI contract is required: ${error?.message || error}`);
  }
}

test('Phase 6 control scope never expands an implicit all-tabs selection', async () => {
  const { controlLeaseRequest } = await uiModule();
  const active = { id: 10, windowId: 2 };
  assert.deepEqual(controlLeaseRequest({ scope: 'this-tab', activeTab: active }), {
    ok: true,
    kind: 'this-tab',
    tabIds: [10],
    windowId: 2,
  });
  assert.equal(controlLeaseRequest({ scope: 'selected-tabs', activeTab: active, selectedTabs: null }).error, 'explicit_selection_required');
  assert.equal(controlLeaseRequest({ scope: 'selected-tabs', activeTab: active, selectedTabs: [] }).error, 'explicit_selection_required');
  assert.deepEqual(controlLeaseRequest({
    scope: 'selected-tabs',
    activeTab: active,
    selectedTabs: [{ id: 12 }, { id: 10 }, { id: 12 }],
  }), {
    ok: true,
    kind: 'selected-tabs',
    tabIds: [12, 10],
    windowId: 2,
  });
  const task = controlLeaseRequest({
    scope: 'task-set',
    activeTab: active,
    selectedTabs: [{ id: 12 }, { id: 13 }],
    taskSetId: 'task-ui-1',
  });
  assert.deepEqual(task, {
    ok: true,
    kind: 'task-set',
    tabIds: [12, 13],
    windowId: 2,
    taskSetId: 'task-ui-1',
  });
});

test('Show tab targets the attached tab Hermes is using, by approval, then action, then last action, then the only attached tab', async () => {
  const { showTabTargetId } = await uiModule();
  const attached = { connected: true, controlEnabled: true, leasedTabIds: [10, 12] };
  assert.equal(showTabTargetId({
    status: { ...attached, pendingApproval: { tabId: 12 }, activeAction: { tabId: 10 }, lastActionTabId: 10 },
    activeTabId: 10,
  }), 12, 'an approval waiting on another tab wins');
  assert.equal(showTabTargetId({ status: { ...attached, activeAction: { tabId: 12 }, lastActionTabId: 10 }, activeTabId: 10 }), 12);
  assert.equal(showTabTargetId({ status: { ...attached, lastActionTabId: 12 }, activeTabId: 10 }), 12);
  assert.equal(showTabTargetId({ status: { ...attached, leasedTabIds: [12] }, activeTabId: 10 }), 12, 'the only attached tab');
  assert.equal(showTabTargetId({ status: { ...attached, lastActionTabId: 10 }, activeTabId: 12 }), 10);
});

test('Show tab stays hidden when its target is already the panel window active tab', async () => {
  const { showTabTargetId } = await uiModule();
  const attached = { connected: true, controlEnabled: true, leasedTabIds: [10, 12] };
  assert.equal(showTabTargetId({ status: { ...attached, lastActionTabId: 12 }, activeTabId: 12 }), null);
  assert.equal(showTabTargetId({ status: { ...attached, activeAction: { tabId: 12 } }, activeTabId: 12 }), null);
  // An approval on the tab the user is looking at is shown there, not on another tab.
  assert.equal(showTabTargetId({
    status: { ...attached, pendingApproval: { tabId: 10 }, activeAction: { tabId: 12 } },
    activeTabId: 10,
  }), null);
});

test('Show tab only targets attached tabs and only while Hermes Control is connected and on', async () => {
  const { showTabTargetId } = await uiModule();
  const attached = { connected: true, controlEnabled: true, leasedTabIds: [10, 12] };
  assert.equal(showTabTargetId({ status: { ...attached, pendingApproval: { tabId: 99 }, lastActionTabId: 77 }, activeTabId: 10 }), null);
  assert.equal(showTabTargetId({ status: { ...attached, lastActionTabId: 77 }, activeTabId: 10 }), null);
  assert.equal(showTabTargetId({ status: { ...attached, leasedTabIds: [] }, activeTabId: 10 }), null);
  assert.equal(showTabTargetId({ status: { ...attached, controlEnabled: false, lastActionTabId: 12 }, activeTabId: 10 }), null);
  assert.equal(showTabTargetId({ status: { ...attached, connected: false, lastActionTabId: 12 }, activeTabId: 10 }), null);
  assert.equal(showTabTargetId({ status: null, activeTabId: 10 }), null);
  assert.equal(showTabTargetId({ status: undefined, activeTabId: null }), null);
});

test('Phase 6 visible state is derived from worker authority and exposes no arguments or page content', async () => {
  const { browserControlView } = await uiModule();
  const offView = browserControlView({ settings: { browserControlEnabled: false }, status: {} });
  assert.equal(offView.state, 'off');
  assert.equal(offView.title, 'Control is off');
  assert.equal(offView.detail, 'Hermes can read approved context but cannot operate tabs.');
  assert.equal(offView.detailKey, 'browser_control.off_detail');
  assert.equal(offView.canEnable, true);
  assert.equal(offView.canAttach, false);
  assert.equal(offView.canAuthorize, false);
  assert.equal(offView.canPause, false);
  assert.equal(offView.canStop, false);
  assert.equal(offView.canDetach, false);
  assert.equal(offView.attention, false);
  const active = browserControlView({
    settings: { browserControlEnabled: true },
    status: {
      controlEnabled: true,
      connected: true,
      paused: false,
      leasedTabIds: [10],
      pendingCommands: 1,
      activeAction: { action: 'browser_click', tabId: 10, arguments: { text: 'private' } },
    },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(active.state, 'active');
  assert.equal(active.title, 'Clicking in tab 10');
  assert.equal(active.canPause, true);
  assert.equal(active.canStop, true);
  assert.doesNotMatch(JSON.stringify(active), /private|arguments/);

  const approval = browserControlView({
    settings: { browserControlEnabled: true },
    status: {
      controlEnabled: true,
      connected: true,
      pendingApproval: {
        approvalId: 'a1', commandId: 'c1', action: 'browser_press', tabId: 10,
        documentGeneration: 2, reason: 'Press Enter to submit the current form or message?',
      },
    },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(approval.state, 'approval');
  assert.equal(approval.title, 'Approval needed');
  assert.equal(approval.detail, 'Press Enter to submit the current form or message?');

  const taskApproval = browserControlView({
    settings: { browserControlEnabled: false },
    support: 'unsupported',
    status: {
      pendingApproval: {
        approvalId: 'a2', commandId: 'c2', action: 'browser_tab_activate', tabId: 21,
        documentGeneration: 1, reason: 'Switch to this task tab?',
      },
    },
  });
  assert.equal(taskApproval.state, 'approval');
  assert.equal(taskApproval.title, 'Approval needed');
  assert.equal(taskApproval.titleKey, 'browser_control.approval_needed');
  assert.equal(taskApproval.detail, 'Switch to this task tab?');
  assert.equal(taskApproval.attention, true);
  assert.equal(taskApproval.canPause, false);
});

test('Phase 6 distinguishes global controller state from exact current-tab authority', async () => {
  const { browserControlView } = await uiModule();
  const settings = { browserControlEnabled: true };

  const reconnecting = browserControlView({
    settings,
    status: { controlEnabled: true, connected: false, leasedTabIds: [10] },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(reconnecting.state, 'reconnecting');
  assert.equal(reconnecting.canAttach, false);

  const unsupported = browserControlView({
    settings,
    status: { controlEnabled: true, connected: true, leasedTabIds: [] },
    activeTab: { id: 11, url: 'chrome://newtab/' },
  });
  assert.equal(unsupported.state, 'unavailable');
  assert.equal(unsupported.title, 'Unavailable on this page');
  assert.equal(unsupported.canAttach, false);

  const unattached = browserControlView({
    settings,
    status: { controlEnabled: true, connected: true, leasedTabIds: [10] },
    activeTab: { id: 11, url: 'https://example.test/new' },
  });
  assert.equal(unattached.state, 'unattached');
  assert.equal(unattached.title, 'This tab is not attached');
  assert.match(unattached.detail, /1 other tab/i);
  assert.equal(unattached.canAttach, true);
  assert.equal(unattached.canPause, false);

  const ready = browserControlView({
    settings,
    status: { controlEnabled: true, connected: true, leasedTabIds: [10] },
    activeTab: { id: 10, url: 'https://example.test/current' },
    currentTarget: { availability: 'available', tabId: 10, leaseOwned: true },
  });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.title, 'This tab is ready');
  assert.equal(ready.canAttach, false);
  assert.equal(ready.canPause, true);

  const preparing = browserControlView({
    settings,
    status: { controlEnabled: true, connected: true, leasedTabIds: [10] },
    activeTab: { id: 10, url: 'https://example.test/current' },
    currentTarget: { availability: 'unavailable', reason: 'document_not_ready' },
  });
  assert.equal(preparing.state, 'preparing');
  assert.equal(preparing.title, 'Preparing this tab');
  assert.equal(preparing.canAttach, false);
});

test('Phase 6 builds a bounded current-tab lease replacement without expanding scope', async () => {
  const { currentTabLeaseReplacement } = await uiModule();
  assert.deepEqual(currentTabLeaseReplacement({
    status: { connected: true, controllerId: 'controller-1', leasedTabIds: [10, 12, 10] },
    activeTab: { id: 12, windowId: 3, url: 'https://example.test/work' },
  }), {
    ok: true,
    ownerId: 'controller-1',
    releaseTabIds: [10],
    acquire: {
      kind: 'this-tab',
      tabIds: [12],
      windowId: 3,
      ownership: 'owned',
      ownerId: 'controller-1',
    },
  });
  assert.equal(currentTabLeaseReplacement({
    status: { connected: true, controllerId: 'controller-1', leasedTabIds: [] },
    activeTab: { id: 12, url: 'chrome://newtab/' },
  }).error, 'restricted_url');
  assert.equal(currentTabLeaseReplacement({
    status: { connected: true, leasedTabIds: [] },
    activeTab: { id: 12, url: 'https://example.test/' },
  }).error, 'controller_unavailable');
});

test('connected controller without a browser executor is unavailable, not reconnecting', async () => {
  const { browserControlView } = await uiModule();
  const view = browserControlView({
    settings: { browserControlEnabled: true },
    status: { controlEnabled: false, connected: true, leasedTabIds: [] },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(view.state, 'unavailable');
  assert.equal(view.title, 'Control unavailable');
  assert.doesNotMatch(view.detail, /reconnect/i);
});

test('a refused Control socket tells the person which setting to change, in a translated string', async () => {
  const { browserControlView } = await uiModule();
  const view = browserControlView({
    settings: { browserControlEnabled: true },
    status: {
      connected: false,
      lastConnectFailure: { reason: 'connect_failed', detail: 'Control socket closed before open (code 1006). One possible cause: add chrome-extension://abc to API_SERVER_CORS_ORIGINS and restart the gateway.' },
    },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(view.state, 'reconnecting');
  assert.match(view.detail, /closed before it opened \(code 1006\)/);
  assert.match(view.detail, /possible cause/i);
  assert.match(view.detail, /API_SERVER_CORS_ORIGINS/);
  assert.match(view.detail, /Settings > About & Diagnostics > Copy Diagnostics/);
  assert.doesNotMatch(view.detail, /^Hermes refused/);
  assert.doesNotMatch(view.detail, /Could not reach the controller/);
  assert.equal(view.attention, true, 'the Control dialog shows the detail only when attention is true');
  const english = readFileSync(new URL('../extension/lib/locales/en.mjs', import.meta.url), 'utf8');
  assert.ok(english.includes(JSON.stringify(view.detail)), 'the detail has a catalog entry');
});

test('a chat the gateway does not know yet waits for its first message instead of reconnecting', async () => {
  const { browserControlView, browserControlLightState } = await uiModule();
  const view = browserControlView({
    settings: { browserControlEnabled: true },
    status: { connected: false, lastConnectFailure: { reason: 'session_pending', detail: 'Hermes Control connects once this chat has a Hermes session.' } },
    activeTab: { id: 10, url: 'https://example.test/' },
  });
  assert.equal(view.state, 'waiting');
  assert.equal(view.title, 'Waiting for this chat');
  assert.equal(view.detail, "Hermes Control connects after this chat's first message is sent.");
  assert.equal(view.tone, 'neutral');
  assert.equal(view.attention, false, 'nothing is wrong, so nothing asks for attention');
  assert.equal(view.canDetach, true);
  assert.equal(browserControlLightState(view), 'blocked');
  // Every string the card shows has a translation key, and the state has a pill label.
  const english = readFileSync(new URL('../extension/lib/locales/en.mjs', import.meta.url), 'utf8');
  for (const text of [view.title, view.detail]) assert.ok(english.includes(JSON.stringify(text)), text);
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  assert.match(panel, /waiting: 'browser_control\.state_waiting'/);
});

test('reconnecting state explains the last controller failure with actionable remediation', async () => {
  const { browserControlView } = await uiModule();
  const settings = { browserControlEnabled: true };
  const base = { status: { connected: false }, activeTab: { id: 10, url: 'https://example.test/' } };

  const session = browserControlView({
    settings,
    ...base,
    status: { connected: false, lastConnectFailure: { reason: 'missing_session' } },
  });
  assert.equal(session.state, 'reconnecting');
  assert.match(session.detail, /session/i);

  const token = browserControlView({
    settings,
    ...base,
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: 'Controller registration failed (HTTP 401).' } },
  });
  assert.match(token.detail, /token|gateway/i);
  assert.equal(token.canAuthorize, true, 'a rejected control token is re-authorized from the strip');

  // A controller with no saved credential must never claim the gateway rejected
  // one, and must never push the reader back through the first-run connect flow:
  // the strip owns the one authorization action instead.
  const missingCredential = browserControlView({
    settings: { browserControlEnabled: true, apiKey: '' },
    ...base,
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: 'Controller API registration requires an API credential.' } },
  });
  assert.equal(missingCredential.state, 'reconnecting');
  assert.equal(missingCredential.canAuthorize, true, 'the strip must offer the authorization action');
  assert.match(missingCredential.detail, /authorization/i);
  assert.doesNotMatch(missingCredential.detail, /gateway rejected|Connect to Hermes|no hermes token is saved/i);

  const gatewayMisconfigured = browserControlView({
    settings: { browserControlEnabled: true, apiKey: '' },
    ...base,
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: 'Browser control registration requires a configured API key.' } },
  });
  assert.doesNotMatch(gatewayMisconfigured.detail, /gateway rejected the saved token/i);
  assert.match(gatewayMisconfigured.detail, /API_SERVER_KEY/);
  assert.equal(gatewayMisconfigured.canAuthorize, false, 'a gateway-side key problem is not the reader\'s to authorize');

  const sessionRefused = browserControlView({
    settings: { browserControlEnabled: true, apiKey: 'fixture-token' },
    ...base,
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: 'Browser control may register only for an existing server session.' } },
  });
  assert.doesNotMatch(sessionRefused.detail, /gateway rejected the saved token/i);
  assert.match(sessionRefused.detail, /existing server session|Could not reach the controller/i);

  const network = browserControlView({
    settings,
    ...base,
    status: { connected: false, lastConnectFailure: { reason: 'connect_failed', detail: 'Network unreachable.' } },
  });
  assert.match(network.detail, /Network unreachable/);
});

test('the status light is on only while Hermes can act on the attached tab, and the person is asked to act only when needed', async () => {
  const { browserControlView, browserControlLightState } = await uiModule();
  const enabled = { browserControlEnabled: true };
  const tab = { id: 10, url: 'https://example.test/' };
  const leased = { connected: true, controlEnabled: true, leasedTabIds: [10] };
  const ready = { availability: 'available', tabId: 10, leaseOwned: true };
  const cases = [
    ['turned off', browserControlView({ settings: { browserControlEnabled: false }, status: {} }), 'off', false],
    ['reconnecting', browserControlView({ settings: enabled, status: { connected: false }, activeTab: tab }), 'blocked', false],
    ['reconnecting, no session', browserControlView({ settings: enabled, status: { connected: false, lastConnectFailure: { reason: 'missing_session' } }, activeTab: tab }), 'blocked', true],
    ['debugger access unavailable', browserControlView({ settings: enabled, status: { connected: true, controlEnabled: false }, activeTab: tab }), 'blocked', true],
    ['page cannot be controlled', browserControlView({ settings: enabled, status: { ...leased, leasedTabIds: [] }, activeTab: { id: 11, url: 'chrome://newtab/' } }), 'blocked', true],
    ['this tab not attached', browserControlView({ settings: enabled, status: { ...leased, leasedTabIds: [] }, activeTab: tab }), 'blocked', true],
    ['preparing', browserControlView({ settings: enabled, status: leased, activeTab: tab, currentTarget: {} }), 'blocked', false],
    ['paused', browserControlView({ settings: enabled, status: { ...leased, paused: true }, activeTab: tab, currentTarget: ready }), 'paused', false],
    ['approval waiting', browserControlView({ settings: enabled, status: { ...leased, pendingApproval: { approvalId: 'a1', reason: 'Press Enter to submit?' } }, activeTab: tab }), 'on', true],
    ['working', browserControlView({ settings: enabled, status: { ...leased, activeAction: { action: 'browser_click', tabId: 10 }, pendingCommands: 1 }, activeTab: tab }), 'on', false],
    ['ready', browserControlView({ settings: enabled, status: leased, activeTab: tab, currentTarget: ready }), 'on', false],
  ];
  for (const [name, view, light, attention] of cases) {
    assert.equal(browserControlLightState(view), light, `${name}: light`);
    assert.equal(view.attention, attention, `${name}: attention`);
  }
  assert.equal(browserControlLightState(undefined), 'off', 'no view is off');
  // A pause wins over a waiting approval: the view reads "approval", but the controller is blocked, so the light reads paused.
  const pausedApproval = browserControlView({ settings: enabled, status: { ...leased, paused: true, pendingApproval: { approvalId: 'a1', reason: 'Press Enter to submit?' } }, activeTab: tab });
  assert.equal(pausedApproval.state, 'approval');
  assert.equal(browserControlLightState(pausedApproval, { paused: true }), 'paused', 'paused with an approval waiting: light');
  // A task-tab approval can appear while Hermes Control is off. The light must
  // stay off: Control cannot act on an attached tab until it is turned on.
  const taskApprovalOff = browserControlView({
    settings: { browserControlEnabled: false },
    status: {
      pendingApproval: {
        approvalId: 'a2', commandId: 'c2', action: 'browser_tab_activate', tabId: 21,
        reason: 'Switch your view to "Example tab"?',
        reasonKey: 'browser_control.switch_view_to',
        reasonParams: { title: 'Example tab' },
      },
    },
  });
  assert.equal(taskApprovalOff.state, 'approval');
  // The panel formats and translates the reason before the view sees it, so the view shows it as given.
  assert.equal(taskApprovalOff.detail, 'Switch your view to "Example tab"?');
  assert.equal(taskApprovalOff.titleKey, 'browser_control.approval_needed');
  assert.equal(browserControlLightState(taskApprovalOff, { enabled: false }), 'off', 'Control off with a task-tab approval: light');
  assert.equal(browserControlLightState(taskApprovalOff), 'on', 'the same approval is on only when Control is enabled');
});

test('Control switched on but not connected never reads OFF while its button says Turn off', async () => {
  const { browserControlView, browserControlLightState, browserControlLightWordKey } = await uiModule();
  const enabled = { browserControlEnabled: true };
  const tab = { id: 10, url: 'https://example.test/' };
  const failed = browserControlView({
    settings: enabled,
    status: { connected: false, controlEnabled: true, lastConnectFailure: { reason: 'connect_failed', detail: 'Hermes refused: session_db_unavailable' } },
    activeTab: tab,
  });
  assert.equal(failed.canDetach, true, 'the button still says Turn off');
  assert.equal(browserControlLightState(failed), 'blocked');
  assert.equal(browserControlLightWordKey(failed), 'ui.not.connected');
  assert.equal(browserControlLightWordKey(failed, { enabled: false }), 'browser_control.state_off');
  assert.equal(browserControlLightWordKey(failed, { paused: true }), 'browser_control.state_paused');
  const unavailable = browserControlView({ settings: enabled, status: { connected: true, controlEnabled: false }, activeTab: tab });
  assert.equal(browserControlLightWordKey(unavailable), 'ui.unavailable');
  const preparing = browserControlView({ settings: enabled, status: { connected: true, controlEnabled: true, leasedTabIds: [10] }, activeTab: tab, currentTarget: {} });
  assert.equal(browserControlLightWordKey(preparing), 'browser_control.state_waiting');
  const ready = browserControlView({ settings: enabled, status: { connected: true, controlEnabled: true, leasedTabIds: [10] }, activeTab: tab, currentTarget: { availability: 'available', tabId: 10, leaseOwned: true } });
  assert.equal(browserControlLightWordKey(ready), 'browser_control.status_on');
  assert.equal(browserControlLightWordKey(browserControlView({ settings: { browserControlEnabled: false } }), { enabled: false }), 'browser_control.state_off');
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  assert.match(panel, /t\(browserControlLightWordKey\(view, \{ paused, enabled \}\)\)/);
  for (const key of ['ui.not.connected', 'ui.unavailable', 'browser_control.state_waiting']) {
    for (const locale of readdirSync(new URL('../extension/lib/locales/', import.meta.url)).filter((name) => name.endsWith('.mjs'))) {
      const source = readFileSync(new URL(`../extension/lib/locales/${locale}`, import.meta.url), 'utf8');
      assert.ok(source.includes(JSON.stringify(key)), `${locale} has ${key}`);
    }
  }
});

test('the status line is the title and detail as one sentence pair, without doubled punctuation', async () => {
  const { browserControlStatusLine } = await uiModule();
  assert.equal(browserControlStatusLine({ title: 'This tab is ready', detail: 'This exact tab is leased.' }), 'This tab is ready. This exact tab is leased.');
  assert.equal(browserControlStatusLine({ title: 'Approval needed.', detail: 'Press Enter?' }), 'Approval needed. Press Enter?');
  assert.equal(browserControlStatusLine({ title: '', detail: 'Only the detail.' }), 'Only the detail.');
  assert.equal(browserControlStatusLine({ title: 'Only the title', detail: '  ' }), 'Only the title');
});

test('browser control strip typography scales with the Hermes text zoom setting', () => {
  const css = readFileSync('extension/sidepanel.css', 'utf8');
  assert.match(css, /\.browser-control-strip-copy strong \{\s*font: 650 calc\(13\.5px \* var\(--hermes-text-zoom, 1\)\)\/1\.25 var\(--hermes-font-ui\)/);
  assert.match(css, /\.browser-control-strip-copy span \{[^}]*font: 400 calc\(12px \* var\(--hermes-text-zoom, 1\)\)\/1\.4 var\(--hermes-font-ui\)/);
  assert.match(css, /font: 650 calc\(13px \* var\(--hermes-text-zoom, 1\)\)\/1\.25 var\(--hermes-font-ui\)/);
});

test('a background-task approval keeps Pause/Resume available and can open the card when Control is off', async () => {
  const { browserControlView } = await uiModule();
  const pending = {
    controllerId: 'background-test',
    approvalId: 'a1',
    commandId: 'c1',
    action: 'browser_click',
    tabId: 21,
    documentGeneration: 1,
    reason: 'Click "Continue"? It may change the page.',
  };
  const paused = browserControlView({
    settings: { browserControlEnabled: true },
    status: {
      controlEnabled: true,
      connected: true,
      paused: true,
      pendingApproval: pending,
    },
  });
  assert.equal(paused.state, 'approval');
  assert.equal(paused.canPause, true);
  assert.equal(paused.canStop, true);
  assert.equal(paused.autoOpen, true);

  const controlOff = browserControlView({
    settings: { browserControlEnabled: false },
    status: { pendingApproval: pending },
  });
  assert.equal(controlOff.state, 'approval');
  assert.equal(controlOff.autoOpen, true);
  assert.equal(controlOff.canPause, false);
  assert.equal(controlOff.canStop, false);
  assert.equal(controlOff.canDetach, false);
});

test('a background-task approval names its request so the card auto-opens once per approval', async () => {
  const { browserControlView } = await uiModule();
  const view = browserControlView({
    settings: { browserControlEnabled: false },
    status: { pendingApproval: { controllerId: 'background-test', approvalId: 'approval-7', reason: 'Click?' } },
  });
  assert.equal(view.autoOpen, true);
  assert.equal(view.autoOpenKey, 'approval-7');
  const manual = browserControlView({
    settings: { browserControlEnabled: true },
    status: { connected: true, controlEnabled: true, pendingApproval: { controllerId: 'controller-1', approvalId: 'approval-8', reason: 'Click?' } },
  });
  assert.equal(manual.autoOpen, true);
  assert.equal(manual.autoOpenKey, 'approval-8');
});

test('paused Control reads Paused in amber, never a red Off, while its button still says Turn off', async () => {
  const { browserControlView, browserControlLightState, browserControlLightWordKey } = await uiModule();
  const enabled = { browserControlEnabled: true };
  const tab = { id: 10, url: 'https://example.test/' };
  const leased = { connected: true, controlEnabled: true, leasedTabIds: [10], paused: true };
  const ready = { availability: 'available', tabId: 10, leaseOwned: true };
  const paused = browserControlView({ settings: enabled, status: leased, activeTab: tab, currentTarget: ready });
  assert.equal(paused.state, 'paused');
  assert.equal(paused.canDetach, true, 'the button still says Turn off');
  assert.equal(paused.canPause, true, 'Resume stays available');
  assert.equal(browserControlLightState(paused, { paused: true }), 'paused');
  assert.equal(browserControlLightState(paused), 'paused', 'the paused view alone reads paused');
  assert.equal(browserControlLightWordKey(paused, { paused: true }), 'browser_control.state_paused');
  assert.notEqual(browserControlLightWordKey(paused, { paused: true }), 'browser_control.state_off');
  assert.equal(browserControlLightState(paused, { paused: true, enabled: false }), 'off', 'switched off still reads Off');
  assert.equal(browserControlLightWordKey(paused, { paused: true, enabled: false }), 'browser_control.state_off');
  const css = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
  assert.match(css, /\.browser-control-dialog \.browser-control-light\[data-state="paused"\] \{ --light-color: var\(--control-blocked\); \}/);
  assert.doesNotMatch(css, /browser-control-light\[data-state="paused"\][^{]*\{[^}]*--control-off/);
  for (const locale of readdirSync(new URL('../extension/lib/locales/', import.meta.url)).filter((name) => name.endsWith('.mjs'))) {
    const text = readFileSync(new URL(`../extension/lib/locales/${locale}`, import.meta.url), 'utf8');
    assert.match(text, /"browser_control\.state_paused":\s*"[^"]+"/, `${locale} has a Paused word`);
  }
});
