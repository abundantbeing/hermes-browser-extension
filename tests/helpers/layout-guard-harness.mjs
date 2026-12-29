import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { killProcessTree, launchChrome, resolveChromeExecutable } from '../e2e-chrome-env.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.gif': 'image/gif',
};

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const CLEAN_FONT_FLAG = '--font-render-hinting=none';

export function assertCleanCaptureArgs(args) {
  const hinting = args.filter((arg) => String(arg).startsWith('--font-render-hinting='));
  if (hinting.length !== 1 || hinting[0] !== CLEAN_FONT_FLAG) {
    throw new Error(`capture browsers must start with ${CLEAN_FONT_FLAG}: with font hinting on, a page scaled by Emulation.setDeviceMetricsOverride gets uneven letter spacing ("Herm es", "sess ions")`);
  }
  return args;
}

export async function serveDirectory(dir, { rewrite = null } = {}) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const file = path.join(dir, decodeURIComponent(url.pathname));
    if (!file.startsWith(dir)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const raw = await readFile(file);
      const data = rewrite ? rewrite(url.pathname, raw) : raw;
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

function json(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  });
  res.end(status === 204 ? '' : JSON.stringify(payload));
}

function holdStream(res, plan, sessionId) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
  });
  const send = (type, data) => {
    try { res.write(`event: ${type}\ndata: ${JSON.stringify({ run_id: 'run-layout', session_id: sessionId, ...data })}\n\n`); } catch { return; }
  };
  send('run.started', { run_id: 'run-layout' });
  const timers = plan.map(([at, type, data]) => setTimeout(() => send(type, data), at));
  res.on('close', () => timers.forEach(clearTimeout));
}

export async function startMockGateway(data) {
  const server = http.createServer(async (req, res) => {
    const url = new URL((req.url || '/').replace(/^\/p\/[^/]+(?=\/)/, ''), 'http://127.0.0.1');
    if (req.method === 'OPTIONS') { json(res, 204, {}); return; }
    if (req.method === 'POST' && /\/chat\/stream$|\/runs$|\/chat\/completions$|\/responses$/.test(url.pathname)) {
      req.resume();
      holdStream(res, data.runningPlan || [], data.runningSessionId || '');
      return;
    }
    const route = data.routes?.[`${req.method} ${url.pathname}`];
    if (route) { json(res, 200, typeof route === 'function' ? route(url) : route); return; }
    if (url.pathname === '/health' || url.pathname === '/v1/health') { json(res, 200, { status: 'ok', platform: 'hermes-agent', version: data.version }); return; }
    if (url.pathname === '/v1/capabilities') {
      json(res, 200, {
        object: 'hermes.api_server.capabilities',
        platform: 'hermes-agent',
        auth: { type: 'bearer', required: true },
        features: { models_api: true, session_resources: true, session_chat: true, session_fork: true, skills_api: true },
        endpoints: { health: { method: 'GET', path: '/health' }, models: { method: 'GET', path: '/v1/models' } },
      });
      return;
    }
    if (url.pathname === '/api/model/options') {
      json(res, 200, { providers: data.providers });
      return;
    }
    if (url.pathname === '/v1/models') {
      const models = data.providers.flatMap((provider) => provider.models);
      json(res, 200, { object: 'list', data: models.map((model) => ({ id: model.id, object: 'model', context_length: model.context_length })) });
      return;
    }
    if (url.pathname === '/v1/skills' || url.pathname === '/v1/toolsets') { json(res, 200, { object: 'list', data: [] }); return; }
    if (url.pathname === '/api/sessions' && req.method === 'GET') {
      json(res, 200, { object: 'list', data: data.sessions, total: data.sessions.length, has_more: false });
      return;
    }
    if (url.pathname === '/api/sessions' && req.method === 'POST') {
      req.resume();
      json(res, 201, { id: 'hermes-browser-extension-new', source: 'hermes_browser_extension', title: 'New chat' });
      return;
    }
    const one = url.pathname.match(/^\/api\/sessions\/([^/]+)(\/messages)?$/);
    if (one && req.method === 'GET') {
      const id = decodeURIComponent(one[1]);
      if (one[2]) { json(res, 200, { object: 'list', data: data.messages[id] || [], has_more: false }); return; }
      const row = data.sessions.find((session) => session.id === id) || { id, source: 'hermes_browser_extension', title: 'Chat' };
      json(res, 200, { object: 'hermes.session', session: row, ...row });
      return;
    }
    if (one && !one[2] && (req.method === 'PATCH' || req.method === 'DELETE')) {
      req.resume();
      json(res, 200, { object: 'hermes.session', id: decodeURIComponent(one[1]), deleted: req.method === 'DELETE' });
      return;
    }
    req.resume();
    json(res, 404, { error: { message: `mock: ${req.method} ${url.pathname}` } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

export function chromeStubSource(messages, initial) {
  const install = (msgs, start) => {
    const listeners = () => {
      const set = new Set();
      return {
        addListener: (fn) => set.add(fn),
        removeListener: (fn) => set.delete(fn),
        hasListener: (fn) => set.has(fn),
        fire: (...args) => set.forEach((fn) => fn(...args)),
      };
    };
    const area = (data, changed) => ({
      onChanged: listeners(),
      async get(keys) {
        if (keys == null) return { ...data };
        if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
        if (Array.isArray(keys)) return Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]]));
        return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, key in data ? data[key] : fallback]));
      },
      async set(values) {
        const changes = {};
        for (const [key, value] of Object.entries(values)) {
          changes[key] = { oldValue: data[key], newValue: value };
          data[key] = value;
        }
        changed.fire(changes, 'local');
      },
      async remove(keys) { for (const key of [].concat(keys)) delete data[key]; },
      async clear() { for (const key of Object.keys(data)) delete data[key]; },
      async getBytesInUse() { return 0; },
      async setAccessLevel() {},
    });
    const auto = (name) => new Proxy(function stub() {}, {
      get(target, prop) {
        if (prop === 'then') return undefined;
        if (prop === Symbol.toPrimitive) return () => '';
        if (typeof prop === 'string' && prop.startsWith('on')) return listeners();
        if (!(prop in target)) target[prop] = auto(`${name}.${String(prop)}`);
        return target[prop];
      },
      apply() { return Promise.resolve(undefined); },
    });
    const fill = (obj, name) => new Proxy(obj, {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string' && prop.startsWith('on')) {
          target[prop] = listeners();
          return target[prop];
        }
        target[prop] = auto(`${name}.${String(prop)}`);
        return target[prop];
      },
    });
    const changed = listeners();
    const tabs = start.tabs;
    const firstTab = tabs.find((tab) => tab.active) || tabs[0];
    const api = {
      runtime: fill({
        id: 'layoutguardpreview',
        getURL: (file) => `${location.origin}/${String(file).replace(/^\//, '')}`,
        getManifest: () => ({ version: '0.0.0', name: 'Hermes Browser Extension', manifest_version: 3 }),
        sendMessage: async () => undefined,
        connect: () => ({ onMessage: listeners(), onDisconnect: listeners(), postMessage() {}, disconnect() {} }),
        lastError: undefined,
        getPlatformInfo: async () => ({ os: 'linux' }),
      }, 'runtime'),
      storage: fill({ local: area(start.local, changed), session: area({}, changed), sync: area({}, changed), onChanged: changed }, 'storage'),
      i18n: fill({
        getMessage: (key, subs) => {
          const text = msgs[key]?.message || '';
          const list = [].concat(subs ?? []);
          return text.replace(/\$(\d)/g, (_, index) => list[index - 1] ?? '');
        },
        getUILanguage: () => start.uiLanguage,
      }, 'i18n'),
      tabs: fill({
        sendMessage: async (_id, message) => (message?.type === 'HERMES_GET_PAGE_CONTEXT'
          ? { ok: true, title: firstTab.title, url: firstTab.url, text: start.pageText, meta: {} }
          : undefined),
        query: async (query = {}) => (query.active ? tabs.filter((tab) => tab.active) : tabs),
        get: async (id) => tabs.find((tab) => tab.id === id) || firstTab,
      }, 'tabs'),
      windows: fill({ getCurrent: async () => ({ id: 1, type: 'normal' }), getLastFocused: async () => ({ id: 1 }) }, 'windows'),
      permissions: fill({ contains: async () => true, getAll: async () => ({ permissions: [], origins: [] }) }, 'permissions'),
    };
    try { localStorage.setItem('hermesBrowserPanelStyle', start.look); } catch { return; }
    if (start.web) {
      const load = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const url = typeof input === 'string' ? input : input?.url || String(input);
        if (!/^https:\/\/([a-z]+\.)?petdex\.dev\//.test(url)) return load(input, options);
        const file = start.web[url];
        if (!file) return new Response('', { status: 404 });
        return new Response(Uint8Array.from(atob(file.body), (char) => char.charCodeAt(0)), { status: 200, headers: { 'content-type': file.type } });
      };
    }
    window.chrome = fill(api, 'chrome');
    window.browser = undefined;
  };
  return `(${install})(${JSON.stringify(messages)}, ${JSON.stringify(initial)});`;
}

class CdpConnection {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Set();
    socket.onmessage = (event) => {
      const payload = JSON.parse(String(event.data));
      if (payload.id && this.pending.has(payload.id)) {
        const { resolve, reject } = this.pending.get(payload.id);
        this.pending.delete(payload.id);
        if (payload.error) reject(new Error(`${payload.error.message} ${payload.error.data || ''}`.trim()));
        else resolve(payload.result);
        return;
      }
      for (const handler of this.handlers) handler(payload);
    };
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify(message));
    });
  }
}

export class LayoutPage {
  constructor(cdp, sessionId, targetId, { cleanFonts = false } = {}) {
    this.cdp = cdp;
    this.cleanFonts = cleanFonts;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.errors = [];
    this.onEvent = (payload) => {
      if (payload.sessionId !== this.sessionId) return;
      if (payload.method === 'Fetch.requestPaused') {
        this.send('Fetch.failRequest', { requestId: payload.params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        return;
      }
      if (payload.method === 'Runtime.exceptionThrown') {
        this.errors.push(String(payload.params?.exceptionDetails?.exception?.description || payload.params?.exceptionDetails?.text || '').slice(0, 300));
      }
    };
    cdp.handlers.add(this.onEvent);
  }

  send(method, params) {
    if (method === 'Emulation.setDeviceMetricsOverride' && Number(params?.deviceScaleFactor || 1) !== 1 && !this.cleanFonts) {
      return Promise.reject(new Error(`refusing to scale a page whose browser has font hinting on; launch it with ${CLEAN_FONT_FLAG}`));
    }
    return this.cdp.send(method, params, this.sessionId);
  }

  async evaluate(fn, ...args) {
    const expression = typeof fn === 'function' ? `(${fn})(...${JSON.stringify(args)})` : fn;
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    }
    return result.result?.value;
  }

  async setViewport(width, height, deviceScaleFactor = 1) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const ready = await this.evaluate('document.readyState').catch(() => '');
      if (ready === 'complete') return;
      await wait(100);
    }
    throw new Error(`timed out loading ${url}`);
  }

  async waitFor(fn, { timeout = 8000, interval = 150 } = {}, ...args) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await this.evaluate(fn, ...args).catch(() => false)) return true;
      await wait(interval);
    }
    return false;
  }

  async click(selector) {
    const box = await this.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return { fallback: true };
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, selector);
    if (!box) throw new Error(`no element for ${selector}`);
    if (box.fallback) {
      await this.evaluate((sel) => document.querySelector(sel)?.click(), selector);
      return;
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }

  async moveMouse(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }

  async screenshot(file) {
    const shot = await this.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(file, Buffer.from(shot.data, 'base64'));
  }

  async close() {
    this.cdp.handlers.delete(this.onEvent);
    await this.cdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}

export async function launchLayoutBrowser() {
  const executable = resolveChromeExecutable([
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/tmp/chromium',
  ]);
  const profile = mkdtempSync(path.join(os.tmpdir(), 'hbe-layout-guard-'));
  const args = assertCleanCaptureArgs([
    '--headless=new',
    CLEAN_FONT_FLAG,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--no-proxy-server',
    '--disable-background-networking',
    '--disable-component-update',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    `--user-data-dir=${profile}`,
    'about:blank',
  ]);
  const child = launchChrome(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not report a DevTools address')), 20_000);
    child.stderr.on('data', (chunk) => {
      buffer += String(chunk);
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.on('exit', () => reject(new Error('Chrome exited before DevTools was ready')));
  });
  const socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`could not connect to ${wsUrl}`));
  });
  const cdp = new CdpConnection(socket);
  return {
    async newPage({ width = 420, height = 860, scheme = 'dark', initScript = '' } = {}) {
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const page = new LayoutPage(cdp, sessionId, targetId, { cleanFonts: args.includes(CLEAN_FONT_FLAG) });
      await page.send('Page.enable');
      await page.send('Runtime.enable');
      await page.setViewport(width, height);
      await page.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: scheme },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      });
      await page.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
      if (initScript) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
      return page;
    },
    async close() {
      try { socket.close(); } catch { killProcessTree(child); }
      killProcessTree(child);
      try { rmSync(profile, { recursive: true, force: true }); } catch { return; }
    },
  };
}
