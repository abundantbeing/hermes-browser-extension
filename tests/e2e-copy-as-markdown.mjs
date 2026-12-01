#!/usr/bin/env node
// Real unpacked-extension QA for the "Copy as Markdown" action.
//
// Loads dist/ in headless Chrome-for-Testing, drives sidepanel.html over CDP
// against a deterministic local mock gateway, asks a question whose assistant
// answer is rich Markdown, then clicks the new rail button and reads the
// clipboard back with CDP Browser.grantPermissions + navigator.clipboard.
//
// Asserts:
//   - the assistant rail has BOTH the normal copy and the copy-markdown button
//   - the user rail has NO copy-markdown button
//   - clicking copy-markdown puts the RAW markdown source on the clipboard
//     (headings, **bold**, - list, and fenced code blocks intact)
//   - the button shows the copied (green check) state, then resets its label
//
// Never mutates production sources, never builds, never calls paid inference.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import { launchChrome } from './e2e-chrome-env.mjs';
import {
  CdpClient,
  DIST,
  ROOT,
  chromeExecutable,
  ensureExtensionStartupPage,
  fetchJson,
  killChrome,
  unpackedExtensionId,
  waitFor,
} from './e2e-phase6-browser-control.mjs';

const SESSION_ID = 'hermes-copy-md-e2e';
const QA_DIR = path.join(ROOT, '.hermes', 'qa');
const PROFILE = path.join(ROOT, 'tmp', `e2e-copy-md-profile-${process.pid}`);
const step = (message) => process.stderr.write(`[copy-md ${new Date().toISOString().slice(11, 19)}] ${message}\n`);
const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Deliberately varied Markdown so we can prove the raw source survives.
const MARKDOWN = [
  '# Release Notes',
  '',
  'This is **bold** and this is `inline code`.',
  '',
  '- first item',
  '- second item',
  '',
  '```js',
  'const answer = 42;',
  '```',
].join('\n');

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Hermes-Session-Id, X-Hermes-Session-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

async function startStubGateway() {
  let turnUsed = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const route = url.pathname;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Hermes-Session-Id, X-Hermes-Session-Key',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }
    if (route === '/health' || route === '/v1/health') {
      json(res, 200, { status: 'ok', platform: 'hermes-agent', version: 'e2e' });
      return;
    }
    if (route === '/v1/capabilities') {
      json(res, 200, {
        object: 'hermes.api_server.capabilities', platform: 'hermes-agent',
        features: {
          models: true, session_resources: true, session_chat: true,
          session_chat_streaming: true, run_status: true,
        },
        endpoints: {
          models: { method: 'GET', path: '/v1/models' },
          sessions: { method: 'GET', path: '/api/sessions' },
          session_create: { method: 'POST', path: '/api/sessions' },
          session_chat: { method: 'POST', path: '/api/sessions/{session_id}/chat' },
          session_chat_stream: { method: 'POST', path: '/api/sessions/{session_id}/chat/stream' },
        },
      });
      return;
    }
    if (route === '/api/model/options') {
      json(res, 200, { models: [], providers: [] });
      return;
    }
    if (route === '/v1/models') {
      json(res, 200, { data: [{ id: 'e2e/test-model', object: 'model' }] });
      return;
    }
    if (route === '/api/sessions' && req.method === 'GET') {
      json(res, 200, { sessions: [], total: 0 });
      return;
    }
    if (route === '/api/sessions' && req.method === 'POST') {
      await readBody(req);
      json(res, 200, { session: { id: SESSION_ID } });
      return;
    }
    if (/\/chat\/stream$/.test(route) && req.method === 'POST') {
      await readBody(req);
      if (turnUsed) {
        json(res, 409, { error: { message: 'No scripted turn left' } });
        return;
      }
      turnUsed = true;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
      res.write(sse('run.started', { run_id: 'copy-md-e2e' }));
      res.write(sse('assistant.completed', { content: MARKDOWN }));
      res.write(sse('run.completed', {}));
      res.end();
      return;
    }
    json(res, 200, {});
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
      setTimeout(resolve, 3000).unref();
    }),
  };
}

async function submitPrompt(panel, text) {
  await panel.evaluate(`(() => {
    const input = document.querySelector('#promptInput');
    input.value = ${JSON.stringify(text)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#composer').requestSubmit();
    return true;
  })()`);
}

async function main() {
  assert.ok(existsSync(path.join(DIST, 'manifest.json')), 'Run npm run build before this QA script.');
  await rm(PROFILE, { recursive: true, force: true });
  await mkdir(PROFILE, { recursive: true });
  await mkdir(QA_DIR, { recursive: true });

  const gateway = await startStubGateway();
  let chrome;
  let panel;
  let setup;
  const results = {};
  try {
    const extensionId = unpackedExtensionId(DIST);
    chrome = launchChrome(chromeExecutable(), [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
      '--no-default-browser-check', '--disable-background-networking',
      '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`,
      `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`,
      `chrome-extension://${extensionId}/request-permissions.html`,
    ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });

    const activePort = path.join(PROFILE, 'DevToolsActivePort');
    await waitFor(() => existsSync(activePort));
    const [portLine] = (await readFile(activePort, 'utf8')).trim().split('\n');
    const devtoolsBase = `http://127.0.0.1:${Number(portLine)}`;
    step('devtools up');
    await ensureExtensionStartupPage(devtoolsBase, extensionId);

    const startup = (await fetchJson(`${devtoolsBase}/json/list`)).find((target) => (
      target.type === 'page' && String(target.url || '').startsWith(`chrome-extension://${extensionId}/`)
    ));
    setup = new CdpClient(startup.webSocketDebuggerUrl);
    await setup.connect();
    await setup.call('Runtime.enable');
    await waitFor(() => setup.evaluate('Boolean(globalThis.chrome?.storage?.local)'));
    await setup.evaluate(`chrome.storage.local.set({hermesBrowserSettings:${JSON.stringify({
      connectionSchemaVersion: 1,
      connectionMode: 'local',
      connectionTransport: 'local-api',
      gatewayMode: 'local-api',
      gatewayUrl: gateway.baseUrl,
      apiKey: 'e2e-gateway-key',
      tokenSource: 'qa',
      sessionId: SESSION_ID,
      sessionStartMode: 'fresh',
      model: 'e2e/test-model',
      appearanceTheme: 'mono',
      colorMode: 'light',
    })}, hermesBrowserIntroSeen: true})`);
    step('settings seeded');

    const pageTarget = await fetchJson(
      `${devtoolsBase}/json/new?${encodeURIComponent(`chrome-extension://${extensionId}/sidepanel.html`)}`,
      { method: 'PUT' },
    );
    panel = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await panel.connect();
    const previous = panel.socket.onmessage;
    panel.socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Page.javascriptDialogOpening') {
        panel.socket.send(JSON.stringify({ id: 900001, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
      }
      previous(event);
    };
    await panel.call('Runtime.enable');
    await panel.call('Page.enable');
    await panel.call('Emulation.setDeviceMetricsOverride', { width: 460, height: 1000, deviceScaleFactor: 1, mobile: false });
    await panel.call('Page.bringToFront');
    await waitFor(() => panel.evaluate('document.visibilityState === "visible"'));
    await waitFor(() => panel.evaluate(`(() => {
      const startup = document.querySelector('#startupScreen');
      const input = document.querySelector('#promptInput');
      return Boolean(startup?.hidden && input && !input.disabled);
    })()`), 30_000);
    step('panel ready');

    // Grant clipboard read/write to the extension origin.
    await panel.call('Browser.grantPermissions', {
      origin: `chrome-extension://${extensionId}`,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });

    await submitPrompt(panel, 'Give me the release notes in markdown');
    await waitFor(() => panel.evaluate(`(() => {
      const rows = [...document.querySelectorAll('.message-row[data-role="assistant"]')];
      return rows.length > 0 && rows[rows.length - 1].textContent.includes('Release Notes');
    })()`), 60_000);
    await delay(800);
    step('assistant reply rendered');

    results.rail = await panel.evaluate(`(() => {
      const rows = [...document.querySelectorAll('.message-row[data-role="assistant"]')];
      const last = rows[rows.length - 1];
      const rail = last?.querySelector('.message-rail');
      const userRail = document.querySelector('.message-row[data-role="user"] .message-rail');
      return {
        assistantHasNormalCopy: Boolean(rail?.querySelector('.message-action-copy:not(.message-action-copy-markdown)')),
        assistantHasMarkdownCopy: Boolean(rail?.querySelector('.message-action-copy-markdown')),
        userHasMarkdownCopy: Boolean(userRail?.querySelector('.message-action-copy-markdown')),
        label: rail?.querySelector('.message-action-copy-markdown')?.getAttribute('aria-label') || '',
      };
    })()`);
    assert.equal(results.rail.assistantHasNormalCopy, true, 'assistant rail should keep the normal Copy button');
    assert.equal(results.rail.assistantHasMarkdownCopy, true, 'assistant rail should have Copy as Markdown');
    assert.equal(results.rail.userHasMarkdownCopy, false, 'user rail must not have Copy as Markdown');

    // Hover/click the new button and read the clipboard from the page context.
    results.click = await panel.evaluate(`(async () => {
      const rows = [...document.querySelectorAll('.message-row[data-role="assistant"]')];
      const last = rows[rows.length - 1];
      const button = last.querySelector('.message-action-copy-markdown');
      button.click();
      await new Promise((r) => setTimeout(r, 300));
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch (e) { return { error: String(e) }; }
      return {
        text,
        copiedClass: button.classList.contains('is-copied'),
        labelDuring: button.getAttribute('aria-label') || '',
      };
    })()`);
    assert.ok(!results.click.error, `clipboard read failed: ${results.click.error}`);
    // Windows normalizes clipboard line endings to CRLF when read back.
    assert.equal(results.click.text.replace(/\r\n/g, '\n'), MARKDOWN, 'clipboard should contain the raw markdown source');
    assert.equal(results.click.copiedClass, true, 'button should show copied state');

    await delay(1800);
    results.reset = await panel.evaluate(`(() => {
      const rows = [...document.querySelectorAll('.message-row[data-role="assistant"]')];
      const button = rows[rows.length - 1].querySelector('.message-action-copy-markdown');
      return {
        label: button.getAttribute('aria-label') || '',
        copiedClass: button.classList.contains('is-copied'),
      };
    })()`);
    assert.equal(results.reset.copiedClass, false, 'copied state should reset');
    assert.ok(results.reset.label.includes('Markdown'), 'label should reset to the Markdown copy label');

    // Screenshot evidence of the rail with the new button. The rail is hidden
    // until hover, so move the pointer over the last assistant row first.
    const rowBox = await panel.evaluate(`(() => {
      const rows = [...document.querySelectorAll('.message-row[data-role="assistant"]')];
      const r = rows[rows.length - 1].getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + 12 };
    })()`);
    await panel.call('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: Math.round(rowBox.x), y: Math.round(rowBox.y),
      button: 'none', buttons: 0, pointerType: 'mouse',
    });
    await delay(400);
    const shot = await panel.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(path.join(QA_DIR, 'copy-as-markdown-rail.png'), Buffer.from(shot.data, 'base64'));

    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
    step('PASS');
  } catch (error) {
    process.stderr.write(`FAIL: ${error?.stack || error}\n`);
    process.exitCode = 1;
  } finally {
    try { panel?.close(); } catch { /* best effort */ }
    try { setup?.close(); } catch { /* best effort */ }
    killChrome(chrome);
    await gateway.close().catch(() => {});
    await rm(PROFILE, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
