import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { CONTROLLER_ADAPTER_IDS } from '../extension/lib/browser-controller-adapter.mjs';

async function adaptersModule() {
  try {
    return await import('../extension/lib/browser-control-browser-adapters.mjs');
  } catch (error) {
    assert.fail(`Phase 6 browser adapters module is required: ${error?.message || error}`);
  }
}

// Deterministic time for load waits and settle: sleeping advances the clock.
function fakeClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms) => { time += ms; },
  };
}

function chromiumApis({ failMethod = '' } = {}) {
  const calls = [];
  const detachListeners = [];
  const eventListeners = [];
  // Per-method overrides: handlers[method] = (params) => result (may throw).
  const handlers = {};
  const tabs = new Map([
    [7, { id: 7, windowId: 4, active: true, status: 'complete', title: 'Example', url: 'https://example.test/start' }],
    [8, { id: 8, windowId: 4, active: false, status: 'complete', title: 'Other', url: 'https://other.test/' }],
  ]);
  const api = {
    debugger: {
      attach: async (target, version) => { calls.push(['attach', target, version]); },
      detach: async (target) => { calls.push(['detach', target]); },
      onDetach: {
        addListener(listener) { detachListeners.push(listener); },
        removeListener(listener) {
          const index = detachListeners.indexOf(listener);
          if (index >= 0) detachListeners.splice(index, 1);
        },
      },
      onEvent: {
        addListener(listener) { eventListeners.push(listener); },
        removeListener(listener) {
          const index = eventListeners.indexOf(listener);
          if (index >= 0) eventListeners.splice(index, 1);
        },
      },
      sendCommand: async (target, method, params = {}) => {
        calls.push(['command', target, method, params]);
        if (method === failMethod) throw new Error(`forced ${method} failure`);
        if (handlers[method]) return handlers[method](params, target);
        if (method === 'Page.navigate') {
          tabs.set(target.tabId, { ...tabs.get(target.tabId), url: params.url, title: 'Next page' });
          return { frameId: 'main-frame', loaderId: 'loader-1' };
        }
        if (method === 'Page.navigateToHistoryEntry') {
          tabs.set(target.tabId, { ...tabs.get(target.tabId), url: 'https://example.test/old', title: 'Old page' });
          return {};
        }
        if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { clientWidth: 1000, clientHeight: 800 } };
        if (method === 'Page.getFrameTree') {
          // A tab with no child frames unless a test says otherwise.
          return { frameTree: { frame: { id: 'MAIN' } } };
        }
        if (method === 'Accessibility.getFullAXTree') {
          // A child frame is described by its own tree. The shared mock has
          // nothing to say about one, so it stays empty.
          if (params.frameId) return { nodes: [] };
          return {
            nodes: [
              { nodeId: '1', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: 'Search' }, ignored: false },
              { nodeId: '2', backendDOMNodeId: 45, role: { value: 'textbox' }, name: { value: 'Password' }, properties: [{ name: 'editable', value: { value: 'plaintext' } }], ignored: false },
              { nodeId: '3', role: { value: 'StaticText' }, name: { value: 'Public page text' }, ignored: false },
            ],
          };
        }
        if (method === 'DOM.getBoxModel') {
          return { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } };
        }
        // The frame under a point, and what kind of element is there: an ordinary one in the page itself.
        if (method === 'DOM.getNodeForLocation') return { frameId: 'MAIN' };
        if (method === 'DOM.describeNode') return { node: { nodeName: 'DIV' } };
        if (method === 'Page.getNavigationHistory') {
          return { currentIndex: 1, entries: [{ id: 2, url: 'https://example.test/old' }, { id: 3, url: 'https://example.test/start' }] };
        }
        if (method === 'Page.captureScreenshot') return { data: 'ZmFrZS1wbmc=' };
        return {};
      },
    },
    tabs: {
      get: async (tabId) => ({ ...tabs.get(tabId) }),
      query: async () => [...tabs.values()].map((tab) => ({ ...tab })),
      update: async (tabId, changes) => {
        calls.push(['tabs.update', tabId, changes]);
        const next = { ...tabs.get(tabId), ...changes };
        tabs.set(tabId, next);
        return { ...next };
      },
      create: async (details) => {
        calls.push(['tabs.create', details]);
        const id = Math.max(...tabs.keys()) + 1;
        const next = { id, windowId: details.windowId || 4, active: details.active !== false, url: details.url };
        tabs.set(id, next);
        return { ...next };
      },
      remove: async (tabId) => {
        calls.push(['tabs.remove', tabId]);
        tabs.delete(Number(tabId));
      },
      group: async (details) => { calls.push(['tabs.group', details]); return 91; },
      ungroup: async (tabIds) => { calls.push(['tabs.ungroup', tabIds]); },
    },
    scripting: {
      executeScript: async (details) => {
        calls.push(['executeScript', details.target]);
        // The real inspect probe always reports focus; this page has nothing focused.
        if (Array.isArray(details.args) && details.args.includes('inspect')) {
          return [{ result: { hasUnsavedContent: false, focused: { role: '', name: '', inputType: '' } } }];
        }
        return [{ result: { hasUnsavedContent: false } }];
      },
    },
  };
  return {
    api,
    calls,
    tabs,
    handlers,
    emitDetach(tabId, reason) {
      for (const listener of [...detachListeners]) listener({ tabId }, reason);
    },
    emitEvent(tabId, method, params = {}) {
      for (const listener of [...eventListeners]) listener({ tabId }, method, params);
    },
    detachListeners,
    eventListeners,
  };
}

// Focus emulation is asserted before every action (covered by its own tests), so it is left out of
// the page-command sequences these tests describe.
const commandMethods = (calls) => calls
  .filter((call) => call[0] === 'command')
  .map((call) => call[2])
  .filter((method) => method !== 'Emulation.setFocusEmulationEnabled');
const countCalls = (calls, name) => calls.filter((call) => call[0] === name).length;
const openSignal = () => new AbortController().signal;
const clickTarget = { backendDOMNodeId: 44 };
// The model-facing advice for a background tab. Hover and drag are the only input
// that cannot run there; a screenshot of a background tab can still succeed.
const HIDDEN_TAB_MESSAGE = "This tab is in the background, so hover and drag can't run there. Ask the user to bring it to the front with Show tab in Hermes Control, or use click, type or scroll, which work in background tabs.";
const HIDDEN_SCREENSHOT_MESSAGE = 'This tab is in the background, so the screenshot did not finish. Ask the user to bring it to the front with Show tab in Hermes Control, then try again.';

function firefoxApis() {
  const calls = [];
  const tabs = new Map([
    [7, { id: 7, windowId: 4, active: true, title: 'Example', url: 'https://example.test/start' }],
    [8, { id: 8, windowId: 4, active: false, title: 'Other', url: 'https://other.test/' }],
  ]);
  const api = {
    tabs: {
      get: async (tabId) => ({ ...tabs.get(tabId) }),
      query: async () => [...tabs.values()].map((tab) => ({ ...tab })),
      update: async (tabId, changes) => {
        calls.push(['tabs.update', tabId, changes]);
        const next = { ...tabs.get(tabId), ...changes };
        tabs.set(tabId, next);
        return { ...next };
      },
      goBack: async (tabId) => { calls.push(['tabs.goBack', tabId]); },
      captureVisibleTab: async (windowId, options) => {
        calls.push(['captureVisibleTab', windowId, options]);
        return 'data:image/png;base64,ZmFrZQ==';
      },
      create: async (details) => {
        calls.push(['tabs.create', details]);
        const id = Math.max(...tabs.keys()) + 1;
        const next = { id, windowId: details.windowId || 4, active: details.active !== false, url: details.url };
        tabs.set(id, next);
        return { ...next };
      },
      remove: async (tabId) => {
        calls.push(['tabs.remove', tabId]);
        tabs.delete(Number(tabId));
      },
    },
    scripting: {
      executeScript: async (details) => {
        calls.push(['executeScript', details.target]);
        // The screenshot's frame probe: the page itself, no frames.
        if (details.target?.allFrames) return [{ frameId: 0, result: { url: 'https://example.test/start', top: true, frames: 0 } }];
        if (Array.isArray(details.args) && details.args.includes('snapshot')) {
          return [{ result: {
            title: 'Example',
            url: 'https://example.test/start',
            text: 'Public page text',
            nodes: [{ role: 'button', name: 'Search', selector: '[data-hermes-ref="1"]' }],
          } }];
        }
        return [{ result: { ok: true, hasUnsavedContent: false } }];
      },
    },
  };
  return { api, calls };
}

const scope = Object.freeze({ tabId: 7, frameId: 0 });

test('Chromium Phase 6 adapter snapshots AX refs through one persistent session and detaches on release', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  assert.equal(adapter.contract.id, CONTROLLER_ADAPTER_IDS.CHROMIUM_CDP);
  const snapshot = await adapter.execute('browser_snapshot', {}, { scope, signal: new AbortController().signal });
  assert.equal(snapshot.title, 'Example');
  assert.equal(snapshot.url, 'https://example.test/start');
  assert.match(snapshot.text, /Public page text/);
  assert.deepEqual(snapshot.nodes.map((node) => [node.role, node.name, node.backendDOMNodeId]), [
    ['button', 'Search', 44],
    ['textbox', 'Password', 45],
  ]);
  assert.deepEqual(calls.map((call) => call[0] === 'command' ? `${call[0]}:${call[2]}` : call[0]), [
    'attach',
    'command:Emulation.setFocusEmulationEnabled',
    'command:Accessibility.enable',
    'command:Page.getFrameTree',
    'command:Accessibility.getFullAXTree',
  ]);
  assert.equal(await adapter.releaseTab(7), true);
  assert.equal(calls.at(-1)[0], 'detach');
  // Chrome refuses to detach a tab that is not attached, which is what makes releasing an unattached tab a no-op.
  api.debugger.detach = async () => { throw new Error('Debugger is not attached to the tab with id: 7.'); };
  assert.equal(await adapter.releaseTab(7), false, 'releasing an unattached tab is a no-op');
});

// --- child frames: a live chat, an embedded player, a comment box --------------------------------------------------

const axNode = (nodeId, role, name, backendDOMNodeId, extra = {}) => ({
  nodeId: String(nodeId), role: { value: role }, name: { value: name }, ignored: false,
  ...(backendDOMNodeId ? { backendDOMNodeId } : {}), ...extra,
});
const editable = [{ name: 'editable', value: { value: 'plaintext' } }];
const frameNode = (id, url, childFrames = []) => ({ frame: { id, url }, ...(childFrames.length ? { childFrames } : {}) });
const frameTreeOf = (...children) => ({ frameTree: { frame: { id: 'MAIN', url: 'https://example.test/start' }, childFrames: children } });
const mainFrameTree = () => ({
  nodes: [axNode(1, 'button', 'Search', 44), axNode(2, 'StaticText', 'Public page text')],
});
const axFrameIds = (calls) => calls
  .filter((call) => call[0] === 'command' && call[2] === 'Accessibility.getFullAXTree')
  .map((call) => call[3]?.frameId || '');

// The adapter with `frames` as the page's frame tree and `trees[frameId]` as each child's accessibility tree.
function chromiumWithFrames(frames, trees = {}) {
  const chromium = chromiumApis();
  chromium.handlers['Page.getFrameTree'] = () => frameTreeOf(...frames);
  chromium.handlers['Accessibility.getFullAXTree'] = (params) => {
    if (!params?.frameId) return mainFrameTree();
    const tree = trees[params.frameId];
    if (typeof tree === 'function') return tree(params);
    if (tree instanceof Error) throw tree;
    return tree || { nodes: [axNode(1, 'StaticText', `Text of ${params.frameId}`), axNode(2, 'button', `Button of ${params.frameId}`, 900)] };
  };
  return chromium;
}

test('Chromium snapshot includes a child frame so framed UI is reachable, and skips a frame that cannot be read', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumWithFrames(
    [frameNode('CHAT', 'https://example.test/live_chat?v=1'), frameNode('DEAD', 'https://example.test/gone')],
    {
      // A live chat is its own frame: the main frame never holds the composer.
      CHAT: { nodes: [axNode(1, 'textbox', 'Chat message', 46, { properties: editable }), axNode(2, 'StaticText', 'Live chat text')] },
      DEAD: new Error('No frame for given id found'),
    },
  );

  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const snapshot = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.match(snapshot.text, /Public page text/);
  assert.doesNotMatch(snapshot.text, /Live chat text/, 'the page text and the frames\' text are kept apart');
  assert.match(snapshot.frameText, /Live chat text/, 'the child frame text reaches the page view');
  assert.deepEqual(snapshot.nodes.map((node) => [node.role, node.name, node.backendDOMNodeId, node.frameId || '']), [
    ['button', 'Search', 44, ''],
    ['textbox', 'Chat message', 46, 'CHAT'],
  ], 'a child-frame node is ref-able and keeps the CDP id of the frame it came from');
  assert.deepEqual(axFrameIds(calls), ['', 'CHAT', 'DEAD'],
    'the main frame and every child frame are described, and an unreadable frame does not fail the snapshot');
  assert.equal(snapshot.truncated, undefined, 'nothing was cut');
});

test('Chromium snapshot describes the main frame before it asks for any child frame', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumWithFrames([frameNode('CHAT', 'https://example.test/live_chat')]);

  await createChromiumCdpAdapter({ browserApi: api }).execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.deepEqual(commandMethods(calls).filter((method) => method.startsWith('Accessibility.getFull') || method === 'Page.getFrameTree'),
    // The frame tree is read again after the frames, to drop any that moved to a restricted address meanwhile.
    ['Page.getFrameTree', 'Accessibility.getFullAXTree', 'Accessibility.getFullAXTree', 'Page.getFrameTree']);
  assert.equal(axFrameIds(calls)[0], '');
});

test('Chromium snapshot never reads a child frame on a restricted page, or anything inside one', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumWithFrames([
    // An allowed page can embed a checkout; that frame is not read, and neither is what it embeds.
    frameNode('PAY', 'https://example.test/checkout/pay', [frameNode('HELP', 'https://widget.test/help'), frameNode('BLANKIN', 'about:blank')]),
    frameNode('BANK', 'https://mybank.example/accounts'),
    frameNode('EXT', 'chrome-extension://abcdef/page.html'),
    frameNode('DATA', 'data:text/html,hello'),
    frameNode('BLOB', 'blob:https://example.test/1234'),
    frameNode('NEW', ''),
    frameNode('CHAT', 'https://example.test/live_chat?v=1'),
  ]);

  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const snapshot = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.deepEqual(axFrameIds(calls), ['', 'CHAT'], 'only the frame on an ordinary page is asked for its tree');
  assert.doesNotMatch(JSON.stringify(snapshot), /PAY|BANK|HELP|EXT|DATA|BLOB|BLANKIN|NEW/);
  assert.match(snapshot.frameText, /Text of CHAT/);
});

test('Chromium snapshot reads inline frames (srcdoc and scripted blank frames) under their parent\'s rules', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumWithFrames([
    frameNode('SRCDOC', 'about:srcdoc'),
    frameNode('BLANK', 'about:blank'),
    frameNode('CHAT', 'https://example.test/live_chat', [frameNode('NESTED', 'about:srcdoc')]),
    // an inline frame inside a restricted page is part of that page
    frameNode('PAY', 'https://example.test/checkout', [frameNode('PAYBLANK', 'about:blank')]),
  ]);

  const snapshot = await createChromiumCdpAdapter({ browserApi: api })
    .execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.deepEqual(axFrameIds(calls), ['', 'SRCDOC', 'BLANK', 'CHAT', 'NESTED']);
  assert.deepEqual([...new Set(snapshot.nodes.map((node) => node.frameId || ''))], ['', 'SRCDOC', 'BLANK', 'CHAT', 'NESTED']);
});

test('Chromium snapshot reads at most eight child frames', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumWithFrames(Array.from({ length: 12 }, (_, index) => frameNode(`F${index}`, `https://example.test/frame-${index}`)));

  await createChromiumCdpAdapter({ browserApi: api }).execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.deepEqual(axFrameIds(calls), ['', ...Array.from({ length: 8 }, (_, index) => `F${index}`)]);
});

test('Chromium snapshot of a tab that cannot report its frame tree still describes the main frame', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Page.getFrameTree'] = () => { throw new Error('Not allowed'); };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });

  const snapshot = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.match(snapshot.text, /Public page text/);
  assert.deepEqual(axFrameIds(chromium.calls), ['']);
});

test('Chromium snapshot stops reading when the person detaches the debugger, and never attaches again to finish', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const frames = [frameNode('ONE', 'https://example.test/one'), frameNode('TWO', 'https://example.test/two'), frameNode('THREE', 'https://example.test/three')];

  // The detach arrives while a child frame's tree is being read, and the in-flight command fails with it.
  for (const failure of ['Detached while handling command.', 'Some unrelated failure text']) {
    const chromium = chromiumWithFrames(frames, {
      ONE: () => { chromium.emitDetach(7, 'canceled_by_user'); throw new Error(failure); },
    });
    const detached = [];
    const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, onDebuggerDetach: (event) => detached.push(event) });

    await assert.rejects(adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() }));

    assert.deepEqual(axFrameIds(chromium.calls), ['', 'ONE'], `no further frame is read after the detach (${failure})`);
    assert.equal(countCalls(chromium.calls, 'attach'), 1, `the debugger is not attached again (${failure})`);
    assert.equal(detached.length, 1);
  }
});

test('Chromium snapshot does not carry on to the next frame after a detach that lands between two frames', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumWithFrames(
    [frameNode('ONE', 'https://example.test/one'), frameNode('TWO', 'https://example.test/two')],
    { ONE: () => { chromium.emitDetach(7, 'replaced_with_devtools'); return { nodes: [axNode(1, 'button', 'One', 51), axNode(2, 'StaticText', 'One text')] }; } },
  );
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });

  await assert.rejects(adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() }), { code: 'debugger_detached' });

  assert.deepEqual(axFrameIds(chromium.calls), ['', 'ONE']);
  assert.equal(countCalls(chromium.calls, 'attach'), 1);
});

test('Chromium snapshot stops reading frames once its command is cancelled', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const controller = new AbortController();
  const chromium = chromiumWithFrames(
    [frameNode('ONE', 'https://example.test/one'), frameNode('TWO', 'https://example.test/two')],
    { ONE: () => { controller.abort(new Error('Browser control stopped.')); return { nodes: [axNode(1, 'button', 'One', 51), axNode(2, 'StaticText', 'x')] }; } },
  );
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });

  await assert.rejects(adapter.execute('browser_snapshot', {}, { scope, signal: controller.signal }), /Browser control stopped/);

  assert.deepEqual(axFrameIds(chromium.calls), ['', 'ONE']);
});

test('Chromium snapshot reports a child frame cut at its cap as cut, with the true number of controls', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const buttons = (count) => ({ nodes: [axNode(0, 'StaticText', 'Emoji picker'), ...Array.from({ length: count }, (_, index) => axNode(index + 1, 'button', `Emoji ${index}`, 1000 + index))] });
  for (const full of [false, true]) {
    const over = chromiumWithFrames([frameNode('BIG', 'https://example.test/emoji')], { BIG: buttons(401) });
    const snapshot = await createChromiumCdpAdapter({ browserApi: over.api })
      .execute('browser_snapshot', { full }, { scope, signal: openSignal() });

    assert.equal(snapshot.nodes.filter((node) => node.frameId === 'BIG').length, 400, `the frame keeps 400 controls (full=${full})`);
    assert.equal(snapshot.truncated, true, `the cut is marked (full=${full})`);
    assert.equal(snapshot.element_count, 1 + 401, `every control is counted, kept or not (full=${full})`);
  }

  const exact = chromiumWithFrames([frameNode('BIG', 'https://example.test/emoji')], { BIG: buttons(400) });
  const whole = await createChromiumCdpAdapter({ browserApi: exact.api }).execute('browser_snapshot', {}, { scope, signal: openSignal() });
  assert.equal(whole.truncated, undefined, 'a frame at exactly the cap lost nothing');
  assert.equal(whole.element_count, 1 + 400);
});

test('Chromium snapshot keeps room for a child frame\'s text when the page\'s own text is long', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumWithFrames([frameNode('CHAT', 'https://example.test/live_chat')], {
    CHAT: { nodes: [axNode(1, 'textbox', 'Chat', 46, { properties: editable }), ...Array.from({ length: 30 }, (_, index) => axNode(index + 2, 'StaticText', `chat message ${index}`))] },
  });
  const mainTexts = Array.from({ length: 400 }, (_, index) => axNode(index + 10, 'StaticText', `recommended video number ${index} with a long sample title to fill the budget`));
  const original = chromium.handlers['Accessibility.getFullAXTree'];
  chromium.handlers['Accessibility.getFullAXTree'] = (params) => (params?.frameId ? original(params) : { nodes: [axNode(1, 'button', 'Search', 44), ...mainTexts] });

  const compactView = await createChromiumCdpAdapter({ browserApi: chromium.api })
    .execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.ok(compactView.text.length <= 6_000 * 0.7 + 200, `the page's own text stays within its share (${compactView.text.length})`);
  assert.match(compactView.frameText, /chat message 0/);
  assert.match(compactView.frameText, /chat message 29/);
  assert.ok(compactView.nodes.some((node) => node.frameId === 'CHAT' && node.name === 'Chat'));
});

test('Chromium snapshot without child frames is what it was before they were read', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api } = chromiumApis();

  const snapshot = await createChromiumCdpAdapter({ browserApi: api }).execute('browser_snapshot', {}, { scope, signal: openSignal() });

  assert.equal('frameText' in snapshot, false);
  assert.equal('truncated' in snapshot, false);
  assert.equal(snapshot.element_count, 2);
  assert.ok(snapshot.nodes.every((node) => !('frameId' in node)));
});

test('Chromium Phase 6 adapter emits trusted click, type, press, scroll, navigation, back, and screenshot sequences on one attach', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api, ...fakeClock() });
  const signal = new AbortController().signal;
  const target = { backendDOMNodeId: 44 };

  await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal, target });
  // Typing resolves the field and checks that focus is still on it.
  api.debugger.sendCommand = ((original) => async (callTarget, method, params = {}) => {
    if (method === 'DOM.resolveNode' && params.backendNodeId === 44) { calls.push(['command', callTarget, method, params]); return { object: { objectId: 'object-44' } }; }
    if (method === 'Runtime.callFunctionOn') { calls.push(['command', callTarget, method, params]); return { result: { value: { held: true, frame: false } } }; }
    return original(callTarget, method, params);
  })(api.debugger.sendCommand);
  await adapter.execute('browser_type', { ref: '@e1', text: 'hello' }, { scope, signal, target });
  await adapter.execute('browser_press', { key: 'Enter' }, { scope, signal });
  await adapter.execute('browser_scroll', { direction: 'down' }, { scope, signal });
  await adapter.execute('browser_navigate', { url: 'https://example.test/next' }, { scope, signal });
  await adapter.execute('browser_back', {}, { scope, signal });
  const screenshot = await adapter.execute('browser_screenshot', {}, { scope, signal });

  assert.deepEqual(commandMethods(calls), [
    'DOM.enable', 'DOM.scrollIntoViewIfNeeded', 'DOM.getBoxModel', 'DOM.getNodeForLocation', 'Page.getFrameTree', 'DOM.resolveNode',
    // The frame under the point is judged again right after the page-script checks (Runtime.evaluate), before the
    // pointer moves, and before it presses.
    'Runtime.evaluate', 'DOM.getNodeForLocation', 'Page.getFrameTree', 'Input.dispatchMouseEvent',
    'DOM.getNodeForLocation', 'Page.getFrameTree', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent',
    // Clear the field, check that focus is still on it, insert, then the input and change events.
    'DOM.focus', 'DOM.resolveNode', 'Runtime.callFunctionOn', 'Runtime.callFunctionOn', 'Input.insertText', 'Runtime.callFunctionOn',
    'Input.dispatchKeyEvent', 'Input.dispatchKeyEvent',
    // The wheel's point is judged like a click's before the wheel goes out.
    'Page.getLayoutMetrics', 'Runtime.evaluate', 'DOM.getNodeForLocation', 'Page.getFrameTree', 'Input.dispatchMouseEvent', 'Runtime.evaluate',
    'Page.enable', 'Page.navigate',
    'Page.getNavigationHistory', 'Page.navigateToHistoryEntry',
    // The screenshot reads the page's frames before the capture and again after it.
    'DOM.getDocument', 'Page.getFrameTree', 'Runtime.evaluate', 'Page.captureScreenshot', 'DOM.getDocument', 'Page.getFrameTree',
  ]);
  const mouse = calls.find((call) => call[0] === 'command' && call[2] === 'Input.dispatchMouseEvent' && call[3].type === 'mousePressed');
  assert.deepEqual({ x: mouse[3].x, y: mouse[3].y, button: mouse[3].button }, { x: 20, y: 30, button: 'left' });
  const typed = calls.find((call) => call[0] === 'command' && call[2] === 'Input.insertText');
  assert.equal(typed[3].text, 'hello');
  assert.equal(screenshot.dataUrl, 'data:image/png;base64,ZmFrZS1wbmc=');
  assert.equal(countCalls(calls, 'attach'), 1, 'one attach serves every operation on the tab');
  assert.equal(countCalls(calls, 'detach'), 0);
  assert.deepEqual(calls.find((call) => call[0] === 'attach').slice(1), [{ tabId: 7 }, '1.3']);
});

test('Chromium adapter attaches once for many operations and concurrent first use, enabling each domain once', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const context = { scope, signal: openSignal() };
  await Promise.all(Array.from({ length: 5 }, () => adapter.execute('browser_snapshot', {}, context)));
  for (let index = 0; index < 4; index += 1) await adapter.execute('browser_snapshot', {}, context);
  await adapter.execute('browser_click', { ref: '@e1' }, { ...context, target: clickTarget });
  await adapter.execute('browser_click', { ref: '@e1' }, { ...context, target: clickTarget });
  assert.equal(countCalls(calls, 'attach'), 1);
  assert.equal(countCalls(calls, 'detach'), 0);
  const methods = commandMethods(calls);
  assert.equal(methods.filter((method) => method === 'Accessibility.enable').length, 1);
  assert.equal(methods.filter((method) => method === 'DOM.enable').length, 1);
});

test('Chromium adapter targetBounds reuses the action session instead of attaching again', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const rect = await adapter.targetBounds({ scope, signal: openSignal(), target: clickTarget });
  assert.deepEqual(rect, { x: 10, y: 20, width: 20, height: 20 });
  await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  assert.equal(countCalls(calls, 'attach'), 1);
  assert.equal(await adapter.targetBounds({ scope, signal: openSignal(), target: null }), null);
});

test('Chromium adapter describeTarget reads one control as it is now through the action session', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls, handlers } = chromiumApis();
  const nodes = new Map([
    [44, [{ nodeId: '9', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: 'Submit order' }, ignored: false }]],
    [45, [{
      nodeId: '10',
      backendDOMNodeId: 45,
      role: { value: 'textbox' },
      name: { value: 'Card number' },
      properties: [{ name: 'autocomplete', value: { value: 'cc-number' } }, { name: 'protected', value: { value: true } }],
      ignored: false,
    }]],
    [46, [{ nodeId: '11', backendDOMNodeId: 46, role: { value: 'button' }, name: { value: 'Hidden' }, ignored: true }]],
  ]);
  handlers['Accessibility.getPartialAXTree'] = ({ backendNodeId }) => ({ nodes: nodes.get(backendNodeId) || [] });
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  assert.deepEqual(
    await adapter.describeTarget({ scope, signal: openSignal(), target: { backendDOMNodeId: 44 } }),
    { role: 'button', name: 'Submit order' },
  );
  const card = await adapter.describeTarget({ scope, signal: openSignal(), target: { backendDOMNodeId: 45 } });
  assert.equal(card.name, 'Card number');
  assert.equal(card.inputType, 'password');
  assert.equal(await adapter.describeTarget({ scope, signal: openSignal(), target: { backendDOMNodeId: 46 } }), null);
  assert.equal(await adapter.describeTarget({ scope, signal: openSignal(), target: { backendDOMNodeId: 47 } }), null);
  assert.equal(await adapter.describeTarget({ scope, signal: openSignal(), target: null }), null);
  const reads = calls.filter((call) => call[0] === 'command' && call[2] === 'Accessibility.getPartialAXTree');
  assert.deepEqual(reads.map((call) => call[3]), [44, 45, 46, 47].map((backendNodeId) => ({ backendNodeId, fetchRelatives: false })));
  assert.equal(countCalls(calls, 'attach'), 1);
});

test('Chromium adapter detaches an idle session after the idle window and re-attaches on demand', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const timers = [];
  const cleared = new Set();
  const adapter = createChromiumCdpAdapter({
    browserApi: api,
    idleMs: 60_000,
    setTimer: (callback, ms) => { const handle = { callback, ms }; timers.push(handle); return handle; },
    clearTimer: (handle) => { cleared.add(handle); },
  });
  const context = { scope, signal: openSignal() };
  await adapter.execute('browser_snapshot', {}, context);
  const idleTimers = () => timers.filter((handle) => !cleared.has(handle) && handle.ms === 60_000);
  assert.equal(idleTimers().length, 1);
  await adapter.execute('browser_snapshot', {}, context);
  assert.equal(idleTimers().length, 1, 'each command restarts the single idle timer');
  assert.equal(countCalls(calls, 'detach'), 0);

  idleTimers()[0].callback();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(countCalls(calls, 'detach'), 1);
  await adapter.execute('browser_snapshot', {}, context);
  assert.equal(countCalls(calls, 'attach'), 2);
  assert.equal(commandMethods(calls).filter((method) => method === 'Accessibility.enable').length, 2, 'domains are re-enabled per session');
});

test('Chromium adapter does not idle-detach while a command is still running', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const timers = [];
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    idleMs: 1_000,
    setTimer: (callback, ms) => { const handle = { callback, ms }; timers.push(handle); return handle; },
    clearTimer: () => {},
  });
  await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  const firstIdleTimer = timers.at(-1);
  let finish;
  chromium.handlers['Accessibility.getFullAXTree'] = (params) => (
    params?.frameId
      ? { nodes: [{ nodeId: '1', role: { value: 'StaticText' }, name: { value: 'Frame page text' }, ignored: false }] }
      : new Promise((resolve) => { finish = resolve; })
  );
  const pending = adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const before = timers.length;
  firstIdleTimer.callback();
  assert.equal(countCalls(chromium.calls, 'detach'), 0, 'a busy session is never detached');
  assert.equal(timers.length, before + 1, 'the idle timer is re-armed instead');
  finish({ nodes: [] });
  await pending;
});

test('Chromium adapter re-attaches once and retries when a command reports the debugger is not attached', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal() };
  await adapter.execute('browser_snapshot', {}, context);

  let failures = 1;
  chromium.handlers['Accessibility.getFullAXTree'] = () => {
    if (failures > 0) {
      failures -= 1;
      throw new Error('Debugger is not attached to the tab with id: 7.');
    }
    return { nodes: [] };
  };
  const snapshot = await adapter.execute('browser_snapshot', {}, context);
  assert.deepEqual(snapshot.nodes, []);
  assert.equal(countCalls(chromium.calls, 'attach'), 2);
  assert.equal(commandMethods(chromium.calls).filter((method) => method === 'Accessibility.enable').length, 2, 'the retry re-enables domains');

  failures = 2;
  await assert.rejects(adapter.execute('browser_snapshot', {}, context), /not attached/i);
  assert.equal(countCalls(chromium.calls, 'attach'), 3, 'one re-attach per failed command, never a loop');

  chromium.handlers['Accessibility.getFullAXTree'] = () => {
    throw new Error('Detached while handling command.');
  };
  await assert.rejects(adapter.execute('browser_snapshot', {}, context), /detached while handling/i);
});

test('Chromium adapter does not silently re-attach after an external detach already dropped the session', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, onDebuggerDetach: (event) => events.push(event) });
  const context = { scope, signal: openSignal() };
  await adapter.execute('browser_snapshot', {}, context);
  chromium.handlers['Accessibility.getFullAXTree'] = () => {
    chromium.emitDetach(7, 'canceled_by_user');
    throw new Error('Detached while handling command.');
  };
  await assert.rejects(adapter.execute('browser_snapshot', {}, context), /detached while handling/i);
  assert.equal(countCalls(chromium.calls, 'attach'), 1);
  assert.deepEqual(events, [{ tabId: 7, reason: 'canceled_by_user', recoverable: false }]);
});

test('Chromium parity primitives hover drag scroll-to modifiers clipped screenshots and reactive typing', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.api.debugger.sendCommand = async (target, method, params = {}) => {
    chromium.calls.push(['command', target, method, params]);
    if (method === 'DOM.getBoxModel') return { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } };
    if (method === 'DOM.resolveNode') return { object: { objectId: 'object-44' } };
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN' } } };
    if (method === 'DOM.getNodeForLocation') return { frameId: 'MAIN' };
    if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 1000, clientHeight: 800, scale: 1 } };
    if (method === 'Runtime.callFunctionOn' && /activeElement/.test(params.functionDeclaration)) return { result: { value: { held: true, frame: false } } };
    if (method === 'Page.captureScreenshot') return { data: 'ZmFrZS1wbmc=' };
    return {};
  };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  const signal = new AbortController().signal;
  const source = { backendDOMNodeId: 44 };
  const destination = { backendDOMNodeId: 46 };

  await adapter.execute('browser_hover', { ref: '@e1' }, { scope, signal, target: source });
  await adapter.execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, { scope, signal, target: source, destination });
  await adapter.execute('browser_scroll_to', { ref: '@e1' }, { scope, signal, target: source });
  await adapter.execute('browser_press', { key: 'k', modifiers: ['ctrl', 'shift'] }, { scope, signal });
  await adapter.execute('browser_type', { ref: '@e1', text: 'reactive fixture' }, { scope, signal, target: source });
  const screenshot = await adapter.execute('browser_screenshot', { ref: '@e1', zoom: 2 }, { scope, signal, target: source });
  await adapter.execute('browser_click', { x: 25, y: 35 }, { scope, signal });

  const commands = chromium.calls.filter((call) => call[0] === 'command');
  const mouse = commands.filter((call) => call[2] === 'Input.dispatchMouseEvent').map((call) => call[3]);
  assert.deepEqual(mouse.map(({ type, button }) => [type, button || 'none']), [
    ['mouseMoved', 'none'],
    ['mouseMoved', 'none'], ['mousePressed', 'left'], ['mouseMoved', 'left'], ['mouseReleased', 'left'],
    ['mouseMoved', 'none'], ['mousePressed', 'left'], ['mouseReleased', 'left'],
  ]);
  assert.deepEqual(mouse.slice(2, 5).map(({ buttons }) => buttons), [1, 1, 0], 'drag holds the left button while moving');
  const keyDown = commands.find((call) => call[2] === 'Input.dispatchKeyEvent' && call[3].type === 'rawKeyDown');
  assert.equal(keyDown[3].modifiers, 10);
  assert.equal(commands.some((call) => call[2] === 'DOM.scrollIntoViewIfNeeded'), true);
  const callFunctions = commands.filter((call) => call[2] === 'Runtime.callFunctionOn');
  assert.match(callFunctions[0][3].functionDeclaration, /select\(\)/, 'typing selects existing content first');
  const reactive = callFunctions.at(-1);
  assert.equal(reactive[3].objectId, 'object-44');
  assert.match(reactive[3].functionDeclaration, /input/);
  assert.match(reactive[3].functionDeclaration, /change/);
  assert.doesNotMatch(JSON.stringify(callFunctions), /reactive fixture/);
  const capture = commands.find((call) => call[2] === 'Page.captureScreenshot');
  assert.deepEqual(capture[3].clip, { x: 10, y: 20, width: 20, height: 20, scale: 2 });
  assert.equal(screenshot.dataUrl, 'data:image/png;base64,ZmFrZS1wbmc=');
});

test('Chromium Phase 6 adapter keeps its session after a CDP failure and aborts before later commands', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis({ failMethod: 'DOM.getBoxModel' });
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  await assert.rejects(
    adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: new AbortController().signal, target: { backendDOMNodeId: 44 } }),
    /forced DOM\.getBoxModel failure/,
  );
  assert.equal(countCalls(calls, 'detach'), 0, 'a failed command is not a reason to drop the session');

  const aborted = new AbortController();
  aborted.abort(new Error('cancelled'));
  const before = calls.length;
  await assert.rejects(adapter.execute('browser_scroll', { direction: 'down' }, { scope, signal: aborted.signal }), /cancelled/i);
  assert.equal(calls.length, before);
  await adapter.releaseTab(7);
  assert.equal(calls.at(-1)[0], 'detach');
});

test('Chromium adapter reports external debugger detach reasons but never its own detaches', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    onDebuggerDetach: (event) => events.push(event),
  });
  const context = { scope, signal: openSignal() };

  // Chrome emits onDetach synchronously inside our own detach().
  chromium.api.debugger.detach = async (target) => {
    chromium.calls.push(['detach', target]);
    chromium.emitDetach(target.tabId, 'canceled_by_user');
  };
  await adapter.execute('browser_snapshot', {}, context);
  await adapter.releaseTab(7);
  assert.deepEqual(events, [], 'extension cleanup must not pause its own lease');

  // Chrome emits onDetach after the detach() promise already resolved.
  await adapter.execute('browser_snapshot', {}, context);
  chromium.api.debugger.detach = async (target) => { chromium.calls.push(['detach', target]); };
  await adapter.releaseTab(7);
  chromium.emitDetach(7, 'canceled_by_user');
  assert.deepEqual(events, [], 'a late event for our own detach is still expected');

  // The expectation is consumed: a later real detach is external and drops the session.
  await adapter.execute('browser_snapshot', {}, context);
  const attachesBefore = countCalls(chromium.calls, 'attach');
  chromium.emitDetach(7, 'replaced_with_devtools');
  chromium.emitDetach(7, 'target_closed');
  assert.deepEqual(events, [
    { tabId: 7, reason: 'replaced_with_devtools', recoverable: false },
    { tabId: 7, reason: 'target_closed', recoverable: false },
  ]);
  await adapter.execute('browser_snapshot', {}, context);
  assert.equal(countCalls(chromium.calls, 'attach'), attachesBefore + 1, 'the dropped session is re-created on the next command');
  await adapter.dispose();
  assert.equal(chromium.detachListeners.length, 0);
  assert.equal(chromium.eventListeners.length, 0);
});

test('Chromium adapter clears the expected-detach marker when no onDetach event follows', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  const timers = [];
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    onDebuggerDetach: (event) => events.push(event),
    setTimer: (callback, ms) => { const handle = { callback, ms }; timers.push(handle); return handle; },
    clearTimer: () => {},
  });
  await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  await adapter.releaseTab(7);
  const grace = timers.find((handle) => handle.ms === 1_000);
  assert.ok(grace, 'a bounded grace timer cleans up the marker');
  grace.callback();
  chromium.emitDetach(7, 'canceled_by_user');
  assert.deepEqual(events, [{ tabId: 7, reason: 'canceled_by_user', recoverable: false }]);
});

test('Chromium adapter recovers its own stale attachment but still reports a real debugger conflict', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const stale = chromiumApis();
  let attaches = 0;
  stale.api.debugger.attach = async (target, version) => {
    stale.calls.push(['attach', target, version]);
    attaches += 1;
    if (attaches === 1) throw new Error('Another debugger is already attached to the tab with id: 7.');
  };
  const events = [];
  const adapter = createChromiumCdpAdapter({ browserApi: stale.api, onDebuggerDetach: (event) => events.push(event) });
  const snapshot = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  assert.equal(snapshot.title, 'Example');
  assert.deepEqual(stale.calls.slice(0, 3).map((call) => call[0]), ['attach', 'detach', 'attach']);
  assert.deepEqual(events, [], 'the recovery detach is ours, not an external one');

  const foreign = chromiumApis();
  foreign.api.debugger.attach = async () => { throw new Error('Another debugger is already attached to the tab with id: 7.'); };
  foreign.api.debugger.detach = async () => { throw new Error('Debugger is not attached to the tab with id: 7.'); };
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: foreign.api }).execute('browser_snapshot', {}, { scope, signal: openSignal() }),
    (error) => error?.code === 'debugger_conflict',
  );
});

test('Chromium adapter reports another-debugger conflicts truthfully and never issues CDP commands', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.api.debugger.attach = async () => {
    throw new Error('Another debugger is already attached to the tab');
  };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  await assert.rejects(
    adapter.execute('browser_snapshot', {}, { scope, signal: new AbortController().signal }),
    (error) => error?.code === 'debugger_conflict' && /another debugger/i.test(error.message),
  );
  assert.equal(chromium.calls.some((call) => call[0] === 'command'), false);
});

test('Phase 6 screenshot adapters reject oversize inline payloads instead of returning corrupt truncation', async () => {
  const { createChromiumCdpAdapter, createFirefoxWebExtensionAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.api.debugger.sendCommand = async (_target, method) => {
    chromium.calls.push(['command', _target, method]);
    if (method === 'Page.captureScreenshot') return { data: 'A'.repeat(1_500_001) };
    return {};
  };
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: chromium.api }).execute(
      'browser_screenshot', {}, { scope, signal: new AbortController().signal },
    ),
    /screenshot_too_large/,
  );

  const firefox = firefoxApis();
  firefox.api.tabs.captureVisibleTab = async () => `data:image/png;base64,${'A'.repeat(1_500_001)}`;
  await assert.rejects(
    createFirefoxWebExtensionAdapter({ browserApi: firefox.api }).execute(
      'browser_screenshot', {}, { scope, signal: new AbortController().signal },
    ),
    /screenshot_too_large/,
  );
});

test('Phase 6 tab listing redacts restricted leased-tab metadata', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api } = chromiumApis();
  api.tabs.query = async () => [{
    id: 7,
    windowId: 4,
    active: true,
    title: 'Private wallet',
    url: 'https://example.test/account/wallet',
    favIconUrl: 'https://example.test/private.ico',
  }];
  const result = await createChromiumCdpAdapter({ browserApi: api }).execute(
    'browser_tabs', {}, { scope, leasedTabIds: [7], signal: new AbortController().signal },
  );
  assert.deepEqual(result.tabs, [{
    id: 7,
    active: true,
    pinned: false,
    audible: false,
    title: '(restricted tab)',
    url: '(omitted by privacy guard)',
    favIconUrl: '',
    // Two windows each have an active tab; the window tells them apart.
    windowId: 4,
  }]);
});

test('Phase 6 adapters create and close owned tabs while Chromium alone groups task tabs', async () => {
  const { createChromiumCdpAdapter, createFirefoxWebExtensionAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const chrome = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, leasedTabIds: [7, 8], ownedTabIds: [7, 8], signal: new AbortController().signal };
  // The agent asking for a foreground tab changes nothing: the new tab opens in the background.
  assert.deepEqual(await chrome.execute('browser_tab_create', { url: 'https://example.test/new', active: true }, context), {
    tab: { id: 9, windowId: 4, active: false, url: 'https://example.test/new' },
    timedOut: false,
  });
  await chrome.execute('browser_tab_group', { tab_ids: [7, 8] }, context);
  await chrome.execute('browser_tab_ungroup', { tab_ids: [7, 8] }, context);
  await chrome.execute('browser_tab_close', { tab_id: 8 }, context);
  assert.deepEqual(chromium.calls.filter((call) => call[0].startsWith('tabs.')), [
    ['tabs.create', { url: 'https://example.test/new', active: false, windowId: 4 }],
    ['tabs.group', { tabIds: [7, 8] }],
    ['tabs.ungroup', [7, 8]],
    ['tabs.remove', 8],
  ]);
  await assert.rejects(chrome.execute('browser_tab_close', { tab_id: 99 }, context), /owned/i);

  const firefox = firefoxApis();
  const fox = createFirefoxWebExtensionAdapter({ browserApi: firefox.api });
  const foxCreated = await fox.execute('browser_tab_create', { url: 'https://example.test/new', active: true }, context);
  assert.equal(foxCreated.tab.id, 9);
  assert.equal(foxCreated.tab.active, false);
  assert.deepEqual(firefox.calls.filter((call) => call[0] === 'tabs.create'), [
    ['tabs.create', { url: 'https://example.test/new', active: false, windowId: 4 }],
  ]);
  await fox.execute('browser_tab_close', { tab_id: 8 }, context);
  await assert.rejects(fox.execute('browser_tab_group', { tab_ids: [7, 8] }, context), /not supported/i);
});

test('a new tab opens in the window its carrier is in now, and a switch brings that tab\'s window forward', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const get = chromium.api.tabs.get;
  // The person dragged the attached tab 7 into window 6 after attaching it in window 4.
  chromium.api.tabs.get = async (tabId) => (Number(tabId) === 7 ? { ...(await get(7)), windowId: 6 } : get(tabId));
  chromium.api.windows = {
    update: async (windowId, changes) => { chromium.calls.push(['windows.update', windowId, changes]); return { id: windowId }; },
  };
  const chrome = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, leasedTabIds: [7, 8], ownedTabIds: [7, 8], currentWindowId: 4, signal: new AbortController().signal };
  const created = await chrome.execute('browser_tab_create', { url: 'https://example.test/new' }, context);
  assert.equal(created.tab.windowId, 6);
  await chrome.execute('browser_tab_activate', { tab_id: 8 }, context);
  assert.deepEqual(chromium.calls.filter((call) => call[0] === 'tabs.create' || call[0].startsWith('windows.') || call[0] === 'tabs.update'), [
    ['tabs.create', { url: 'https://example.test/new', active: false, windowId: 6 }],
    ['tabs.update', 8, { active: true }],
    ['windows.update', 4, { focused: true }],
  ]);
});

test('Phase 6 inspection does not inject a page probe into restricted surfaces', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api, calls } = firefoxApis();
  api.tabs.get = async () => ({ id: 7, url: 'https://example.test/account/wallet', title: 'Wallet balance' });
  const inspected = await createFirefoxWebExtensionAdapter({ browserApi: api }).inspect({
    tabId: 7,
    frameId: 0,
    signal: new AbortController().signal,
  });
  // A restricted page's title is withheld everywhere, approval wording included.
  assert.deepEqual(inspected, {
    currentUrl: 'https://example.test/account/wallet',
    hasUnsavedContent: false,
    title: '',
  });
  assert.equal(calls.some((call) => call[0] === 'executeScript'), false);
});

test('Phase 2 light inspection reads only the tab URL and skips the page probe', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api, calls } = firefoxApis();
  api.tabs.get = async () => ({ id: 7, url: 'https://example.test/list', title: 'Reading list' });
  const adapter = createFirefoxWebExtensionAdapter({ browserApi: api });
  const light = await adapter.inspect({ tabId: 7, frameId: 0, signal: openSignal(), light: true });
  assert.deepEqual(light, { currentUrl: 'https://example.test/list', hasUnsavedContent: false, title: 'Reading list' });
  assert.equal(calls.some((call) => call[0] === 'executeScript'), false);
  await adapter.inspect({ tabId: 7, frameId: 0, signal: openSignal() });
  assert.equal(calls.some((call) => call[0] === 'executeScript'), true, 'the default probe still checks for unsaved content');
});

test('Firefox Phase 6 adapter runs only the truthful safe WebExtension subset', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api, calls } = firefoxApis();
  const adapter = createFirefoxWebExtensionAdapter({ browserApi: api });
  assert.equal(adapter.contract.id, CONTROLLER_ADAPTER_IDS.FIREFOX_WEBEXTENSION);
  assert.equal(adapter.contract.actions.includes('browser_click'), false);

  const snapshot = await adapter.execute('browser_snapshot', {}, { scope, signal: new AbortController().signal });
  assert.equal(snapshot.nodes[0].name, 'Search');
  await adapter.execute('browser_scroll', { direction: 'down' }, { scope, signal: new AbortController().signal });
  await adapter.execute('browser_navigate', { url: 'https://example.test/next' }, { scope, signal: new AbortController().signal });
  await adapter.execute('browser_back', {}, { scope, signal: new AbortController().signal });
  const screenshot = await adapter.execute('browser_screenshot', {}, { scope, signal: new AbortController().signal });
  const tabs = await adapter.execute('browser_tabs', {}, { scope, leasedTabIds: [7, 8], signal: new AbortController().signal });
  await adapter.execute('browser_tab_activate', { tab_id: 8 }, { scope, signal: new AbortController().signal });

  assert.equal(screenshot.dataUrl, 'data:image/png;base64,ZmFrZQ==');
  assert.equal(tabs.tabs.length, 2);
  assert.deepEqual(calls.map((call) => call[0]), [
    // The screenshot looks at the page's frames before the capture and again after it.
    'executeScript', 'executeScript', 'tabs.update', 'tabs.goBack', 'executeScript', 'captureVisibleTab', 'executeScript', 'tabs.update',
  ]);
  await assert.rejects(
    adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: new AbortController().signal }),
    /not supported/i,
  );
});

function mouseEvents(calls) {
  return calls
    .filter((call) => call[0] === 'command' && call[2] === 'Input.dispatchMouseEvent')
    .map((call) => call[3]);
}

test('Chromium click moves the pointer first and presses with the left button held', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const result = await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  assert.deepEqual(result, { status: 'clicked' });
  assert.deepEqual(mouseEvents(calls), [
    { type: 'mouseMoved', x: 20, y: 30, button: 'none', buttons: 0 },
    { type: 'mousePressed', x: 20, y: 30, button: 'left', buttons: 1, clickCount: 1 },
    { type: 'mouseReleased', x: 20, y: 30, button: 'left', buttons: 0, clickCount: 1 },
  ]);
  const hitTest = calls.find((call) => call[2] === 'DOM.getNodeForLocation');
  assert.deepEqual(hitTest[3], { x: 20, y: 30, includeUserAgentShadowDOM: true });
  assert.ok(commandMethods(calls).indexOf('DOM.getNodeForLocation') < commandMethods(calls).indexOf('Input.dispatchMouseEvent'));
});

test('Chromium click reports obscured when another element covers the point and still clicks', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 99 });
  chromium.handlers['DOM.resolveNode'] = ({ backendNodeId }) => ({ object: { objectId: `object-${backendNodeId}` } });
  let contained = false;
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: contained } });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal(), target: clickTarget };

  assert.deepEqual(await adapter.execute('browser_click', { ref: '@e1' }, context), { status: 'clicked', obscured: true });
  assert.equal(mouseEvents(chromium.calls).map((event) => event.type).join(), 'mouseMoved,mousePressed,mouseReleased');
  const contains = chromium.calls.find((call) => call[2] === 'Runtime.callFunctionOn');
  assert.equal(contains[3].objectId, 'object-44');
  assert.deepEqual(contains[3].arguments, [{ objectId: 'object-99' }]);
  assert.match(contains[3].functionDeclaration, /contains/);

  contained = true;
  assert.deepEqual(await adapter.execute('browser_click', { ref: '@e1' }, context), { status: 'clicked' }, 'a child of the target is not an obstruction');

  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 44 });
  assert.deepEqual(await adapter.execute('browser_click', { ref: '@e1' }, context), { status: 'clicked' });
});

test('Chromium exactTarget click presses nothing unless the point is on the checked control', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  let hits = [];
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: hits.length ? hits.shift() : 44 });
  chromium.handlers['DOM.resolveNode'] = ({ backendNodeId }) => ({ object: { objectId: `object-${backendNodeId}` } });
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: true } });
  const host = { nodeId: '1', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: 'Search' }, parentId: '0' };
  const page = { nodeId: '0', backendDOMNodeId: 1, role: { value: 'RootWebArea' } };
  const axAround = {
    44: [host],
    50: [page, host, { nodeId: '2', backendDOMNodeId: 49, role: { value: 'generic' }, ignored: true, parentId: '1' }, { nodeId: '3', backendDOMNodeId: 50, role: { value: 'image' }, parentId: '2' }],
    51: [page, host, { nodeId: '4', backendDOMNodeId: 51, role: { value: 'button' }, name: { value: 'Pay now' }, parentId: '1' }],
    99: [page, { nodeId: '5', backendDOMNodeId: 99, role: { value: 'StaticText' }, name: { value: 'Pay' }, parentId: '6' }, { nodeId: '6', backendDOMNodeId: 98, role: { value: 'button' }, name: { value: 'Pay' }, parentId: '0' }],
  };
  chromium.handlers['Accessibility.getPartialAXTree'] = ({ backendNodeId }) => ({ nodes: axAround[backendNodeId] || [] });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal(), target: clickTarget, exactTarget: true };
  const pressed = () => mouseEvents(chromium.calls).filter((event) => event.type === 'mousePressed').length;

  hits = [99];
  await assert.rejects(adapter.execute('browser_click', { ref: '@e1' }, context), { code: 'yolo_target_unverified' });
  assert.equal(mouseEvents(chromium.calls).length, 0, 'a Pay button covering the control is never touched, even when page script says it is inside');
  const ancestry = chromium.calls.filter((call) => call[2] === 'Accessibility.getPartialAXTree');
  assert.deepEqual(ancestry[0][3], { backendNodeId: 99, fetchRelatives: true });

  hits = [51];
  await assert.rejects(adapter.execute('browser_click', { ref: '@e1' }, context), { code: 'yolo_target_unverified' });
  assert.equal(mouseEvents(chromium.calls).length, 0, 'a Pay now button inside the Search host is its own control');

  hits = [44, 44, 99];
  await assert.rejects(adapter.execute('browser_click', { ref: '@e1' }, context), { code: 'yolo_target_unverified' });
  assert.equal(pressed(), 0, 'a cover that slides in after the pointer moved is not pressed');

  chromium.handlers['DOM.getNodeForLocation'] = () => { throw new Error('hit test unavailable'); };
  await assert.rejects(adapter.execute('browser_click', { ref: '@e1' }, context), { code: 'yolo_target_unverified' });
  await assert.rejects(adapter.execute('browser_click', { x: 5, y: 5 }, { scope, signal: openSignal(), exactTarget: true }), { code: 'yolo_target_unverified' });
  assert.equal(pressed(), 0);

  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 50 });
  assert.deepEqual(await adapter.execute('browser_click', { ref: '@e1' }, context), { status: 'clicked' }, 'an icon inside the control is the control');
  assert.equal(pressed(), 1);
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 99 });
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: false } });
  assert.deepEqual(
    await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget }),
    { status: 'clicked', obscured: true },
    'an approved click keeps today\'s behaviour',
  );
});

test('Chromium exactTarget click reads the control again right before it presses, so a renamed button is not pressed', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 44 });
  const names = ['Search', 'Search', 'Place order'];
  chromium.handlers['Accessibility.getPartialAXTree'] = ({ backendNodeId }) => ({
    nodes: backendNodeId === 44
      ? [{ nodeId: '1', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: names.length > 1 ? names.shift() : names[0] } }]
      : [],
  });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  await assert.rejects(
    adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget, exactTarget: true }),
    { code: 'yolo_target_unverified' },
  );
  assert.equal(mouseEvents(chromium.calls).filter((event) => event.type === 'mousePressed').length, 0);
  const reads = chromium.calls.filter((call) => call[2] === 'Accessibility.getPartialAXTree');
  assert.deepEqual(reads.at(-1)[3], { backendNodeId: 44, fetchRelatives: false });

  for (const name of ['', 'Оплатить', 'Pay 9 USD']) {
    names.splice(0, names.length, name);
    await assert.rejects(
      adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget, exactTarget: true }),
      { code: 'yolo_target_unverified' },
      name,
    );
  }
  names.splice(0, names.length, 'Search');
  assert.deepEqual(
    await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget, exactTarget: true }),
    { status: 'clicked' },
  );
});

test('Chromium exactTarget drag drops nothing on a control covering the destination', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = ({ x }) => ({ backendNodeId: x === 20 ? 44 : 99 });
  chromium.handlers['DOM.getBoxModel'] = ({ backendNodeId }) => (backendNodeId === 44
    ? { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } }
    : { model: { content: [100, 20, 120, 20, 120, 40, 100, 40] } });
  chromium.handlers['DOM.resolveNode'] = ({ backendNodeId }) => ({ object: { objectId: `object-${backendNodeId}` } });
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: true } });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  await assert.rejects(adapter.execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, {
    scope, signal: openSignal(), target: clickTarget, destination: { backendDOMNodeId: 45 }, exactTarget: true,
  }), { code: 'yolo_target_unverified' });
  assert.equal(mouseEvents(chromium.calls).filter((event) => event.type === 'mousePressed').length, 0);
});

test('Chromium exactTarget drag reads the destination again after the held move, so a drop area renamed to Delete gets no drop', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = ({ x }) => ({ backendNodeId: x === 20 ? 44 : 45 });
  chromium.handlers['DOM.getBoxModel'] = ({ backendNodeId }) => (backendNodeId === 44
    ? { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } }
    : { model: { content: [100, 20, 120, 20, 120, 40, 100, 40] } });
  let heldMoves = 0;
  let renamedTo = 'Delete';
  let destinationName = 'Projects';
  const sendCommand = chromium.api.debugger.sendCommand;
  chromium.api.debugger.sendCommand = async (target, method, params = {}) => {
    if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseMoved' && params.buttons === 1) {
      heldMoves += 1;
      if (heldMoves === 1) destinationName = renamedTo;
    }
    return sendCommand(target, method, params);
  };
  chromium.handlers['Accessibility.getPartialAXTree'] = ({ backendNodeId }) => {
    
    return {
      nodes: [{
        nodeId: String(backendNodeId), backendDOMNodeId: backendNodeId, role: { value: 'button' },
        name: { value: backendNodeId === 45 ? destinationName : 'Draft notes' },
      }],
    };
  };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal(), target: clickTarget, destination: { backendDOMNodeId: 45 }, exactTarget: true };
  await assert.rejects(adapter.execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, context), { code: 'yolo_target_unverified' });
  assert.ok(heldMoves >= 1, 'the destination is renamed while the pointer is held over it');
  const released = mouseEvents(chromium.calls).filter((event) => event.type === 'mouseReleased');
  assert.equal(released.filter((event) => event.x === 110).length, 0, 'nothing is released on the renamed destination');
  assert.deepEqual(released.map((event) => event.x), [-50], 'the held drag is let go off the page');

  renamedTo = 'Projects';
  destinationName = 'Projects';
  heldMoves = 0;
  chromium.calls.length = 0;
  assert.deepEqual(await adapter.execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, context), { status: 'dragged' });
  assert.equal(mouseEvents(chromium.calls).filter((event) => event.type === 'mouseReleased' && event.x === 110).length, 1);
});

test('Chromium click never fails because the hit test failed', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = () => { throw new Error('hit test unavailable'); };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const result = await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  assert.deepEqual(result, { status: 'clicked' });
  assert.equal(mouseEvents(chromium.calls).length, 3);
});

test('Chromium coordinate clicks report no obscured state; their one hit test only looks for a new-tab link', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const result = await createChromiumCdpAdapter({ browserApi: api }).execute('browser_click', { x: 25.4, y: 35 }, { scope, signal: openSignal() });
  assert.deepEqual(result, { status: 'clicked' });
  assert.equal(calls.filter((call) => call[2] === 'DOM.getNodeForLocation').length, 3, 'the early look, then the last look before the pointer moves and before it presses');
  assert.deepEqual(mouseEvents(calls).map(({ type, buttons }) => [type, buttons]), [
    ['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 0],
  ]);
});

// A minimal element: the reads clickTargetOpensNewTab makes.
function fakeElement(tag, attributes = {}, parentElement = null, extra = {}) {
  const values = new Map(Object.entries(attributes));
  return {
    nodeType: 1,
    localName: tag,
    parentElement,
    getAttribute: (name) => (values.has(name) ? values.get(name) : null),
    ...extra,
  };
}

test('the background-tab modifier is Cmd on macOS and Ctrl on Windows and Linux', async () => {
  const { backgroundTabModifierFor } = await adaptersModule();
  // CDP modifier bits: Ctrl is 2, Meta (Cmd) is 4.
  assert.equal(backgroundTabModifierFor('macOS'), 4);
  assert.equal(backgroundTabModifierFor('MacIntel'), 4, 'navigator.platform on a Mac');
  for (const platform of ['Windows', 'Win32', 'Linux', 'Linux x86_64', 'Chrome OS', '']) {
    assert.equal(backgroundTabModifierFor(platform), 2, `${platform || 'an unknown platform'} uses Ctrl`);
  }
});

test('a click counts as opening a new tab when the link or submit it lands on targets another browsing context', async () => {
  const { clickTargetOpensNewTab } = await adaptersModule();
  const blankLink = fakeElement('a', { target: '_blank', href: '/next' });
  assert.equal(clickTargetOpensNewTab(blankLink), true);
  assert.equal(clickTargetOpensNewTab(fakeElement('span', {}, blankLink)), true, 'a click on the link text');
  assert.equal(clickTargetOpensNewTab({ nodeType: 3, parentElement: blankLink }), true, 'a text node inside the link');
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { target: '_BLANK' })), true, 'target names are case-insensitive');
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { target: 'reports' })), true, 'a named window');
  for (const target of ['_self', '_top', '_parent', '  ']) {
    assert.equal(clickTargetOpensNewTab(fakeElement('a', { target })), false, `target "${target}" stays in the tab`);
  }
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { href: '/next' })), false, 'a link without a target');
  assert.equal(clickTargetOpensNewTab(fakeElement('div', { target: '_blank' })), false, 'only links and submits count');
  assert.equal(clickTargetOpensNewTab(null), false);

  const newTabForm = { getAttribute: (name) => (name === 'target' ? '_blank' : null) };
  const sameTabForm = { getAttribute: () => null };
  assert.equal(clickTargetOpensNewTab(fakeElement('button', {}, null, { form: newTabForm })), true, 'a button submits by default');
  assert.equal(clickTargetOpensNewTab(fakeElement('button', { type: 'submit' }, null, { form: newTabForm })), true);
  assert.equal(clickTargetOpensNewTab(fakeElement('input', { type: 'submit' }, null, { form: newTabForm })), true);
  assert.equal(clickTargetOpensNewTab(fakeElement('input', { type: 'image' }, null, { form: newTabForm })), true);
  assert.equal(clickTargetOpensNewTab(fakeElement('button', { formtarget: '_blank' }, null, { form: sameTabForm })), true, 'a formtarget on the button');
  assert.equal(clickTargetOpensNewTab(fakeElement('button', { formtarget: '_self' }, null, { form: newTabForm })), false, 'a formtarget overrides the form');
  assert.equal(clickTargetOpensNewTab(fakeElement('button', { type: 'button' }, null, { form: newTabForm })), false, 'a button that does not submit');
  assert.equal(clickTargetOpensNewTab(fakeElement('input', { type: 'text' }, null, { form: newTabForm })), false);
  assert.equal(clickTargetOpensNewTab(fakeElement('button', {}, null, { form: null })), false, 'nothing is submitted without a form');
  assert.equal(clickTargetOpensNewTab(fakeElement('button', {}, null, { form: sameTabForm })), false);
});

test('the in-page check is self-contained: its serialized source answers the same in an empty context', async () => {
  const { clickTargetOpensNewTab } = await adaptersModule();
  // The click path sends this source to the page, where no module binding exists: evaluate it in an empty context.
  const inPage = vm.runInNewContext(`(${clickTargetOpensNewTab.toString()})`, {});
  const link = fakeElement('a', { target: '_blank' });
  assert.equal(inPage(fakeElement('span', {}, link)), true);
  assert.equal(inPage(fakeElement('a', { target: '_self' })), false);
  // The base-target lookup and the shadow-root walk need no module scope either.
  assert.equal(inPage(fakeElement('a', { href: '/next' }, null, { ownerDocument: { querySelector: () => ({ getAttribute: () => '_blank' }) } })), true);
  assert.equal(inPage(fakeElement('span', {}, null, { getRootNode: () => ({ nodeType: 11, host: link }) })), true);
});

test('a click on a link that opens a new tab carries the modifier for the host platform; other clicks do not', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  // Node 44 is a link that opens a new tab; node 45 is an ordinary button.
  chromium.handlers['DOM.resolveNode'] = ({ backendNodeId }) => ({ object: { objectId: `object-${backendNodeId}` } });
  chromium.handlers['Runtime.callFunctionOn'] = ({ objectId }) => ({ result: { value: objectId === 'object-44' } });
  const signal = openSignal();
  const linux = createChromiumCdpAdapter({ browserApi: chromium.api, hostPlatform: 'Linux x86_64' });
  await linux.execute('browser_click', { ref: '@e1' }, { scope, signal, target: { backendDOMNodeId: 44 } });
  await linux.execute('browser_click', { ref: '@e2' }, { scope, signal, target: { backendDOMNodeId: 45 } });
  const mac = createChromiumCdpAdapter({ browserApi: chromium.api, hostPlatform: 'macOS' });
  await mac.execute('browser_click', { ref: '@e1' }, { scope, signal, target: { backendDOMNodeId: 44 } });
  const events = mouseEvents(chromium.calls);
  const modifiersOf = (type) => events.filter((event) => event.type === type).map((event) => event.modifiers ?? null);
  assert.deepEqual(modifiersOf('mousePressed'), [2, null, 4]);
  assert.deepEqual(modifiersOf('mouseReleased'), [2, null, 4], 'the release matches the press, so it is one ctrl-click');
  assert.ok(events.filter((event) => event.type === 'mouseMoved').every((event) => !('modifiers' in event)));
});

test('a coordinate click that lands on a new-tab link is sent with the modifier too', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 44 });
  chromium.handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'object-44' } });
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: true } });
  await createChromiumCdpAdapter({ browserApi: chromium.api, hostPlatform: 'Windows' })
    .execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() });
  const press = mouseEvents(chromium.calls).find((event) => event.type === 'mousePressed');
  assert.equal(press.modifiers, 2);
});

test('a new-tab check that fails never blocks the click, which goes out as a plain click', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'object-44' } });
  chromium.handlers['Runtime.callFunctionOn'] = () => { throw new Error('Execution context was destroyed.'); };
  const result = await createChromiumCdpAdapter({ browserApi: chromium.api, hostPlatform: 'Linux' })
    .execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: { backendDOMNodeId: 44 } });
  assert.deepEqual(result, { status: 'clicked' });
  assert.deepEqual(mouseEvents(chromium.calls).map((event) => [event.type, 'modifiers' in event]), [
    ['mouseMoved', false], ['mousePressed', false], ['mouseReleased', false],
  ]);
});

test('a ref click whose centre is covered by a new-tab link is sent with the modifier, since the click lands on the link', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  // Node 44 is the image the ref names; node 46, a link to a new tab, covers its centre.
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 46 });
  chromium.handlers['DOM.resolveNode'] = ({ backendNodeId }) => ({ object: { objectId: `object-${backendNodeId}` } });
  // The containment check passes an argument; the new-tab check asks about one node only.
  chromium.handlers['Runtime.callFunctionOn'] = ({ objectId, arguments: args }) => ({ result: { value: !args && objectId === 'object-46' } });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, hostPlatform: 'Linux' });
  assert.deepEqual(await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget }), { status: 'clicked', obscured: true });
  assert.equal(chromium.calls.filter((call) => call[2] === 'DOM.getNodeForLocation').length, 3, 'the early hit test serves both the obscured check and the new-tab check; two more judge the frame again');
  assert.deepEqual(mouseEvents(chromium.calls).map((event) => [event.type, event.modifiers ?? null]), [
    ['mouseMoved', null], ['mousePressed', 2], ['mouseReleased', 2],
  ]);

  // A covering element that is not a link leaves the click as it was.
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 47 });
  const before = chromium.calls.length;
  await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  assert.deepEqual(mouseEvents(chromium.calls.slice(before)).map((event) => 'modifiers' in event), [false, false, false]);
});

test('a link or form with no target attribute takes the target of the document base element', async () => {
  const { clickTargetOpensNewTab } = await adaptersModule();
  // A document with a <base target> of the given value, or no base element at all.
  const documentWithBase = (target) => ({
    querySelector: (selector) => (target !== undefined && selector === 'base[target]'
      ? { getAttribute: (name) => (name === 'target' ? target : null) }
      : null),
  });
  const blankBase = documentWithBase('_blank');
  const link = fakeElement('a', { href: '/next' }, null, { ownerDocument: blankBase });
  assert.equal(clickTargetOpensNewTab(link), true, 'a link without a target follows the base');
  assert.equal(clickTargetOpensNewTab(fakeElement('span', {}, link, { ownerDocument: blankBase })), true, 'a click on its text');
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { target: '_self' }, null, { ownerDocument: blankBase })), false, 'the link\'s own target wins over the base');
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { href: '/next' }, null, { ownerDocument: documentWithBase('_self') })), false, 'a base that keeps the tab');
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { href: '/next' }, null, { ownerDocument: documentWithBase() })), false, 'no base element');
  assert.equal(clickTargetOpensNewTab(fakeElement('a', { href: '/next' })), false, 'a node without an owner document');

  const formWithoutTarget = { getAttribute: () => null };
  assert.equal(clickTargetOpensNewTab(fakeElement('button', {}, null, { form: formWithoutTarget, ownerDocument: blankBase })), true, 'a submit button in a form with no target follows the base');
  const formWithTarget = { getAttribute: (name) => (name === 'target' ? '_self' : null) };
  assert.equal(clickTargetOpensNewTab(fakeElement('button', {}, null, { form: formWithTarget, ownerDocument: blankBase })), false, 'the form\'s own target wins over the base');
});

test('the new-tab check walks out of a shadow root through its host, so a node in a shadow tree inside a new-tab link counts', async () => {
  const { clickTargetOpensNewTab } = await adaptersModule();
  const link = fakeElement('a', { target: '_blank', href: '/next' });
  // A custom element in the light DOM of the link hosts a shadow root. The clicked node sits inside that root, where parentElement is null.
  const inShadowRoot = (host) => ({ getRootNode: () => ({ nodeType: 11, host }) });
  assert.equal(clickTargetOpensNewTab(fakeElement('span', {}, null, inShadowRoot(fakeElement('x-card', {}, link)))), true);
  assert.equal(clickTargetOpensNewTab({ nodeType: 3, parentElement: null, ...inShadowRoot(fakeElement('x-card', {}, link)) }), true, 'a text node directly in the shadow root');
  const sameTabLink = fakeElement('a', { target: '_self', href: '/next' });
  assert.equal(clickTargetOpensNewTab(fakeElement('span', {}, null, inShadowRoot(fakeElement('x-card', {}, sameTabLink)))), false, 'a host in a link that stays in its tab');
  assert.equal(clickTargetOpensNewTab(fakeElement('span', {}, null, { getRootNode: () => ({ nodeType: 9 }) })), false, 'a node under the document has no host to walk to');
  assert.equal(clickTargetOpensNewTab(fakeElement('span', {}, null, { getRootNode: () => ({ nodeType: 11 }) })), false, 'a fragment root without a host');
});

test('an area with an href counts as a link, with its own target or the base target', async () => {
  const { clickTargetOpensNewTab } = await adaptersModule();
  assert.equal(clickTargetOpensNewTab(fakeElement('area', { href: '/next', target: '_blank' })), true);
  assert.equal(clickTargetOpensNewTab(fakeElement('area', { href: '/next', target: '_self' })), false);
  assert.equal(clickTargetOpensNewTab(fakeElement('area', { href: '/next' })), false, 'no target and no base');
  assert.equal(clickTargetOpensNewTab(fakeElement('area', { target: '_blank' })), false, 'an area without an href is not a link');
  const blankBase = { querySelector: (selector) => (selector === 'base[target]' ? { getAttribute: () => '_blank' } : null) };
  assert.equal(clickTargetOpensNewTab(fakeElement('area', { href: '/next' }, null, { ownerDocument: blankBase })), true, 'an area with no target follows the base');
});

async function selectFixture(labels = ['Old', 'Blue', 'Green']) {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  class HTMLSelectElement {
    tagName = 'SELECT';
    multiple = true;
    isConnected = true;
    attributes = { 'aria-label': 'Colours' };
    labels = [];
    getAttribute(name) { return this.attributes[name] ?? null; }
    getRootNode() { return { getElementById: id => this.references?.[id] }; }
    checkVisibility({ checkOpacity, checkVisibilityCSS, contentVisibilityAuto }) {
      assert.ok(checkOpacity && checkVisibilityCSS && contentVisibilityAuto);
      return this.parentElement?.style?.display !== 'none';
    }
    closest(selector) {
      return selector.includes('[hidden]') && this.parentElement?.hidden ? this.parentElement : null;
    }
    getBoundingClientRect() { return { width: 100, height: 80 }; }
    matches(selector) { return selector === ':disabled' && !!this.disabled; }
    options = labels.map((label, i) => ({
      label, text: `text-${i}`, value: `id-${i}`, selected: i === 0,
      matches(selector) { return selector === ':disabled' && !!(this.disabled || this.groupDisabled); },
      closest() { return null; },
    }));
    dispatchEvent(event) { events.push([event.type, event.bubbles, selected()]); }
  }
  const control = new HTMLSelectElement();
  const ax = { backendDOMNodeId: 44, role: { value: 'listbox' }, name: { value: 'Colours' } };
  chromium.handlers['Accessibility.getPartialAXTree'] = () => ({ nodes: [ax] });
  const selected = () => control.options.filter((option) => option.selected).map((option) => option.label);
  const document = {};
  control.ownerDocument = document;
  chromium.handlers['Page.createIsolatedWorld'] = () => ({ executionContextId: 73 });
  chromium.handlers['DOM.resolveNode'] = ({ executionContextId }) => ({ object: { objectId: executionContextId === 73 ? 'isolated-44' : 'page-44' } });
  chromium.handlers['Runtime.callFunctionOn'] = async (params) => {
    const getComputedStyle = (node) => node.style || {};
    const fn = vm.runInNewContext(`(${params.functionDeclaration})`, { HTMLSelectElement, Event, getComputedStyle, document, setTimeout });
    return { result: { value: await fn.apply(control, params.arguments.map((arg) => arg.value)) } };
  };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal(), target: clickTarget };
  const approve = () => adapter.describeTarget({ ...context, multiSelect: true });
  const dispatch = (args, expectedSelect) => adapter.execute('browser_select', { ref: '@e1', ...args }, { ...context, expectedSelect });
  const select = async args => dispatch(args, args.values ? await approve() : null);
  return { control, select, events, selected, chromium, adapter, approve, context, ax, dispatch };
}

test('multi-select isolates both reads and the write in the target frame', async () => {
  for (const frameId of ['MAIN', 'CHILD']) {
    const { chromium, context, select, selected } = await selectFixture();
    if (frameId === 'CHILD') {
      context.target = { ...clickTarget, frameId: '1' }; // Public refs use short keys, not CDP frame IDs.
      chromium.handlers['DOM.getDocument'] = () => ({ root: { children: [{ backendNodeId: 10, frameId,
        contentDocument: { documentURL: 'https://example.test/frame', children: [{ backendNodeId: 44 }] } }] } });
    }
    const invoke = chromium.handlers['Runtime.callFunctionOn'];
    chromium.handlers['Runtime.callFunctionOn'] = params => {
      assert.equal(params.objectId, 'isolated-44');
      return invoke(params);
    };
    await select({ values: ['Blue', 'Green'] });
    assert.deepEqual(selected(), ['Blue', 'Green']);
    const worlds = chromium.calls.filter(call => call[2] === 'Page.createIsolatedWorld');
    assert.deepEqual(worlds.map(call => call[3].frameId), [frameId, frameId]);
    assert.ok(worlds.every(call => !call[3].grantUniveralAccess));
  }
});

test('multi-select refuses missing frame, invalid isolated context or another document', async () => {
  for (const mode of ['frame', 'context', 'document']) {
    const { chromium, control, select, events } = await selectFixture();
    if (mode === 'frame') chromium.handlers['Page.getFrameTree'] = () => ({});
    if (mode === 'context') chromium.handlers['Page.createIsolatedWorld'] = () => ({ executionContextId: 0 });
    if (mode === 'document') control.ownerDocument = {};
    await assert.rejects(select({ values: ['Blue', 'Green'] }), { code: 'stale_ref' });
    assert.deepEqual(events, []);
    if (mode !== 'document') assert.ok(!chromium.calls.some(call => call[2] === 'DOM.resolveNode'));
  }
});

test('multi-select cancellation releases the group once without retry or reattachment', async () => {
  const { chromium, context, approve } = await selectFixture();
  const controller = new AbortController();
  context.signal = controller.signal;
  chromium.handlers['DOM.resolveNode'] = () => {
    controller.abort(new Error('stop selection'));
    return { object: { objectId: 'isolated-44' } };
  };
  chromium.handlers['Runtime.releaseObjectGroup'] = () => { throw new Error('Debugger is not attached to the tab'); };
  await assert.rejects(approve(), /stop selection/);
  const group = chromium.calls.find(call => call[2] === 'DOM.resolveNode')[3].objectGroup;
  assert.ok(group);
  assert.deepEqual(chromium.calls.filter(call => call[2] === 'Runtime.releaseObjectGroup').map(call => call[3]), [{ objectGroup: group }]);
  assert.equal(chromium.calls.filter(call => call[0] === 'attach').length, 1);
  assert.ok(!chromium.calls.some(call => call[2] === 'Runtime.callFunctionOn'));
});

test('multi-select never releases a group in a replacement session', async () => {
  const { chromium, adapter, approve } = await selectFixture();
  chromium.handlers['DOM.resolveNode'] = async () => {
    chromium.handlers['Accessibility.getFullAXTree'] = () => {
      delete chromium.handlers['Accessibility.getFullAXTree'];
      throw new Error('Debugger is not attached to the tab with id: 7.');
    };
    await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
    return { object: { objectId: 'isolated-44' } };
  };
  await assert.rejects(approve(), { code: 'debugger_detached' });
  assert.equal(chromium.calls.filter(call => call[0] === 'attach').length, 2);
  assert.ok(!chromium.calls.some(call => ['Runtime.callFunctionOn', 'Runtime.releaseObjectGroup'].includes(call[2])));
});

test('Chromium snapshot through background approval binds a long private AX suffix and DOM evidence', async () => {
  const { createBrowserControlExecutor } = await import('../extension/lib/browser-control-executor.mjs');
  const { createBrowserControlApprovalStore } = await import('../extension/lib/browser-control-safety.mjs');
  const { createBrowserControlRefStore } = await import('../extension/lib/browser-control-refs.mjs');
  const { withBrowserControlIndicator } = await import('../extension/lib/browser-control-indicators.mjs');
  for (const mode of ['stable', 'sensitive', 'sensitive-dom', 'oversize', 'renamed', 'last-moment', 'invisible']) {
    const { adapter, control, chromium, ax, events } = await selectFixture();
    ax.name.value = 'A'.repeat(550) + (mode === 'sensitive' ? ' OTP' : 'PrivateSuffix');
    control.attributes.id = mode === 'sensitive-dom' ? 'PrivateDescriptor OTP' : 'PrivateDescriptor';
    if (mode === 'invisible') control.style = { opacity: '0' };
    if (mode === 'oversize') control.attributes.title = 'A'.repeat(4097);
    chromium.handlers['Accessibility.getFullAXTree'] = () => ({ nodes: [ax] });
    const messages = [];
    const wrapped = withBrowserControlIndicator({ adapter, tabsApi: { async sendMessage(_, message) {
      messages.push(message);
      if (message.action !== 'browser_select' || message.phase !== 'start') return;
      if (mode === 'renamed') ax.name.value += 'Changed';
      if (mode === 'last-moment') chromium.handlers['Accessibility.getPartialAXTree'] = () => {
        control.attributes.id = 'Changed';
        return { nodes: [ax] };
      };
    } } });
    const approvals = createBrowserControlApprovalStore();
    const refs = createBrowserControlRefStore();
    const executor = createBrowserControlExecutor({ adapter: { ...wrapped, settle: undefined }, approvals, refs });
    const context = {
      scope: { ...scope, controllerId: 'c', leaseOwnerId: 'c', leaseId: 'l', documentGeneration: 1 },
      backgroundTask: true,
      onApprovalRequest(approval) {
        messages.push(...approvals.pending());
        approvals.grant(approval);
      },
    };
    const run = (action, args) => executor.execute({ command_id: action, action, arguments: args,
      tab_id: scope.tabId, frame_id: 0, document_generation: 1 }, context);
    const snapshot = await run('browser_snapshot', {});
    assert.equal(snapshot.ok, true);
    const result = await run('browser_select', { ref: '@e1', values: ['Blue', 'Green'] });
    assert.equal(result.ok, mode === 'stable', JSON.stringify(result));
    if (mode === 'invisible') assert.equal(result.error.code, 'unsupported_for_ref', JSON.stringify(result));
    assert.equal(messages.filter(m => m.approvalId).length, mode.startsWith('sensitive') || mode === 'oversize' ? 0 : 1);
    assert.equal(events.length, mode === 'stable' ? 2 : 0);
    assert.doesNotMatch(JSON.stringify({ messages, result, snapshot }), /PrivateSuffix|PrivateDescriptor|Blue|Green/);
  }
});

test('Cyrillic street picker replaces the visible selection and refuses hidden backing fields', async () => {
  const streets = ['СТАРА', 'ЈЕВРЕЈСКА', 'ПАСТЕРОВА', 'ЈЕВРЕЈСКА 2'];
  const { control, ax, selected, select, events } = await selectFixture(streets);
  ax.name.value = control.attributes['aria-label'] = 'Улица';
  const values = streets.slice(1, 3);
  await select({ values });
  assert.deepEqual(selected(), values);
  assert.deepEqual(events, [['input', true, values], ['change', true, values]]);
  control.parentElement = { style: { display: 'none' } };
  await assert.rejects(select({ values: streets.slice(2) }), { code: 'select_not_visible' });
  assert.deepEqual(selected(), values);
  assert.equal(events.length, 2);
});

test('Chromium rejects renamed multi-selects after indicator waits without writing', async () => {
  const { withBrowserControlIndicator } = await import('../extension/lib/browser-control-indicators.mjs');
  for (const change of [
    (control) => { control.attributes.name = 'Different'; },
    (control) => { control.attributes.name = 'a'; control.attributes.id = 'b c'; },
    (_, ax) => { ax.name.value += 'Different'; },
    (_, ax) => { ax.role.value = 'combobox'; },
    (_, ax) => { ax.backendDOMNodeId = 45; },
    (_, ax) => { ax.properties = [{ name: 'autocomplete', value: { value: 'cc-number' } }]; },
  ]) {
    const { adapter, approve, context, control, ax, events, selected } = await selectFixture();
    control.attributes.name = 'a b'; control.attributes.id = 'c';
    ax.name.value = `${'A'.repeat(550)}Suffix`;
    const expectedSelect = await approve();
    const wrapped = withBrowserControlIndicator({ adapter, tabsApi: { async sendMessage(_, message) {
      if (message.phase === 'start') change(control, ax);
    } } });
    await assert.rejects(wrapped.execute('browser_select', { values: ['Blue', 'Green'] }, { ...context, expectedSelect }), /multi-select/);
    assert.deepEqual(events, []);
    assert.deepEqual(selected(), ['Old']);
  }
});

test('Chromium select replaces the set by visible labels before one bubbling event pair', async () => {
  const { select, events, selected } = await selectFixture();
  assert.deepEqual(await select({ values: ['Green', 'Blue'] }), { status: 'selected' });
  assert.deepEqual(selected(), ['Blue', 'Green']);
  assert.deepEqual(events, [['input', true, ['Blue', 'Green']], ['change', true, ['Blue', 'Green']]]);
});

test('Chromium select rejects malformed or mixed values before accessing the node', async () => {
  const { dispatch: select, chromium } = await selectFixture();
  await assert.rejects(select({ values: ['Blue', 'Green'] }), /multi-select/);
  for (const values of [null, 'Blue', [], ['Blue'], ['Blue', 'Blue'], ['Blue', '  '], ['Blue', 1],
    ['Blue', 'x'.repeat(129)], Array.from({ length: 21 }, (_, i) => String(i))]) {
    await assert.rejects(select({ values }), /values/);
  }
  for (const key of ['value', 'option', 'index', 'label']) {
    await assert.rejects(select({ values: ['Blue', 'Green'], [key]: key === 'index' ? 0 : '' }), /values/);
    await assert.rejects(select({ [key]: [key === 'index' ? 1 : 'Blue'] }), /values/);
  }
  assert.ok(!commandMethods(chromium.calls).includes('DOM.resolveNode'));
});

test('Chromium select preflights the native control and every exact visible match before writing', async () => {
  for (const invalidate of [
    node => Object.setPrototypeOf(node, null),
    node => { node.parentElement = { style: { display: 'none' } }; },
    node => { node.parentElement = { hidden: true }; },
    node => { node.checkVisibility = undefined; },
    node => { node.checkVisibility = () => { throw new Error('unavailable'); }; },
    node => { node.getBoundingClientRect = () => ({ width: 0, height: 20 }); },
    node => { node.options[2].closest = () => ({ disabled: true }); },
    node => { node.multiple = false; },
    node => { node.disabled = true; },
    node => { node.matches = () => true; },
    node => { node.isConnected = false; },
    node => { node.options[2].disabled = true; },
    node => { node.options[2].groupDisabled = true; },
    node => { node.options[0].disabled = true; },
    node => { node.options[2].closest = selector => selector.includes('[hidden]') ? { hidden: true } : null; },
    node => { node.options[2].style = { opacity: '0' }; },
    node => { node.options[2].hidden = true; },
    node => { node.options[2].style = { display: 'none' }; },
    node => { node.options.push({ ...node.options[2] }); },
    node => { Object.assign(node.options[2], { label: 'green', text: 'Green', value: 'Green' }); },
    node => { node.options[2].label = 'Green '; },
  ]) {
    const { control, select, events } = await selectFixture();
    invalidate(control);
    let writes = 0;
    for (const option of control.options) {
      const selected = option.selected;
      Object.defineProperty(option, 'selected', { get: () => selected, set() { writes++; } });
    }
    await assert.rejects(select({ values: ['Blue', 'Green'] }), /multi-select/, String(invalidate));
    assert.equal(writes, 0);
    assert.deepEqual(events, []);
  }
});

test('Chromium select refuses sensitive DOM evidence, including changes after inspection, before any write', async () => {
  for (const repurpose of [
    node => { node.attributes.autocomplete = 'cc-exp-month'; },
    node => { node.attributes.name = 'password'; },
    node => { node.attributes['aria-label'] = 'Verification code'; },
    node => { node.labels = [{ textContent: 'Payment' }]; },
    node => {
      node.attributes['aria-labelledby'] = 'title';
      node.references = { title: { textContent: 'API key' } };
    },
    node => {
      let reads = 0;
      Object.defineProperty(node.attributes, 'title', { get: () => ++reads === 1 ? 'Colours' : 'OTP' });
    },
  ]) {
    const { select, control, events } = await selectFixture();
    repurpose(control);
    let writes = 0;
    for (const option of control.options) Object.defineProperty(option, 'selected', { set() { writes++; } });
    await assert.rejects(select({ values: ['Blue', 'Green'] }), /multi-select/);
    assert.equal(writes, 0, String(repurpose));
    assert.deepEqual(events, []);
  }
});

test('Chromium select rejects a changed selection or detached target after events without retrying', async () => {
  for (const reset of [
    node => { node.options[1].selected = false; },
    node => queueMicrotask(() => { node.options[1].selected = false; }),
    node => { node.options[0].selected = true; },
    node => { node.options[1].label = 'Other'; },
    node => { node.options.pop(); },
    node => { node.isConnected = false; },
  ]) {
    const { control, select, events } = await selectFixture();
    const dispatch = control.dispatchEvent.bind(control);
    control.dispatchEvent = (event) => {
      dispatch(event);
      if (event.type === 'change') queueMicrotask(() => reset(control));
    };
    await assert.rejects(select({ values: ['Blue', 'Green'] }), /multi-select/);
    assert.deepEqual(events.map(([type]) => type), ['input', 'change']);
  }
});

test('Chromium select accepts 20 labels up to 128 characters and requires a positive CDP result', async () => {
  const values = Array.from({ length: 20 }, (_, i) => String(i).padStart(128, 'x'));
  const { select, selected, chromium } = await selectFixture(['Old', ...values]);
  await select({ values });
  assert.deepEqual(selected(), values);
  assert.equal(chromium.calls.findLast(call => call[2] === 'Runtime.callFunctionOn')[3].awaitPromise, true);
  const inspect = chromium.handlers['Runtime.callFunctionOn'];
  chromium.handlers['Runtime.callFunctionOn'] = params => params.awaitPromise ? {} : inspect(params);
  await assert.rejects(select({ values }), /multi-select/);
  chromium.handlers['Runtime.callFunctionOn'] = params => params.awaitPromise ? { exceptionDetails: {}, result: { value: true } } : inspect(params);
  await assert.rejects(select({ values }), /multi-select/);
  chromium.handlers['DOM.resolveNode'] = () => ({});
  await assert.rejects(select({ values }), /multi-select/);
});

test('Chromium select preserves scalar value, option text, index and blur behavior', async () => {
  const { control, select, events } = await selectFixture();
  control.multiple = false;
  for (const [args, index] of [[{ value: 'id-1' }, 1], [{ option: 'text-2' }, 2], [{ index: 0 }, 0]]) {
    assert.deepEqual(await select(args), { status: 'selected' });
    assert.equal(control.selectedIndex, index);
    assert.deepEqual(events.splice(0).map(([type]) => type), ['input', 'change', 'blur']);
  }
});

test('Chromium type clears the field by default and appends only when clear is false', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'object-44' } });
  chromium.handlers['Runtime.callFunctionOn'] = (params) => (/activeElement/.test(params.functionDeclaration) ? { result: { value: { held: true, frame: false } } } : {});
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal(), target: clickTarget };

  assert.deepEqual(await adapter.execute('browser_type', { ref: '@e1', text: 'replacement' }, context), { status: 'typed' });
  assert.deepEqual(commandMethods(chromium.calls).filter((method) => method !== 'DOM.enable'), [
    'DOM.focus', 'DOM.resolveNode', 'Runtime.callFunctionOn', 'Runtime.callFunctionOn', 'Input.insertText', 'Runtime.callFunctionOn',
  ]);
  // Clear the field, check that focus is still on it, insert, then the input and change events.
  const [clear, check, , events] = chromium.calls.filter((call) => call[2] === 'Runtime.callFunctionOn' || call[2] === 'Input.insertText');
  assert.match(clear[3].functionDeclaration, /\.select\(\)/);
  assert.match(clear[3].functionDeclaration, /isContentEditable/);
  assert.match(clear[3].functionDeclaration, /selectNodeContents/);
  assert.match(check[3].functionDeclaration, /activeElement/);
  assert.match(events[3].functionDeclaration, /"input"/);

  chromium.calls.length = 0;
  await adapter.execute('browser_type', { ref: '@e1', text: 'more', clear: false }, context);
  assert.deepEqual(commandMethods(chromium.calls), ['DOM.focus', 'DOM.resolveNode', 'Runtime.callFunctionOn', 'Input.insertText', 'Runtime.callFunctionOn']);
  const last = chromium.calls.at(-1);
  assert.match(last[3].functionDeclaration, /"input"/);
  assert.doesNotMatch(JSON.stringify(chromium.calls), /select\(\)/);
  assert.equal(chromium.calls.find((call) => call[2] === 'Input.insertText')[3].text, 'more');
});

function keyEventsFrom(calls) {
  return calls.filter((call) => call[2] === 'Input.dispatchKeyEvent').map((call) => call[3]);
}

test('Chromium Enter sends a carriage-return text so implicit form submission fires', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  await adapter.execute('browser_press', { key: 'Enter' }, { scope, signal: openSignal() });
  await adapter.execute('browser_press', { key: 'Return' }, { scope, signal: openSignal() });
  await adapter.execute('browser_press', { key: 'Escape' }, { scope, signal: openSignal() });
  const events = keyEventsFrom(calls);
  assert.deepEqual(events[0], {
    type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 0, text: '\r', unmodifiedText: '\r',
  });
  assert.deepEqual(events[1], { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 0 });
  assert.equal(events[2].text, '\r', 'Return is Enter');
  assert.equal(events[4].type, 'rawKeyDown', 'keys without text use rawKeyDown');
  assert.equal('text' in events[4], false);
});

test('Chromium press accepts modifier combos in the key and keeps the modifiers option', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const press = (args) => adapter.execute('browser_press', args, { scope, signal: openSignal() });

  await press({ key: 'Control+a' });
  await press({ key: 'Meta+a' });
  await press({ key: 'Shift+Tab' });
  await press({ key: 'a' });
  await press({ key: 'Shift+a' });
  await press({ key: 'k', modifiers: ['ctrl', 'shift'] });
  await press({ key: 'Control+Shift+ArrowLeft' });
  await press({ key: 'Control++' });
  await press({ key: ' ' });
  const downs = keyEventsFrom(calls).filter((event) => event.type !== 'keyUp');

  assert.deepEqual(downs[0], { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  assert.deepEqual(downs[1], {
    type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4, commands: ['selectAll'],
  });
  assert.deepEqual(downs[2], { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  assert.deepEqual(downs[3], {
    type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 0, text: 'a', unmodifiedText: 'a',
  });
  assert.equal(downs[4].text, 'A');
  assert.equal(downs[4].modifiers, 8);
  assert.equal(downs[5].modifiers, 10);
  assert.equal(downs[5].type, 'rawKeyDown');
  assert.equal(downs[6].key, 'ArrowLeft');
  assert.equal(downs[6].modifiers, 10);
  assert.equal(downs[7].key, '+');
  assert.equal(downs[7].modifiers, 2);
  assert.equal(downs[8].key, ' ');
  assert.equal(downs[8].text, ' ');
  await assert.rejects(press({ key: 'Hyper+a' }), /Unsupported key modifier/);
});

test('Chromium scroll sends a wheel event at the viewport centre and returns the new position', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const position = { scrollX: 0, scrollY: 680, maxY: 4_000, atTop: false, atBottom: false };
  chromium.handlers['Runtime.evaluate'] = () => ({ result: { value: position } });
  const waits = [];
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, sleep: async (ms) => { waits.push(ms); } });
  const context = { scope, signal: openSignal() };

  const down = await adapter.execute('browser_scroll', { direction: 'down' }, context);
  assert.deepEqual(down, { status: 'scrolled', position });
  assert.deepEqual(mouseEvents(chromium.calls), [{ type: 'mouseWheel', x: 500, y: 400, deltaX: 0, deltaY: 680 }]);
  assert.deepEqual(waits, [120], 'a short settle delay precedes the position read');
  assert.ok(commandMethods(chromium.calls).indexOf('Input.dispatchMouseEvent') < commandMethods(chromium.calls).lastIndexOf('Runtime.evaluate'));
  assert.match(chromium.calls.at(-1)[3].expression, /scrollY/);

  chromium.calls.length = 0;
  await adapter.execute('browser_scroll', { direction: 'up' }, context);
  await adapter.execute('browser_scroll', { direction: 'right', amount: 300 }, context);
  await adapter.execute('browser_scroll', { direction: 'page_down', amount: 50 }, context);
  await adapter.execute('browser_scroll', { direction: 'left', amount: 99_999 }, context);
  await adapter.execute('browser_scroll', { direction: 'down', amount: 'lots' }, context);
  assert.deepEqual(mouseEvents(chromium.calls).map(({ deltaX, deltaY }) => [deltaX, deltaY]), [
    [0, -680], [300, 0], [0, 100], [-5_000, 0], [0, 680],
  ]);
  await assert.rejects(adapter.execute('browser_scroll', { direction: 'sideways' }, context), /Unsupported scroll direction/);
});

test('Chromium scroll falls back to window.scrollBy when the wheel event fails and omits an unreadable position', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Input.dispatchMouseEvent'] = () => { throw new Error('wheel unsupported'); };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  const result = await adapter.execute('browser_scroll', { direction: 'down', amount: 400 }, { scope, signal: openSignal() });
  assert.deepEqual(result, { status: 'scrolled' });
  const evaluations = chromium.calls.filter((call) => call[2] === 'Runtime.evaluate');
  assert.match(evaluations[0][3].expression, /visibilityState/);
  assert.match(evaluations[1][3].expression, /window\.scrollBy\(\{left:0,top:400,behavior:'auto'\}\)/);
  assert.doesNotMatch(evaluations[1][3].expression, /down|args|direction|javascript:/i);
  assert.equal(evaluations.length, 3, 'visibility is probed first and the position is still read after the fallback');
});

test('Chromium scroll in a hidden tab skips the wheel event, which Chrome would hold until the tab is shown', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const position = { scrollX: 0, scrollY: 680, maxY: 4_000, atTop: false, atBottom: false };
  chromium.handlers['Runtime.evaluate'] = ({ expression }) => (
    /visibilityState/.test(expression) ? { result: { value: true } } : { result: { value: position } }
  );
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  const result = await adapter.execute('browser_scroll', { direction: 'down' }, { scope, signal: openSignal() });
  assert.deepEqual(result, { status: 'scrolled', position });
  assert.deepEqual(mouseEvents(chromium.calls), [], 'no wheel event is queued for a hidden tab');
  const scrolls = chromium.calls.filter((call) => call[2] === 'Runtime.evaluate' && /window\.scrollBy/.test(call[3].expression));
  assert.equal(scrolls.length, 1);
  assert.match(scrolls[0][3].expression, /window\.scrollBy\(\{left:0,top:680,behavior:'auto'\}\)/);
});

test('Chromium scroll at a ref in a hidden tab scrolls the nearest scrollable ancestor in the page', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Runtime.evaluate'] = ({ expression }) => (
    /visibilityState/.test(expression) ? { result: { value: true } } : { result: { value: null } }
  );
  chromium.handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'object-44' } });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  await adapter.execute('browser_scroll', { direction: 'down', amount: 300 }, { scope, signal: openSignal(), target: clickTarget });
  assert.deepEqual(mouseEvents(chromium.calls), []);
  const call = chromium.calls.find((entry) => entry[2] === 'Runtime.callFunctionOn' && /scrollBy/.test(entry[3].functionDeclaration || ''));
  assert.ok(call, 'the node scroll helper runs against the resolved element');
  assert.deepEqual(call[3].arguments, [{ value: 0 }, { value: 300 }]);
  assert.doesNotMatch(call[3].functionDeclaration, /eval|Function\(/);
});

function hiddenTabHandlers(chromium) {
  chromium.handlers['Runtime.evaluate'] = ({ expression }) => (
    /visibilityState/.test(expression) ? { result: { value: true } } : { result: { value: null } }
  );
}

test('Chromium click in a hidden tab asks for focus emulation and refuses instead of clicking blind', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  hiddenTabHandlers(chromium);
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  await assert.rejects(
    adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget }),
    (error) => error.code === 'tab_hidden' && /did not accept the click/.test(error.message),
  );
  assert.ok(
    chromium.calls.some((call) => call[2] === 'Emulation.setFocusEmulationEnabled'),
    'focus emulation is asserted for the tab',
  );
  assert.deepEqual(mouseEvents(chromium.calls), [], 'no mouse input is sent to a tab Chrome would drop it for');
});

test('Chromium click in a tab that focus emulation lifts uses ordinary mouse input', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  let emulated = false;
  chromium.handlers['Emulation.setFocusEmulationEnabled'] = () => {
    emulated = true;
    return {};
  };
  chromium.handlers['Runtime.evaluate'] = ({ expression }) => (
    /visibilityState/.test(expression) ? { result: { value: !emulated } } : { result: { value: null } }
  );
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  const result = await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  assert.equal(result.status, 'clicked');
  assert.deepEqual(
    mouseEvents(chromium.calls).map(({ type }) => type),
    ['mouseMoved', 'mousePressed', 'mouseReleased'],
    'a tab that now reports visible gets the full pointer sequence',
  );
});

test('Chromium hover and drag in a hidden tab fail fast with tab_hidden instead of hanging', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  hiddenTabHandlers(chromium);
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  for (const action of ['browser_hover', 'browser_drag']) {
    await assert.rejects(
      adapter.execute(action, { ref: '@e1', destination_ref: '@e2' }, {
        scope, signal: openSignal(), target: clickTarget, destination: { backendDOMNodeId: 45 },
      }),
      (error) => error.code === 'tab_hidden' && error.message === HIDDEN_TAB_MESSAGE && !/browser_tab_activate/.test(error.message),
    );
  }
  assert.deepEqual(mouseEvents(chromium.calls), []);
});

test('Chromium screenshot of a hidden tab stops waiting for a frame that never comes', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  hiddenTabHandlers(chromium);
  chromium.handlers['Page.captureScreenshot'] = () => new Promise(() => {});
  const timers = [];
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    ...fakeClock(),
    setTimer: (callback, ms) => {
      timers.push(ms);
      if (ms === 5_000) callback();
      return timers.length;
    },
    clearTimer: () => {},
  });
  const failure = await adapter.execute('browser_screenshot', {}, { scope, signal: openSignal() }).catch((error) => error);
  assert.equal(failure.code, 'tab_hidden');
  assert.equal(failure.message, HIDDEN_SCREENSHOT_MESSAGE);
  // Screenshots of a background tab can succeed, so a timed-out capture never claims they cannot run.
  assert.doesNotMatch(failure.message, /cannot run|can't run/);
  assert.ok(timers.includes(5_000));
});

test('Chromium screenshot of a visible tab is not time-limited', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const timers = [];
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    ...fakeClock(),
    setTimer: (callback, ms) => { timers.push(ms); return timers.length; },
    clearTimer: () => {},
  });
  const result = await adapter.execute('browser_screenshot', {}, { scope, signal: openSignal() });
  assert.match(result.dataUrl, /^data:image\/png;base64,/);
  assert.equal(timers.includes(5_000), false);
});

test('Chromium scroll at a ref scrolls the element into view and wheels over its centre', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api, ...fakeClock() });
  await adapter.execute('browser_scroll', { direction: 'down' }, { scope, signal: openSignal(), target: clickTarget });
  assert.equal(calls.some((call) => call[2] === 'DOM.scrollIntoViewIfNeeded'), true);
  assert.deepEqual(mouseEvents(calls).map(({ x, y }) => [x, y]), [[20, 30]]);
});

test('Chromium navigate to the tab\'s current URL is a no-op, ignoring a missing hash and trailing slash', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.tabs.set(7, { ...chromium.tabs.get(7), url: 'https://example.test/docs/page/?q=1#top' });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  for (const url of ['https://example.test/docs/page?q=1', 'https://example.test/docs/page/?q=1#top', 'https://example.test/docs/page/?q=1']) {
    const result = await adapter.execute('browser_navigate', { url }, { scope, signal: openSignal() });
    assert.deepEqual(result, {
      url: 'https://example.test/docs/page/?q=1#top', title: 'Example', status: 'already-open', navigated: false,
    });
  }
  assert.deepEqual(chromium.calls, [], 'no attach and no Page.navigate for the same page');

  const different = await adapter.execute('browser_navigate', { url: 'https://example.test/docs/page?q=2' }, { scope, signal: openSignal() });
  assert.equal(different.status, 'navigated');
  assert.equal(chromium.calls.some((call) => call[2] === 'Page.navigate'), true);
});

test('Chromium navigate returns the final URL and title after the load finishes', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Page.navigate'] = (params, target) => {
    // The destination redirects; the tab is still loading until the load event.
    chromium.tabs.set(target.tabId, { ...chromium.tabs.get(target.tabId), status: 'loading', url: 'https://example.test/redirected', title: 'Landing' });
    setTimeout(() => {
      chromium.tabs.set(target.tabId, { ...chromium.tabs.get(target.tabId), status: 'complete' });
      chromium.emitEvent(target.tabId, 'Page.loadEventFired', {});
    }, 5);
    return { frameId: 'main-frame' };
  };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const result = await adapter.execute('browser_navigate', { url: 'https://example.test/old-link' }, { scope, signal: openSignal() });
  assert.deepEqual(result, {
    url: 'https://example.test/redirected', title: 'Landing', status: 'navigated', navigated: true, timedOut: false,
  });
  assert.equal(chromium.eventListeners.length, 1, 'the event listener lives once per adapter, waiters are per navigation');
});

test('Chromium navigate ignores frame-stopped events from other frames', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const clock = fakeClock();
  chromium.handlers['Page.navigate'] = (params, target) => {
    chromium.tabs.set(target.tabId, { ...chromium.tabs.get(target.tabId), status: 'loading', url: params.url });
    return { frameId: 'main-frame' };
  };
  let polls = 0;
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    now: clock.now,
    sleep: async (ms) => {
      await clock.sleep(ms);
      polls += 1;
      if (polls === 1) chromium.emitEvent(7, 'Page.frameStoppedLoading', { frameId: 'ad-frame' });
      if (polls === 3) chromium.emitEvent(7, 'Page.frameStoppedLoading', { frameId: 'main-frame' });
    },
  });
  const result = await adapter.execute('browser_navigate', { url: 'https://example.test/two' }, { scope, signal: openSignal() });
  assert.equal(result.timedOut, false);
  assert.equal(polls, 3);
});

test('Chromium navigate turns a Page.navigate errorText into a navigation_failed error', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Page.navigate'] = () => ({ frameId: 'main-frame', errorText: 'net::ERR_NAME_NOT_RESOLVED' });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  await assert.rejects(
    adapter.execute('browser_navigate', { url: 'https://nope.invalid/' }, { scope, signal: openSignal() }),
    (error) => error?.code === 'navigation_failed' && /ERR_NAME_NOT_RESOLVED/.test(error.message),
  );
});

test('Chromium navigate and back report timedOut instead of failing when the page never finishes loading', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const clock = fakeClock();
  chromium.handlers['Page.navigate'] = (params, target) => {
    chromium.tabs.set(target.tabId, { ...chromium.tabs.get(target.tabId), status: 'loading', url: params.url, title: 'Slow page' });
    return { frameId: 'main-frame' };
  };
  chromium.handlers['Page.navigateToHistoryEntry'] = () => ({});
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...clock });
  const result = await adapter.execute('browser_navigate', { url: 'https://example.test/slow' }, { scope, signal: openSignal() });
  assert.deepEqual(result, {
    url: 'https://example.test/slow', title: 'Slow page', status: 'navigated', navigated: true, timedOut: true,
  });
  assert.ok(clock.now() >= 8_000 && clock.now() < 8_500, `waited the 8s cap, not longer (${clock.now()})`);

  chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'loading' });
  const back = await adapter.execute('browser_back', {}, { scope, signal: openSignal() });
  assert.equal(back.status, 'navigated-back');
  assert.equal(back.timedOut, true);
});

test('Chromium back waits for the load and returns the page it landed on', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api } = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: api, ...fakeClock() });
  const back = await adapter.execute('browser_back', {}, { scope, signal: openSignal() });
  assert.deepEqual(back, {
    url: 'https://example.test/old', title: 'Old page', status: 'navigated-back', navigated: true, timedOut: false,
  });
});

test('Chromium navigate aborts promptly when the command is cancelled during the load wait', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Page.navigate'] = (params, target) => {
    chromium.tabs.set(target.tabId, { ...chromium.tabs.get(target.tabId), status: 'loading', url: params.url });
    return { frameId: 'main-frame' };
  };
  const controller = new AbortController();
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    sleep: async () => { controller.abort(new Error('deadline')); },
  });
  await assert.rejects(
    adapter.execute('browser_navigate', { url: 'https://example.test/slow' }, { scope, signal: controller.signal }),
    /deadline/,
  );
});

test('Chromium settle in dom mode waits for a quiet window and never throws', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  let quiet = true;
  chromium.handlers['Runtime.evaluate'] = () => ({ result: { value: quiet } });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });

  const settled = await adapter.settle({ scope, signal: openSignal(), mode: 'dom' });
  assert.deepEqual(settled, { navigated: false, url: 'https://example.test/start', title: 'Example', timedOut: false });
  const evaluate = chromium.calls.find((call) => call[2] === 'Runtime.evaluate');
  assert.equal(evaluate[3].awaitPromise, true);
  assert.equal(evaluate[3].returnByValue, true);
  assert.match(evaluate[3].expression, /MutationObserver/);
  assert.match(evaluate[3].expression, /setTimeout\(\(\) => finish\(true\), 150\)/);
  assert.match(evaluate[3].expression, /setTimeout\(\(\) => finish\(false\), 1200\)/);

  quiet = false;
  assert.equal((await adapter.settle({ scope, signal: openSignal() })).timedOut, true, 'a page that never goes quiet hits the cap');

  chromium.handlers['Runtime.evaluate'] = () => { throw new Error('Execution context was destroyed.'); };
  const failed = await adapter.settle({ scope, signal: openSignal(), mode: 'dom' });
  assert.equal(failed.timedOut, true);
  assert.equal(failed.url, 'https://example.test/start');
});

test('Chromium settle switches to the load wait when the action started a navigation', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  // A click is already loading a new document when settle runs.
  chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'loading', url: 'https://example.test/clicked' });
  let polls = 0;
  const originalGet = chromium.api.tabs.get;
  chromium.api.tabs.get = async (tabId) => {
    polls += 1;
    if (polls >= 3) chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'complete', title: 'Clicked page' });
    return originalGet(tabId);
  };
  const settled = await adapter.settle({ scope, signal: openSignal(), mode: 'dom' });
  assert.deepEqual(settled, { navigated: true, url: 'https://example.test/clicked', title: 'Clicked page', timedOut: false });
  assert.equal(chromium.calls.some((call) => call[2] === 'Runtime.evaluate'), false, 'no in-page wait while the document is loading');

  // A navigation that begins during the quiet window is detected afterwards.
  const second = chromiumApis();
  second.handlers['Runtime.evaluate'] = () => {
    second.tabs.set(7, { ...second.tabs.get(7), status: 'complete', url: 'https://example.test/after-click', title: 'After click' });
    throw new Error('Execution context was destroyed.');
  };
  const secondAdapter = createChromiumCdpAdapter({ browserApi: second.api, ...fakeClock() });
  const detected = await secondAdapter.settle({ scope, signal: openSignal() });
  assert.deepEqual(detected, { navigated: true, url: 'https://example.test/after-click', title: 'After click', timedOut: false });
});

test('Chromium settle in navigation mode returns immediately for a loaded tab and honours the timeout for a loading one', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const clock = fakeClock();
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...clock });
  const loaded = await adapter.settle({ scope, signal: openSignal(), mode: 'navigation' });
  assert.deepEqual(loaded, { navigated: true, url: 'https://example.test/start', title: 'Example', timedOut: false });
  assert.equal(clock.now(), 0);

  chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'loading' });
  const slow = await adapter.settle({ scope, signal: openSignal(), mode: 'navigation', timeoutMs: 1_000 });
  assert.equal(slow.timedOut, true);
  assert.ok(clock.now() >= 1_000 && clock.now() < 1_300);
});

test('Chromium settle never throws for a missing scope, a gone tab, or a cancelled command', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  assert.deepEqual(
    await adapter.settle({ scope: {}, signal: openSignal(), mode: 'dom' }),
    { navigated: false, url: '', title: '', timedOut: true },
  );
  chromium.api.tabs.get = async () => { throw new Error('No tab with id: 7.'); };
  assert.deepEqual(
    await adapter.settle({ scope, signal: openSignal(), mode: 'navigation' }),
    { navigated: true, url: '', title: '', timedOut: true },
  );
  chromium.api.tabs.get = async () => ({ id: 7, status: 'complete', url: 'https://example.test/start', title: 'Example' });
  const aborted = new AbortController();
  aborted.abort(new Error('cancelled'));
  const result = await adapter.settle({ scope, signal: aborted.signal, mode: 'dom' });
  assert.equal(result.timedOut, true);
  assert.deepEqual(await adapter.settle(), { navigated: false, url: '', title: '', timedOut: true });
});

test('Chromium maps missing-node CDP errors to a stale_ref error that tells the model what to do', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const expected = /That element is gone .* browser_snapshot\./;
  for (const [method, message] of [
    ['DOM.getBoxModel', 'Could not find node with given id'],
    ['DOM.scrollIntoViewIfNeeded', 'No node with given id found'],
    ['DOM.resolveNode', 'No node with given id found'],
    ['DOM.focus', 'Node is detached from document'],
  ]) {
    const chromium = chromiumApis();
    chromium.handlers[method] = () => { throw new Error(message); };
    const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
    const action = method === 'DOM.resolveNode' || method === 'DOM.focus' ? 'browser_type' : 'browser_click';
    await assert.rejects(
      adapter.execute(action, { ref: '@e1', text: 'x' }, { scope, signal: openSignal(), target: clickTarget }),
      (error) => error?.code === 'stale_ref' && expected.test(error.message),
      method,
    );
  }
  const chromium = chromiumApis();
  chromium.handlers['DOM.getBoxModel'] = () => { throw new Error('Could not compute box model.'); };
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget }),
    (error) => error?.code === undefined && /box model/.test(error.message),
  );
});

test('Chromium snapshot derives sensitive-field signals and state flags from AX properties without reading values', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const ax = (role, name, extra = {}) => ({
    nodeId: String(Math.random()), backendDOMNodeId: extra.id, role: { value: role }, name: { value: name }, ignored: false, ...extra.node,
    properties: extra.properties || [],
  });
  const prop = (name, value) => ({ name, value: { type: 'boolean', value } });
  chromium.handlers['Accessibility.getFullAXTree'] = () => ({
    nodes: [
      ax('heading', 'Sign in', { id: 10, properties: [prop('level', 1)] }),
      ax('StaticText', 'Sign in'),
      ax('navigation', 'Primary'),
      ax('textbox', '', { id: 11, properties: [prop('protected', true), prop('editable', 'plaintext'), prop('focused', true)], node: { value: { value: 'hunter2-secret' } } }),
      ax('textbox', 'Email', { id: 12, properties: [prop('editable', 'plaintext'), { name: 'autocomplete', value: { value: 'email' } }], node: { value: { value: 'me@example.test' } } }),
      ax('checkbox', 'Remember me', { id: 13, properties: [{ name: 'checked', value: { type: 'tristate', value: 'mixed' } }] }),
      ax('button', 'Menu', { id: 14, properties: [prop('expanded', true), prop('disabled', true)] }),
      ax('img', '', { id: 15 }),
      ax('img', 'Logo', { id: 16 }),
      ax('StaticText', 'Welcome back'),
    ],
  });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const compactView = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  assert.deepEqual(compactView.nodes.map((node) => node.backendDOMNodeId), [11, 12, 13, 14, 16], 'unlabeled images are dropped, unnamed inputs are kept');
  assert.deepEqual(compactView.nodes[0], {
    role: 'textbox', name: '', backendDOMNodeId: 11, inputType: 'password', focused: true, editable: true, hasValue: true,
  });
  assert.deepEqual(compactView.nodes[1], {
    role: 'textbox', name: 'Email', backendDOMNodeId: 12, autocomplete: 'email', editable: true, hasValue: true,
  });
  assert.equal(compactView.nodes[2].checked, 'mixed');
  assert.deepEqual([compactView.nodes[3].expanded, compactView.nodes[3].disabled], [true, true]);
  assert.deepEqual(compactView.headings, [{ level: 1, name: 'Sign in' }]);
  assert.deepEqual(compactView.landmarks, [{ role: 'navigation', name: 'Primary' }]);
  assert.equal(compactView.text, 'Sign in\nWelcome back', 'the heading and its static-text child are not repeated');
  assert.doesNotMatch(JSON.stringify(compactView), /hunter2-secret|me@example\.test/);

  const fullView = await adapter.execute('browser_snapshot', { full: true }, { scope, signal: openSignal() });
  assert.equal(fullView.full, true);
  assert.deepEqual(fullView.nodes.map((node) => node.backendDOMNodeId), [11, 12, 13, 14, 15, 16]);
});

test('Chromium snapshot text is capped in compact mode and larger when full is requested', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['Accessibility.getFullAXTree'] = () => ({
    nodes: Array.from({ length: 400 }, (_, index) => ({
      nodeId: String(index), role: { value: 'StaticText' }, name: { value: `paragraph ${index} ${'x'.repeat(100)}` }, ignored: false,
    })),
  });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const compactView = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  const fullView = await adapter.execute('browser_snapshot', { full: true }, { scope, signal: openSignal() });
  assert.ok(compactView.text.length <= 6_000);
  assert.ok(fullView.text.length > 30_000);
});

test('Chromium adapter dispose detaches every session and stops listening', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, onDebuggerDetach: (event) => events.push(event) });
  await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  await adapter.execute('browser_snapshot', {}, { scope: { tabId: 8, frameId: 0 }, signal: openSignal() });
  assert.equal(countCalls(chromium.calls, 'attach'), 2);
  await adapter.dispose();
  assert.deepEqual(chromium.calls.filter((call) => call[0] === 'detach').map((call) => call[1].tabId).sort(), [7, 8]);
  assert.equal(chromium.detachListeners.length, 0);
  assert.equal(chromium.eventListeners.length, 0);
  assert.deepEqual(events, []);
});

test('Firefox adapter exposes the same settle and release contract without a debugger', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api } = firefoxApis();
  const adapter = createFirefoxWebExtensionAdapter({ browserApi: api, ...fakeClock() });
  assert.equal(await adapter.releaseTab(7), false);
  assert.deepEqual(
    await adapter.settle({ scope, signal: openSignal(), mode: 'dom' }),
    { navigated: false, url: 'https://example.test/start', title: 'Example', timedOut: false },
  );
  api.tabs.get = async () => ({ id: 7, status: 'loading', url: 'https://example.test/start', title: 'Example' });
  const slow = await adapter.settle({ scope, signal: openSignal(), timeoutMs: 500 });
  assert.equal(slow.navigated, true);
  assert.equal(slow.timedOut, true);
});

test('Chromium settle gives a loading page the load budget, not the quiet-window cap, and honours loadTimeoutMs', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const clock = fakeClock();
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...clock });
  // A click started a navigation that needs three seconds to finish loading.
  chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'loading', url: 'https://example.test/slow' });
  const originalGet = chromium.api.tabs.get;
  chromium.api.tabs.get = async (tabId) => {
    if (clock.now() >= 5_000) chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'complete', title: 'Slow page' });
    return originalGet(tabId);
  };
  const settled = await adapter.settle({ scope, signal: openSignal(), mode: 'dom', timeoutMs: 1_200, loadTimeoutMs: 8_000 });
  assert.deepEqual(settled, { navigated: true, url: 'https://example.test/slow', title: 'Slow page', timedOut: false });
  assert.ok(clock.now() >= 5_000, 'the page was read only after it finished loading');

  // The load budget never outlasts what the caller has left.
  chromium.tabs.set(7, { ...chromium.tabs.get(7), status: 'loading' });
  chromium.api.tabs.get = originalGet;
  const before = clock.now();
  const capped = await adapter.settle({ scope, signal: openSignal(), mode: 'dom', timeoutMs: 300, loadTimeoutMs: 500 });
  assert.equal(capped.timedOut, true);
  assert.ok(clock.now() - before < 800);

  // Same cap when the navigation only shows up after the quiet window.
  const late = chromiumApis();
  const lateClock = fakeClock();
  late.handlers['Runtime.evaluate'] = () => {
    late.tabs.set(7, { ...late.tabs.get(7), status: 'loading', url: 'https://example.test/late' });
    return { result: { value: true } };
  };
  const lateAdapter = createChromiumCdpAdapter({ browserApi: late.api, ...lateClock });
  const lateResult = await lateAdapter.settle({ scope, signal: openSignal(), mode: 'dom', timeoutMs: 300, loadTimeoutMs: 500 });
  assert.equal(lateResult.navigated, true);
  assert.equal(lateResult.timedOut, true);
  assert.ok(lateClock.now() < 900, `waited ${lateClock.now()} ms for a 500 ms load budget`);
});

test('Chromium adapter lets onDetach land before retrying a command that was answered "Detached while handling command"', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  // Chrome answers the in-flight command first and reports the detach right after.
  const adapter = createChromiumCdpAdapter({
    browserApi: chromium.api,
    onDebuggerDetach: (event) => events.push(event),
    sleep: async () => { chromium.emitDetach(7, 'canceled_by_user'); },
  });
  const context = { scope, signal: openSignal() };
  await adapter.execute('browser_snapshot', {}, context);
  chromium.handlers['Accessibility.getFullAXTree'] = () => { throw new Error('Detached while handling command.'); };
  await assert.rejects(adapter.execute('browser_snapshot', {}, context), /detached while handling/i);
  assert.equal(countCalls(chromium.calls, 'attach'), 1, 'the user cancelled the debugger; it is not silently re-attached');
  assert.deepEqual(events, [{ tabId: 7, reason: 'canceled_by_user', recoverable: false }]);

  // With no detach report, the stale-session retry still happens exactly once.
  const stale = chromiumApis();
  const staleAdapter = createChromiumCdpAdapter({ browserApi: stale.api, sleep: async () => {} });
  await staleAdapter.execute('browser_snapshot', {}, context);
  let failures = 1;
  stale.handlers['Accessibility.getFullAXTree'] = () => {
    if (failures > 0) { failures -= 1; throw new Error('Detached while handling command.'); }
    return { nodes: [] };
  };
  assert.deepEqual((await staleAdapter.execute('browser_snapshot', {}, context)).nodes, []);
  assert.equal(countCalls(stale.calls, 'attach'), 2);
});

test('Chromium snapshot text never includes what is typed into a field', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const prop = (name, value) => ({ name, value: { type: 'string', value } });
  chromium.handlers['Accessibility.getFullAXTree'] = () => ({
    nodes: [
      { nodeId: '1', role: { value: 'heading' }, name: { value: 'Contact us' }, ignored: false, properties: [prop('level', 1)] },
      { nodeId: '2', backendDOMNodeId: 20, role: { value: 'textbox' }, name: { value: 'Message' }, ignored: false, childIds: ['3'], properties: [prop('editable', 'plaintext')] },
      { nodeId: '3', role: { value: 'generic' }, name: { value: '' }, ignored: true, childIds: ['4'] },
      { nodeId: '4', role: { value: 'StaticText' }, name: { value: 'my card is 4111 and my address is 12 Elm St' }, ignored: false },
      { nodeId: '5', backendDOMNodeId: 21, role: { value: 'textbox' }, name: { value: '' }, ignored: false, childIds: ['6'], properties: [{ name: 'protected', value: { value: true } }] },
      { nodeId: '6', role: { value: 'StaticText' }, name: { value: '••••••••' }, ignored: false },
      { nodeId: '7', role: { value: 'generic' }, name: { value: '' }, ignored: false, childIds: ['8'], properties: [prop('editable', 'richtext')] },
      { nodeId: '8', role: { value: 'paragraph' }, name: { value: 'Dear Sam, here is my private draft' }, ignored: false },
      { nodeId: '9', role: { value: 'StaticText' }, name: { value: 'Thanks for visiting' }, ignored: false },
    ],
  });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const view = await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  assert.equal(view.text, 'Contact us\nThanks for visiting');
  assert.deepEqual(view.nodes.map((node) => node.backendDOMNodeId), [20, 21], 'the fields themselves still get refs');
  assert.doesNotMatch(JSON.stringify(view), /4111|Elm St|••••|private draft/);
});

test('Chromium releaseTab detaches an attachment a restarted worker no longer tracks, and only ours', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, onDebuggerDetach: (event) => events.push(event) });
  // This adapter instance never attached tab 7 (a previous worker instance did).
  assert.equal(await adapter.releaseTab(7), true);
  assert.deepEqual(chromium.calls.filter((call) => call[0] === 'detach').map((call) => call[1].tabId), [7]);

  // DevTools or another extension owns the attachment: detach fails and nothing is reported.
  const foreign = chromiumApis();
  foreign.api.debugger.detach = async () => { throw new Error('Debugger is not attached to the tab with id: 7.'); };
  const foreignAdapter = createChromiumCdpAdapter({ browserApi: foreign.api, onDebuggerDetach: (event) => events.push(event) });
  assert.equal(await foreignAdapter.releaseTab(7), false);
  assert.deepEqual(events, []);
});

test('Chromium sweepOrphans detaches attachments this worker does not track and leaves live sessions alone', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const events = [];
  chromium.api.debugger.getTargets = async () => [
    { type: 'page', tabId: 7, attached: true },
    { type: 'page', tabId: 8, attached: true },
    { type: 'page', tabId: 9, attached: false },
    { type: 'worker', attached: true },
  ];
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, onDebuggerDetach: (event) => events.push(event) });
  await adapter.execute('browser_snapshot', {}, { scope, signal: openSignal() });
  assert.equal(await adapter.sweepOrphans(), 1);
  assert.deepEqual(chromium.calls.filter((call) => call[0] === 'detach').map((call) => call[1].tabId), [8], 'tab 7 has a live session here');
  chromium.emitDetach(8, 'canceled_by_user');
  assert.deepEqual(events, [], 'the sweep is our own detach and is never reported as an external one');

  chromium.api.debugger.getTargets = async () => { throw new Error('unavailable'); };
  assert.equal(await adapter.sweepOrphans(), 0);
  delete chromium.api.debugger.getTargets;
  assert.equal(await adapter.sweepOrphans(), 0);
});

test('Chromium adapter shares one re-attach between concurrent commands that hit the same stale session', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  let stale = false;
  const baseAttach = chromium.api.debugger.attach;
  chromium.api.debugger.attach = async (target, version) => { stale = false; return baseAttach(target, version); };
  const baseSend = chromium.api.debugger.sendCommand;
  chromium.api.debugger.sendCommand = async (target, method, params) => {
    const failing = stale && method === 'Accessibility.getFullAXTree';
    await Promise.resolve();
    if (failing) throw new Error('Debugger is not attached to the tab with id: 7.');
    return baseSend(target, method, params);
  };
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  const context = { scope, signal: openSignal() };
  await adapter.execute('browser_snapshot', {}, context);

  stale = true;
  const results = await Promise.allSettled([
    adapter.execute('browser_snapshot', {}, context),
    adapter.execute('browser_snapshot', {}, context),
    adapter.execute('browser_snapshot', {}, context),
  ]);
  assert.deepEqual(results.map((result) => result.status), ['fulfilled', 'fulfilled', 'fulfilled']);
  assert.equal(countCalls(chromium.calls, 'attach'), 2, 'one initial attach and one shared recovery');
  assert.equal(commandMethods(chromium.calls).filter((method) => method === 'Accessibility.enable').length, 2, 'domains are re-enabled once');
});

test('Chromium navigate treats a different fragment as a real navigation so hash-routed apps can change route', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.tabs.set(7, { ...chromium.tabs.get(7), url: 'https://app.example.test/#/home' });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, ...fakeClock() });
  const result = await adapter.execute('browser_navigate', { url: 'https://app.example.test/#/settings' }, { scope, signal: openSignal() });
  assert.equal(result.status, 'navigated');
  assert.equal(chromium.calls.some((call) => call[2] === 'Page.navigate' && call[3].url === 'https://app.example.test/#/settings'), true);

  const same = await adapter.execute('browser_navigate', { url: 'https://app.example.test/#/settings' }, { scope, signal: openSignal() });
  assert.equal(same.status, 'already-open');
});

// A frame that was readable when the page was snapshotted can have moved to a restricted address since. A move to
// another document destroys the control (a stale_ref), but a same-document move (history.pushState to a checkout
// path) keeps it, so before an action on a framed control the adapter reads, from the browser's own DOM and not from
// page script, the documents above the control, and every one of them must be readable.
function documentTree(chain, nodeId) {
  // chain: the address of each document from the outermost child frame to the one holding the control.
  let content = { nodeType: 1, nodeName: 'INPUT', backendNodeId: nodeId };
  let owner = 100 + chain.length;
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const doc = { nodeType: 9, nodeName: '#document', backendNodeId: 200 + index, documentURL: chain[index], children: [content] };
    content = { nodeType: 1, nodeName: 'IFRAME', backendNodeId: (owner -= 1), contentDocument: doc };
  }
  return { nodeType: 9, nodeName: '#document', backendNodeId: 1, documentURL: 'https://example.test/start', children: [{ nodeType: 1, nodeName: 'BODY', backendNodeId: 2, children: [content] }] };
}
function framedApis(chain, nodeId = 5002) {
  const chromium = chromiumApis();
  chromium.handlers['DOM.getDocument'] = () => ({ root: documentTree(chain, nodeId) });
  // The frame tree and the frame under the point agree with the documents: the control's own, innermost frame.
  let tree = null;
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    tree = { frame: { id: `FR${index}`, url: chain[index], urlFragment: '' }, ...(tree ? { childFrames: [tree] } : {}) };
  }
  chromium.handlers['Page.getFrameTree'] = () => ({ frameTree: { frame: { id: 'MAIN', url: 'https://example.test/start' }, ...(tree ? { childFrames: [tree] } : {}) } });
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ frameId: `FR${chain.length - 1}` });
  chromium.handlers['DOM.getFrameOwner'] = () => ({ backendNodeId: 99 + chain.length });
  // What page script would answer if it were asked: always something readable.
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: 'https://chat.example.test/live_chat' } });
  return chromium;
}
const framedTarget = { backendDOMNodeId: 5002, frameId: '1' };
const inputEvents = (calls) => calls.filter((call) => call[2]?.startsWith('Input.'));
const framedActions = [
  ['browser_click', { ref: '@f1e2' }],
  ['browser_type', { ref: '@f1e2', text: 'hello' }],
  ['browser_fill', { ref: '@f1e2', value: 'hello' }],
  ['browser_select', { ref: '@f1e2', value: 'a' }],
  ['browser_hover', { ref: '@f1e2' }],
  ['browser_scroll_to', { ref: '@f1e2' }],
  ['browser_screenshot', { ref: '@f1e2' }],
];

test('Chromium acts on a control in frames that are all still on ordinary pages, inline frames included', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const chain of [
    ['https://chat.example.test/live_chat'],
    ['https://chat.example.test/live_chat', 'about:srcdoc'],
    ['https://chat.example.test/live_chat#room', 'https://widget.example.test/embed', 'about:blank'],
    ['about:srcdoc'],
  ]) {
    const chromium = framedApis(chain);
    const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
    assert.deepEqual(
      await adapter.execute('browser_click', { ref: '@f1e2' }, { scope, signal: openSignal(), target: framedTarget }),
      { status: 'clicked' },
      chain.join(' > '),
    );
    assert.ok(mouseEvents(chromium.calls).length > 0, chain.join(' > '));
  }
});

test('Chromium refuses every framed action once the frame has moved to a restricted or unreadable address', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const frameUrl of [
    'https://chat.example.test/checkout',
    'https://shop.example.test/payment/card',
    'https://chat.example.test/live_chat#/checkout',
    'https://login.example.test/signin?password=1',
    'chrome://settings/',
    'chrome-extension://abc/page.html',
    'chrome-error://chromewebdata/',
    'data:text/html,<input>',
    'blob:https://chat.example.test/1',
    'file:///C:/secret.html',
    '',
  ]) {
    for (const [action, args] of framedActions) {
      const chromium = framedApis([frameUrl]);
      const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
      const label = `${action} on ${frameUrl || '(no address)'}`;
      await assert.rejects(
        adapter.execute(action, args, { scope, signal: openSignal(), target: framedTarget }),
        (error) => error?.code === 'restricted_frame',
        label,
      );
      assert.deepEqual(inputEvents(chromium.calls), [], `${label} sent input`);
      assert.equal(chromium.calls.some((call) => ['DOM.focus', 'Page.captureScreenshot', 'DOM.scrollIntoViewIfNeeded'].includes(call[2])), false, label);
    }
  }
});

test('Chromium refuses a framed control when any frame above it is restricted, an inline frame counting as its parent', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const chain of [
    ['https://checkout.example.test/checkout', 'https://chat.example.test/live_chat'],
    ['https://chat.example.test/live_chat', 'https://shop.example.test/payment', 'about:srcdoc'],
    ['https://chat.example.test/checkout', 'about:srcdoc'],
    ['https://chat.example.test/checkout', 'about:blank', 'about:srcdoc'],
    ['chrome://settings/', 'about:srcdoc'],
  ]) {
    for (const [action, args] of framedActions) {
      const chromium = framedApis(chain);
      const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
      await assert.rejects(
        adapter.execute(action, args, { scope, signal: openSignal(), target: framedTarget }),
        (error) => error?.code === 'restricted_frame',
        `${action} in ${chain.join(' > ')}`,
      );
      assert.deepEqual(inputEvents(chromium.calls), []);
    }
  }
});

test('Chromium takes the frame\'s address from the browser, never from script the page can answer for', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = framedApis(['https://chat.example.test/checkout']);
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  await assert.rejects(
    adapter.execute('browser_type', { ref: '@f1e2', text: 'x' }, { scope, signal: openSignal(), target: framedTarget }),
    (error) => error?.code === 'restricted_frame',
  );
  assert.equal(chromium.calls.some((call) => call[2] === 'Runtime.callFunctionOn'), false);
  assert.equal(chromium.calls.some((call) => call[2] === 'DOM.getDocument' && call[3].pierce === true), true);
});

test('Chromium treats a framed control it cannot place in any document as restricted', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const missing = framedApis(['https://chat.example.test/live_chat'], 9999);
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: missing.api }).execute('browser_click', { ref: '@f1e2' }, { scope, signal: openSignal(), target: framedTarget }),
    (error) => error?.code === 'restricted_frame',
  );
  const failing = chromiumApis();
  failing.handlers['DOM.getDocument'] = () => { throw new Error('Target closed'); };
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: failing.api }).execute('browser_type', { ref: '@f1e2', text: 'x' }, { scope, signal: openSignal(), target: framedTarget }),
    (error) => error?.code === 'restricted_frame',
  );
  assert.deepEqual(inputEvents(failing.calls), []);
});

test('Chromium refuses a drag whose destination is in a restricted frame', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const tree = documentTree(['https://chat.example.test/checkout'], 5002);
  chromium.handlers['DOM.getDocument'] = () => ({ root: tree });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  await assert.rejects(
    adapter.execute('browser_drag', { ref: '@e1', to_ref: '@f1e2' }, {
      scope, signal: openSignal(), target: { backendDOMNodeId: 5001 }, destination: framedTarget,
    }),
    (error) => error?.code === 'restricted_frame',
  );
  assert.deepEqual(inputEvents(chromium.calls), []);
});

test('Chromium leaves a control in the page itself to the page check the executor already makes', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  await adapter.execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  assert.equal(chromium.calls.some((call) => call[2] === 'DOM.getDocument'), false);
});

// A pointer action lands on whatever is under the point, which can be in another frame than the control it was
// aimed at: the frame under the point is judged too, and a control covered by another frame is not clicked.
const FRAME_OWNERS = { CHAT: 100, PAY: 102, AD: 103, INNER: 104 };
function pointerApis({ hit, chain = ['https://chat.example.test/live_chat'] } = {}) {
  const chromium = framedApis(chain);
  const frame = (id, url, childFrames) => ({ frame: { id, url, ...(id === 'INNER' ? {} : { urlFragment: '' }) }, ...(childFrames ? { childFrames } : {}) });
  chromium.handlers['Page.getFrameTree'] = () => ({
    frameTree: frame('MAIN', 'https://example.test/start', [
      frame('CHAT', 'https://chat.example.test/live_chat'),
      frame('PAY', 'https://pay.example.test/checkout', [frame('INNER', 'about:srcdoc')]),
      frame('AD', 'https://ads.example.test/'),
    ]),
  });
  chromium.handlers['DOM.getFrameOwner'] = (params) => ({ backendNodeId: FRAME_OWNERS[params.frameId] });
  chromium.handlers['DOM.getNodeForLocation'] = () => hit;
  return chromium;
}
const noPointerInput = (calls) => assert.deepEqual(inputEvents(calls), []);

test('Chromium clicks a framed control when the frame under the point is the control\'s own', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = pointerApis({ hit: { backendNodeId: 5002, frameId: 'CHAT' } });
  const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
  assert.deepEqual(
    await adapter.execute('browser_click', { ref: '@f1e2' }, { scope, signal: openSignal(), target: framedTarget }),
    { status: 'clicked' },
  );
  assert.ok(mouseEvents(chromium.calls).length > 0);
});

test('Chromium refuses a click whose point lands in a restricted frame, however the click was aimed', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const hit of [
    { backendNodeId: 77, frameId: 'PAY' },
    { backendNodeId: 78, frameId: 'INNER' },
  ]) {
    const aims = [
      ['a ref in the page', 'browser_click', { ref: '@e1' }, { backendDOMNodeId: 44 }],
      ['a ref in a readable frame', 'browser_click', { ref: '@f1e2' }, framedTarget],
      ['a coordinate', 'browser_click', { x: 25, y: 35 }, undefined],
    ];
    for (const [label, action, args, target] of aims) {
      const chromium = pointerApis({ hit });
      const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
      await assert.rejects(
        adapter.execute(action, args, { scope, signal: openSignal(), target }),
        (error) => error?.code === 'restricted_frame',
        `${label} landing in ${hit.frameId}`,
      );
      noPointerInput(chromium.calls);
    }
  }
});

test('Chromium refuses a click on a control that another frame covers, even a readable one', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const cases = [
    ['a framed control covered by another readable frame', { ref: '@f1e2' }, framedTarget, { backendNodeId: 90, frameId: 'AD' }],
    ['a framed control covered by the page itself', { ref: '@f1e2' }, framedTarget, { backendNodeId: 91, frameId: 'MAIN' }],
    ['a control in the page covered by a readable frame', { ref: '@e1' }, { backendDOMNodeId: 44 }, { backendNodeId: 92, frameId: 'CHAT' }],
  ];
  for (const [label, args, target, hit] of cases) {
    const chromium = pointerApis({ hit });
    const adapter = createChromiumCdpAdapter({ browserApi: chromium.api });
    await assert.rejects(
      adapter.execute('browser_click', args, { scope, signal: openSignal(), target }),
      (error) => error?.code === 'restricted_frame' && /covered/.test(error.message),
      label,
    );
    noPointerInput(chromium.calls);
  }
});

test('Chromium still clicks a coordinate in a readable frame, and a control in the page that nothing covers', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const inFrame = pointerApis({ hit: { backendNodeId: 90, frameId: 'AD' } });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: inFrame.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
  const inPage = pointerApis({ hit: { backendNodeId: 44, frameId: 'MAIN' } });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: inPage.api }).execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: { backendDOMNodeId: 44 } }),
    { status: 'clicked' },
  );
});

test('Chromium refuses a pointer action whose frame it cannot tell when a restricted frame could be under it, and allows it otherwise', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  // The frame the page embeds is a checkout (its box, in the fake, includes the point): nothing is sent.
  for (const hit of [{ backendNodeId: 90 }, undefined]) {
    const framed = pointerApis({ hit, chain: ['https://shop.example.test/checkout'] });
    if (hit === undefined) framed.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: framed.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      (error) => error?.code === 'restricted_frame',
    );
    noPointerInput(framed.calls);
  }
  // A page whose only frame is readable is an ordinary page: the click goes out, whatever the hit test said.
  for (const hit of [{ backendNodeId: 90 }, undefined]) {
    const readable = pointerApis({ hit });
    if (hit === undefined) readable.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
    assert.deepEqual(
      await createChromiumCdpAdapter({ browserApi: readable.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      { status: 'clicked' },
    );
  }
  const plain = chromiumApis();
  plain.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: plain.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
});

test('Chromium refuses to hover or drag when either point lands in a restricted frame, before pressing anything', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const restrictedHit = { backendNodeId: 77, frameId: 'PAY' };
  const hover = pointerApis({ hit: restrictedHit });
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: hover.api }).execute('browser_hover', { ref: '@f1e2' }, { scope, signal: openSignal(), target: framedTarget }),
    (error) => error?.code === 'restricted_frame',
  );
  noPointerInput(hover.calls);

  // Source in the page, destination under a restricted frame: nothing is pressed.
  const drag = pointerApis({ hit: { backendNodeId: 44, frameId: 'MAIN' } });
  let calls = 0;
  drag.handlers['DOM.getNodeForLocation'] = () => (calls++ === 0 ? { backendNodeId: 44, frameId: 'MAIN' } : restrictedHit);
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: drag.api }).execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, {
      scope, signal: openSignal(), target: { backendDOMNodeId: 44 }, destination: { backendDOMNodeId: 46 },
    }),
    (error) => error?.code === 'restricted_frame',
  );
  assert.equal(drag.calls.some((call) => call[2] === 'Input.dispatchMouseEvent' && call[3].type === 'mousePressed'), false);
});

// A frame Chrome runs in its own process (a cross-site iframe) is not in Page.getFrameTree, and a point over it
// hits the element that embeds it, in the page's own frame. Real Chrome reports exactly that for a frame from
// another site: no child frame in the tree, the hit on the IFRAME in the main frame, and an owned frame id that
// is not in the tree.
function oopifApis({ owner = 'IFRAME', ownedFrameId = 'OOPIF', inTree = false, treeUrl = 'https://cross.example.test/embed' } = {}) {
  const chromium = chromiumApis();
  chromium.handlers['DOM.getNodeForLocation'] = () => ({ backendNodeId: 61, frameId: 'MAIN' });
  chromium.handlers['DOM.describeNode'] = () => ({ node: { nodeName: owner, frameId: ownedFrameId } });
  chromium.handlers['Page.getFrameTree'] = () => ({
    frameTree: {
      frame: { id: 'MAIN', url: 'https://example.test/start' },
      ...(inTree ? { childFrames: [{ frame: { id: ownedFrameId, url: treeUrl, urlFragment: '' } }] } : {}),
    },
  });
  return chromium;
}

test('Chromium refuses a pointer action that lands on a frame in its own process, which the frame tree does not list', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const owner of ['IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'iframe']) {
    for (const [action, args, target] of [
      ['browser_click', { x: 25, y: 35 }, undefined],
      ['browser_click', { ref: '@e1' }, { backendDOMNodeId: 44 }],
      ['browser_hover', { ref: '@e1' }, { backendDOMNodeId: 44 }],
      ['browser_drag', { ref: '@e1', to_ref: '@e2' }, { backendDOMNodeId: 44 }],
    ]) {
      const chromium = oopifApis({ owner });
      await assert.rejects(
        createChromiumCdpAdapter({ browserApi: chromium.api }).execute(action, args, {
          scope, signal: openSignal(), target, destination: { backendDOMNodeId: 46 },
        }),
        (error) => error?.code === 'restricted_frame',
        `${action} on ${owner}`,
      );
      assert.equal(chromium.calls.some((call) => call[2] === 'Input.dispatchMouseEvent'), false, `${action} on ${owner} sent input`);
    }
  }
  // A frame owner that names no frame at all cannot be judged either.
  const unnamed = oopifApis({ ownedFrameId: '' });
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: unnamed.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    (error) => error?.code === 'restricted_frame',
  );
});

test('Chromium judges the frame an embedding element owns when that frame is in the frame tree', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const readable = oopifApis({ inTree: true });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: readable.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
  for (const treeUrl of ['https://cross.example.test/checkout', 'chrome-error://chromewebdata/', 'data:text/html,x']) {
    const restricted = oopifApis({ inTree: true, treeUrl });
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: restricted.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      (error) => error?.code === 'restricted_frame',
      treeUrl,
    );
    assert.equal(restricted.calls.some((call) => call[2] === 'Input.dispatchMouseEvent'), false);
  }
});

test('Chromium refuses a point it cannot describe', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const describe of [() => { throw new Error('No node with given id found'); }, () => ({})]) {
    const chromium = oopifApis({ inTree: true });
    chromium.handlers['DOM.describeNode'] = describe;
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      (error) => error?.code === 'restricted_frame',
    );
  }
});

test('a failed hit test is refused when any element embeds a frame, including one the frame tree omits', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const withEmbed = (name) => ({
    nodeType: 9, nodeName: '#document', backendNodeId: 1,
    children: [{ nodeType: 1, nodeName: 'BODY', backendNodeId: 2, children: [{ nodeType: 1, nodeName: name, backendNodeId: 61 }] }],
  });
  for (const name of ['IFRAME', 'OBJECT', 'EMBED', 'FRAME']) {
    // The frame tree lists nothing (the frame is in its own process); the DOM still has its owner.
    const chromium = chromiumApis();
    chromium.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
    chromium.handlers['DOM.getDocument'] = () => ({ root: withEmbed(name) });
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      (error) => error?.code === 'restricted_frame',
      name,
    );
    assert.equal(chromium.calls.some((call) => call[2] === 'Input.dispatchMouseEvent'), false);
  }
  // An embedding element inside a shadow root or an inner document counts too.
  const nested = chromiumApis();
  nested.handlers['DOM.getNodeForLocation'] = () => ({});
  nested.handlers['DOM.getDocument'] = () => ({ root: { nodeName: '#document', children: [{ nodeName: 'DIV', shadowRoots: [{ nodeName: '#shadow-root', children: [{ nodeName: 'IFRAME' }] }] }] } });
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: nested.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    (error) => error?.code === 'restricted_frame',
  );
  // A DOM that cannot be read is not evidence that there is no frame.
  const unreadable = chromiumApis();
  unreadable.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
  unreadable.handlers['DOM.getDocument'] = () => { throw new Error('Target closed'); };
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: unreadable.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    (error) => error?.code === 'restricted_frame',
  );
  // A page with no element that embeds a frame keeps the old behaviour: the click still goes out.
  const plain = chromiumApis();
  plain.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
  plain.handlers['DOM.getDocument'] = () => ({ root: withEmbed('DIV') });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: plain.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
});

// The page-script checks before a click (obscured, new tab, hidden) can move things. The frame under the point is
// judged again as the last step before the pointer moves, and once more before it presses.
const PAY_HIT = { backendNodeId: 77, frameId: 'PAY' };
const AD_HIT = { backendNodeId: 90, frameId: 'AD' };

test('Chromium judges the frame under the point again after its page-script checks, before the pointer moves', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const [label, args, target] of [
    ['a coordinate', { x: 25, y: 35 }, undefined],
    ['a ref in the page', { ref: '@e1' }, { backendDOMNodeId: 44 }],
  ]) {
    const chromium = pointerApis({ hit: label === 'a coordinate' ? AD_HIT : { backendNodeId: 44, frameId: 'MAIN' } });
    let hit = chromium.handlers['DOM.getNodeForLocation']();
    chromium.handlers['DOM.getNodeForLocation'] = () => hit;
    // The page-script check that follows the first look moves a restricted frame under the point.
    chromium.handlers['Runtime.evaluate'] = () => { hit = PAY_HIT; return {}; };
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', args, { scope, signal: openSignal(), target }),
      (error) => error?.code === 'restricted_frame',
      label,
    );
    noPointerInput(chromium.calls);
  }
});

test('Chromium judges the frame under the point again after the pointer moved and before it presses', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = pointerApis({ hit: AD_HIT });
  let hit = AD_HIT;
  chromium.handlers['DOM.getNodeForLocation'] = () => hit;
  // Moving the pointer runs the page's handlers, which put a restricted frame under it.
  chromium.handlers['Input.dispatchMouseEvent'] = (params) => { if (params.type === 'mouseMoved') hit = PAY_HIT; return {}; };
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    (error) => error?.code === 'restricted_frame',
  );
  assert.deepEqual(mouseEvents(chromium.calls).map((event) => event.type), ['mouseMoved'], 'nothing is pressed');
});

test('Chromium runs no page script between its last frame check and the first pointer event', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = chromiumApis();
  chromium.handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'obj' } });
  chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: false } });
  await createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget });
  const methods = commandMethods(chromium.calls);
  const firstInput = methods.indexOf('Input.dispatchMouseEvent');
  const lastScript = Math.max(...['Runtime.evaluate', 'Runtime.callFunctionOn', 'DOM.resolveNode'].map((method) => methods.lastIndexOf(method)));
  assert.ok(lastScript >= 0 && lastScript < firstInput, 'the page-script checks ran first');
  assert.deepEqual(
    methods.slice(lastScript + 1, firstInput),
    ['DOM.getNodeForLocation', 'Page.getFrameTree'],
    'only the frame check sits between the last page script and the first pointer event',
  );
  const pressed = methods.indexOf('Input.dispatchMouseEvent', firstInput + 1);
  assert.deepEqual(methods.slice(firstInput + 1, pressed), ['DOM.getNodeForLocation', 'Page.getFrameTree'], 'and again between the move and the press');
});

test('Chromium judges a drag\'s source again right before it presses, after scrolling to the destination', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const chromium = pointerApis({ hit: { backendNodeId: 44, frameId: 'MAIN' } });
  // Looks at the source, then the destination, then the source again; only that last look finds a restricted
  // frame (the destination's scroll moved it over the source).
  let looks = 0;
  chromium.handlers['DOM.getNodeForLocation'] = () => (++looks < 3 ? { backendNodeId: 44, frameId: 'MAIN' } : PAY_HIT);
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, {
      scope, signal: openSignal(), target: { backendDOMNodeId: 44 }, destination: { backendDOMNodeId: 46 },
    }),
    (error) => error?.code === 'restricted_frame',
  );
  assert.equal(looks, 3);
  assert.equal(chromium.calls.some((call) => call[2] === 'Input.dispatchMouseEvent' && call[3].type === 'mousePressed'), false);
});

// The tag list of embedding elements is only a floor: whatever the browser describes as owning a frame or a
// document is treated as one, so an element added to the platform later (or a custom one) fails closed.
test('Chromium treats any node the browser describes as owning a frame as a frame owner, whatever its tag', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const described = [
    ['a fenced frame', { nodeName: 'FENCEDFRAME', frameId: 'OOPIF' }],
    ['a portal', { nodeName: 'PORTAL' }],
    ['an unknown tag with a frame id', { nodeName: 'X-WIDGET', frameId: 'OOPIF' }],
    ['an unknown tag with a content document', { nodeName: 'X-WIDGET', contentDocument: { nodeName: '#document', nodeType: 9 } }],
    ['a lower-case tag', { nodeName: 'fencedframe', frameId: 'OOPIF' }],
  ];
  for (const [label, node] of described) {
    // Out of process: the owned frame is not in the frame tree.
    const chromium = oopifApis();
    chromium.handlers['DOM.describeNode'] = () => ({ node });
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      (error) => error?.code === 'restricted_frame',
      label,
    );
    assert.equal(chromium.calls.some((call) => call[2] === 'Input.dispatchMouseEvent'), false, label);
  }
  // In the frame tree and readable: allowed, whatever the tag.
  const inTree = oopifApis({ inTree: true });
  inTree.handlers['DOM.describeNode'] = () => ({ node: { nodeName: 'X-WIDGET', frameId: 'OOPIF' } });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: inTree.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
  // In the frame tree and restricted: refused.
  const restricted = oopifApis({ inTree: true, treeUrl: 'https://cross.example.test/checkout' });
  restricted.handlers['DOM.describeNode'] = () => ({ node: { nodeName: 'X-WIDGET', frameId: 'OOPIF' } });
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: restricted.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    (error) => error?.code === 'restricted_frame',
  );
  // An ordinary node (no frame data) is not an owner.
  const plain = oopifApis();
  plain.handlers['DOM.describeNode'] = () => ({ node: { nodeName: 'BUTTON' } });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: plain.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
});

test('a failed hit test counts a page with a node that carries frame data, or a fenced frame or portal, as having frames', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const bodyWith = (node) => ({ nodeType: 9, nodeName: '#document', backendNodeId: 1, frameId: 'MAIN', children: [{ nodeType: 1, nodeName: 'BODY', backendNodeId: 2, children: [node] }] });
  for (const [label, node] of [
    ['a fenced frame', { nodeType: 1, nodeName: 'FENCEDFRAME', backendNodeId: 61 }],
    ['a portal', { nodeType: 1, nodeName: 'PORTAL', backendNodeId: 61 }],
    ['a custom tag with a frame id', { nodeType: 1, nodeName: 'X-WIDGET', backendNodeId: 61, frameId: 'OOPIF' }],
    ['a custom tag with a content document', { nodeType: 1, nodeName: 'X-WIDGET', backendNodeId: 61, contentDocument: { nodeType: 9, nodeName: '#document' } }],
  ]) {
    const chromium = chromiumApis();
    chromium.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
    chromium.handlers['DOM.getDocument'] = () => ({ root: bodyWith(node) });
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
      (error) => error?.code === 'restricted_frame',
      label,
    );
  }
  // The page's own document carries its frame id and is not an embedding node.
  const plain = chromiumApis();
  plain.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
  plain.handlers['DOM.getDocument'] = () => ({ root: bodyWith({ nodeType: 1, nodeName: 'DIV', backendNodeId: 61 }) });
  assert.deepEqual(
    await createChromiumCdpAdapter({ browserApi: plain.api }).execute('browser_click', { x: 25, y: 35 }, { scope, signal: openSignal() }),
    { status: 'clicked' },
  );
});

// A Firefox window with the given tabs; query honours the active and windowId filters the
// way the real API does, so a test can tell "the leased tab" from "the visible tab".
function firefoxWindowApis(tabList) {
  const base = firefoxApis();
  const tabs = new Map(tabList.map((tab) => [tab.id, { ...tab }]));
  base.api.tabs.get = async (tabId) => ({ ...tabs.get(tabId) });
  base.api.tabs.query = async (filter = {}) => [...tabs.values()]
    .filter((tab) => (filter.active === undefined || Boolean(tab.active) === filter.active)
      && (filter.windowId === undefined || tab.windowId === filter.windowId))
    .map((tab) => ({ ...tab }));
  return { ...base, tabs };
}

test('Firefox screenshot refuses when the leased tab is not the tab the window shows', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  // The leased tab 8 sits in the background; tab 7 (someone's banking page) is visible.
  const { api, calls } = firefoxWindowApis([
    { id: 7, windowId: 4, active: true, title: 'Bank', url: 'https://bank.example/home' },
    { id: 8, windowId: 4, active: false, title: 'Leased', url: 'https://example.test/leased' },
  ]);
  await assert.rejects(
    createFirefoxWebExtensionAdapter({ browserApi: api }).execute(
      'browser_screenshot', {}, { scope: { tabId: 8, frameId: 0 }, signal: openSignal() },
    ),
    (error) => error?.code === 'not_active_tab' && /not the tab the window is showing/i.test(error.message),
  );
  assert.equal(calls.some((call) => call[0] === 'captureVisibleTab'), false, 'never captured the visible tab');
});

test('Firefox screenshot refuses when the window shows another tab than the one that says it is active', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api, calls } = firefoxWindowApis([
    { id: 7, windowId: 4, active: true, title: 'Leased', url: 'https://example.test/a' },
  ]);
  // The leased tab reports active, but the window's active-tab query names another tab.
  api.tabs.query = async () => [{ id: 9, windowId: 4, active: true, url: 'https://bank.example/home' }];
  await assert.rejects(
    createFirefoxWebExtensionAdapter({ browserApi: api }).execute('browser_screenshot', {}, { scope, signal: openSignal() }),
    (error) => error?.code === 'not_active_tab',
  );
  assert.equal(calls.some((call) => call[0] === 'captureVisibleTab'), false);
});

test('Firefox screenshot refuses a restricted page and does not capture it', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api, calls } = firefoxWindowApis([
    { id: 7, windowId: 4, active: true, title: 'Wallet', url: 'https://example.test/account/wallet' },
  ]);
  await assert.rejects(
    createFirefoxWebExtensionAdapter({ browserApi: api }).execute('browser_screenshot', {}, { scope, signal: openSignal() }),
    (error) => error?.code === 'restricted_page',
  );
  assert.equal(calls.some((call) => call[0] === 'captureVisibleTab'), false);
});

test('Firefox screenshot throws the capture away when the visible tab changed while it was taken', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  for (const change of [
    (tabs) => { tabs.get(7).active = false; tabs.get(8).active = true; },
    (tabs) => { tabs.get(7).url = 'https://example.test/checkout'; },
  ]) {
    const { api, tabs } = firefoxWindowApis([
      { id: 7, windowId: 4, active: true, title: 'Leased', url: 'https://example.test/a' },
      { id: 8, windowId: 4, active: false, title: 'Other', url: 'https://bank.example/home' },
    ]);
    api.tabs.captureVisibleTab = async () => { change(tabs); return 'data:image/png;base64,ZmFrZQ=='; };
    await assert.rejects(
      createFirefoxWebExtensionAdapter({ browserApi: api }).execute('browser_screenshot', {}, { scope, signal: openSignal() }),
      (error) => error?.code === 'not_active_tab' || error?.code === 'restricted_page',
    );
  }
});

test('Firefox screenshot still captures the leased tab when it is the visible, readable one', async () => {
  const { createFirefoxWebExtensionAdapter } = await adaptersModule();
  const { api, calls } = firefoxWindowApis([
    { id: 7, windowId: 4, active: true, title: 'Leased', url: 'https://example.test/a' },
    { id: 8, windowId: 4, active: false, title: 'Other', url: 'https://other.test/' },
  ]);
  const shot = await createFirefoxWebExtensionAdapter({ browserApi: api }).execute(
    'browser_screenshot', {}, { scope, signal: openSignal() },
  );
  assert.equal(shot.dataUrl, 'data:image/png;base64,ZmFrZQ==');
  assert.deepEqual(calls.filter((call) => call[0] === 'captureVisibleTab'), [['captureVisibleTab', 4, { format: 'png' }]]);
});

// The classifier and the adapter must read a key string the same way: whatever the adapter
// sends as Enter, as a paste shortcut, or refuses, the classifier must judge accordingly.
test('browser_press: the classifier and the adapter agree on every key spelling', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { BROWSER_CONTROL_RISKS, classifyBrowserControlAction } = await import('../extension/lib/browser-control-safety.mjs');
  const spellings = [];
  const spaces = ['', ' ', '\t', ' '];
  for (const lead of spaces) for (const tail of spaces) {
    for (const key of ['Enter', 'enter', 'Return', 'v', 'V', 'Insert', 'a', 'Tab']) {
      for (const mod of ['Control', 'ctrl', 'Meta', 'cmd', 'Shift', 'Alt']) spellings.push({ key: `${mod}${lead}+${tail}${key}` });
      spellings.push({ key: `${lead}${key}${tail}` });
      spellings.push({ key: `${lead}${key}${tail}`, modifiers: ['Control'] });
      spellings.push({ key: `${lead}${key}${tail}`, modifiers: ['Shift'] });
    }
  }
  spellings.push({ key: 'Hyper+Enter' }, { key: '' }, { key: 'Control+' }, { key: 'a', modifiers: ['Hyper'] });

  for (const args of spellings) {
    const chromium = chromiumApis();
    let dispatched = null;
    let refused = false;
    try {
      await createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_press', args, { scope, signal: openSignal() });
      dispatched = chromium.calls.filter((call) => call[2] === 'Input.dispatchKeyEvent').map((call) => call[3])[0];
    } catch {
      refused = true;
    }
    const decision = classifyBrowserControlAction({ action: 'browser_press', arguments: args, focused: { role: '', name: '', inputType: '' } });
    const label = JSON.stringify(args);
    if (refused) {
      assert.equal(decision.risk, BROWSER_CONTROL_RISKS.BLOCKED, `${label} cannot be sent, so it is blocked`);
      continue;
    }
    const ctrlOrMeta = (dispatched.modifiers & 6) !== 0;
    const sendsEnter = dispatched.key === 'Enter';
    const sendsPaste = (ctrlOrMeta && String(dispatched.key).toLowerCase() === 'v')
      || (dispatched.key === 'Insert' && (dispatched.modifiers & 8) !== 0);
    if (sendsEnter) assert.equal(decision.reason, 'submission-key', `${label} sends Enter`);
    else if (sendsPaste) assert.equal(decision.reason, 'clipboard-paste', `${label} sends a paste shortcut`);
    else assert.equal(decision.risk, BROWSER_CONTROL_RISKS.SAFE, `${label} sends ${dispatched.key}`);
  }
});

test('browser_press: page focus passes a key, while focus that cannot be read or sits in a frame passes only Tab', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const press = async (focusRead, key) => {
    const chromium = chromiumApis();
    chromium.api.scripting.executeScript = async () => {
      if (focusRead === 'throws') throw new Error('Cannot access contents of the page');
      return [{ result: { hasUnsavedContent: false, ...(focusRead ? { focused: focusRead } : {}) } }];
    };
    let error = null;
    try {
      await createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_press', { key }, { scope, signal: openSignal() });
    } catch (caught) { error = caught; }
    return { error, sent: chromium.calls.filter((call) => call[2] === 'Input.dispatchKeyEvent').length };
  };
  const page = { role: '', name: '', inputType: '' };
  assert.deepEqual(await press(page, 'ArrowDown'), { error: null, sent: 2 }, 'the page itself has focus');
  for (const unknown of ['throws', null, { role: 'frame', name: 'Payment', inputType: '' }, { ...page, inFrame: true }]) {
    const label = JSON.stringify(unknown);
    const held = await press(unknown, 'ArrowDown');
    assert.equal(held.error?.code, 'focus_changed', label);
    assert.equal(held.sent, 0, `${label}: nothing was sent`);
    assert.deepEqual(await press(unknown, 'Tab'), { error: null, sent: 2 }, `${label}: Tab still moves focus`);
    assert.equal((await press(unknown, 'Shift+Tab')).sent, 2, `${label}: Shift+Tab too`);
    assert.equal((await press(unknown, 'Control+Tab')).sent, 0, `${label}: a modified Tab is not plain Tab`);
  }
});

// A page with the given frame owners in its body, as DOM.getDocument (pierce) describes it.
function pageWithFrames(owners) {
  return { root: { nodeType: 9, nodeName: '#document', backendNodeId: 1, frameId: 'MAIN', children: [{ nodeType: 1, nodeName: 'BODY', backendNodeId: 2, children: owners }] } };
}
const ownerWithDocument = (backendNodeId, documentURL, children = []) => ({
  nodeType: 1, nodeName: 'IFRAME', backendNodeId, frameId: `F${backendNodeId}`,
  contentDocument: { nodeType: 9, nodeName: '#document', backendNodeId: backendNodeId + 1000, documentURL, children },
});
// A frame in its own process: the owner is in the DOM, its document and frame are not.
const outOfProcessOwner = (backendNodeId) => ({ nodeType: 1, nodeName: 'IFRAME', backendNodeId, frameId: `OOPIF${backendNodeId}` });

function screenshotChromium(owners, { boxes = {}, secondOwners = null } = {}) {
  const chromium = chromiumApis();
  let reads = 0;
  chromium.handlers['DOM.getDocument'] = () => {
    reads += 1;
    return pageWithFrames(reads > 1 && secondOwners ? secondOwners : owners);
  };
  chromium.handlers['DOM.getBoxModel'] = ({ backendNodeId }) => {
    const box = boxes[backendNodeId] ?? (backendNodeId === 44 ? [10, 20, 20, 20] : undefined);
    if (box === 'none') throw new Error('Could not compute box model.');
    const [x, y, w, h] = box || [0, 0, 200, 100];
    return { model: { content: [x, y, x + w, y, x + w, y + h, x, y + h], border: [x, y, x + w, y, x + w, y + h, x, y + h] } };
  };
  return chromium;
}
const shotRejected = (error) => error?.code === 'restricted_frame' && /screenshot was withheld/i.test(error.message) && /frame/i.test(error.message);
const didCapture = (chromium) => chromium.calls.some((call) => call[2] === 'Page.captureScreenshot');
const takeShot = (chromium, args = {}, target = null) => import('../extension/lib/browser-control-browser-adapters.mjs').then(({ createChromiumCdpAdapter }) => (
  createChromiumCdpAdapter({ browserApi: chromium.api }).execute('browser_screenshot', args, { scope, signal: openSignal(), target })
));

test('a viewport screenshot is withheld when the page embeds a restricted frame in view', async () => {
  for (const [label, owner] of [
    ['a same-process checkout frame', ownerWithDocument(31, 'https://bank.example/checkout')],
    ['a frame whose restriction is in the fragment', ownerWithDocument(31, 'https://pay.example/app#/checkout')],
    ['a browser page frame', ownerWithDocument(31, 'chrome-error://chromewebdata/')],
    ['a data: frame', ownerWithDocument(31, 'data:text/html,hello')],
    ['a frame in another process', outOfProcessOwner(31)],
    ['a restricted frame inside a readable one', ownerWithDocument(31, 'https://ads.example/slot', [ownerWithDocument(32, 'https://bank.example/billing')])],
  ]) {
    const chromium = screenshotChromium([owner]);
    await assert.rejects(takeShot(chromium), shotRejected, label);
    assert.equal(didCapture(chromium), false, `${label}: the page was never captured`);
  }
});

test('a screenshot is still taken when every frame in view is readable, or the restricted one cannot be seen', async () => {
  const readable = screenshotChromium([ownerWithDocument(31, 'https://ads.example/slot'), ownerWithDocument(33, 'about:srcdoc')]);
  assert.match((await takeShot(readable)).dataUrl, /^data:image\/png;base64,/);

  // Not rendered at all, or entirely outside the viewport (the fake viewport is 1000 x 800).
  for (const box of ['none', [0, 5000, 300, 200], [-500, 0, 100, 100]]) {
    const chromium = screenshotChromium([outOfProcessOwner(31)], { boxes: { 31: box } });
    assert.match((await takeShot(chromium)).dataUrl, /^data:image\/png;base64,/, JSON.stringify(box));
  }
  const plain = screenshotChromium([]);
  assert.match((await takeShot(plain)).dataUrl, /^data:image\/png;base64,/);
});

test('a screenshot of one control is withheld only when a restricted frame lies over its clip', async () => {
  const frames = [ownerWithDocument(31, 'https://bank.example/checkout')];
  // The control's box (see the fake) is 20 x 20 at 10,20.
  const over = screenshotChromium(frames, { boxes: { 31: [0, 0, 100, 100] } });
  await assert.rejects(takeShot(over, {}, { backendDOMNodeId: 44 }), shotRejected);
  assert.equal(didCapture(over), false);
  const away = screenshotChromium(frames, { boxes: { 31: [400, 400, 100, 100] } });
  assert.match((await takeShot(away, {}, { backendDOMNodeId: 44 })).dataUrl, /^data:image\/png;base64,/);
});

test('a screenshot is withheld when the frames cannot be checked, or one turned restricted while it was taken', async () => {
  const unreadable = chromiumApis();
  unreadable.handlers['DOM.getDocument'] = () => { throw new Error('Target closed'); };
  await assert.rejects(takeShot(unreadable), shotRejected);
  assert.equal(didCapture(unreadable), false);

  const late = screenshotChromium([ownerWithDocument(31, 'https://ads.example/slot')], {
    secondOwners: [ownerWithDocument(31, 'https://ads.example/checkout')],
  });
  await assert.rejects(takeShot(late), shotRejected);
  assert.equal(didCapture(late), true, 'it was taken, then thrown away');
});

test('a ref from a frame that was replaced is stale, not a restricted frame; a node that still exists but cannot be placed stays restricted', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  for (const [action, args] of framedActions) {
    // The frame the ref came from is gone: its node is in no document, and the browser no longer knows it.
    const gone = framedApis(['https://chat.example.test/live_chat'], 9999);
    gone.handlers['DOM.describeNode'] = () => { throw new Error('Could not find node with given id'); };
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: gone.api }).execute(action, args, { scope, signal: openSignal(), target: framedTarget }),
      (error) => error?.code === 'stale_ref' && /browser_snapshot/.test(error.message),
      action,
    );
    assert.deepEqual(inputEvents(gone.calls), []);
    // The node exists but no document of the page holds it: still unknown, still refused.
    const unplaced = framedApis(['https://chat.example.test/live_chat'], 9999);
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: unplaced.api }).execute(action, args, { scope, signal: openSignal(), target: framedTarget }),
      (error) => error?.code === 'restricted_frame',
      action,
    );
  }
});

test('a stop between the press and the release still releases the mouse button', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const stopAfter = (type) => {
    const chromium = chromiumApis();
    const controller = new AbortController();
    chromium.handlers['Input.dispatchMouseEvent'] = (params) => {
      if (params.type === type) controller.abort(new Error('Browser control stopped.'));
      return {};
    };
    return { chromium, controller };
  };

  const click = stopAfter('mousePressed');
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: click.chromium.api }).execute('browser_click', { ref: '@e1' }, {
      scope, signal: click.controller.signal, target: clickTarget,
    }),
    /stopped/,
  );
  let events = mouseEvents(click.chromium.calls);
  assert.equal(events.at(-1).type, 'mouseReleased');
  assert.equal(events.filter((event) => event.type === 'mousePressed').length, 1);
  assert.deepEqual({ x: events.at(-1).x, y: events.at(-1).y, buttons: events.at(-1).buttons }, { x: 20, y: 30, buttons: 0 });

  for (const type of ['mousePressed', 'mouseMoved']) {
    const drag = stopAfter(type);
    drag.chromium.handlers['DOM.getBoxModel'] = ({ backendNodeId }) => (backendNodeId === 44
      ? { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } }
      : { model: { content: [110, 20, 130, 20, 130, 40, 110, 40] } });
    // The mouseMoved that carries a held button is the drag's move to the destination.
    drag.chromium.handlers['Input.dispatchMouseEvent'] = (params) => {
      if (params.type === type && (type === 'mousePressed' || params.buttons === 1)) drag.controller.abort(new Error('Browser control stopped.'));
      return {};
    };
    await assert.rejects(
      createChromiumCdpAdapter({ browserApi: drag.chromium.api }).execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, {
        scope, signal: drag.controller.signal, target: clickTarget, destination: { backendDOMNodeId: 45 },
      }),
      /stopped/,
      type,
    );
    events = mouseEvents(drag.chromium.calls);
    // The button does not stay down: the drag is let go of off the page (no click on the source, no drop), and the page
    // is then told no button is down. A click stopped between press and release still releases where it was pressed.
    const released = events.filter((event) => event.type === 'mouseReleased');
    assert.equal(released.length, 1, `drag stopped after ${type}`);
    assert.deepEqual({ button: released[0].button, buttons: released[0].buttons }, { button: 'none', buttons: 0 });
    assert.equal(released[0].x < 0 && released[0].y < 0, true);
    assert.deepEqual({ type: events.at(-1).type, buttons: events.at(-1).buttons }, { type: 'mouseMoved', buttons: 0 });
  }

  // A stop before anything was pressed sends no release.
  const early = new AbortController();
  early.abort(new Error('Browser control stopped.'));
  const idle = chromiumApis();
  await assert.rejects(
    createChromiumCdpAdapter({ browserApi: idle.api }).execute('browser_click', { ref: '@e1' }, { scope, signal: early.signal, target: clickTarget }),
    /stopped/,
  );
  assert.deepEqual(mouseEvents(idle.calls), []);
});

test('a drag presses where the source is after scrolling to the destination, and not on whatever now covers it', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const dragWith = ({ coveredBy = 0 } = {}) => {
    const chromium = chromiumApis();
    let sourceReads = 0;
    chromium.handlers['DOM.getBoxModel'] = ({ backendNodeId }) => {
      if (backendNodeId === 45) return { model: { content: [110, 20, 130, 20, 130, 40, 110, 40] } };
      // The source sits at 20,30 until the destination is scrolled to, then 20,330.
      sourceReads += 1;
      const dy = sourceReads >= 2 ? 300 : 0;
      return { model: { content: [10, 20 + dy, 30, 20 + dy, 30, 40 + dy, 10, 40 + dy] } };
    };
    chromium.handlers['DOM.getNodeForLocation'] = (params) => ({ backendNodeId: params.y > 300 && coveredBy ? coveredBy : 44, frameId: 'MAIN' });
    chromium.handlers['DOM.resolveNode'] = ({ backendNodeId }) => ({ object: { objectId: `object-${backendNodeId}` } });
    chromium.handlers['Runtime.callFunctionOn'] = () => ({ result: { value: false } });
    return createChromiumCdpAdapter({ browserApi: chromium.api })
      .execute('browser_drag', { ref: '@e1', to_ref: '@e2' }, { scope, signal: openSignal(), target: clickTarget, destination: { backendDOMNodeId: 45 } })
      .then((result) => ({ result, chromium }), (error) => ({ error, chromium }));
  };

  const moved = await dragWith();
  assert.deepEqual(moved.result, { status: 'dragged' });
  const events = mouseEvents(moved.chromium.calls);
  const press = events.find((event) => event.type === 'mousePressed');
  assert.deepEqual({ x: press.x, y: press.y }, { x: 20, y: 330 }, 'pressed at the source where it is now');
  const beforePress = events.slice(0, events.indexOf(press));
  assert.deepEqual({ x: beforePress.at(-1).x, y: beforePress.at(-1).y }, { x: 20, y: 330 }, 'the pointer was moved there first');

  const covered = await dragWith({ coveredBy: 77 });
  assert.match(covered.error?.message || '', /nothing was pressed/);
  assert.equal(mouseEvents(covered.chromium.calls).some((event) => event.type === 'mousePressed'), false);
});

test('a scroll never sends the wheel into a frame Hermes may not read, and scrolls the page itself instead', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const scrollWith = async (hit) => {
    const chromium = pointerApis({ hit });
    chromium.handlers['Runtime.evaluate'] = () => ({ result: { value: { scrollX: 0, scrollY: 680, maxY: 4_000, atTop: false, atBottom: false } } });
    const adapter = createChromiumCdpAdapter({ browserApi: chromium.api, sleep: async () => {} });
    const result = await adapter.execute('browser_scroll', { direction: 'down' }, { scope, signal: openSignal() });
    return { result, chromium };
  };
  const wheels = (calls) => mouseEvents(calls).filter((event) => event.type === 'mouseWheel');
  const scrolledByScript = (calls) => calls.some((call) => call[2] === 'Runtime.evaluate' && /scrollBy/.test(call[3]?.expression || ''));

  // The viewport centre is over a checkout frame, or a frame that cannot be told apart: no wheel there.
  for (const hit of [{ backendNodeId: 77, frameId: 'PAY' }, { backendNodeId: 77, frameId: 'INNER' }, { backendNodeId: 77, frameId: 'UNKNOWN' }]) {
    const { result, chromium } = await scrollWith(hit);
    assert.equal(result.status, 'scrolled', JSON.stringify(hit));
    assert.deepEqual(wheels(chromium.calls), [], `${JSON.stringify(hit)} got a wheel`);
    assert.equal(scrolledByScript(chromium.calls), true, 'the page still scrolls');
  }
  // Over a readable frame, or the page's own content, the wheel goes as before.
  for (const hit of [{ backendNodeId: 5002, frameId: 'CHAT' }, { backendNodeId: 5, frameId: 'MAIN' }]) {
    const { chromium } = await scrollWith(hit);
    assert.equal(wheels(chromium.calls).length, 1, JSON.stringify(hit));
  }
});

// Real Chrome can answer DOM.getNodeForLocation with a node and no frame id (a tab in the background, a node
// the page just re-rendered), or not answer at all. An ordinary click on an ordinary page, whose frames are all
// readable or nowhere near the point, must still go out; one a restricted frame could receive must not.
function clickPage({ hit, hitFails = false, owners = [], boxes = {}, describe = null, frames = null }) {
  const chromium = chromiumApis();
  const link = { nodeType: 1, nodeName: 'A', backendNodeId: 44 };
  chromium.handlers['DOM.getDocument'] = () => pageWithFrames([link, ...owners]);
  chromium.handlers['DOM.getNodeForLocation'] = () => {
    if (hitFails) throw new Error('No node found at given location');
    return hit;
  };
  // The link is at 20,30. Frame owners are where the test puts them (default: far away).
  chromium.handlers['DOM.getBoxModel'] = ({ backendNodeId }) => {
    const [x, y, w, h] = boxes[backendNodeId] || (backendNodeId === 44 ? [10, 20, 20, 20] : [600, 500, 100, 100]);
    return { model: { content: [x, y, x + w, y, x + w, y + h, x, y + h], border: [x, y, x + w, y, x + w, y + h, x, y + h] } };
  };
  if (describe) chromium.handlers['DOM.describeNode'] = describe;
  if (frames) chromium.handlers['Page.getFrameTree'] = () => ({ frameTree: frames });
  return chromium;
}
const clickLink = (chromium) => adaptersModule().then(({ createChromiumCdpAdapter }) => createChromiumCdpAdapter({ browserApi: chromium.api })
  .execute('browser_click', { ref: '@e1' }, { scope, signal: openSignal(), target: clickTarget }));
const pressed = (chromium) => mouseEvents(chromium.calls).some((event) => event.type === 'mousePressed');

test('a click whose hit has no frame id goes out when the node is in the page and its frames are readable', async () => {
  const readableFrame = ownerWithDocument(31, 'https://ads.example/slot');
  for (const [label, chromium] of [
    ['a readable frame elsewhere on the page', clickPage({ hit: { backendNodeId: 44 }, owners: [readableFrame] })],
    ['a frame in another process far from the point', clickPage({ hit: { backendNodeId: 44 }, owners: [outOfProcessOwner(32)] })],
    ['no frames at all', clickPage({ hit: { backendNodeId: 44 } })],
  ]) {
    assert.deepEqual(await clickLink(chromium), { status: 'clicked' }, label);
    assert.equal(pressed(chromium), true, label);
  }
});

test('a click whose hit has no frame id is refused when the node is in a restricted frame, owns one, or cannot be placed under a restricted frame', async () => {
  const restricted = ownerWithDocument(31, 'https://bank.example/checkout', [{ nodeType: 1, nodeName: 'BUTTON', backendNodeId: 77 }]);
  const cases = [
    ['the hit node is inside a restricted frame', clickPage({ hit: { backendNodeId: 77 }, owners: [restricted] })],
    ['the hit node is the owner of a frame in another process', clickPage({
      hit: { backendNodeId: 32 },
      owners: [outOfProcessOwner(32)],
      describe: ({ backendNodeId }) => ({ node: backendNodeId === 32 ? { nodeName: 'IFRAME', frameId: 'OOPIF32' } : { nodeName: 'A' } }),
    })],
    ['the hit node is in a readable frame but the control is in the page', clickPage({ hit: { backendNodeId: 55 }, owners: [ownerWithDocument(31, 'https://ads.example/slot', [{ nodeType: 1, nodeName: 'DIV', backendNodeId: 55 }])] })],
  ];
  for (const [label, chromium] of cases) {
    await assert.rejects(clickLink(chromium), (error) => error?.code === 'restricted_frame', label);
    assert.equal(pressed(chromium), false, label);
  }
});

test('a click whose hit test failed goes out unless a frame Hermes may not read is over the point', async () => {
  const fine = clickPage({ hitFails: true, owners: [ownerWithDocument(31, 'https://ads.example/slot'), outOfProcessOwner(32)] });
  assert.deepEqual(await clickLink(fine), { status: 'clicked' });

  for (const [label, chromium] of [
    ['a restricted frame over the point', clickPage({ hitFails: true, owners: [ownerWithDocument(31, 'https://bank.example/checkout')], boxes: { 31: [0, 0, 200, 200] } })],
    ['a frame in another process over the point', clickPage({ hitFails: true, owners: [outOfProcessOwner(32)], boxes: { 32: [0, 0, 200, 200] } })],
    ['a frame whose box cannot be measured', clickPage({ hitFails: true, owners: [outOfProcessOwner(32)] })],
  ]) {
    if (label === 'a frame whose box cannot be measured') {
      chromiumBoxFails(chromium);
    }
    await assert.rejects(clickLink(chromium), (error) => error?.code === 'restricted_frame', label);
    assert.equal(pressed(chromium), false, label);
  }

  const unreadable = chromiumApis();
  unreadable.handlers['DOM.getNodeForLocation'] = () => { throw new Error('No node found at given location'); };
  unreadable.handlers['DOM.getDocument'] = () => { throw new Error('Target closed'); };
  await assert.rejects(clickLink(unreadable), (error) => error?.code === 'restricted_frame');
  assert.equal(pressed(unreadable), false);
});
function chromiumBoxFails(chromium) {
  const original = chromium.handlers['DOM.getBoxModel'];
  chromium.handlers['DOM.getBoxModel'] = (params) => {
    if (params.backendNodeId !== 44) throw new Error('Node does not have a layout object');
    return original(params);
  };
}

test('Chromium adapter describeTarget reports the option browser_select would pick', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls, handlers } = chromiumApis();
  handlers['Accessibility.getPartialAXTree'] = () => ({
    nodes: [{ nodeId: '1', backendDOMNodeId: 44, role: { value: 'combobox' }, name: { value: 'Action:' }, ignored: false }],
  });
  handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'select-1' } });
  handlers['Runtime.callFunctionOn'] = () => ({ result: { value: 'Delete selected users' } });
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const read = await adapter.describeTarget({
    scope, signal: openSignal(), target: { backendDOMNodeId: 44 }, choice: { value: 'delete_selected' },
  });
  assert.equal(read.choice, 'Delete selected users');
  const call = calls.find((entry) => entry[0] === 'command' && entry[2] === 'Runtime.callFunctionOn');
  assert.deepEqual(call[3].arguments, [{ value: 'delete_selected' }, { value: null }]);
  handlers['Runtime.callFunctionOn'] = () => ({ exceptionDetails: { text: 'Uncaught' } });
  assert.equal(await adapter.describeTarget({
    scope, signal: openSignal(), target: { backendDOMNodeId: 44 }, choice: { value: 'x' },
  }), null, 'an option that cannot be read brings the card back');
});

test('Chromium adapter describeTarget reports what a control shows, and nothing typed into a field', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, handlers } = chromiumApis();
  let role = 'button';
  handlers['Accessibility.getPartialAXTree'] = () => ({
    nodes: [{ nodeId: '1', backendDOMNodeId: 44, role: { value: role }, name: { value: 'Options' }, ignored: false }],
  });
  handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'node-1' } });
  handlers['Runtime.callFunctionOn'] = () => ({ result: { value: 'Delete account' } });
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const read = () => adapter.describeTarget({ scope, signal: openSignal(), target: { backendDOMNodeId: 44 } });
  assert.equal((await read()).visibleText, 'Delete account');
  role = 'textbox';
  assert.equal((await read()).visibleText, undefined);
  role = 'button';
  handlers['Runtime.callFunctionOn'] = () => { throw new Error('gone'); };
  await assert.rejects(read(), /gone/, 'a control whose text cannot be read brings the card back');
});

test('the select write refuses an option other than the one that was judged', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls, handlers } = chromiumApis();
  handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'select-1' } });
  handlers['Runtime.callFunctionOn'] = () => ({ result: { value: 'changed' } });
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  await assert.rejects(adapter.execute('browser_select', { ref: '@e1', value: '1' }, {
    scope, signal: openSignal(), target: { backendDOMNodeId: 44 }, expectedOption: 'Blue',
  }), { code: 'yolo_target_unverified' });
  const call = calls.find((entry) => entry[0] === 'command' && entry[2] === 'Runtime.callFunctionOn');
  const write = vm.runInNewContext(`(${call[3].functionDeclaration})`, { Event });
  const select = (text) => ({
    tagName: 'SELECT', selectedIndex: 0, options: [{ value: '0', text: 'Red' }, { value: '1', text }], dispatchEvent() {},
  });
  const swapped = select('Delete selected users');
  assert.equal(write.call(swapped, '1', null, 'Blue'), 'changed');
  assert.equal(swapped.selectedIndex, 0, 'nothing chosen');
  const same = select('Blue');
  write.call(same, '1', null, 'Blue');
  assert.equal(same.selectedIndex, 1);
  const approved = select('Delete selected users');
  write.call(approved, '1', null, null);
  assert.equal(approved.selectedIndex, 1, 'an approved card writes as before');
});

test('on-screen text is read whole, and a text too long to judge brings the card back', async () => {
  const { createChromiumCdpAdapter } = await adaptersModule();
  const { api, calls, handlers } = chromiumApis();
  handlers['Accessibility.getPartialAXTree'] = () => ({
    nodes: [{ nodeId: '1', backendDOMNodeId: 44, role: { value: 'button' }, name: { value: 'Options' }, ignored: false }],
  });
  handlers['DOM.resolveNode'] = () => ({ object: { objectId: 'node-1' } });
  const long = `${'x '.repeat(200)}Delete account`;
  handlers['Runtime.callFunctionOn'] = () => ({ result: { value: long } });
  const adapter = createChromiumCdpAdapter({ browserApi: api });
  const read = () => adapter.describeTarget({ scope, signal: openSignal(), target: { backendDOMNodeId: 44 } });
  assert.equal((await read()).visibleText, long);
  const call = calls.find((entry) => entry[0] === 'command' && entry[2] === 'Runtime.callFunctionOn');
  const shown = vm.runInNewContext(`(${call[3].functionDeclaration})`, {});
  assert.equal(shown.call({ tagName: 'DIV', innerText: long }), long);
  assert.equal(shown.call({ tagName: 'DIV', innerText: 'x'.repeat(5001) }), null);
  handlers['Runtime.callFunctionOn'] = () => ({ result: { value: null } });
  assert.equal(await read(), null);
});
