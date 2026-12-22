import test from 'node:test';
import assert from 'node:assert/strict';
import { createGatewayClient, gatewayRefusalText, isGatewayRefusal, promptSubmitParamsFor, uploadTimeoutMs, useExplicitAttachments, WS_METHODS } from '../extension/lib/gateway-ws.mjs';
import { COMPOSER_DRAFT_MAX_BYTES, loadComposerDraft, persistComposerDraft } from '../extension/lib/composer-draft.mjs';
import { attachmentThumbnail } from '../extension/lib/attachment-thumbnail.mjs';
import { extractHistoryMediaAttachments, normalizeUserImageAttachments } from '../extension/lib/image-render.mjs';
import {
  FILE_ATTACHMENT_MAX_BYTES, createUserFileAttachment, dataUrlBlob, forgetDraftImage, readDraftImage, saveDraftImage, stageUserFiles,
} from '../extension/lib/user-file-attachments.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWebSocket {
  constructor() { this.readyState = 0; this.sent = []; this.listeners = {}; FakeWebSocket.last = this; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.emit('close', { code: 1000 }); }
  emit(type, event) { for (const fn of this.listeners[type] || []) fn(event); }
  message(value) { this.emit('message', { data: JSON.stringify(value) }); }
}

async function connected() {
  const client = createGatewayClient({ WebSocketImpl: FakeWebSocket, requestTimeoutMs: 60, heartbeatIntervalMs: 10, heartbeatDeadlineMs: 30 });
  const connecting = client.connect('wss://host/api/ws?ticket=t');
  const socket = FakeWebSocket.last;
  socket.readyState = 1;
  socket.emit('open', {});
  socket.message({ method: 'event', params: { type: 'gateway.ready', payload: { heartbeat: true, session_authority: true } } });
  await connecting;
  return { client, socket };
}

function memoryStore() {
  const files = new Map();
  return { files, putFile: async (id, value) => files.set(id, value), getFile: async (id) => files.get(id) || null, deleteFile: async (id) => files.delete(id) };
}

test('an upload gets time for its size', () => {
  assert.equal(uploadTimeoutMs(0), 30_000);
  assert.equal(uploadTimeoutMs(33_000_000), 195_000);
  assert.equal(uploadTimeoutMs(1e12), 30 * 60_000);
});

test('the socket is not pinged, or dropped as silent, while an upload is on the wire', async () => {
  const { client, socket } = await connected();
  let closed = false;
  socket.addEventListener('close', () => { closed = true; });
  const upload = client.upload(WS_METHODS.imageAttachBytes, { session_id: 's' }, { chars: 200_000 });
  await sleep(90);
  assert.equal(closed, false);
  assert.equal(socket.sent.filter((frame) => frame.method === WS_METHODS.gatewayPing).length, 0);
  const frame = socket.sent.find((entry) => entry.method === WS_METHODS.imageAttachBytes);
  socket.message({ jsonrpc: '2.0', id: frame.id, result: { attached: true } });
  assert.deepEqual(await upload, { attached: true });
  client.close();
});

test('images are named in the prompt only where the gateway knows the field', () => {
  const attachments = [{ path: '/a.png', mime: 'image/png' }];
  assert.deepEqual(promptSubmitParamsFor({ readyPayload: { session_authority: true } }, { text: 'x', attachments }, 's1'), { text: 'x', attachments, submission_id: 's1' });
  assert.deepEqual(promptSubmitParamsFor({ readyPayload: { session_authority: true } }, { text: 'x', attachments: [] }, 's1'), { text: 'x', submission_id: 's1' });
  assert.deepEqual(promptSubmitParamsFor({ readyPayload: {} }, { text: 'x', attachments }, 's1'), { text: 'x' });
});

test('Hermes is told once per connection that this client names its images', async () => {
  const calls = [];
  const client = { readyPayload: { session_authority: true }, request: async (method) => { calls.push(method); return {}; } };
  await useExplicitAttachments(client);
  await useExplicitAttachments(client);
  await useExplicitAttachments({ readyPayload: {}, request: async () => assert.fail('an older socket has no such call') });
  assert.deepEqual(calls, ['runtime.describe']);
  const old = { readyPayload: { session_authority: true }, request: async () => { throw Object.assign(new Error('unknown method'), { rpcCode: -32601 }); } };
  await useExplicitAttachments(old);
  const lost = { readyPayload: { session_authority: true }, request: async () => { throw new Error('WebSocket closed'); } };
  await assert.rejects(useExplicitAttachments(lost), /closed/);
});

test('a refusal is an answer from Hermes, a lost connection is not', () => {
  const refused = Object.assign(new Error('bad'), { rpcCode: 4001, data: { reason: 'invalid_params', detail: 'too many' } });
  assert.equal(isGatewayRefusal(refused), true);
  assert.equal(gatewayRefusalText(refused), 'invalid_params: too many');
  assert.equal(isGatewayRefusal(new Error('WebSocket closed')), false);
});

test('files take what Hermes takes, and one refused file does not stop the others', async () => {
  assert.equal(FILE_ATTACHMENT_MAX_BYTES, 256 * 1024 * 1024);
  const store = memoryStore();
  const items = [await createUserFileAttachment(new File(['one'], 'one.txt'), { store }), await createUserFileAttachment(new File(['two'], 'two.txt'), { store })];
  const refused = [];
  await stageUserFiles({
    request: async (method, params) => {
      if (params.name === 'one.txt') throw Object.assign(new Error('no'), { rpcCode: 4001, data: { reason: 'invalid_params' } });
      return { attached: true, path: `/files/${params.name}`, ref_text: `@file:/files/${params.name}` };
    },
  }, 's', items, { store, onRefused: (item, reason) => refused.push([item.name, reason]) });
  assert.deepEqual(refused, [['one.txt', 'invalid_params']]);
  assert.equal(items[1].localPath, '/files/two.txt');
});

test('the preview of a large text file reads its start only', async () => {
  const file = new File(['x'.repeat(200_000)], 'big.txt', { type: 'text/plain' });
  file.text = () => assert.fail('the whole file must not be decoded');
  const item = await createUserFileAttachment(file, { store: memoryStore() });
  assert.equal(item.text.length, 12_000);
  assert.equal(item.textTruncated, true);
});

test('a draft picture is kept as bytes outside the draft and comes back unchanged', async () => {
  const store = memoryStore();
  const blob = dataUrlBlob(PNG);
  assert.equal(blob.type, 'image/png');
  await saveDraftImage('b1', blob, { store, name: 'shot.png' });
  assert.equal(store.files.get('b1').draftImage, true);
  assert.deepEqual(Buffer.from(await (await readDraftImage('b1', { store })).arrayBuffer()), Buffer.from(PNG.split(',')[1], 'base64'));
  await forgetDraftImage('b1', { store });
  assert.equal(await readDraftImage('b1', { store }), null);
  assert.equal(dataUrlBlob('data:text/plain,hi'), null);
});

test('typing with thirty large pictures attached stores no picture', () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
  const attachments = Array.from({ length: 30 }, (_, index) => ({ id: `i${index}`, kind: 'image', label: `photo-${index}.png`, blobId: `b${index}`, thumbUrl: PNG, dataUrl: `data:image/png;base64,${'A'.repeat(2_000_000)}` }));
  const started = performance.now();
  for (let key = 0; key < 100; key += 1) assert.equal(persistComposerDraft(storage, { instanceId: 'p', text: 'x'.repeat(key), attachments }).slimmed, false);
  assert.ok(performance.now() - started < 1_000);
  const [stored] = data.values();
  assert.ok(stored.length < 20_000 && stored.length < COMPOSER_DRAFT_MAX_BYTES, String(stored.length));
  assert.equal(stored.includes('data:image'), false);
  assert.deepEqual(loadComposerDraft(storage, { instanceId: 'p' }).attachments.map((item) => item.blobId), attachments.map((item) => item.blobId));
});

test('a tab screenshot is still one after the panel reloads', () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
  persistComposerDraft(storage, { instanceId: 'p', attachments: [{ id: 's', kind: 'image', label: 's.png', dataUrl: PNG, browserTabScreenshot: true, tabId: 7, tabUrl: 'https://example.com/' }] });
  const [item] = loadComposerDraft(storage, { instanceId: 'p' }).attachments;
  assert.deepEqual([item.browserTabScreenshot, item.tabId, item.tabUrl], [true, 7, 'https://example.com/']);
});

test('the small picture shown in the panel is not the original', async () => {
  const drawn = [];
  class Canvas {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() { return { drawImage: (...args) => drawn.push(args.slice(1)) }; }
    async convertToBlob({ type }) { return new Blob([`${this.width}x${this.height}`], { type }); }
  }
  const url = await attachmentThumbnail(new Blob(['x']), { Canvas, createBitmap: async () => ({ width: 128, height: 256, close() {} }), toDataUrl: async (blob) => `${blob.type} ${await blob.text()}` });
  assert.equal(url, 'image/webp 64x128');
  assert.equal(await attachmentThumbnail(new Blob(['x']), { Canvas, createBitmap: async () => { throw new Error('no'); }, toDataUrl: async () => '' }), '');
});

test('a sent message and its history show every picture', () => {
  const attachments = Array.from({ length: 12 }, (_, index) => ({ kind: 'image', name: `p${index}`, dataUrl: `data:image/png;base64,iVBORw0KGgo${index}` }));
  assert.equal(normalizeUserImageAttachments(attachments).length, 12);
  assert.equal(extractHistoryMediaAttachments({ content: Array.from({ length: 12 }, (_, index) => `[Image attached at: /cache/p${index}.png]`).join('\n') }).length, 12);
});
