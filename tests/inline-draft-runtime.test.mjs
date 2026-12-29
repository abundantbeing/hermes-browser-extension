import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = (file) => readFile(new URL(file, root), 'utf8');

test('page context bundle is registered dynamically, not declared in static manifests', async () => {
  const [packaged, repository, background] = await Promise.all([
    read('extension/manifest.json').then(JSON.parse),
    read('manifest.json').then(JSON.parse),
    read('extension/background.js'),
  ]);
  const launchPackaged = packaged.content_scripts.find((entry) => (entry.js || []).some((file) => file.endsWith('hermes-web-launch.js')));
  const launchRepository = repository.content_scripts.find((entry) => (entry.js || []).some((file) => file.endsWith('hermes-web-launch.js')));
  assert.ok(launchPackaged);
  assert.ok(launchRepository);
  assert.equal(
    packaged.content_scripts.find((entry) => (entry.js || []).includes('content-inline-helper.js')),
    undefined,
  );
  assert.match(background, /syncPageContextScripts/);
  assert.match(background, /createPageScriptRegistrar/);
});

test('inline helper uses approved Hermes branding, routes sessions, and supports safe apply and undo', async () => {
  const source = await read('extension/content-inline-helper.js');
  assert.match(source, /const policy = globalThis\.HermesInlineDraft/);
  assert.match(source, /__HERMES_INLINE_HELPER_GENERATION__/);
  assert.match(source, /__HERMES_INLINE_HELPER_GENERATION__ !== generation/);
  assert.match(source, /hermes-browser-extension-icon-ink\.png/);
  assert.doesNotMatch(source, /logoUrl[\s\S]{0,180}hermes-browser-extension-icon-box-white\.png/);
  assert.doesNotMatch(source, /nous-girl-solo-logo\.png/);
  assert.match(source, /maskImage|webkitMaskImage/);
  assert.match(source, /\.launcher \{[^}]*border-radius:50%/);
  assert.match(source, /inlineAssistIconAsset/);
  assert.match(source, /\.panel \{[^}]*border:1px solid var\(--hb-blue\)/);
  assert.doesNotMatch(source, /\.panel \{[^}]*box-shadow/);
  assert.match(source, /width:24px; height:24px/);
  assert.match(source, /\.launcher \{[^}]*padding:0;/s);
  assert.match(source, /\.launcher-logo \{ width:18px; height:18px;/);
  assert.match(source, /\.brand-wing \{[^}]*width:46px; height:20px;/);
  assert.match(source, /--hb-logo', tokens\.logo/);
  assert.match(source, /browserApi\.storage\.local\.get/);
  assert.match(source, /browserApi\.storage\.onChanged/);
  assert.match(source, /inlineAssistEnabled/);
  assert.match(source, /inlineAssistDefaultRoute/);
  assert.match(source, /Use this choice next time/);
  assert.match(source, /change it anytime in Settings/i);
  assert.match(source, /Draft for this field/);
  assert.match(source, /isTargetVisible/);
  assert.match(source, /policy\.inlineLauncherPosition/);
  assert.match(source, /new globalThis\.ResizeObserver/);
  assert.match(source, /new MutationObserver/);
  assert.match(source, /requestAnimationFrame/);
  assert.match(source, /visualViewport/);
  assert.match(source, /function onLauncherPointerDown\([^)]*\)\s*\{[\s\S]{0,240}preventDefault\(\)[\s\S]{0,120}stopPropagation\(\)/);
  assert.match(source, /function togglePanel\([^)]*\)\s*\{[\s\S]{0,360}panel\.hidden[\s\S]{0,180}hidePanel\(\)[\s\S]{0,180}openPanel\(\)/);
  assert.match(source, /launcher\.addEventListener\('pointerdown', onLauncherPointerDown\)/);
  assert.match(source, /launcher\.addEventListener\('click', togglePanel\)/);
  assert.match(source, /shadow\.addEventListener\('pointerdown', containAssistInteraction\)/);
  assert.match(source, /shadow\.addEventListener\('click', containAssistInteraction\)/);
  for (const keyboardEvent of ['keydown', 'keypress', 'keyup']) {
    assert.match(source, new RegExp(`shadow\\.addEventListener\\('${keyboardEvent}', containAssistInteraction\\)`));
  }
  const containmentBody = source.match(/function containAssistInteraction\([^)]*\)\s*\{([\s\S]*?)\n\s*\}/)?.[1] || '';
  assert.match(containmentBody, /stopPropagation\(\)/);
  assert.doesNotMatch(containmentBody, /preventDefault\(\)/);
  assert.doesNotMatch(source, /launcher\.addEventListener\('click', openPanel\)/);
  assert.match(source, /\.launcher \{[^}]*z-index:2;/s);
  assert.match(source, /\.panel \{[^}]*z-index:1;/s);
  assert.match(source, /circleBottom \+ 8/);
  assert.match(source, /panelScrollSuspended/);
  assert.match(source, /panel\.style\.visibility\s*=\s*'hidden'/);
  assert.match(source, /hasUnresolvedInteraction/);
  assert.doesNotMatch(source, /if \(!panel\.hidden\) hidePanel\(\);/);
  assert.doesNotMatch(source, /Math\.max\(safe, Math\.min\(viewportHeight - 54, rect\.top/);
  assert.doesNotMatch(source, /launcher\.textContent\s*=\s*['"]H['"]/);
  assert.match(source, /Hermes Assist/);
  assert.match(source, /Continue current chat/);
  assert.match(source, /Start new Assist session/);
  assert.match(source, /Run in background/);
  assert.match(source, /HERMES_INLINE_SESSION_STATUS/);
  assert.match(source, /policy\.applyResult/);
  assert.match(source, /policy\.undoResult/);
  assert.match(source, /Keep replacement/);
  assert.match(source, /inlineDraftPrimaryActionLabel/);
  assert.match(source, /Open session/);
  assert.match(source, /Auto-replace/);
  const sidepanelHtml = await read('extension/sidepanel.html');
  // Assist controls live only in the side panel Settings.
  for (const html of [sidepanelHtml]) {
    assert.match(html, /inlineAssistEnabled/);
    assert.match(html, /inlineAssistDefaultRoute/);
    assert.match(html, /id="inlineAssistModelButton"[^>]*\sdisabled(?:\s|>)/);
    assert.match(html, /Choose Assist model/);
    assert.match(html, /assistModelCapabilityHint/);
    assert.doesNotMatch(html, /inlineAssistRuntimeOptions/);
    assert.doesNotMatch(html, /<select id="inlineAssistModel"/);
    assert.match(html, /inlineAssistSessionRetention/);
    assert.match(html, /Delete after the draft returns/);
    assert.match(html, /Ask every time/);
    assert.match(html, /Run in background/);
  }
  assert.match(source, /current\.text\s*!==\s*pending\.draftText/);
  assert.match(source, /host\.dataset\.inlineAssistDefaultRoute/);
  assert.match(source, /host\.dataset\.inlineAssistSessionRetention/);
  assert.doesNotMatch(source, /\.submit\s*\(|requestSubmit\s*\(/);
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
});

test('settings surface preserves Assist model controls and explains exact-routing fallback', async () => {
  const sidepanel = await read('extension/sidepanel.js');
  for (const source of [sidepanel]) {
    assert.match(source, /assistModelRoutingSupported/);
    assert.match(source, /gateway default/i);
    assert.match(source, /inlineAssistModelButton\.disabled\s*=\s*false/);
    assert.doesNotMatch(source, /inlineAssistModelButton\.disabled\s*=\s*true/);
  }
});

test('the empty chat has no intro card, and New chat still marks the intro seen', async () => {
  const [html, source] = await Promise.all([
    read('extension/sidepanel.html'),
    read('extension/sidepanel.js'),
  ]);
  assert.doesNotMatch(html, /id="browserIntroHero"/, 'the panel no longer opens on the intro card');
  assert.match(html, /class="release-sidecar"/, 'the wordmark stays in Settings');
  assert.match(source, /function renderBrowserIntroVisibility\(/);
  assert.doesNotMatch(source, /browserIntroHero/);
  assert.match(source, /newSessionButton\.addEventListener[\s\S]{0,1200}await persistBrowserIntroSeen\(\);[\s\S]{0,900}await beginDraftWithLoader\(\);/);
  assert.match(source, /createSessionButton\.addEventListener[\s\S]{0,400}await persistBrowserIntroSeen\(\);[\s\S]{0,300}await beginDraftWithLoader\(\);/);
});

test('background queues sender-bound requests, exposes session status, and registers branded context menus', async () => {
  const [source, contextMenuController, contextMenuConfig, packaged, repository] = await Promise.all([
    read('extension/background.js'),
    read('extension/lib/context-menu-controller.mjs'),
    read('extension/lib/context-menu-config.mjs'),
    read('extension/manifest.json').then(JSON.parse),
    read('manifest.json').then(JSON.parse),
  ]);
  assert.match(source, /HERMES_INLINE_DRAFT_REQUEST/);
  assert.match(source, /HERMES_INLINE_SESSION_STATUS/);
  assert.match(source, /sender\?\.tab\?\.id/);
  assert.match(source, /runInlineDraftInServiceWorker/);
  assert.match(source, /if \(request\.route === INLINE_DRAFT_ROUTES\.BACKGROUND\) return runInlineDraftInServiceWorker/);
  assert.match(source, /source: restSessionCreateSource\(\)/);
  assert.match(source, /buildAssistModelRouteRequest/);
  assert.match(source, /normalizeGatewayCapabilities/);
  assert.match(source, /\/v1\/capabilities/);
  assert.match(source, /assertAssistModelSelectionAcknowledged/);
  assert.doesNotMatch(source, /createResponse\.status !== 409/);
  assert.match(source, /deleteUnacknowledgedAssistSession/);
  assert.match(source, /Cleanup also failed/);
  assert.match(source, /\.\.\.attemptRouteRequest/);
  // Falling back off the chosen model keeps Assist's effort.
  assert.match(source, /attemptRouteRequest = assistEffortRequest\(settings\);/);
  assert.doesNotMatch(source, /attemptRouteRequest = \{\};/);
  assert.match(source, /assistModelFallbackNotice/);
  assert.match(source, /modelNotice/);
  assert.match(source, /inlineAssistSessionRetention === 'delete'/);
  assert.match(source, /assistSessionTitle\(request, \{ suffix: sessionId\.slice\(-4\) \}\)/);
  assert.match(source, /resolveBrowserApi/);
  assert.match(source, /browserApi\.storage\.session/);
  assert.doesNotMatch(source, /(?<![\w.])chrome\.storage/);
  assert.match(source, /openAssistSidePanelFromGesture\(sender\.tab\)/);
  assert.match(source, /expiresAt/);
  assert.match(source, /createContextMenuController/);
  assert.match(source, /contextMenuController\.handleClick/);
  assert.match(source, /openHermesPanelFromContextGesture/);
  assert.match(source, /Side panel open resolved without visibility confirmation; not opening a fallback tab/);
  assert.match(contextMenuController, /chromeApi\.contextMenus\.create/);
  assert.match(contextMenuController, /browserMenuIdForItem/);
  assert.match(contextMenuController, /contextMenuDefaultRoute/);
  assert.match(contextMenuConfig, /Ask Hermes about this selection/);
  assert.match(contextMenuConfig, /Improve selected text/);
  assert.match(contextMenuConfig, /Explain selection/);
  assert.ok(packaged.permissions.includes('contextMenus'));
  assert.ok(repository.permissions.includes('contextMenus'));
});

test('sidepanel claims queued requests, honors current/new/background routing, and returns session metadata', async () => {
  const source = await read('extension/sidepanel.js');
  assert.match(source, /buildInlineDraftPrompt/);
  assert.match(source, /sanitizeInlineDraftResult/);
  assert.match(source, /request\.route\s*===\s*INLINE_DRAFT_ROUTES\.BACKGROUND/);
  assert.match(source, /request\.route\s*===\s*INLINE_DRAFT_ROUTES\.NEW/);
  assert.match(source, /createInlineBackgroundSession/);
  assert.match(source, /\{ ok: true, text, contextWithheld, sessionId/);
  assert.match(source, /forceChatOnly:\s*true/);
  assert.match(source, /'assist\.options_heading'/);
  assert.match(source, /executeContextMenuRequest/);
  assert.match(source, /handleContextMenuRouteChoice/);
  assert.match(source, /askHermes\(userText/);
  assert.doesNotMatch(source, /Review the selected text and prompt, then send when ready/);
  assert.match(source, /HERMES_INLINE_DRAFT_RESULT/);
  assert.match(source, /documentId/);
  assert.match(source, /requestId/);
  assert.doesNotMatch(source, /HERMES_INLINE_DRAFT_RESULT[\s\S]{0,600}(?:tabs\.executeScript|scripting\.executeScript)/);
});

test('inline runtime wires semantic site profiles, persisted context controls, and obstacle-aware placement', async () => {
  const source = await read('extension/content-inline-helper.js');
  assert.match(source, /inspectInlineSite\?\.\(document,\s*candidate/);
  assert.match(source, /captureInlineSiteContext\?\.\(document,\s*target,\s*captureProfile\)/);
  assert.match(source, /hermesInlineSiteContextPreferences/);
  assert.match(source, /inlineLauncherPlacement/);
  assert.match(source, /obstacleRects/);
  assert.match(source, /launcher\.dataset\.placement/);
  assert.match(source, /DRAFT ONLY/);
  assert.match(source, /BOUNDED/);
  assert.match(source, /Copy to use/);
  assert.match(source, /applyMode:\s*supportsSafeApply\s*\?\s*['"]safe-apply['"]\s*:\s*['"]copy-only['"]/);
});

test('inline helper consumes each matching result request at most once', async () => {
  const source = await read('extension/content-inline-helper.js');
  assert.match(source, /let handledResultRequestId = ''/);
  assert.match(source, /message\.requestId === handledResultRequestId/);
  assert.match(source, /handledResultRequestId = message\.requestId/);
});

test('Hermes Assist scroll surfaces float the branded thumb over their content, with no strip kept for it', async () => {
  const source = await read('extension/content-inline-helper.js');
  // No area keeps an empty strip beside its content for a scrollbar.
  assert.doesNotMatch(source, /scrollbar-gutter/);
  assert.match(source, /overlayScrollbar\?\.attachOverlayScrollbar\(panel\);/);
  assert.match(source, /overlayScrollbar\?\.attachOverlayScrollbar\(list, \{ watchResize: false \}\);/);
  assert.match(source, /overlayScrollbar\?\.attachOverlayScrollbar\(preview, \{ watchResize: false \}\);/);
  // The textarea cannot hold the thumb: it keeps the canonical sharp bar, nothing more.
  assert.match(source, /\.custom::-webkit-scrollbar \{ width:8px; \}/);
  assert.match(source, /\.custom::-webkit-scrollbar-thumb \{ background:rgba\(var\(--hermes-fg-rgb\),0\.45\); border:1px solid var\(--hermes-line-strong\); \}/);
  assert.doesNotMatch(source, /::-webkit-scrollbar-(?:track|button|corner)/);
});

test('a background Assist retry creates a new session id, since Hermes never reuses a deleted one', async () => {
  const background = await read('extension/background.js');
  const runner = background.match(/async function runInlineDraftInServiceWorker\([\s\S]*?\n\}/)?.[0] || '';
  const loop = runner.slice(runner.indexOf('for (let attempt = 0;'));
  assert.ok(loop.length > 0, 'the retry loop');
  assert.match(loop.slice(0, loop.indexOf("client.fetch('/api/sessions'")), /const sessionId = assistSessionId\(\);/, 'a fresh id before each create');
});

test('background Assist hydrates packed gateway credentials before calling the API', async () => {
  const background = await read('extension/background.js');
  const runner = background.match(/async function runInlineDraftInServiceWorker\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(runner, /const settings = await readStoredSettings\(\);/);
  assert.doesNotMatch(runner, /hermesBrowserSettings \|\| \{\}/);
});

test('only Run in background runs in the service worker; Continue and New hand off to the side panel', async () => {
  const background = await read('extension/background.js');
  const queue = background.match(/\nfunction queueInlineDraftRequest\([\s\S]*?\n\}/)?.[0] || '';
  assert.ok(queue, 'queueInlineDraftRequest is synchronous, so the side panel opens inside the click');
  assert.match(queue, /if \(request\.route === INLINE_DRAFT_ROUTES\.BACKGROUND\) return runInlineDraftInServiceWorker\(request, sender, tabId\);/);
  assert.doesNotMatch(queue, /INLINE_DRAFT_ROUTES\.NEW\]?\.includes|\[INLINE_DRAFT_ROUTES\.BACKGROUND, INLINE_DRAFT_ROUTES\.NEW\]/);
  assert.match(queue, /handOffInlineDraftToSidePanel\(\{[\s\S]*openSidePanel: \(\) => openAssistSidePanelFromGesture\(sender\.tab\)/);
  assert.doesNotMatch(queue, /\bawait\b/);
  assert.doesNotMatch(queue, /openHermesPanel\(/);
  assert.match(background, /async function sidePanelIsOpen\(\) \{[\s\S]*?getContexts\?\.\(\{ contextTypes: \['SIDE_PANEL'\] \}\)/);
});

test('Assist opens only a real side panel, never a full tab or a popup window', async () => {
  const background = await read('extension/background.js');
  const opener = background.match(/\nfunction openAssistSidePanelFromGesture\([\s\S]*?\n\}/)?.[0] || '';
  assert.ok(opener, 'the Assist opener');
  // A resolved open is the answer: waiting for sidePanel.onOpened, which Comet does not send, is what put a
  // full tab beside the panel.
  assert.match(opener, /openSidePanelInClick\(browserApi\.sidePanel, /);
  assert.doesNotMatch(opener, /openSidePanelWithConfirmation/);
  assert.doesNotMatch(opener, /\bawait\b/);
  assert.doesNotMatch(opener, /openHermesPanelFallback|openOrFocusPanelTab|windows\.create|tabs\.create/);
});

test('a finished background run no longer opens its chat afterwards, outside the click', async () => {
  const background = await read('extension/background.js');
  const runner = background.match(/async function runInlineDraftInServiceWorker\([\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(runner, /queueOpenSessionRequest/);
});
