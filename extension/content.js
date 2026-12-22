/* Hermes Browser Extension - content-script bridge.
 *
 * Re-entry contract: this file may execute MULTIPLE times in the same frame -
 * once from the manifest-declared content_scripts list and again via the
 * scripting.install-fallback path used when tabs.sendMessage rejects (see
 * sendContentMessageWithInstallFallback in sidepanel.js), including in frames
 * where the manifest injection already ran. To stay idempotent:
 *   - everything lives inside this IIFE so top-level const/let/function
 *     declarations are scoped per execution and can never collide
 *     ("Identifier has already been declared", issue #86),
 *   - cross-run coordination happens exclusively through globalThis sentinels
 *     (__HERMES_BROWSER_CONTENT_LISTENER__, __HERMES_BROWSER_CONTENT_LOADED__),
 *   - the previous run's message listener is removed before a fresh one binds,
 *     stale element-pick capture handlers are detached via __HERMES_ELEMENT_PICK_HANDLERS__,
 *     and element-pick styles are added only when absent.
 * Do not hoist any declaration out of the IIFE.
 */
(() => {
  const boot = () => {
  const browserApi = globalThis.hermesBrowserApi;
  const CONTENT_SCRIPT_VERSION = '2026-07-16-extraction-site-adapters-v1';
  const previousListener = globalThis.__HERMES_BROWSER_CONTENT_LISTENER__;
  if (previousListener) {
    try {
      browserApi.runtime.onMessage.removeListener(previousListener);
    } catch (_error) {
      // The previous listener can belong to an invalidated extension context after reload.
    }
  }
  globalThis.__HERMES_BROWSER_CONTENT_LOADED__ = CONTENT_SCRIPT_VERSION;

  const HermesContentExtractor = globalThis.HermesContentExtractor;
  const HermesSiteAdapters = globalThis.HermesSiteAdapters;
  const HermesPageAnnotation = globalThis.HermesPageAnnotation;
  const HermesPageSnap = globalThis.HermesPageSnap;

  const TEXT_LIMITS = {
    minimal: 4_000,
    normal: 12_000,
    full: 30_000,
  };

  const PICK_STYLE_ID = 'hermes-element-pick-style';
  const OUTER_HTML_LIMIT = 4_000;
  const PICK_TEXT_LIMIT = 2_000;
  const ELEMENT_PICK_MESSAGES = Object.freeze({
    START: 'HERMES_START_ELEMENT_PICK',
    CANCEL: 'HERMES_CANCEL_ELEMENT_PICK',
    RESULT: 'HERMES_ELEMENT_PICK_RESULT',
    PICKING: 'HERMES_ELEMENT_PICKING',
    CANCELLED: 'HERMES_ELEMENT_PICK_CANCELLED',
  });
  const BROWSER_CONTROL_INDICATOR_MESSAGE = 'HERMES_BROWSER_CONTROL_INDICATOR';
  const BROWSER_CONTROL_INDICATOR_MIN_VISIBLE_MS = 180;
  const BROWSER_CONTROL_ACTION_LABELS = Object.freeze({
    browser_back: 'Going back',
    browser_batch: 'Running steps',
    browser_click: 'Clicking',
    browser_drag: 'Dragging',
    browser_hover: 'Hovering',
    browser_navigate: 'Navigating',
    browser_press: 'Pressing a key',
    browser_screenshot: 'Capturing',
    browser_scroll: 'Scrolling',
    browser_scroll_to: 'Scrolling to target',
    browser_snapshot: 'Reading page',
    browser_tab_activate: 'Switching tab',
    browser_tab_close: 'Closing tab',
    browser_tab_create: 'Creating tab',
    browser_tab_group: 'Grouping tabs',
    browser_tab_ungroup: 'Ungrouping tabs',
    browser_tabs: 'Checking tabs',
    browser_type: 'Typing',
  });
  let youtubeTranscriptCache = null;
  let pickModeActive = false;
  let pickPurpose = 'context';
  let pickTheme = null;
  let highlightedElement = null;

  function detachGlobalPickHandlers() {
    const handlers = globalThis.__HERMES_ELEMENT_PICK_HANDLERS__;
    if (!handlers) return;
    document.removeEventListener('mousemove', handlers.onPickMouseMove, true);
    document.removeEventListener('click', handlers.onPickClick, true);
    document.removeEventListener('keydown', handlers.onPickKeydown, true);
    globalThis.__HERMES_ELEMENT_PICK_HANDLERS__ = null;
    document.documentElement.classList.remove('hermes-element-pick-mode');
    document.documentElement.removeAttribute('data-hermes-pick-purpose');
  }

  detachGlobalPickHandlers();
  let browserControlIndicatorHost = null;
  let browserControlIndicatorSuspended = false;
  let browserControlIndicatorShownAt = 0;
  let browserControlIndicatorHideTimer = null;

  function clamp(value, limit) {
    return HermesContentExtractor?.clampExtractedText?.(value, limit)?.text
      || String(value || '').slice(0, limit);
  }

  function clampPickerText(value = '', max = PICK_TEXT_LIMIT) {
    return clamp(value, max);
  }

  function removeBrowserControlIndicator() {
    if (browserControlIndicatorHideTimer) clearTimeout(browserControlIndicatorHideTimer);
    browserControlIndicatorHideTimer = null;
    browserControlIndicatorHost?.remove?.();
    browserControlIndicatorHost = null;
    browserControlIndicatorSuspended = false;
  }

  // The visual hold lives here so the command result never waits on it.
  function finishBrowserControlIndicator() {
    const remaining = BROWSER_CONTROL_INDICATOR_MIN_VISIBLE_MS - (Date.now() - browserControlIndicatorShownAt);
    if (!browserControlIndicatorHost || remaining <= 0) {
      removeBrowserControlIndicator();
      return;
    }
    if (browserControlIndicatorHideTimer) clearTimeout(browserControlIndicatorHideTimer);
    browserControlIndicatorHideTimer = setTimeout(removeBrowserControlIndicator, remaining);
  }

  function showBrowserControlIndicator(action = '', targetRect = null) {
    removeBrowserControlIndicator();
    const label = BROWSER_CONTROL_ACTION_LABELS[String(action || '').trim()];
    if (!label) return false;
    const host = document.createElement('div');
    host.className = 'browser-control-indicator';
    host.setAttribute('aria-hidden', 'true');
    const root = host.attachShadow({ mode: 'closed' });
    const rect = targetRect && typeof targetRect === 'object'
      ? {
        x: Math.round(Number(targetRect.x)),
        y: Math.round(Number(targetRect.y)),
        width: Math.round(Number(targetRect.width)),
        height: Math.round(Number(targetRect.height)),
      }
      : null;
    const targetStyle = rect && Object.values(rect).every(Number.isFinite) && rect.width > 0 && rect.height > 0
      ? `display:block;left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px;`
      : 'display:none;';
    root.innerHTML = `<style>
      :host { all: initial; }
      .badge { position: fixed; top: 14px; right: 14px; z-index: 2147483646; display: flex; align-items: center; gap: 8px; box-sizing: border-box; max-width: min(250px, calc(100vw - 28px)); padding: 8px 10px; border: 1px solid #0505e8; border-radius: 0; background: #f4f2eb; color: #111; box-shadow: 0 8px 24px rgba(0,0,0,.18); font: 700 10px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: .08em; text-transform: uppercase; pointer-events: none; }
      .target { position: fixed; z-index: 2147483645; box-sizing: border-box; border: 2px solid #0505e8; background: rgba(5,5,232,.08); box-shadow: 0 0 0 2px rgba(255,255,255,.75); pointer-events: none; ${targetStyle} }
      i { display: block; width: 7px; height: 7px; border-radius: 999px; background: #36ff7a; box-shadow: 0 0 0 1px #111; }
      span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      @media (prefers-color-scheme: dark) { div { border-color: #36ff7a; background: #111; color: #f4f2eb; } i { box-shadow: 0 0 0 1px #f4f2eb; } }
      @media (prefers-reduced-motion: reduce) { div { transition: none; } }
    </style><div class="target"></div><div class="badge"><i></i><span>Hermes · ${label}</span></div>`;
    (document.documentElement || document.body).appendChild(host);
    browserControlIndicatorHost = host;
    browserControlIndicatorShownAt = Date.now();
    return true;
  }

  function escapeCssIdent(value = '') {
    const raw = String(value || '');
    if (!raw) return '';
    if (typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function') {
      return globalThis.CSS.escape(raw);
    }
    return raw.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
  }

  function buildCssSelector(element) {
    if (!element || element.nodeType !== 1) return '';
    const parts = [];
    let node = element;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      const tag = node.tagName.toLowerCase();
      let part = tag;
      if (node.id) {
        part = `${tag}#${escapeCssIdent(node.id)}`;
        parts.unshift(part);
        break;
      }
      const testId = node.getAttribute?.('data-testid') || node.getAttribute?.('data-test-id');
      if (testId) {
        part = `${tag}[data-testid="${String(testId).replace(/"/g, '\\"')}"]`;
        parts.unshift(part);
        break;
      }
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
        if (siblings.length > 1) {
          const index = siblings.indexOf(node) + 1;
          part = `${tag}:nth-of-type(${index})`;
        }
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function captureElementSnapshot(element) {
    if (!element || element.nodeType !== 1) {
      return { ok: false, reason: 'not_an_element' };
    }
    const tag = element.tagName.toLowerCase();
    const rect = element.getBoundingClientRect?.();
    const attrs = {};
    for (const name of ['id', 'class', 'name', 'type', 'href', 'src', 'role', 'aria-label', 'aria-labelledby', 'data-testid', 'data-test-id']) {
      const value = element.getAttribute?.(name);
      if (value) attrs[name] = value.slice(0, 500);
    }
    const className = typeof element.className === 'string' ? element.className.trim().slice(0, 300) : '';
    const text = clampPickerText((element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim());
    let outerHtml = '';
    try {
      outerHtml = clampPickerText(element.outerHTML || '', OUTER_HTML_LIMIT);
    } catch {
      outerHtml = '';
    }
    return {
      ok: true,
      tag,
      selector: buildCssSelector(element),
      text,
      outerHtml,
      className,
      attributes: attrs,
      boundingBox: rect
        ? {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
        : null,
      capturedAt: new Date().toISOString(),
    };
  }

  function pageContextCaptureRefusedResponse(reasonKey = 'status.page_context_capture_off') {
    return {
      ok: false,
      skipped: true,
      skipReason: 'blocked',
      reasonKey,
      reason: '',
      text: '',
      selectedText: '',
      meta: {},
    };
  }

  function pageScriptPolicyLocationToken() {
    try {
      return `${location.origin}\u0000${location.href}`;
    } catch {
      return '';
    }
  }

  function pageContextCaptureAllowedForCurrentLocation() {
    const gate = globalThis.__HERMES_PAGE_SCRIPT_POLICY__;
    if (!gate || gate.latestInject !== true) return false;
    if (globalThis.__HERMES_PAGE_SCRIPTS_BLOCKED__ === true) return false;
    const token = pageScriptPolicyLocationToken();
    if (token && gate.policyLocationToken && gate.policyLocationToken !== token) return false;
    return true;
  }

  function pageContextCaptureMatchesRequest(message) {
    const expected = String(message?.options?.captureRequestAnchorToken || '').trim();
    if (!expected) return true;
    return pageScriptPolicyLocationToken() === expected;
  }

  function pageContextCaptureBlockedByGate() {
    if (!pageContextCaptureAllowedForCurrentLocation()) return true;
    return false;
  }

  function pageContextCaptureUrlBlocked(url = location.href) {
    const check = globalThis.hermesIsPageContextCaptureUrlBlocked;
    if (typeof check !== 'function') return false;
    const allowLocal = globalThis.__HERMES_PAGE_SCRIPT_POLICY__?.allowLocalDocuments === true;
    return check(String(url || ''), { allowLocalDocuments: allowLocal });
  }

  function collectContext(options = {}) {
    if (pageContextCaptureUrlBlocked()) {
      return pageContextCaptureRefusedResponse('status.page_context_capture_blocked');
    }
    if (pageContextCaptureBlockedByGate()) {
      return pageContextCaptureRefusedResponse();
    }
    if (!HermesContentExtractor?.collectPageContext) {
      throw new Error('Hermes content extractor runtime is unavailable.');
    }
    const depth = options.depth || 'normal';
    const limit = TEXT_LIMITS[depth] || TEXT_LIMITS.normal;
    const pageContext = HermesContentExtractor.collectPageContext(document, {
      maxTextChars: Number(options.maxTextChars) > 0 ? Math.min(200_000, Number(options.maxTextChars)) : limit,
      maxSelectedTextChars: Math.min(limit, 8_000),
      selectedText: globalThis.getSelection?.().toString() || '',
      source: 'content-script',
      url: location.href,
    });
    if (!HermesSiteAdapters?.inspectSite || !HermesSiteAdapters?.applySiteAdapterPolicy) return pageContext;
    const siteAdapter = HermesSiteAdapters.inspectSite(document, {
      url: location.href,
      explicitCapture: Boolean(options.explicitSiteCapture),
      maxTextChars: options.maxTextChars,
    });
    return HermesSiteAdapters.applySiteAdapterPolicy(pageContext, siteAdapter);
  }

  function findBalancedJson(source, token) {
    const tokenIndex = source.indexOf(token);
    if (tokenIndex < 0) return null;
    const start = source.indexOf('{', tokenIndex + token.length);
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let index = start; index < source.length; index += 1) {
      const char = source[index];
      if (inString) {
        if (escape) {
          escape = false;
        } else if (char === '\\') {
          escape = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        if (depth === 0) return source.slice(start, index + 1);
      }
    }
    return null;
  }

  function youtubePlayerResponse() {
    const scripts = Array.from(document.scripts || []);
    for (const script of scripts) {
      const text = script.textContent || '';
      if (!text.includes('ytInitialPlayerResponse')) continue;
      const json = findBalancedJson(text, 'ytInitialPlayerResponse');
      if (!json) continue;
      try {
        return JSON.parse(json);
      } catch (_error) {
        // Try next script.
      }
    }
    return null;
  }

  function captionTracks(videoId = '') {
    const response = youtubePlayerResponse();
    const loaded = response?.videoDetails?.videoId || '';
    if (videoId && loaded && loaded !== videoId) return [];
    return response?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  }

  function pickCaptionTrack(tracks = []) {
    if (!tracks.length) return null;
    return tracks.find((track) => track.languageCode === 'en' && track.kind !== 'asr')
      || tracks.find((track) => track.languageCode === 'en')
      || tracks.find((track) => track.kind !== 'asr')
      || tracks[0];
  }

  function parseTimedTextXml(xml = '') {
    const doc = new DOMParser().parseFromString(String(xml || ''), 'text/xml');
    const segment = (node, start, duration, scale) => ({
      start: Number(node.getAttribute(start) || 0) / scale,
      duration: Number(node.getAttribute(duration) || 0) / scale,
      text: (node.textContent || '').replace(/\s+/g, ' ').trim(),
    });
    const srv1 = Array.from(doc.querySelectorAll('text'))
      .map((node) => segment(node, 'start', 'dur', 1))
      .filter((item) => item.text);
    if (srv1.length) return srv1;
    return Array.from(doc.querySelectorAll('p[t]'))
      .map((node) => segment(node, 't', 'd', 1000))
      .filter((item) => item.text);
  }

  async function fetchCaptionTrack(videoId) {
    const track = pickCaptionTrack(captionTracks(videoId));
    if (!track?.baseUrl) return { ok: false, reason: 'no_caption_tracks', source: 'page-dom' };
    const url = new URL(track.baseUrl);
    if (!url.searchParams.has('fmt')) url.searchParams.set('fmt', 'srv3');
    const requestOptions = { credentials: 'omit', redirect: 'error' };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      requestOptions.signal = AbortSignal.timeout(8_000);
    }
    const response = await fetch(url.toString(), requestOptions);
    if (!response.ok) return { ok: false, reason: `caption_fetch_${response.status}`, source: 'page-dom' };
    const segments = parseTimedTextXml(await response.text());
    if (!segments.length) return { ok: false, reason: 'empty_caption_track', source: 'page-dom' };
    return {
      ok: true,
      source: 'page-dom',
      language: track.languageCode || '',
      text: segments.map((segment) => segment.text).join('\n'),
      segments,
    };
  }

  async function readTranscriptPanel() {
    const reader = globalThis.HermesYoutubeTranscriptPage?.readPanel;
    if (typeof reader !== 'function') return { ok: false, reason: 'transcript_reader_unavailable', source: 'page-transcript' };
    return reader(document);
  }

  function currentYoutubeVideoId() {
    try {
      const url = new URL(location.href);
      const fromQuery = url.searchParams.get('v');
      if (fromQuery) return fromQuery;
      const match = url.pathname.match(/^\/(?:shorts|live|embed)\/([^/?#]+)/);
      return match ? match[1] : '';
    } catch (_error) {
      return '';
    }
  }

  function stillOnYoutubeVideo(videoId) {
    const current = currentYoutubeVideoId();
    return !videoId || !current || current === videoId;
  }

  async function youtubeTranscriptCaptureAllowed() {
    const refresh = globalThis.hermesRefreshPageScriptPolicy;
    if (typeof refresh === 'function' && !(await refresh().catch(() => false))) return false;
    return pageContextCaptureAllowedForCurrentLocation() && !pageContextCaptureUrlBlocked();
  }

  async function collectYoutubeTranscript(videoId = '') {
    if (!stillOnYoutubeVideo(videoId)) return { ok: false, reason: 'video_changed', source: 'page-dom' };
    if (videoId && youtubeTranscriptCache?.videoId === videoId) return youtubeTranscriptCache.result;
    const failures = [];
    for (const [attempt, source] of [[fetchCaptionTrack, 'page-dom'], [readTranscriptPanel, 'page-transcript']]) {
      let result;
      try {
        result = await attempt(videoId);
      } catch (error) {
        result = { ok: false, reason: error?.message || String(error), source };
      }
      if (!stillOnYoutubeVideo(videoId)) return { ok: false, reason: 'video_changed', source };
      if (result?.ok && result.segments?.length) {
        const transcript = { ...result, text: result.text || result.segments.map((segment) => segment.text).join('\n') };
        if (videoId) youtubeTranscriptCache = { videoId, result: transcript };
        return transcript;
      }
      failures.push(`${result?.source || source}:${result?.reason || 'unavailable'}`);
    }
    return { ok: false, reason: failures.join('; '), source: 'page-dom' };
  }

  function ensurePickStyles() {
    if (document.getElementById(PICK_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PICK_STYLE_ID;
    style.textContent = `
      .hermes-element-pick-highlight {
        outline: 2px solid #e11d48 !important;
        outline-offset: 2px !important;
        cursor: crosshair !important;
      }
      html.hermes-element-pick-mode, html.hermes-element-pick-mode * {
        cursor: crosshair !important;
      }
      html.hermes-element-pick-mode::before {
        content: 'Hermes: click an element (Esc to cancel)';
        position: fixed;
        top: 12px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483646;
        background: rgba(15, 23, 42, 0.92);
        color: #f8fafc;
        padding: 8px 14px;
        border-radius: 8px;
        font: 13px/1.4 system-ui, sans-serif;
        pointer-events: none;
        box-shadow: 0 4px 20px rgba(0,0,0,0.35);
      }
      html.hermes-element-pick-mode[data-hermes-pick-purpose="comment"]::before {
        content: 'Hermes: click an element to comment (Esc to cancel)';
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function clearHighlight() {
    if (highlightedElement) {
      highlightedElement.classList.remove('hermes-element-pick-highlight');
      highlightedElement = null;
    }
  }

  function setHighlight(element) {
    if (!element || element === highlightedElement) return;
    clearHighlight();
    highlightedElement = element;
    highlightedElement.classList.add('hermes-element-pick-highlight');
  }

  function teardownPickMode({ cancelled = false, pickedElement = null } = {}) {
    if (!pickModeActive && !globalThis.__HERMES_ELEMENT_PICK_HANDLERS__) return;
    pickModeActive = false;
    pickPurpose = 'context';
    clearHighlight();
    detachGlobalPickHandlers();
    if (cancelled) {
      browserApi.runtime.sendMessage({
        type: ELEMENT_PICK_MESSAGES.CANCELLED,
        url: location.href,
      }).catch(() => {});
    } else if (pickedElement) {
      browserApi.runtime.sendMessage({
        type: ELEMENT_PICK_MESSAGES.RESULT,
        url: location.href,
        pickedElement,
      }).catch(() => {});
    }
  }

  function elementUnderPointer(event) {
    let target = document.elementFromPoint(event.clientX, event.clientY);
    while (target?.shadowRoot) {
      const inner = target.shadowRoot.elementFromPoint(event.clientX, event.clientY);
      if (!inner || inner === target) break;
      target = inner;
    }
    if (!target || target === document.documentElement || target === document.body) return null;
    if (target.id === PICK_STYLE_ID) return null;
    return target;
  }

  function onPickMouseMove(event) {
    if (!pickModeActive) return;
    const element = elementUnderPointer(event);
    if (element) setHighlight(element);
  }

  function onPickClick(event) {
    if (!pickModeActive) return;
    event.preventDefault();
    event.stopPropagation();
    const element = elementUnderPointer(event) || highlightedElement;
    if (!element) return;
    const snapshot = captureElementSnapshot(element);
    if (!snapshot.ok) return;
    const commentMode = pickPurpose === 'comment';
    teardownPickMode({ pickedElement: snapshot });
    if (commentMode) {
      const visible = String(snapshot.text || '').replace(/\s+/g, ' ').trim();
      const last = String(snapshot.selector || '').split('>').pop()?.trim() || '';
      const label = visible
        ? (visible.length > 42 ? `${visible.slice(0, 41)}…` : visible)
        : (last || snapshot.tag || 'Element');
      const openCard = (theme) => {
        HermesPageAnnotation?.mountPageCommentCard?.(document, {
          label,
          detail: snapshot.selector || '',
          rect: snapshot.boundingBox,
          theme,
          onQueue: (note) => {
            browserApi.runtime.sendMessage({
              type: HermesPageAnnotation?.PAGE_ANNOTATION_MESSAGES?.CARD_SUBMIT || 'HERMES_PAGE_COMMENT_CARD_SUBMIT',
              action: 'queue',
              note,
              pickedElement: snapshot,
              url: location.href,
            }).catch(() => {});
          },
          onSend: (note) => {
            browserApi.runtime.sendMessage({
              type: HermesPageAnnotation?.PAGE_ANNOTATION_MESSAGES?.CARD_SUBMIT || 'HERMES_PAGE_COMMENT_CARD_SUBMIT',
              action: 'send',
              note,
              pickedElement: snapshot,
              url: location.href,
            }).catch(() => {});
          },
          onCancel: () => {
            browserApi.runtime.sendMessage({
              type: HermesPageAnnotation?.PAGE_ANNOTATION_MESSAGES?.CARD_CANCEL || 'HERMES_PAGE_COMMENT_CARD_CANCEL',
              url: location.href,
            }).catch(() => {});
          },
        });
      };
      if (pickTheme) openCard(pickTheme);
      else {
        browserApi.storage?.local?.get?.('hermesBrowserSettings')
          .then((stored) => openCard(HermesPageAnnotation?.resolvePageCommentCardTheme?.(stored?.hermesBrowserSettings || {})))
          .catch(() => openCard(null));
      }
    }
  }

  function onPickKeydown(event) {
    if (!pickModeActive) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      teardownPickMode({ cancelled: true });
    }
  }

  function startPickMode(message = {}) {
    if (pickModeActive) return { ok: true, alreadyActive: true };
    annotationController?.cancel?.();
    HermesPageAnnotation?.hidePageCommentCard?.(document);
    detachGlobalPickHandlers();
    pickModeActive = true;
    pickPurpose = message.purpose === 'comment' ? 'comment' : 'context';
    pickTheme = message.theme && typeof message.theme === 'object' ? message.theme : null;
    ensurePickStyles();
    document.documentElement.classList.add('hermes-element-pick-mode');
    document.documentElement.setAttribute('data-hermes-pick-purpose', pickPurpose);
    document.addEventListener('mousemove', onPickMouseMove, true);
    document.addEventListener('click', onPickClick, true);
    document.addEventListener('keydown', onPickKeydown, true);
    globalThis.__HERMES_ELEMENT_PICK_HANDLERS__ = { onPickMouseMove, onPickClick, onPickKeydown };
    browserApi.runtime.sendMessage({ type: ELEMENT_PICK_MESSAGES.PICKING, url: location.href }).catch(() => {});
    return { ok: true };
  }

  function cancelPickMode() {
    HermesPageAnnotation?.hidePageCommentCard?.(document);
    teardownPickMode({ cancelled: true });
    return { ok: true };
  }

  const annotationController = HermesPageAnnotation?.createPageAnnotationController?.({
    document,
    sendMessage: (message) => {
      browserApi.runtime.sendMessage(message).catch(() => {});
    },
  }) || null;

  const pageSnapController = HermesPageSnap?.createPageSnapController?.({ document, window }) || null;

  function annotationCaptureRefusal() {
    if (pageContextCaptureUrlBlocked()) return pageContextCaptureRefusedResponse('status.page_context_capture_blocked');
    if (pageContextCaptureBlockedByGate()) return pageContextCaptureRefusedResponse();
    return null;
  }

  function startAnnotationMode(message = {}) {
    cancelPickMode();
    if (!annotationController) return { ok: false, error: 'Page annotation runtime is unavailable.' };
    const refused = annotationCaptureRefusal();
    if (refused) {
      annotationController.detach?.();
      return { ...refused, reason: 'page_context_capture_refused' };
    }
    const started = annotationController.start({
      sessionId: message.sessionId,
      mode: message.mode,
      strings: message.strings,
      theme: message.theme,
      pins: message.pins,
      nextNumber: message.nextNumber,
    });
    return { ...started, documentKey: HermesPageAnnotation.createDocumentKey(document) };
  }

  function startAnnotationModeWhenAllowed(message, sendResponse) {
    const refresh = globalThis.hermesRefreshPageScriptPolicy;
    if (typeof refresh !== 'function') {
      sendResponse(startAnnotationMode(message));
      return;
    }
    refresh()
      .then((allowed) => {
        if (!allowed) {
          annotationController?.detach?.();
          sendResponse({ ...pageContextCaptureRefusedResponse(), reason: 'page_context_capture_refused' });
          return;
        }
        sendResponse(startAnnotationMode(message));
      })
      .catch(() => sendResponse({ ...pageContextCaptureRefusedResponse(), reason: 'page_context_capture_refused' }));
  }

  function cancelAnnotationMode() {
    return annotationController?.cancel?.() || { ok: true };
  }

  function abortPageOverlays() {
    HermesPageAnnotation?.hidePageCommentCard?.(document);
    cancelPickMode();
    if (annotationController?.detach) annotationController.detach();
    else cancelAnnotationMode();
    return { ok: true };
  }

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!pickModeActive && !document.querySelector('[data-hermes-page-comment-card]')) return;
    event.preventDefault();
    event.stopPropagation();
    abortPageOverlays();
    browserApi.runtime.sendMessage({
      type: HermesPageAnnotation?.PAGE_ANNOTATION_MESSAGES?.CARD_CANCEL || 'HERMES_PAGE_COMMENT_CARD_CANCEL',
      url: location.href,
    }).catch(() => {});
  }, true);

  // Every content-script document announces a new authoritative frame
  // generation to the MV3 worker. The message carries no page URL or content;
  // sender.tab/frameId are supplied by the browser and cannot be spoofed by the
  // page. It also wakes a suspended worker without requiring the side panel.
  browserApi.runtime.sendMessage({ type: 'HERMES_CONTROLLER_DOCUMENT_READY' }).catch(() => {});

  const messageListener = (message, _sender, sendResponse) => {
    if (message?.type === BROWSER_CONTROL_INDICATOR_MESSAGE) {
      if (message.phase === 'finish') finishBrowserControlIndicator();
      else if (message.phase === 'suspend') {
        browserControlIndicatorSuspended = true;
        if (browserControlIndicatorHost) browserControlIndicatorHost.style.display = 'none';
      } else if (message.phase === 'resume') {
        browserControlIndicatorSuspended = false;
        if (browserControlIndicatorHost) browserControlIndicatorHost.style.display = '';
      } else if (message.phase === 'start') {
        showBrowserControlIndicator(message.action, message.targetRect);
        if (browserControlIndicatorSuspended && browserControlIndicatorHost) browserControlIndicatorHost.style.display = 'none';
      }
      sendResponse({ ok: true });
      return false;
    }
    if (message?.type === 'HERMES_GET_PAGE_CONTEXT') {
      const refresh = globalThis.hermesRefreshPageScriptPolicy;
      if (typeof refresh === 'function') {
        refresh()
          .then((allowed) => {
            if (!allowed) {
              sendResponse(pageContextCaptureRefusedResponse());
              return;
            }
            if (!pageContextCaptureAllowedForCurrentLocation()) {
              sendResponse(pageContextCaptureRefusedResponse());
              return;
            }
            if (!pageContextCaptureMatchesRequest(message)) {
              sendResponse(pageContextCaptureRefusedResponse());
              return;
            }
            if (pageContextCaptureUrlBlocked()) {
              sendResponse(pageContextCaptureRefusedResponse('status.page_context_capture_blocked'));
              return;
            }
            try {
              sendResponse(collectContext(message.options || {}));
            } catch (error) {
              sendResponse({ ok: false, error: error?.message || String(error) });
            }
          })
          .catch(() => sendResponse(pageContextCaptureRefusedResponse()));
        return true;
      }
      if (pageContextCaptureBlockedByGate()) {
        sendResponse(pageContextCaptureRefusedResponse());
        return false;
      }
      try {
        sendResponse(collectContext(message.options || {}));
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
      return true;
    }
    if (message?.type === 'HERMES_GET_YOUTUBE_TRANSCRIPT_DOM') {
      youtubeTranscriptCaptureAllowed()
        .then((allowed) => (allowed
          ? collectYoutubeTranscript(typeof message.videoId === 'string' ? message.videoId : '')
          : { ok: false, reason: 'page_context_capture_refused', source: 'page-dom' }))
        .then(sendResponse)
        .catch((error) => sendResponse({ ok: false, reason: error?.message || String(error), source: 'page-dom' }));
      return true;
    }
    if (message?.type === ELEMENT_PICK_MESSAGES.START) {
      try {
        sendResponse(startPickMode(message));
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
      return true;
    }
    if (message?.type === ELEMENT_PICK_MESSAGES.CANCEL
      || message?.type === (HermesPageAnnotation?.PAGE_ANNOTATION_MESSAGES?.ABORT || 'HERMES_ABORT_PAGE_OVERLAYS')) {
      try {
        sendResponse(abortPageOverlays());
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
      return true;
    }
    const snapMessages = HermesPageSnap?.PAGE_SNAP_CONTENT_MESSAGES || {};
    if (snapMessages.REGION && message?.type === snapMessages.REGION) {
      if (!pageSnapController) {
        sendResponse({ ok: false, reason: 'no-page-script' });
        return true;
      }
      annotationController?.cancel?.();
      pageSnapController.selectRegion({ strings: message.strings, theme: message.theme })
        .then(sendResponse)
        .catch((error) => sendResponse({ ok: false, reason: error?.message || String(error) }));
      return true;
    }
    if (snapMessages.MEASURE && message?.type === snapMessages.MEASURE) {
      sendResponse(pageSnapController ? pageSnapController.measure() : { ok: false, reason: 'no-page-script' });
      return true;
    }
    if (snapMessages.SCROLL && message?.type === snapMessages.SCROLL) {
      if (!pageSnapController) {
        sendResponse({ ok: false, reason: 'no-page-script' });
        return true;
      }
      pageSnapController.scrollTo({ y: message.y, hideFixed: message.hideFixed === true })
        .then(sendResponse)
        .catch((error) => sendResponse({ ok: false, reason: error?.message || String(error) }));
      return true;
    }
    if (snapMessages.RESTORE && message?.type === snapMessages.RESTORE) {
      sendResponse(pageSnapController ? pageSnapController.restore() : { ok: false });
      return true;
    }
    if (snapMessages.CANCEL && message?.type === snapMessages.CANCEL) {
      sendResponse(pageSnapController ? pageSnapController.cancelRegion() : { ok: false });
      return true;
    }
    const annotationMessages = HermesPageAnnotation?.PAGE_ANNOTATION_MESSAGES || {};
    if (message?.type === annotationMessages.START) {
      try {
        startAnnotationModeWhenAllowed(message, sendResponse);
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
      return true;
    }
    if (message?.type === annotationMessages.FOCUS) {
      sendResponse(annotationController?.focusPin?.(message.id, { edit: message.edit === true }) || { ok: false });
      return true;
    }
    if (message?.type === annotationMessages.CANCEL) {
      try {
        sendResponse(cancelAnnotationMode());
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
      return true;
    }
    if (message?.type === annotationMessages.SYNC) {
      if (annotationCaptureRefusal()) {
        annotationController?.detach?.();
        sendResponse({ ok: false, reason: 'page_context_capture_refused' });
        return true;
      }
      sendResponse(annotationController?.sync?.(message.pins || [], { nextNumber: message.nextNumber }) || { ok: false });
      return true;
    }
    if (message?.type === annotationMessages.CAPTURE_BEGIN) {
      sendResponse(annotationController?.beginCapture?.(message) || { ok: false });
      return true;
    }
    if (message?.type === annotationMessages.CAPTURE_END) {
      sendResponse(annotationController?.endCapture?.(message) || { ok: false });
      return true;
    }
    return false;
  };

  browserApi.runtime.onMessage.addListener(messageListener);
  globalThis.__HERMES_BROWSER_CONTENT_LISTENER__ = messageListener;
  };
  if (typeof globalThis.hermesAwaitPageScriptPolicy === 'function') {
    globalThis.hermesAwaitPageScriptPolicy(boot);
  } else {
    boot();
  }
})();
