import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { escapeHtml } from '../extension/lib/common.mjs';
import { activeActivityPack, applyActivityDisplayToRoot, applyActivityPackToRoot, createActivityIcon, createCompactLoader, createSessionLoader, handOffFromLoader, holdLoaderReveal } from '../extension/lib/activity-icon.mjs';
import { createActivityPackPicker } from '../extension/lib/activity-pack-settings.mjs';
import { thinkingPhraseKey } from '../extension/lib/thinking-phrases.mjs';
import { createToolCallGroup, refreshToolCallActivities, updateToolCallGroup } from '../extension/lib/tool-call-group.mjs';
import { classicThinkingFace } from '../extension/lib/thinking-faces.mjs';

const source = await readFile(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function functionSource(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} is defined in sidepanel.js`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

function window() {
  const win = new JSDOM('<!doctype html><html><body><div id="messages"></div></body></html>', { pretendToBeVisual: true }).window;
  win.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
  return win;
}

const label = (key) => `#${key}`;

test('each tool call row carries the icon for what it does; it moves while it runs and stands still when done', () => {
  const win = window();
  const doc = win.document;
  applyActivityPackToRoot(doc.documentElement, 'cobalt-matrix');
  const calls = [
    { activityId: 'a', rawName: 'web_search', status: 'completed', preview: 'pixel art loaders' },
    { activityId: 'b', rawName: 'terminal', status: 'progress', preview: 'npm test' },
  ];
  const group = createToolCallGroup({ document: doc, calls, running: true, formatCountLabel: label });
  doc.body.append(group);
  const rows = [...group.querySelectorAll('.tool-call-list > li')];
  assert.deepEqual(rows.map((row) => row.dataset.activity), ['searching', 'coding']);
  const [done, live] = rows.map((row) => row.querySelector('.tool-call-activity .activity-icon'));
  assert.equal(done.dataset.still, 'true');
  assert.equal(live.dataset.still, undefined);
  assert.equal(live.getAttribute('aria-label'), '#activity.kind.coding');
  assert.equal(rows[1].querySelector('summary').children[1].className, 'tool-call-activity', 'the icon sits right after the chevron');
  const summaryIcon = group.querySelector(':scope > summary > .tool-call-activity .activity-icon');
  assert.equal(summaryIcon.dataset.activity, 'coding');
  assert.equal(group.querySelector(':scope > summary > .tool-call-glyph').hidden, true);
  const liveIcon = live;
  updateToolCallGroup(group, { calls: [calls[0], { ...calls[1], status: 'failed' }], running: false, formatCountLabel: label });
  assert.equal(rows[1].querySelector('.activity-icon'), liveIcon, 'the row keeps its icon node');
  assert.equal(liveIcon.dataset.activity, 'failed');
  assert.equal(liveIcon.dataset.still, 'true');
  assert.equal(group.querySelector(':scope > summary > .tool-call-activity').hidden, true);
  assert.equal(group.querySelector(':scope > summary > .tool-call-glyph').hidden, false);
});

test('the kaomoji choice drops the tool icons, and choosing packs again brings them back', () => {
  const win = window();
  const doc = win.document;
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji', pack: 'signal-minimal' });
  const group = createToolCallGroup({ document: doc, calls: [{ activityId: 'a', rawName: 'write_file', status: 'progress' }], running: true, formatCountLabel: label });
  doc.body.append(group);
  assert.equal(group.querySelector('.activity-icon'), null);
  assert.equal(group.querySelector('.tool-call-list .tool-call-activity').hidden, true);
  applyActivityDisplayToRoot(doc.documentElement, { style: 'packs', pack: 'signal-minimal' });
  refreshToolCallActivities(doc, label);
  const icon = group.querySelector('.tool-call-list .activity-icon');
  assert.equal(icon.dataset.pack, 'signal-minimal');
  assert.equal(icon.dataset.activity, 'writing');
  assert.equal(group.querySelector(':scope > summary > .tool-call-activity .activity-icon').dataset.activity, 'writing');
});

function thinkingContext(doc) {
  const context = vm.createContext({
    document: doc,
    window: doc.defaultView,
    t: label,
    escapeHtml,
    scheduleClassicThinkingFaces: () => {},
    THINKING_STATUSES: ['thinking', 'pondering'],
    classicThinkingFace,
    thinkingPhraseKey,
    thinkingFaceStep: 0,
    createActivityIcon,
    activeActivityPack,
    refreshToolCallActivities: () => {},
  });
  vm.runInContext(`${['renderThinkingIndicator', 'placeThinkingActivityIcon', 'refreshThinkingActivityIcons']
    .map(functionSource).join('\n')}\nthis.renderThinkingIndicator = renderThinkingIndicator; this.refreshThinkingActivityIcons = refreshThinkingActivityIcons;`, context);
  return context;
}

test('the thinking card leads with the pack icon or the kaomoji face, never both, then the words', () => {
  const win = window();
  const doc = win.document;
  applyActivityDisplayToRoot(doc.documentElement, { style: 'packs', pack: 'cobalt-matrix' });
  const host = doc.createElement('div');
  doc.body.append(host);
  const context = thinkingContext(doc);
  context.renderThinkingIndicator(host);
  const indicator = host.querySelector('.thinking-indicator');
  assert.deepEqual([...indicator.children].map((node) => node.className), ['activity-icon', 'thinking-words', 'thinking-phrase']);
  assert.equal(indicator.firstElementChild.dataset.activity, 'thinking');
  assert.equal(indicator.querySelector('.thinking-phrase').textContent, '#activity.phrase.wondering');
  const icon = indicator.firstElementChild;
  context.renderThinkingIndicator(host);
  assert.equal(indicator.firstElementChild, icon, 'streaming frames do not rebuild the icon');
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji', pack: 'cobalt-matrix' });
  context.refreshThinkingActivityIcons();
  assert.deepEqual([...indicator.children].map((node) => node.className), ['thinking-glyph', 'thinking-words', 'thinking-phrase']);
  assert.equal(indicator.querySelector('.thinking-glyph').textContent, classicThinkingFace(0));
  context.refreshThinkingActivityIcons();
  assert.equal(indicator.querySelectorAll('.thinking-glyph').length, 1);
  applyActivityDisplayToRoot(doc.documentElement, { style: 'packs', pack: 'signal-minimal' });
  context.refreshThinkingActivityIcons();
  assert.deepEqual([...indicator.children].map((node) => node.className), ['activity-icon', 'thinking-words', 'thinking-phrase']);
  assert.equal(indicator.firstElementChild.dataset.pack, 'signal-minimal');
  const fresh = doc.createElement('div');
  doc.body.append(fresh);
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji' });
  context.renderThinkingIndicator(fresh);
  assert.equal(fresh.querySelectorAll('.activity-icon').length, 0);
  assert.equal(fresh.querySelectorAll('.thinking-glyph').length, 1);
});

test('the thinking words roll through four phrases, starting with Wondering', () => {
  assert.equal(thinkingPhraseKey(0), 'activity.phrase.wondering');
  assert.deepEqual([0, 1, 2, 3, 4].map(thinkingPhraseKey), [
    'activity.phrase.wondering', 'activity.phrase.pondering', 'activity.phrase.mulling', 'activity.phrase.connecting', 'activity.phrase.wondering',
  ]);
});

function loadingContext(doc, overrides = {}) {
  const calls = [];
  const context = vm.createContext({
    document: doc,
    window: doc.defaultView,
    t: label,
    els: { messages: doc.getElementById('messages') },
    createSessionLoader,
    holdLoaderReveal,
    sessionDisplayName: (session) => session.title || 'Untitled',
    renderMessagesFromStorage: () => calls.push('render'),
    beginHermesBrowserDraft: async () => ({ id: 'draft' }),
    activeSessionLoader: null,
    ...overrides,
  });
  vm.runInContext(`${['renderSessionHistoryLoading', 'stopSessionLoader', 'renderNewSessionLoading', 'beginDraftWithLoader']
    .map(functionSource).join('\n')}\nlet activeSessionLoader = null;\nthis.renderSessionHistoryLoading = renderSessionHistoryLoading; this.renderNewSessionLoading = renderNewSessionLoading; this.beginDraftWithLoader = beginDraftWithLoader;`, context);
  return { context, calls };
}

test('opening a session shows the pack loader with the session name, and a new session shows it while it starts', async () => {
  const win = window();
  const doc = win.document;
  applyActivityPackToRoot(doc.documentElement, 'cobalt-matrix');
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { context, calls } = loadingContext(doc, {
    beginHermesBrowserDraft: async () => {
      await gate;
      doc.getElementById('messages').replaceChildren();
      return { id: 'draft' };
    },
  });
  context.renderSessionHistoryLoading({ title: 'Launch plan' });
  const overlay = doc.querySelector('#messages > .bot-mode-loading-overlay');
  assert.equal(overlay.getAttribute('aria-label'), '#activity.opening_session');
  assert.equal(overlay.querySelector('.session-loader-title').textContent, '#activity.opening_session');
  assert.equal(overlay.querySelector('.session-loader-detail').textContent, 'Launch plan');
  assert.equal(overlay.querySelector('.activity-icon').dataset.activity, 'loading');
  assert.equal(overlay.querySelector('.session-loader-face'), null, 'the pack icon alone, no face beside it');
  assert.ok(overlay.querySelector('.session-history-loading-rail'));

  const started = context.beginDraftWithLoader();
  const loading = doc.querySelector('#messages > .new-session-loading');
  assert.ok(loading, 'the new session loader is on screen while the draft starts');
  assert.equal(loading.querySelector('.session-loader-title').textContent, '#activity.starting_session');
  assert.equal(doc.querySelector('.bot-mode-loading-overlay'), null, 'it replaces the opening overlay');
  release();
  assert.deepEqual(await started, { id: 'draft' });
  assert.deepEqual(calls, [], 'a finished draft is left to draw itself');
});

test('a new session that fails to start puts the chat back instead of leaving the loader up', async () => {
  const win = window();
  const doc = win.document;
  const { context, calls } = loadingContext(doc, { beginHermesBrowserDraft: async () => { throw new Error('offline'); } });
  await assert.rejects(context.beginDraftWithLoader(), /offline/);
  assert.deepEqual(calls, ['render']);
});

test('a draft that ends after a newer one started leaves the newer loader running', async () => {
  const win = window();
  const doc = win.document;
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  let releaseSecond;
  const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  let call = 0;
  const { context, calls } = loadingContext(doc, {
    beginHermesBrowserDraft: async () => {
      call += 1;
      if (call === 1) {
        await firstGate;
        return { id: 'first' };
      }
      await secondGate;
      return { id: 'second' };
    },
  });
  const first = context.beginDraftWithLoader();
  const second = context.beginDraftWithLoader();
  const newer = doc.querySelector('#messages > .new-session-loading');
  const stops = [];
  const newerLoader = vm.runInContext('activeSessionLoader', context);
  const stop = newerLoader.stop.bind(newerLoader);
  newerLoader.stop = () => { stops.push('newer'); stop(); };
  releaseFirst();
  assert.deepEqual(await first, { id: 'first' });
  assert.deepEqual(stops, [], 'the older call does not stop the newer loader');
  assert.equal(vm.runInContext('activeSessionLoader', context), newerLoader);
  assert.equal(doc.querySelector('#messages > .new-session-loading'), newer, 'the newer loading screen stays');
  assert.deepEqual(calls, []);
  releaseSecond();
  await second;
  assert.deepEqual(stops, ['newer'], 'the newer call stops its own loader');
  assert.deepEqual(calls, ['render']);
});

test('every new session entry point goes through the loader', () => {
  const direct = [...source.matchAll(/await beginHermesBrowserDraft\(\);/g)];
  assert.equal(direct.length, 0, 'user-started new sessions use beginDraftWithLoader');
  assert.ok([...source.matchAll(/await beginDraftWithLoader\(\);/g)].length >= 5);
});

function motionWindow(reduce = false) {
  const win = new JSDOM('<!doctype html><html><body><section id="messages" class="messages"></section></body></html>', { pretendToBeVisual: true }).window;
  win.matchMedia = (query) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} });
  return win;
}

test('loading screens always play the activity pack, even when the thinking bubble uses kaomoji', () => {
  const doc = motionWindow().document;
  applyActivityDisplayToRoot(doc.documentElement, { style: 'kaomoji', pack: 'pixel-pulse' });
  const loader = createSessionLoader(doc, { title: 'Opening', t: label });
  assert.equal(loader.node.querySelector('.activity-icon')?.dataset.pack, 'pixel-pulse');
  assert.equal(loader.node.querySelector('.session-loader-face'), null, 'never a face on a loader');
  loader.stop();
  assert.equal(createActivityIcon(doc, { kind: 'thinking' }), null, 'the thinking icons still follow the kaomoji choice');
  const compact = createCompactLoader(doc, { label: 'Loading agents', t: label });
  assert.ok(compact.querySelector('.activity-icon'));
  assert.equal(compact.getAttribute('role'), 'status');
  assert.equal(compact.getAttribute('aria-label'), 'Loading agents');
  compact.hermesLoader.stop();
});

test('a loader that is replaced at once never shows, and a shown loader hands over with a short fade', async () => {
  const win = motionWindow();
  const doc = win.document;
  const host = doc.getElementById('messages');
  const quick = doc.createElement('section');
  quick.append(createSessionLoader(doc, { t: label }).node);
  holdLoaderReveal(quick, { delayMs: 30 });
  host.replaceChildren(quick);
  assert.equal(quick.dataset.loaderPending, 'true', 'hidden while it may still be replaced');
  assert.equal(handOffFromLoader(host), false, 'a load that finished at once does not flash or fade');
  assert.equal(host.dataset.loaderHandoff, undefined);
  const slow = doc.createElement('section');
  slow.append(createSessionLoader(doc, { t: label }).node);
  holdLoaderReveal(slow, { delayMs: 10 });
  host.replaceChildren(slow);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(slow.dataset.loaderPending, undefined);
  assert.equal(slow.dataset.loaderShown, 'true');
  assert.equal(handOffFromLoader(host, { durationMs: 20 }), true);
  assert.equal(host.dataset.loaderHandoff, 'true');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(host.dataset.loaderHandoff, undefined, 'the fade marker clears itself');
  host.replaceChildren();
});

test('reduced motion skips the hand-over fade', async () => {
  const doc = motionWindow(true).document;
  const host = doc.getElementById('messages');
  const shown = doc.createElement('section');
  shown.append(createSessionLoader(doc, { t: label }).node);
  holdLoaderReveal(shown, { delayMs: 0 });
  host.replaceChildren(shown);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(handOffFromLoader(host), false);
  assert.equal(host.dataset.loaderHandoff, undefined);
  host.replaceChildren();
  const css = await readFile(new URL('../extension/lib/activity-icon.css', import.meta.url), 'utf8');
  assert.match(css, /prefers-reduced-motion: reduce\)[\s\S]*\.messages\[data-loader-handoff\] > \* \{ animation: none; \}/);
});

test('Settings keeps the pack cards when kaomoji is picked and says what each choice changes', async () => {
  const win = motionWindow();
  const doc = win.document;
  doc.body.innerHTML = '<div id="style"></div><div id="packs"><div id="grid"></div></div>';
  const data = {};
  const storage = { async get(keys) { return Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, data[k]])); }, async set(v) { Object.assign(data, v); } };
  const picker = createActivityPackPicker({ doc, container: doc.getElementById('grid'), styleContainer: doc.getElementById('style'), packSection: doc.getElementById('packs'), storage, t: label });
  await picker.init();
  await picker.chooseStyle('kaomoji');
  assert.equal(doc.getElementById('packs').hidden, false, 'the pack cards stay visible');
  assert.equal(doc.querySelectorAll('[data-activity-pack-choice]').length, 3);
  await picker.choose('signal-minimal');
  assert.equal(picker.pack, 'signal-minimal');
  assert.equal(picker.style, 'kaomoji');
  picker.stop();
  const html = await readFile(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
  const block = html.slice(html.indexOf('id="activityPackSetting"'), html.indexOf('id="activityPackGrid"'));
  assert.match(block, /data-i18n="activity\.thinking_title"/);
  assert.match(block, /data-i18n="activity\.pack_detail"/);
  const english = (await import('../extension/lib/locales/en.mjs')).default;
  assert.match(english['activity.setting_detail'], /Loading screens always/);
  assert.match(english['activity.style.kaomoji_hint'], /Loading screens keep the pack/);
});

test('every wait shows the pack loader: group chat, agent list, model menu, earlier messages and projects', async () => {
  assert.match(functionSource('openBotGroupChat'), /renderMessagesFromStorage\(\);\n\s*if \(!activeGroupMessages\.length\) renderGroupOpeningLoading\(row\);/);
  const group = functionSource('renderGroupOpeningLoading');
  assert.match(group, /t\('activity\.opening_group'\)/);
  assert.match(group, /holdLoaderReveal\(loading\)/);
  assert.match(functionSource('renderMessagesFromStorage'), /handOffFromLoader\(els\.messages\);\n\s*els\.messages\.innerHTML = '';/);
  assert.match(functionSource('renderAgentMenu'), /createCompactLoader\(document, \{ label: agentMenuStateText\('loading'\)/);
  assert.match(source, /!availableModels\.length && modelsRefreshing\) \{\s*els\.modelMenuList\.querySelector\('\.model-menu-empty'\)\?\.replaceWith\(createCompactLoader/);
  assert.match(functionSource('loadBotChatEarlierMessages'), /createCompactLoader\(document, \{ label: t\('bot_mode\.earlier_messages_loading'\)/);
  assert.equal((source.match(/holdLoaderReveal\(els\.botModeLoadingOverlay\);/g) || []).length, 2);
  const projects = await readFile(new URL('../extension/lib/projects-panel.mjs', import.meta.url), 'utf8');
  assert.match(projects, /createCompactLoader\(doc, \{ label: text \|\| t\('projects\.loading'\)/);
  const doc = motionWindow().document;
  const context = vm.createContext({ document: doc, t: label, els: { messages: doc.getElementById('messages') }, createSessionLoader, holdLoaderReveal, activeSessionLoader: null });
  vm.runInContext(`${functionSource('stopSessionLoader')}\n${group}\nthis.run = renderGroupOpeningLoading;`, context);
  context.run({ displayName: 'Launch crew' });
  const shown = doc.querySelector('#messages > .group-opening-loading');
  assert.equal(shown.querySelector('.session-loader-detail').textContent, 'Launch crew');
  assert.ok(shown.querySelector('.activity-icon'));
  context.activeSessionLoader?.stop();
  shown.remove();
});

test('the agent loader keeps moving when the avatar is slow to arrive', async () => {
  const win = window();
  const doc = win.document;
  doc.body.insertAdjacentHTML('beforeend', '<div id="botModeLoadingOverlay" hidden><span id="avatar"></span><b id="title"></b><i id="subtitle"></i><div id="botModeLoadingActivity"></div></div>');
  let releaseAvatar;
  const avatarGate = new Promise((resolve) => { releaseAvatar = resolve; });
  const context = vm.createContext({
    document: doc,
    t: label,
    els: {
      botModeLoadingOverlay: doc.getElementById('botModeLoadingOverlay'),
      botModeLoadingAvatar: doc.getElementById('avatar'),
      botModeLoadingAgentTitle: doc.getElementById('title'),
      botModeLoadingAgentSubtitle: doc.getElementById('subtitle'),
    },
    botProfileDisplayName: (row) => row.displayName,
    remoteAvatarImageOf: () => '',
    fetchBotModeRemoteAvatar: () => avatarGate,
    appendBotModeAvatar: () => {},
    holdLoaderReveal,
    createSessionLoader: (target, options) => createSessionLoader(target, { ...options, stepMs: 5 }),
  });
  vm.runInContext(`let botChatLoader = null;\n${functionSource('mountBotChatLoader')}\n${functionSource('showBotProfileLoading')}\nthis.show = showBotProfileLoading;\nthis.loader = () => botChatLoader;`, context);
  const shown = context.show({ displayName: 'Atlas', profileName: 'atlas', hasAvatar: true });
  await new Promise((resolve) => setTimeout(resolve, 30));
  releaseAvatar('');
  await shown;
  assert.equal(doc.getElementById('botModeLoadingOverlay').hidden, false);
  const before = context.loader().step;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.ok(context.loader().step > before, 'the loader advances once the overlay shows');
  context.loader().stop();
});
