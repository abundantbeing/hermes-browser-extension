import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PAGE_SNAP_MESSAGES,
  SNAP_AREAS,
  SNAP_FULL_MAX_PARTS,
  cropRectForCapture,
  encodeWithinBudget,
  fullPageHeight,
  fullPageOutputPlan,
  nextScrollTarget,
  runPageSnap,
  snapAttachment,
  snapFileName,
  snapUnavailableReason,
  stitchSlice,
} from '../extension/lib/page-snap.mjs';
import { PAGE_SNAP_CONTENT_MESSAGES } from '../extension/lib/page-snap-content.mjs';
import { prepareBotBrowserTurn } from '../extension/lib/bot-browser-turn.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the panel and the page speak the same snap messages', () => {
  assert.deepEqual({ ...PAGE_SNAP_MESSAGES }, { ...PAGE_SNAP_CONTENT_MESSAGES });
});

test('a region crop follows the real picture size, so page zoom and high-DPI screens line up', () => {
  assert.deepEqual(
    cropRectForCapture({ x: 100, y: 50, width: 200, height: 120 }, { viewportWidth: 1280, viewportHeight: 720, imageWidth: 2560, imageHeight: 1440 }),
    { x: 200, y: 100, width: 400, height: 240 },
  );
  assert.deepEqual(
    cropRectForCapture({ x: 100, y: 40, width: 200, height: 100 }, { viewportWidth: 1024, viewportHeight: 576, imageWidth: 1280, imageHeight: 720 }),
    { x: 125, y: 50, width: 250, height: 125 },
  );
  assert.deepEqual(
    cropRectForCapture({ x: 900, y: 500, width: 400, height: 400 }, { viewportWidth: 1000, viewportHeight: 600, imageWidth: 1000, imageHeight: 600 }),
    { x: 900, y: 500, width: 100, height: 100 },
  );
  assert.equal(cropRectForCapture({ x: 10, y: 10, width: 0, height: 10 }, { viewportWidth: 10, viewportHeight: 10, imageWidth: 10, imageHeight: 10 }), null);
});

test('protected pages say why, and a PDF still offers the visible tab', () => {
  assert.equal(snapUnavailableReason('chrome://settings/'), 'restricted');
  assert.equal(snapUnavailableReason('about:blank'), 'restricted');
  assert.equal(snapUnavailableReason('https://chromewebstore.google.com/detail/example'), 'store');
  assert.equal(snapUnavailableReason('https://chrome.google.com/webstore/detail/example'), 'store');
  assert.equal(snapUnavailableReason('https://addons.mozilla.org/en-US/firefox/addon/example/'), 'store');
  assert.equal(snapUnavailableReason('https://example.com/report.pdf', { area: SNAP_AREAS.REGION }), 'pdf');
  assert.equal(snapUnavailableReason('https://example.com/report.pdf', { area: SNAP_AREAS.FULL }), 'pdf');
  assert.equal(snapUnavailableReason('https://example.com/report.pdf', { area: SNAP_AREAS.VISIBLE }), '');
  assert.equal(snapUnavailableReason('https://example.com/', { hostDecision: { inject: false, reason: 'excluded-origin' } }), 'excluded-origin');
  assert.equal(snapUnavailableReason('file:///home/example/notes.html'), 'restricted');
  assert.equal(snapUnavailableReason('file:///home/example/notes.html', { allowLocalDocuments: true }), '');
  assert.equal(snapUnavailableReason('https://example.com/'), '');
});

test('full-page scrolling covers every screen once, ending on the last full screen', () => {
  const plan = { height: 2500, viewportHeight: 1000 };
  const steps = [];
  let covered = 0;
  for (let target = nextScrollTarget(covered, plan); target !== null; target = nextScrollTarget(covered, plan)) {
    const slice = stitchSlice(covered, target, plan);
    steps.push({ target, ...slice });
    covered = slice.destY + slice.height;
  }
  assert.deepEqual(steps, [
    { target: 0, srcY: 0, destY: 0, height: 1000 },
    { target: 1000, srcY: 0, destY: 1000, height: 1000 },
    { target: 1500, srcY: 500, destY: 2000, height: 500 },
  ]);
  assert.equal(stitchSlice(1000, 0, plan), null, 'a page that did not scroll adds nothing');
  assert.deepEqual(fullPageHeight({ scrollHeight: 90000, viewportHeight: 800 }), { height: 16384, truncated: true });
  assert.deepEqual(fullPageHeight({ scrollHeight: 400, viewportHeight: 800 }), { height: 800, truncated: false });
});

test('a long page is split into a few parts, then scaled down', () => {
  const roomy = fullPageOutputPlan({ cssWidth: 1280, cssHeight: 6000, pixelRatio: 2 });
  assert.equal(roomy.scale, 1.25, 'wide pictures stay at most 1600 pixels across');
  assert.equal(roomy.parts.length, 2);
  assert.equal(roomy.parts.reduce((sum, part) => sum + part.cssHeight, 0), 6000);
  const tight = fullPageOutputPlan({ cssWidth: 1000, cssHeight: 16000, pixelRatio: 1, maxParts: 2 });
  assert.equal(tight.parts.length, 2);
  assert.equal(tight.scaledDown, true);
  assert.ok(tight.parts.every((part) => part.cssHeight * tight.scale <= 4096));
});

test('encoding keeps a small PNG and falls back to JPEG, then a smaller size, to fit the limit', async () => {
  const asked = [];
  const encode = async ({ type, quality, scale }) => {
    asked.push([type, quality ?? null, scale]);
    const size = type === 'image/png' ? 900 : Math.round(700 * scale * scale * (quality ?? 1));
    return `data:${type};base64,${'A'.repeat(size)}`;
  };
  const small = await encodeWithinBudget(encode, { maxChars: 2000, preferPng: true });
  assert.equal(small.type, 'image/png');
  asked.length = 0;
  const shrunk = await encodeWithinBudget(encode, { maxChars: 400, preferPng: true });
  assert.equal(shrunk.type, 'image/jpeg');
  assert.ok(shrunk.scale < 1);
  assert.ok(shrunk.dataUrl.length <= 400);
  assert.equal(asked[0][0], 'image/png');
  assert.equal(await encodeWithinBudget(async () => `data:image/jpeg;base64,${'A'.repeat(5000)}`, { maxChars: 100 }), null);
});

function fakeImage(width, height, label) {
  return { width, height, label };
}

function harness({ pageHeight = 2500, viewportHeight = 1000, ratio = 2, switchAfter = Infinity, region = null, encodeSize = 64, overshoot = () => 0 } = {}) {
  const tab = { id: 7, windowId: 3, url: 'https://example.com/pricing', title: 'Pricing', active: true };
  const sent = [];
  const draws = [];
  let scrollY = 0;
  let captures = 0;
  let clock = 0;
  let surfaces = 0;
  const events = [];
  const released = new Set();
  const deps = {
    getTab: async () => ({ ...tab, url: captures >= switchAfter ? 'https://example.com/other' : tab.url }),
    activeTabIn: async () => tab,
    captureVisible: async () => {
      captures += 1;
      events.push('capture');
      return `data:image/png;base64,frame${captures}at${scrollY}`;
    },
    sendToTab: async (message) => {
      sent.push(message);
      if (message.type === PAGE_SNAP_MESSAGES.REGION) return region;
      if (message.type === PAGE_SNAP_MESSAGES.MEASURE) return { ok: true, scrollHeight: pageHeight, viewportHeight, viewportWidth: 1000, clientWidth: 985 };
      if (message.type === PAGE_SNAP_MESSAGES.SCROLL) {
        scrollY = Math.min(message.y + overshoot(message.y), pageHeight - viewportHeight);
        return { ok: true, scrollY };
      }
      return { ok: true };
    },
    loadImage: async (dataUrl) => fakeImage(1000 * ratio, viewportHeight * ratio, dataUrl),
    createSurface: (width, height) => {
      surfaces += 1;
      const label = `surface${surfaces}`;
      return {
        source: { label },
        draw: (image, ...box) => {
          draws.push({ image: image.label, box, width, height, target: label });
          events.push(`draw ${image.label} into ${label}`);
        },
        encode: (type) => {
          events.push(`encode ${label}`);
          return `data:${type};base64,${'A'.repeat(encodeSize)}`;
        },
        release: () => {
          released.add(label);
          events.push(`release ${label}`);
        },
      };
    },
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
  };
  return { tab, deps, sent, draws, events, released, surfaces: () => surfaces, waits: () => clock };
}

test('full page scrolls, waits between captures, stitches the slices and restores the page', async () => {
  const h = harness();
  const result = await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  assert.equal(result.shots.length, 1);
  assert.equal(result.truncated, false);
  const scrolls = h.sent.filter((message) => message.type === PAGE_SNAP_MESSAGES.SCROLL);
  assert.deepEqual(scrolls.map((message) => [message.y, message.hideFixed]), [[0, false], [1000, true], [1500, true]]);
  assert.equal(h.sent.at(-1).type, PAGE_SNAP_MESSAGES.RESTORE);
  assert.ok(h.waits() >= 1000, 'captures are spaced out for the browser rate limit');
  const pngDraws = h.draws.filter((draw) => draw.image.startsWith('data:image/'));
  assert.equal(pngDraws.length, 3);
  assert.deepEqual(pngDraws[2].box.slice(0, 4), [0, 1000, 1970, 1000], 'the last slice starts where the page was already covered');
});

test('a tab switch mid-capture stops the full page and still restores the page', async () => {
  const h = harness({ switchAfter: 1 });
  await assert.rejects(runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps }), (error) => error.reason === 'tab-changed');
  assert.equal(h.sent.at(-1).type, PAGE_SNAP_MESSAGES.RESTORE);
});

test('a tab that is not on screen is refused before anything runs', async () => {
  const h = harness();
  h.deps.activeTabIn = async () => ({ id: 99 });
  await assert.rejects(runPageSnap({ area: SNAP_AREAS.VISIBLE, tab: h.tab, deps: h.deps }), (error) => error.reason === 'not-visible');
  assert.equal(h.sent.length, 0);
});

test('a region is captured after the page answers, cropped to the box at device pixels', async () => {
  const h = harness({ region: { ok: true, rect: { x: 10, y: 20, width: 300, height: 100 }, viewport: { width: 1000, height: 1000 } } });
  const result = await runPageSnap({ area: SNAP_AREAS.REGION, tab: h.tab, deps: h.deps, options: { strings: { hint: 'Drag' }, theme: { accent: '#4d7dff' }, token: 'snap-1' } });
  assert.equal(result.shots[0].type, 'image/png');
  assert.equal(h.sent[0].token, 'snap-1', 'the page learns which snap a later cancel belongs to');
  assert.equal(h.sent[0].type, PAGE_SNAP_MESSAGES.REGION);
  assert.deepEqual(h.sent[0].strings, { hint: 'Drag' });
  assert.deepEqual(h.draws[0].box, [20, 40, 600, 200, 0, 0, 600, 200]);
});

test('a cancelled region attaches nothing and takes no picture', async () => {
  const h = harness({ region: { ok: false, cancelled: true } });
  let captured = false;
  h.deps.captureVisible = async () => { captured = true; return ''; };
  await assert.rejects(runPageSnap({ area: SNAP_AREAS.REGION, tab: h.tab, deps: h.deps }), (error) => error.reason === 'cancelled');
  assert.equal(captured, false);
});

test('a page without the page script asks for a web page', async () => {
  const h = harness();
  h.deps.sendToTab = async () => { throw new Error('Could not establish connection'); };
  await assert.rejects(runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps }), (error) => error.reason === 'no-page-script');
});

test('a screenshot in Chat only is an ordinary picture, otherwise it is bound to its tab', () => {
  const date = new Date(2026, 11, 22, 5, 7, 9);
  const tab = { id: 7, url: 'https://example.com/', title: 'Example' };
  const bound = snapAttachment({ dataUrl: 'data:image/png;base64,AAAA', tab, area: SNAP_AREAS.REGION, date });
  assert.equal(bound.browserTabScreenshot, true);
  assert.equal(bound.tabId, 7);
  assert.equal(bound.label, 'Screenshot 2026-12-22 050709.png');
  const plain = snapAttachment({ dataUrl: 'data:image/png;base64,AAAA', tab, area: SNAP_AREAS.VISIBLE, date, browserContext: false });
  assert.equal(plain.browserTabScreenshot, undefined);
  assert.equal(plain.tabId, undefined);
  assert.equal(plain.kind, 'image');
  assert.equal(snapFileName(date, { type: 'image/jpeg', part: 1, parts: 3 }), 'Screenshot 2026-12-22 050709 (2 of 3).jpg');
});

test('a full page never makes more than a few parts, whatever is already in the chat box', () => {
  const huge = fullPageOutputPlan({ cssWidth: 1000, cssHeight: 16384, pixelRatio: 3, maxParts: 50 });
  assert.equal(huge.parts.length, SNAP_FULL_MAX_PARTS);
  assert.ok(huge.parts.every((part) => part.cssHeight * huge.scale <= 4096));
});

test('the panel does not refuse a snap because of screenshots already attached; Hermes decides what one message takes', () => {
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const snap = panel.slice(panel.indexOf('async function snapToComposer('), panel.indexOf('function visibleAttachMenuItems('));
  assert.ok(snap.length > 100);
  assert.doesNotMatch(snap, /slots|MAX_TURN_SCREENSHOTS|'limit'/);
});

test('a bound snapshot passes the group chat check that Hermes applies to tab screenshots', async () => {
  const tab = { id: 7, url: 'https://example.com/', title: 'Example', active: true };
  const shot = snapAttachment({ dataUrl: 'data:image/jpeg;base64,AAAA', tab, area: SNAP_AREAS.FULL, type: 'image/jpeg' });
  const turn = await prepareBotBrowserTurn({
    scope: { mode: 'follow-active' },
    gatewayUrl: 'http://127.0.0.1:8642',
    group: true,
    attachments: [shot],
    getContext: async () => ({ activeTab: tab, tabs: [tab], pageContext: { ok: true, url: tab.url, text: '' } }),
  });
  assert.equal(turn.screenshotAttachments.length, 1);
  assert.equal(turn.screenshotAttachments[0].mime, 'image/jpeg');
});

test('the + menu has one Screenshot entry with three choices and no Tab screenshot', () => {
  const html = read('extension/sidepanel.html');
  const js = read('extension/sidepanel.js');
  assert.doesNotMatch(html, /data-attach="tab-screenshot"/);
  assert.doesNotMatch(js, /kind === 'tab-screenshot'/);
  assert.match(html, /id="attachScreenshotRow"[^>]*aria-controls="attachScreenshotView"/);
  const view = html.match(/<div id="attachScreenshotView"[\s\S]*?<\/div>\s*<p class="attach-menu-heading"/)[0];
  assert.deepEqual([...view.matchAll(/data-snap="(\w+)"/g)].map((match) => match[1]), ['region', 'visible', 'full']);
  assert.match(html, /<link rel="stylesheet" href="lib\/page-snap\.css" \/>/);
});

test('Firefox asks for its permission inside the click, before anything waits', () => {
  const js = read('extension/sidepanel.js');
  const handler = js.slice(js.indexOf('function handleSnapOptionClick('), js.indexOf('async function loadSnapImage('));
  assert.doesNotMatch(handler, /\bawait\b[\s\S]*requestScreenshotPermission/);
  assert.match(handler, /if \(firefoxNeedsGrant\) \{\s*requestScreenshotPermission\(browserApi\)/);
});

test('the page script for snapping ships in the content runtime', () => {
  const runtime = read('extension/content-extractor.js');
  assert.match(runtime, /hermesGlobal\.HermesPageSnap = PAGE_SNAP_CONTENT_API;/);
  const content = read('extension/content.js');
  assert.match(content, /snapMessages\.REGION && message\?\.type === snapMessages\.REGION/);
});

test('the page overlays are told which look the panel uses', async () => {
  const { runInNewContext } = await import('node:vm');
  const source = read('extension/sidepanel.js');
  const start = source.indexOf('function pageCommentThemeFromPanel(');
  let depth = 0;
  let end = -1;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') { depth -= 1; if (depth === 0) { end = i + 1; break; } }
  }
  const body = source.slice(start, end);
  const themeFor = (style) => runInNewContext(`${body}; pageCommentThemeFromPanel()`, {
    currentPanelStyle: style,
    String,
    globalThis: { getComputedStyle: () => ({ getPropertyValue: () => '', fontFamily: 'sans-serif' }) },
    document: { documentElement: {}, body: {} },
  });
  assert.equal(themeFor('new').look, 'new');
  assert.equal(themeFor('classic').look, 'classic');
});

test('the one-line hints under Snap choices and Comment on page wrap instead of being cut', () => {
  const css = read('extension/lib/page-snap.css');
  const rule = css.slice(css.indexOf('.attach-comment-row .attach-row-copy > .attach-row-detail,'));
  const body = rule.slice(rule.indexOf('{') + 1, rule.indexOf('}'));
  assert.match(rule.slice(0, rule.indexOf('{')), /\.attach-snap-option \.attach-row-copy > \.attach-row-detail/);
  assert.match(body, /white-space: normal/);
  assert.match(body, /overflow: visible/);
});

test('the Screenshot sub-view switches the drawer view at once, so the height eases in one step and Esc puts focus back on its row', async () => {
  const { JSDOM } = await import('jsdom');
  const vm = await import('node:vm');
  const { createComposerDrawer } = await import('../extension/lib/composer-drawer.mjs');
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const code = panel.slice(panel.indexOf('function openAttachScreenshotView('), panel.indexOf('function closeAttachMenuForSnap('));
  const dom = new JSDOM(`<!doctype html><html data-panel-style="new"><body><form id="box"><section id="attachMenu">
    <div id="attachScreenshotView" data-drawer-panel="screenshot" hidden><button data-snap="region" type="button">Snap region</button></div>
    <button id="attachScreenshotRow" type="button" aria-expanded="false">Screenshot</button>
  </section></form></body></html>`);
  const { window } = dom;
  window.matchMedia = () => ({ matches: true });
  const $ = (id) => window.document.getElementById(id);
  const attachDrawer = createComposerDrawer({ drawer: $('attachMenu'), host: $('box'), win: window });
  attachDrawer.followView('screenshot', $('attachScreenshotView'));
  const context = vm.createContext({ attachDrawer, els: { attachScreenshotView: $('attachScreenshotView'), attachScreenshotRow: $('attachScreenshotRow') }, requestAnimationFrame: (fn) => setTimeout(fn, 0) });
  vm.runInContext(`${code}; globalThis.api = { openAttachScreenshotView, closeAttachScreenshotView };`, context);
  context.api.openAttachScreenshotView();
  assert.equal(attachDrawer.currentView(), 'screenshot', 'the view is set in the same step as the sub-view shows');
  assert.equal($('attachScreenshotRow').getAttribute('aria-expanded'), 'true');
  await new Promise((resolve) => setTimeout(resolve, 5));
  context.api.closeAttachScreenshotView();
  assert.equal(attachDrawer.currentView(), null, 'the root rows are back before focus moves');
  assert.equal($('attachScreenshotView').hidden, true);
  assert.equal(window.document.activeElement, $('attachScreenshotRow'));
  assert.equal($('attachScreenshotRow').getAttribute('aria-expanded'), 'false');
});

test('Screenshot, its three choices and Comment on page put their labels where Files and Images put theirs', () => {
  const snapCss = readFileSync(new URL('../extension/lib/page-snap.css', import.meta.url), 'utf8');
  const drawerCss = readFileSync(new URL('../extension/lib/composer-drawer.css', import.meta.url), 'utf8');
  const rows = snapCss.match(/\.attach-menu \.attach-screenshot-row,\s*\.attach-menu \.attach-comment-row,\s*\.attach-menu \.attach-snap-option \{[^}]*\}/)[0];
  assert.match(rows, /gap: 8px;/);
  assert.match(drawerCss, /\.composer-drawer button:not\([^)]*\) > \.attach-menu-icon \{ margin-inline-end: 8px; \}/);
  assert.match(snapCss, /html\[data-panel-style\] \.composer-drawer button:is\(\.attach-screenshot-row, \.attach-snap-option\) > \.attach-menu-icon \{ margin-inline-end: 0; \}/);
});

test('every Screenshot and + menu text in English is used by the panel or the page', async () => {
  const { readdirSync } = await import('node:fs');
  const english = read('extension/lib/locales/en.mjs');
  const keys = [...english.matchAll(/"((?:attach_tools|attach_menu|screenshot)\.[a-z_]+)"/g)].map((match) => match[1]);
  assert.ok(keys.length > 10);
  const sources = ['extension/sidepanel.html', 'extension/sidepanel.js', 'extension/content.js']
    .concat(readdirSync(new URL('../extension/lib/', import.meta.url)).filter((name) => name.endsWith('.mjs')).map((name) => `extension/lib/${name}`))
    .map(read)
    .join('\n');
  const unused = keys.filter((key) => !sources.includes(`'${key}'`) && !sources.includes(`"${key}"`));
  assert.deepEqual(unused, []);
});

test('a page that stops scrolling before its end is reported as cut short', async () => {
  const h = harness();
  const send = h.deps.sendToTab;
  h.deps.sendToTab = async (message) => (message.type === PAGE_SNAP_MESSAGES.SCROLL ? { ok: true, scrollY: 0 } : send(message));
  const result = await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  assert.equal(result.cssHeight, 1000);
  assert.equal(result.truncated, true);
});

test('full page slices meet edge to edge at uneven scales, with no hairline gap or overlap', async () => {
  const h = harness({ pageHeight: 2500, viewportHeight: 777, ratio: 1.25 });
  const result = await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  assert.equal(result.shots.length, 1);
  const placed = h.draws.filter((draw) => draw.image.startsWith('surface')).map((draw) => [draw.box[5], draw.box[5] + draw.box[7]]);
  assert.ok(placed.length >= 4);
  for (let index = 1; index < placed.length; index += 1) assert.equal(placed[index][0], placed[index - 1][1]);
  assert.equal(placed.at(-1)[1], h.draws.at(-1).height);
});

test('a full page keeps no full-size frame: each is shrunk as it is captured, and every canvas is let go', async () => {
  const h = harness();
  await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  const order = h.events.filter((event) => event === 'capture' || event.startsWith('draw data:image/'));
  assert.deepEqual(order, ['capture', order[1], 'capture', order[3], 'capture', order[5]]);
  assert.ok(order.filter((event) => event.startsWith('draw')).length === 3, 'each frame is drawn once, before the next capture');
  assert.equal(h.released.size, h.surfaces(), 'strips and part canvases are all released');
  const tooBig = harness({ encodeSize: 9_000_000 });
  await assert.rejects(runPageSnap({ area: SNAP_AREAS.FULL, tab: tooBig.tab, deps: tooBig.deps, options: {} }), (error) => error.reason === 'too-large');
  assert.ok(tooBig.surfaces() > 6, 'the encoder retried at smaller sizes');
  assert.equal(tooBig.released.size, tooBig.surfaces(), 'every retry canvas is released, even when nothing fits');
});

test('a visible or region snap releases its canvas after each try', async () => {
  const h = harness({ encodeSize: 9_000_000 });
  await assert.rejects(runPageSnap({ area: SNAP_AREAS.VISIBLE, tab: h.tab, deps: h.deps, options: {} }), (error) => error.reason === 'too-large');
  assert.ok(h.surfaces() > 2);
  assert.equal(h.released.size, h.surfaces());
});

test('a page that lands past the asked spot never leaves a gap in the stitched picture', () => {
  assert.equal(stitchSlice(800, 900, { height: 2000, viewportHeight: 800 }), null);
  assert.deepEqual(stitchSlice(800, 800, { height: 2000, viewportHeight: 800 }), { srcY: 0, destY: 800, height: 800 });
});

test('a full page asks again once when the page scrolls past the spot, then carries on', async () => {
  let asked = 0;
  const h = harness({ overshoot: (y) => (y === 1000 && (asked += 1) === 1 ? 100 : 0) });
  const result = await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  const scrolls = h.sent.filter((message) => message.type === PAGE_SNAP_MESSAGES.SCROLL).map((message) => message.y);
  assert.deepEqual(scrolls, [0, 1000, 1000, 1500]);
  assert.equal(result.truncated, false);
  assert.equal(result.cssHeight, 2500);
});

test('a full page that keeps landing past the spot says it stopped partway', async () => {
  const h = harness({ overshoot: (y) => (y > 0 ? 100 : 0) });
  const result = await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  assert.equal(result.truncated, true);
  assert.equal(result.cssHeight, 1000, 'only the rows that were really captured are kept');
});

test('back to back snaps keep the browser capture spacing', async () => {
  const h = harness();
  await runPageSnap({ area: SNAP_AREAS.VISIBLE, tab: h.tab, deps: h.deps, options: {} });
  const before = h.waits();
  await runPageSnap({ area: SNAP_AREAS.VISIBLE, tab: h.tab, deps: h.deps, options: {} });
  assert.ok(h.waits() - before >= 500, 'the second snap waits for the first one\'s capture');
});

test('a long page frees each strip once the parts that need it are encoded', async () => {
  const h = harness({ pageHeight: 16000, viewportHeight: 1000, ratio: 3 });
  const result = await runPageSnap({ area: SNAP_AREAS.FULL, tab: h.tab, deps: h.deps, options: {} });
  assert.ok(result.shots.length > 1);
  const lastEncode = h.events.findLastIndex((event) => event.startsWith('encode '));
  const firstStripRelease = h.events.findIndex((event) => event.startsWith('release ') && !h.events.includes(event.replace('release', 'encode')));
  assert.ok(firstStripRelease >= 0 && firstStripRelease < lastEncode, 'a strip is freed before the last part is encoded');
  assert.equal(h.released.size, h.surfaces());
});
