import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));

test('Preview on a file card opens the in-panel sheet with the four file actions', () => {
  assert.match(sidepanel, /preview: \(plan\) => \{ void openArtifactPreview\(plan\); \}/);
  assert.match(sidepanel, /openTab: openArtifactCardInBrowser,\s*split: openArtifactInSplitView,\s*openOnComputer: openArtifactCardOnComputer,\s*save: saveArtifactCardFile,/);
  assert.match(sidepanel, /renderMarkdown: renderMarkdownSafe,\s*sanitizeHtml,/);
});

test('only one preview is open at a time', () => {
  assert.match(sidepanel, /async function openArtifactPreview\(plan\) \{\s*const request = \+\+filePreviewRequest;\s*activeFilePreview\?\.close\(\);/);
  assert.match(sidepanel, /async function openUserFilePreview\(item\) \{\s*const request = \+\+filePreviewRequest;\s*activeFilePreview\?\.close\(\);/);
});

test('split view tiles this window and the file window with the windows API, and falls back to a tab', () => {
  assert.match(sidepanel, /current = await windowsApi\.getCurrent\(\);[\s\S]{0,160}const bounds = splitViewBounds\(window\.screen, current\);/);
  assert.match(sidepanel, /await windowsApi\.update\(current\.id, bounds\.current\);/);
  assert.match(sidepanel, /await windowsApi\.create\(\{ url, type: 'normal', focused: true, \.\.\.bounds\.file \}\);/);
  assert.match(sidepanel, /if \(!windowsApi\?\.create\) \{\s*await openArtifactUrlInTab\(url\);/);
  assert.match(sidepanel, /async function openArtifactInSplitView\(plan\) \{\s*await openUrlInSplitView\(await artifactBlobUrlFor\(plan\)\);/);
  assert.match(sidepanel, /async function artifactBlobUrlFor\(plan\) \{[\s\S]*?scheduleArtifactBlobRevoke\(result\.url\);\s*return result\.url;\s*\}/);
});

test('only a PDF the panel itself holds is framed, and only media the panel itself holds plays', () => {
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /frame-src http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\* blob:;/);
  assert.match(csp, /media-src 'self' blob:;/);
  const source = readFileSync(new URL('../extension/lib/file-preview.mjs', import.meta.url), 'utf8');
  assert.equal((source.match(/make\('iframe'/g) || []).length, 1);
  assert.match(source, /if \(mode === 'pdf'\) \{\s*const frame = make\('iframe', 'file-preview-frame'\);/);
  assert.match(source, /\} else if \(mode === 'media'\) \{\s*const player = make\(plan\?\.kind === 'audio' \? 'audio' : 'video', 'file-preview-media'\);/);
  assert.doesNotMatch(source, /<embed|<object|createElement\('(?:audio|video)'\)/);
});

test('a file you sent opens in the same preview, from the chat and from the composer', () => {
  assert.match(sidepanel, /onOpen: \(item\) => \{ void openUserFilePreview\(item\)/);
  assert.match(sidepanel, /label\.addEventListener\('click', \(\) => openAttachment\(attachment, items\)\);/);
  assert.match(sidepanel, /function openAttachment\(attachment, items = attachments\) \{[\s\S]*?void openUserFilePreview\(attachment\)/);
  assert.match(sidepanel, /openTab: \(\) => openBlob\(openArtifactUrlInTab\),\s*split: \(\) => openBlob\(openUrlInSplitView\),\s*save: \(\) => saveUserFileFromPreview\(item\),/);
  assert.doesNotMatch(sidepanel, /openUserFileAttachment\(/);
});

function previewFunction(name) {
  const start = sidepanel.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return sidepanel.slice(start, sidepanel.indexOf('\n}\n', start) + 2);
}

function previewHarness({ blob = null, download = async () => {} } = {}) {
  const probes = [];
  const sheets = [];
  const appended = [];
  const context = {
    activeFilePreview: null,
    filePreviewRequest: 0,
    probeArtifactReadable: () => new Promise((resolve) => probes.push(resolve)),
    readUserFileAttachment: async () => { if (!blob) throw new Error('gone'); return { blob }; },
    artifactActionPlan: (name) => ({ name, kind: 'text', source: name }),
    artifactPreviewMode: () => 'text',
    filePreviewLabels: () => ({}),
    loadArtifactPreviewBytes: async () => ({}),
    renderMarkdownSafe: (value) => value,
    sanitizeHtml: (value) => value,
    openArtifactCardInBrowser() {}, openArtifactInSplitView() {}, openArtifactCardOnComputer() {}, saveArtifactCardFile() {},
    openArtifactUrlInTab() {}, openUrlInSplitView() {}, downloadUserFileAttachment: download, scheduleArtifactBlobRevoke() {},
    t: (key) => `translated:${key}`,
    Blob,
    URL,
    console,
    document: { body: { append(element) { appended.push(element); } } },
    createFilePreview: (options) => {
      const sheet = { options, open: true, element: { name: options.plan.name }, focus() {} };
      sheet.ready = (async () => {
        sheet.prepared = options.prepare ? await options.prepare(options.plan) : null;
        return sheet.open ? 'ready' : 'closed';
      })();
      sheet.close = () => { sheet.open = false; options.onClose(); };
      sheets.push(sheet);
      return sheet;
    },
  };
  vm.createContext(context);
  vm.runInContext(`${previewFunction('saveUserFileFromPreview')}\n${previewFunction('openArtifactPreview')}\n${previewFunction('openUserFilePreview')}\nthis.openArtifactPreview = openArtifactPreview; this.openUserFilePreview = openUserFilePreview;`, context);
  return { context, probes, sheets, appended };
}

test('two previews asked for at once leave only the newer sheet, whichever size check ends first', async () => {
  const { context, probes, sheets } = previewHarness();
  const first = context.openArtifactPreview({ source: '/tmp/a.txt', name: 'a.txt' });
  const second = context.openArtifactPreview({ source: '/tmp/b.txt', name: 'b.txt' });
  probes[1]({ ok: true, size: 2 });
  probes[0]({ ok: true, size: 1 });
  await Promise.all([first, second]);
  assert.deepEqual(sheets.filter((sheet) => sheet.open).map((sheet) => sheet.options.plan.name), ['b.txt']);
  assert.equal(sheets[0].prepared, null);
  assert.equal(sheets[1].prepared.size, 2);
  assert.equal(context.activeFilePreview, sheets[1]);
  sheets[1].close();
  assert.equal(context.activeFilePreview, null);
});

test('an attached file opened while a file card checks its size wins over that card', async () => {
  const { context, probes, sheets } = previewHarness({ blob: new Blob(['hi']) });
  const card = context.openArtifactPreview({ source: '/tmp/a.txt', name: 'a.txt' });
  await context.openUserFilePreview({ name: 'notes.txt', isText: true });
  probes[0]({ ok: true, size: 1 });
  await card;
  assert.deepEqual(sheets.filter((sheet) => sheet.open).map((sheet) => sheet.options.plan.name), ['notes.txt']);
  assert.equal(context.activeFilePreview, sheets[1]);
});

test('an attached file whose original is gone shows its saved excerpt, with no way to open or save the file', async () => {
  const { context, sheets } = previewHarness();
  await context.openUserFilePreview({ name: 'notes.txt', isText: true, text: 'the saved part' });
  const [sheet] = sheets;
  assert.equal(sheet.prepared.mode, 'text');
  assert.deepEqual(Object.keys(sheet.prepared.actions), []);
  const loaded = await sheet.options.load();
  assert.equal(await loaded.blob.text(), 'the saved part');
  assert.equal(loaded.notice, 'translated:attachments.file_unavailable');
});

test('a large attached file whose original is gone is marked as showing its saved excerpt, so no size check hides it', async () => {
  const { context, sheets } = previewHarness();
  await context.openUserFilePreview({ name: 'notes.txt', isText: true, text: 'the saved part', size: 30 * 1024 * 1024 });
  assert.equal(sheets[0].options.size, 30 * 1024 * 1024);
  assert.equal(sheets[0].prepared.excerpt, true);
});

test('an attached file still on this device is not marked as an excerpt', async () => {
  const { context, sheets } = previewHarness({ blob: new Blob(['hi']) });
  await context.openUserFilePreview({ name: 'notes.txt', isText: true, text: 'the saved part', size: 30 * 1024 * 1024 });
  assert.equal(sheets[0].prepared.excerpt, false);
});

test('an attached file with no original and no excerpt says it is unavailable', async () => {
  const { context, sheets } = previewHarness();
  await context.openUserFilePreview({ name: 'photo.png' });
  await assert.rejects(sheets[0].options.load(), /translated:attachments\.file_unavailable/);
});

test('the preview sheet shows at once, before the size check or the attachment read finishes', async () => {
  const { context, probes, sheets, appended } = previewHarness();
  const pending = context.openArtifactPreview({ source: '/tmp/a.txt', name: 'a.txt' });
  assert.equal(sheets.length, 1);
  assert.deepEqual(appended, [sheets[0].element]);
  assert.equal(probes.length, 1);
  probes[0]({ ok: true, size: 7 });
  await pending;
  assert.equal(sheets[0].prepared.size, 7);
});

test('an attached file that is still on this device gets open, split and save in its preview', async () => {
  const { context, sheets } = previewHarness({ blob: new Blob(['hi']) });
  await context.openUserFilePreview({ name: 'notes.txt', isText: true });
  assert.deepEqual(Object.keys(sheets[0].prepared.actions), ['openTab', 'split', 'save']);
});

test('a failed save from the preview shows a translated reason, not a message key', async () => {
  const keyed = Object.assign(new Error('attachments.file_unavailable'), { uiKey: 'attachments.file_unavailable' });
  const { context, sheets } = previewHarness({ blob: new Blob(['hi']), download: async () => { throw keyed; } });
  await context.openUserFilePreview({ name: 'notes.txt', isText: true });
  await assert.rejects(sheets[0].prepared.actions.save(), { message: 'translated:attachments.file_unavailable' });
});

test('a browser error on save from the preview is passed on as it reads', async () => {
  const { context, sheets } = previewHarness({ blob: new Blob(['hi']), download: async () => { throw new Error('Download blocked'); } });
  await context.openUserFilePreview({ name: 'notes.txt', isText: true });
  await assert.rejects(sheets[0].prepared.actions.save(), { message: 'Download blocked' });
});

test('the file card preview reads the file with the signal the sheet aborts on close', async () => {
  const calls = [];
  const context = {
    artifactDashboardContext: { baseUrl: 'http://127.0.0.1:9119', token: 'example-token' },
    resolveArtifactDashboardContext: async () => ({}),
    resolveArtifactFileSource: async (source, options) => { calls.push({ source, ...options }); return { ok: true, blob: new Blob(['hi']) }; },
    artifactFailureNotice: (reason) => `notice:${reason}`,
    Blob,
  };
  vm.createContext(context);
  vm.runInContext(`${previewFunction('loadArtifactPreviewBytes')}\nthis.loadArtifactPreviewBytes = loadArtifactPreviewBytes;`, context);
  const controller = new AbortController();
  const result = await context.loadArtifactPreviewBytes({ source: '/home/example/notes.txt' }, { signal: controller.signal });
  assert.equal(await result.blob.text(), 'hi');
  assert.equal(calls[0].signal, controller.signal);
  assert.equal(calls[0].withUrl, false);
  controller.abort();
  await assert.rejects(context.loadArtifactPreviewBytes({ source: '/home/example/notes.txt' }, { signal: controller.signal }), /notice:aborted/);
  assert.equal(calls.length, 1);
});

test('the file card preview passes the sheet cap to the read and reports a read stopped at the cap as too large', async () => {
  const calls = [];
  const context = {
    artifactDashboardContext: { baseUrl: 'http://127.0.0.1:9119', token: 'example-token' },
    resolveArtifactDashboardContext: async () => ({}),
    resolveArtifactFileSource: async (source, options) => { calls.push(options); return { ok: false, reason: 'file-too-large' }; },
    artifactFailureNotice: (reason) => `notice:${reason}`,
    Blob,
  };
  vm.createContext(context);
  vm.runInContext(`${previewFunction('loadArtifactPreviewBytes')}\nthis.loadArtifactPreviewBytes = loadArtifactPreviewBytes;`, context);
  const result = await context.loadArtifactPreviewBytes({ source: '/home/example/long.mp4' }, { maxBytes: 1024 });
  assert.equal(result.tooLarge, true);
  assert.equal(calls[0].maxBytes, 1024);
  context.resolveArtifactFileSource = async () => ({ ok: false, reason: 'stream-unavailable' });
  await assert.rejects(context.loadArtifactPreviewBytes({ source: '/home/example/long.mp4' }, { maxBytes: 1024 }), /notice:stream-unavailable/);
});

test('the file card size check runs with the signal the sheet aborts on close, and an interrupted check is not remembered', async () => {
  const probes = [];
  const context = {
    artifactDashboardContext: { baseUrl: 'http://127.0.0.1:9119', token: 'example-token' },
    resolveArtifactDashboardContext: async () => ({}),
    artifactProbeCache: new Map(),
    ARTIFACT_PROBE_CACHE_MS: 60_000,
    probeArtifactFileSource: async (filePath, options) => {
      probes.push(options);
      return options.signal?.aborted ? { ok: false, reason: 'aborted' } : { ok: true, size: 3 };
    },
    Date,
  };
  vm.createContext(context);
  vm.runInContext(`${previewFunction('probeArtifactReadable')}\nthis.probeArtifactReadable = probeArtifactReadable;`, context);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual({ ...(await context.probeArtifactReadable('/home/example/notes.txt', { signal: controller.signal })) }, { ok: false, reason: 'aborted' });
  assert.equal(probes[0].signal, controller.signal);
  assert.equal(context.artifactProbeCache.size, 0);
  assert.deepEqual({ ...(await context.probeArtifactReadable('/home/example/notes.txt')) }, { ok: true, size: 3 });
  assert.equal(probes.length, 2);

  const { context: sheetContext, sheets } = previewHarness();
  const seen = [];
  sheetContext.probeArtifactReadable = async (source, options) => { seen.push(options?.signal); return { ok: true, size: 1 }; };
  const sheetSignal = new AbortController().signal;
  const opened = sheetContext.openArtifactPreview({ source: '/home/example/a.txt', name: 'a.txt' });
  await sheets[0].options.prepare(sheets[0].options.plan, { signal: sheetSignal });
  await opened;
  assert.ok(seen.includes(sheetSignal));
});
