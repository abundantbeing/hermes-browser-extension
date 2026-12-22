#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { chromeStubSource, launchLayoutBrowser, serveDirectory, startMockGateway, wait } from './helpers/layout-guard-harness.mjs';
import { collectLayoutSnapshot, judgeLayout, normalizeUiText } from './helpers/layout-guard-judge.mjs';
import { CHAT_TITLE, LONG_GROUP_NAME, LONG_TEXTS, RUNNING_TITLE, gatewayData, pageText, panelStorage, tabs } from './fixtures/layout-guard/mock-data.mjs';
import { LONG_PET_NAME, petdexWeb, savedPets } from './fixtures/layout-guard/pets.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = process.env.LAYOUT_GUARD_DIST ? path.resolve(process.env.LAYOUT_GUARD_DIST) : path.join(ROOT, 'dist');
const ALLOWLIST = path.join(ROOT, 'tests', 'fixtures', 'layout-guard', 'allowlist.json');
const list = (name, fallback) => (process.env[name] || fallback).split(',').map((item) => item.trim()).filter(Boolean);
const LOOKS = list('LAYOUT_GUARD_LOOKS', 'new,classic');
const LOCALES = list('LAYOUT_GUARD_LOCALES', 'en,de,ru');
const WIDTHS = list('LAYOUT_GUARD_WIDTHS', '320,420,700').map(Number);
const HEIGHT = Number(process.env.LAYOUT_GUARD_HEIGHT || 760);
const JOBS = Math.max(1, Number(process.env.LAYOUT_GUARD_JOBS || 2));
const SHOTS = process.env.LAYOUT_GUARD_SHOTS ? path.resolve(process.env.LAYOUT_GUARD_SHOTS) : '';
const SHOTS_ALL = process.env.LAYOUT_GUARD_SHOTS_ALL === '1';
const REPORT = process.env.LAYOUT_GUARD_REPORT ? path.resolve(process.env.LAYOUT_GUARD_REPORT) : '';

async function ready(page) {
  return page.waitFor(() => {
    const topbar = document.querySelector('.topbar');
    const busy = document.querySelector('#composer.startup-blocked');
    return Boolean(topbar && topbar.getBoundingClientRect().height > 0 && !busy);
  }, { timeout: 12000 });
}

async function settle(page, ms = 500) {
  await wait(ms);
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.moveMouse(2, 2);
  await wait(150);
}

async function visible(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
  }, selector);
}

async function openHistory(page, tab) {
  if (!(await visible(page, '#historyButton'))) return false;
  await page.click('#historyButton');
  if (!(await page.waitFor(() => Boolean(document.querySelector('.history-row, [data-history-tab]'))))) return false;
  if (tab) {
    await page.click(`[data-history-tab="${tab}"]`);
    await wait(500);
  }
  return true;
}

async function openSession(page, title) {
  if (await openHistory(page, 'sessions')) {
    const found = await page.evaluate((name) => {
      const row = [...document.querySelectorAll('.history-row')].find((el) => el.textContent.includes(name));
      row?.click();
      return Boolean(row);
    }, title);
    if (found) {
      await page.waitFor(() => document.querySelectorAll('.message').length > 0 && !document.querySelector('.history-row')?.offsetParent, { timeout: 6000 });
      await wait(600);
      return true;
    }
  }
  if (!(await visible(page, '#sessionMenuButton'))) return false;
  await page.click('#sessionMenuButton');
  await wait(700);
  await page.evaluate(() => {
    for (const toggle of document.querySelectorAll('#sessionMenuList .session-group-toggle')) {
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
    }
  });
  await wait(300);
  const found = await page.evaluate((name) => {
    const option = [...document.querySelectorAll('#sessionMenuList button, #sessionMenuList [role="option"]')].find((el) => el.textContent.includes(name));
    option?.click();
    return Boolean(option);
  }, title);
  if (!found) return false;
  await page.waitFor(() => document.querySelectorAll('.message').length > 0, { timeout: 6000 });
  await wait(600);
  return true;
}

async function openChat(page) {
  if (!(await openSession(page, CHAT_TITLE))) return false;
  await page.evaluate(() => {
    for (const details of document.querySelectorAll('.tool-call-group, .message-reasoning, details')) details.open = true;
  });
  return true;
}

async function sessionOption(page, sessionId, action = '') {
  const opened = await page.evaluate((id) => {
    const more = [...document.querySelectorAll('.history-row-more')].find((button) => button.dataset.sessionId === id);
    more?.click();
    return Boolean(more);
  }, sessionId);
  if (!opened || !(await page.waitFor(() => Boolean(document.querySelector('.history-row-menu'))))) return false;
  if (!action) return true;
  await page.evaluate((id) => document.querySelector(`[data-history-action="${id}"]`)?.click(), action);
  await wait(250);
  return true;
}

function dialogShown() {
  return [...document.querySelectorAll('dialog[open], [role="dialog"]:not([hidden])')].some((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
  });
}

async function clickIfVisible(page, selector) {
  if (!(await visible(page, selector))) return false;
  await page.click(selector);
  return true;
}

const VIEWS = {
  chat: async (page) => openChat(page),
  'agent-menu': async (page) => {
    if (!(await openChat(page))) return false;
    if (!(await clickIfVisible(page, '#agentMenuButton'))) return 'skip';
    return page.waitFor(() => Boolean(document.querySelector('.agent-menu-row')?.offsetParent));
  },
  'edit-profile': async (page) => {
    if (!(await openChat(page))) return false;
    if (!(await clickIfVisible(page, '#agentMenuButton'))) return 'skip';
    if (!(await page.waitFor(() => Boolean(document.querySelector('[data-agent-more="quill"]'))))) return false;
    await page.evaluate(() => document.querySelector('[data-agent-more="quill"]')?.click());
    return page.waitFor(dialogShown);
  },
  'pet-picker': async (page) => {
    const opened = await VIEWS['edit-profile'](page);
    if (opened !== true) return opened;
    if (!(await page.waitFor(() => Boolean(document.querySelector('#botModePetPicker > summary')?.offsetParent)))) return false;
    await page.evaluate(() => {
      const picker = document.querySelector('#botModePetPicker');
      picker.open = true;
      picker.scrollIntoView({ block: 'start' });
    });
    return page.waitFor(() => document.querySelectorAll('.pet-tile-art[data-state="ready"]').length > 2
      && Boolean(document.querySelector('.pet-tile[aria-selected="true"][data-slug="drift"]')), { timeout: 6000 });
  },
  'chats-sessions': async (page) => openHistory(page, 'sessions'),
  'session-menu': async (page) => {
    if (!(await openHistory(page, 'sessions'))) return false;
    return sessionOption(page, 'desk-quotes');
  },
  'session-marks': async (page) => {
    if (!(await openHistory(page, 'sessions'))) return false;
    if (!(await sessionOption(page, 'cli-tests', 'pin')) || !(await sessionOption(page, 'desk-quotes', 'unread'))) return false;
    if (!(await sessionOption(page, 'tg-reading', 'archive'))) return false;
    return page.waitFor(() => Boolean(document.querySelector('.history-pinned') && document.querySelector('.history-unread') && document.querySelector('.history-archived-open')));
  },
  'session-archive': async (page) => {
    if (!(await VIEWS['session-marks'](page))) return false;
    await page.evaluate(() => document.querySelector('.history-archived-open')?.click());
    return page.waitFor(() => Boolean(document.querySelector('.history-archived-back')));
  },
  'session-delete': async (page) => {
    if (!(await openHistory(page, 'sessions'))) return false;
    if (!(await sessionOption(page, 'desk-quotes', 'delete'))) return false;
    return page.waitFor(() => Boolean(document.querySelector('[role="alertdialog"]')));
  },
  'chats-bots': async (page) => openHistory(page, 'bots'),
  'chats-groups': async (page) => openHistory(page, 'groups'),
  'new-group': async (page) => {
    if (!(await openHistory(page, 'groups'))) return 'skip';
    if (!(await clickIfVisible(page, '[data-history-new-group]'))) return false;
    return page.waitFor(dialogShown);
  },
  'group-chat': async (page) => {
    if (!(await openHistory(page, 'groups'))) return 'skip';
    const opened = await page.evaluate(() => {
      const row = document.querySelector('.history-room[data-room-id="launch-crew"]');
      row?.click();
      return Boolean(row);
    });
    if (!opened) return false;
    return page.waitFor((name) => document.body.textContent.includes(name.slice(0, 20)) && document.querySelectorAll('.message, .room-message').length > 0, { timeout: 8000 }, LONG_GROUP_NAME);
  },
  'model-menu': async (page) => {
    if (!(await openChat(page))) return false;
    if (!(await clickIfVisible(page, '#modelMenuButton'))) return false;
    return page.waitFor(() => Boolean(document.querySelector('#modelMenu:not([hidden]), .model-menu:not([hidden])')));
  },
  'plus-menu': async (page) => {
    if (!(await openChat(page))) return false;
    if (!(await clickIfVisible(page, '#attachMenuButton'))) return false;
    return page.waitFor(() => Boolean(document.querySelector('#attachMenu:not([hidden])')));
  },
  'plus-page': async (page) => {
    if (!(await VIEWS['plus-menu'](page))) return false;
    if (!(await clickIfVisible(page, '#attachPageRow'))) return 'skip';
    await wait(400);
    return true;
  },
  'plus-tabs': async (page) => {
    if (!(await VIEWS['plus-menu'](page))) return false;
    if (!(await clickIfVisible(page, '#attachTabsRow'))) return 'skip';
    await wait(500);
    return true;
  },
  'plus-screenshot': async (page) => {
    if (!(await VIEWS['plus-menu'](page))) return false;
    if (!(await clickIfVisible(page, '#attachScreenshotRow'))) return 'skip';
    return page.waitFor(() => Boolean(document.querySelector('#attachScreenshotView:not([hidden]) [data-snap="full"]')));
  },
  settings: async (page) => {
    if (!(await clickIfVisible(page, '#settingsButton'))) return false;
    await wait(500);
    await page.evaluate(() => document.querySelector('[data-settings-category="appearance"]')?.click());
    return page.waitFor(() => Boolean(document.querySelector('#themeGrid, [data-settings-pane="appearance"]')?.offsetParent));
  },
  'settings-pets': async (page) => {
    if (!(await clickIfVisible(page, '#settingsButton'))) return false;
    await wait(500);
    await page.evaluate(() => {
      document.querySelector('[data-settings-category="agents"]')?.click();
      document.querySelector('#petMotionCards')?.scrollIntoView({ block: 'center' });
    });
    return page.waitFor(() => Boolean(document.querySelector('#petMotionCards .pet-motion-preview')?.offsetParent));
  },
  running: async (page) => {
    if (!(await openSession(page, RUNNING_TITLE))) return false;
    await page.evaluate(() => {
      const input = document.querySelector('#promptInput');
      input.value = 'Make the launch plan a checklist, then share it with the team.';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await wait(200);
    await page.evaluate(() => {
      const inline = document.querySelector('#inlineSendButton');
      if (inline && !inline.hidden) inline.click();
      else document.querySelector('#sendButton')?.click();
    });
    if (!(await page.waitFor(() => Boolean(document.querySelector('#stopButton')?.getBoundingClientRect().width), { timeout: 6000 }))) return false;
    await wait(1200);
    return true;
  },
  'running-draft': async (page) => {
    if (!(await VIEWS.running(page))) return false;
    await page.evaluate(() => {
      const input = document.querySelector('#promptInput');
      input.value = 'Also add the store listing';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await wait(500);
    return true;
  },
};

async function dropAttachments(page, { images = 0, files = [], longName = '' } = {}) {
  await page.evaluate(async (count, names, long) => {
    const make = (index) => new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 100;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = ['#1d3fbf', '#0f5132', '#5b2a86', '#8a3b12'][index % 4];
      ctx.fillRect(0, 0, 160, 100);
      canvas.toBlob((blob) => resolve(new File([blob], index === 0 && long ? long : `shot-${index + 1}.png`, { type: 'image/png' })), 'image/png');
    });
    const transfer = new window.DataTransfer();
    for (let index = 0; index < count; index += 1) transfer.items.add(await make(index));
    for (const name of names) transfer.items.add(new File([`example ${name}\n`], name, { type: 'text/plain' }));
    document.getElementById('composerDropZone').dispatchEvent(new window.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, images, files, longName);
  return page.waitFor((want) => document.querySelectorAll('.attachment-float-item, #attachmentList .attachment-pill').length >= want, { timeout: 6000 }, images + files.length);
}

const FOUR_FILES = ['notes.txt', 'budget.csv', 'launch-plan.md', 'store-listing-draft.txt'];
const LONG_FILE_NAME = 'Quarterly pricing review notes for the analytics platform migration, final draft v7 (shared).txt';

async function seedPageComments(page, count = 5) {
  await page.evaluate(() => {
    globalThis.__layoutGuardSend = async (tabId, message) => (message?.type === 'HERMES_START_PAGE_ANNOTATION'
      ? (globalThis.__layoutGuardStart = { ...message, tabId }, { ok: true, documentKey: 'doc-layout' })
      : { ok: true });
    document.querySelector('[data-attach="comment-page"]')?.click();
  });
  if (!(await page.waitFor(() => Boolean(globalThis.__layoutGuardStart), { timeout: 6000 }))) return false;
  await page.evaluate((total) => {
    const start = globalThis.__layoutGuardStart;
    const notes = ['Say what a seat is, and that Team is billed monthly.', 'Make this the same blue as the header button.', 'Shorten this headline to one line on laptops.', '', 'Move the refund question to the top of the FAQ.'];
    for (let index = 0; index < total; index += 1) {
      const note = notes[index % notes.length];
      globalThis.chrome.runtime.onMessage.fire({
        type: 'HERMES_PAGE_ANNOTATION_PIN_EVENT', version: 1, sessionId: start.sessionId, documentKey: 'doc-layout', pageUrl: 'https://docs.example.com/release/checklist', pageTitle: 'Release checklist', event: 'attach',
        pin: { id: `pin-${index + 1}`, number: index + 1, kind: note ? 'comment' : 'element', note, target: { tag: 'div', selector: `section > div:nth-of-type(${index + 1})`, text: `Target ${index + 1}`, css: {} }, rect: { x: 40, y: 60 * index, width: 200, height: 40 }, viewport: { width: 1280, height: 800, devicePixelRatio: 1 } },
      }, { tab: { id: start.tabId ?? 1 } }, () => {});
    }
  }, count);
  return page.waitFor((want) => document.querySelectorAll('#pageCommentTray .page-comment-tray-row').length >= want, { timeout: 6000 }, count);
}

Object.assign(VIEWS, {
  'attach-one': async (page) => (await openChat(page)) && dropAttachments(page, { images: 1 }),
  'attach-many': async (page) => (await openChat(page)) && dropAttachments(page, { images: 12, files: FOUR_FILES }),
  'attach-long-name': async (page) => (await openChat(page)) && dropAttachments(page, { images: 1, files: [LONG_FILE_NAME], longName: `${LONG_FILE_NAME}.png` }),
  'attach-narrow': async (page) => {
    await page.setViewport(320, HEIGHT);
    if (!(await openChat(page))) return false;
    if (!(await seedPageComments(page, 2))) return false;
    await page.evaluate(() => { if (!document.getElementById('pageCommentTray').hidden) document.querySelector('#pageCommentTray [data-action="close"]').click(); });
    return dropAttachments(page, { images: 12, files: [...FOUR_FILES.slice(0, 3), LONG_FILE_NAME] });
  },
  'comments-drawer': async (page) => {
    if (!(await openChat(page))) return false;
    if (!(await seedPageComments(page, 5))) return false;
    await page.evaluate(() => {
      if (document.getElementById('pageCommentTray').hidden) document.getElementById('pageCommentTrayButton').click();
    });
    return page.waitFor(() => !document.getElementById('pageCommentTray').hidden);
  },
  'comments-and-attachments': async (page) => {
    if (!(await openChat(page))) return false;
    if (!(await seedPageComments(page, 2))) return false;
    await page.evaluate(() => { if (!document.getElementById('pageCommentTray').hidden) document.querySelector('#pageCommentTray [data-action="close"]').click(); });
    return dropAttachments(page, { images: 12, files: FOUR_FILES });
  },
});

const LAYOUT_SEND_HOOK = "async function sendContentMessageWithInstallFallback(tabId, message, { frameId = 0, tabUrl = '' } = {}) {";
function rewritePanel(pathname, data) {
  if (pathname !== '/sidepanel.js') return data;
  return Buffer.from(String(data).replace(LAYOUT_SEND_HOOK, `${LAYOUT_SEND_HOOK}\n  if (globalThis.__layoutGuardSend) return globalThis.__layoutGuardSend(tabId, message);`));
}

const VIEW_NAMES = list('LAYOUT_GUARD_VIEWS', Object.keys(VIEWS).join(','));

function readAllowlist() {
  if (!existsSync(ALLOWLIST)) return [];
  return JSON.parse(readFileSync(ALLOWLIST, 'utf8')).entries || [];
}

function allowed(finding, entries) {
  return entries.some((entry) => entry.kind === finding.kind
    && (entry.target === finding.target || (entry.targetPrefix && finding.target.startsWith(entry.targetPrefix)))
    && (!entry.view || entry.view === finding.view)
    && (!entry.look || entry.look === finding.look));
}

async function uiStringsFor(locale) {
  const strings = new Set();
  const add = (value) => {
    const text = normalizeUiText(value);
    if (text) strings.add(text);
  };
  const sources = [path.join(DIST, 'sidepanel.js'), ...readdirSync(path.join(DIST, 'lib')).filter((name) => name.endsWith('.mjs')).map((name) => path.join(DIST, 'lib', name))];
  for (const file of sources) {
    for (const match of readFileSync(file, 'utf8').matchAll(/translateUiText\(\s*(['"`])((?:(?!\1).)+)\1/g)) add(match[2]);
  }
  for (const match of readFileSync(path.join(DIST, 'sidepanel.html'), 'utf8').matchAll(/>([^<>{}]+)</g)) add(match[1]);
  for (const id of new Set(['en', locale])) {
    for (const entry of Object.values(messagesFor(id))) add(entry?.message);
    const runtime = path.join(DIST, 'lib', 'locales', `${id}.mjs`);
    if (existsSync(runtime)) {
      const mod = await import(pathToFileURL(runtime).href);
      for (const value of Object.values(mod.default || {})) add(value);
    }
  }
  return strings;
}

function messagesFor(locale) {
  const dir = locale.replace('-', '_');
  const file = path.join(DIST, '_locales', dir, 'messages.json');
  return JSON.parse(readFileSync(existsSync(file) ? file : path.join(DIST, '_locales', 'en', 'messages.json'), 'utf8'));
}

async function runCase(browser, ctx, job) {
  const { look, locale, width, view } = job;
  const initScript = chromeStubSource(ctx.messages.get(locale), {
    local: { ...panelStorage(ctx.gateway.baseUrl, { look, locale }), ...savedPets(ctx.gateway.baseUrl) },
    web: ctx.web,
    tabs,
    pageText,
    uiLanguage: locale,
    look,
  });
  const page = await browser.newPage({ width, height: HEIGHT, initScript });
  try {
    await page.goto(`${ctx.server.origin}/sidepanel.html?panel=global`);
    if (!(await ready(page))) return [{ ...job, kind: 'view-did-not-open', target: 'panel', detail: 'panel did not finish starting' }];
    await wait(400);
    const opened = await VIEWS[view](page);
    if (opened === 'skip') return [];
    if (!opened) return [{ ...job, kind: 'view-did-not-open', target: view, detail: `could not open the ${view} view` }];
    await settle(page, 500);
    const snapshot = await page.evaluate(collectLayoutSnapshot);
    const findings = judgeLayout(snapshot, { longTexts: [...LONG_TEXTS, LONG_PET_NAME], uiStrings: ctx.uiStrings.get(locale) }).map((finding) => ({ ...job, ...finding }));
    if (SHOTS && (SHOTS_ALL || findings.some((finding) => !allowed(finding, ctx.allowlist)))) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot(path.join(SHOTS, `${view}-${look}-${locale}-${width}.png`));
    }
    return findings;
  } finally {
    await page.close();
  }
}

async function main() {
  if (!existsSync(path.join(DIST, 'sidepanel.html'))) throw new Error('dist/ is missing: run npm run build first');
  const server = await serveDirectory(DIST, { rewrite: rewritePanel });
  const gateway = await startMockGateway(gatewayData());
  const browser = await launchLayoutBrowser();
  const ctx = { server, gateway, web: petdexWeb(), allowlist: readAllowlist(), messages: new Map(LOCALES.map((locale) => [locale, messagesFor(locale)])), uiStrings: new Map() };
  for (const locale of LOCALES) ctx.uiStrings.set(locale, await uiStringsFor(locale));
  const jobs = [];
  for (const look of LOOKS) for (const locale of LOCALES) for (const view of VIEW_NAMES) for (const width of WIDTHS) jobs.push({ look, locale, width, view });
  const results = [];
  let next = 0;
  const started = Date.now();
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next];
      next += 1;
      try {
        results.push(...await runCase(browser, ctx, job));
      } catch (error) {
        results.push({ ...job, kind: 'view-did-not-open', target: job.view, detail: String(error?.message || error).slice(0, 200) });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: JOBS }, worker));
  } finally {
    await browser.close();
    server.close();
    gateway.close();
  }
  const failing = results.filter((finding) => !allowed(finding, ctx.allowlist));
  if (REPORT) writeFileSync(REPORT, `${JSON.stringify({ jobs: jobs.length, findings: results }, null, 2)}\n`);
  const grouped = new Map();
  for (const finding of failing) {
    const quoted = finding.detail.match(/"[^"]*"/)?.[0] || '';
    const key = `${finding.kind}|${finding.target}|${finding.view}|${quoted}`;
    if (!grouped.has(key)) grouped.set(key, { ...finding, where: [] });
    grouped.get(key).where.push(`${finding.look}/${finding.locale}/${finding.width}`);
  }
  for (const finding of grouped.values()) {
    process.stderr.write(`[${finding.kind}] ${finding.view}: ${finding.target}: ${finding.detail} (${finding.where.join(', ')})\n`);
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  if (failing.length) {
    process.stderr.write(`\nlayout guard: ${grouped.size} problem${grouped.size === 1 ? '' : 's'} in ${jobs.length} views (${seconds}s)\n`);
    process.exit(1);
  }
  process.stdout.write(`layout guard OK: ${jobs.length} views (${seconds}s)\n`);
}

await main();
