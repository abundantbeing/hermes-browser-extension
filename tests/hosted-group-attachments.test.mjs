import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedGroupRuntime, createHostedRoomBindings, displayMessagesFromHostedLog } from '../extension/lib/hosted-group-room.mjs';
import { hostedUploadParams, uploadHostedAttachments } from '../extension/lib/hosted-group-attachments.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const MEMBERS = [{ name: 'default', title: 'Roxas' }, { name: 'riku', title: 'Riku' }];
const b64 = (value) => Buffer.from(value).toString('base64');
const fileUrl = (value, type = 'text/plain') => `data:${type};base64,${b64(value)}`;
const refusal = (reason) => Object.assign(new Error(reason), { rpcCode: 4125, data: { reason } });

function memoryStorage() {
  const data = {};
  return {
    data,
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(values) { Object.assign(data, structuredClone(values)); },
  };
}

function gateway({ refuse = () => null, sendErrors = [] } = {}) {
  const calls = [];
  const log = [];
  let room = null;
  return {
    calls,
    log,
    async request(method, params = {}) {
      calls.push({ method, params: structuredClone(params) });
      if (method === 'groups.create') { room = params.room_id; return {}; }
      if (method === 'groups.state') return { room: { latest_seq: log.length }, driver_status: {} };
      if (method === 'groups.attachment.upload') {
        const error = refuse(params);
        if (error) throw error;
        return {
          attachment_id: `att_${params.upload_id}`, kind: params.kind, name: params.name, mime: params.mime,
          size: Buffer.from(params.data_base64, 'base64').length, sha256: 'x', state: 'uploaded', created_at: 1, idempotent: false,
        };
      }
      if (method === 'groups.send') {
        if (!log.some((event) => event.client_id === params.event_id)) {
          log.push({ seq: log.length + 1, client_id: params.event_id, event_id: `user:${params.event_id}`, kind: 'message.user', payload: params.payload });
          log.push({ seq: log.length + 1, kind: 'room.activity', payload: { discussion_event_id: `user:${params.event_id}` } });
        }
        if (sendErrors.length) throw sendErrors.shift();
        return { event: log.find((event) => event.client_id === params.event_id) };
      }
      if (method === 'groups.log') {
        const events = log.filter((event) => event.seq > params.since_seq);
        return { events, cursor: log.length, has_more: false };
      }
      throw new Error(`unexpected ${method} ${room}`);
    },
  };
}

function runtimeFor(client) {
  let next = 0;
  const seen = [];
  const storage = memoryStorage();
  const runtime = createHostedGroupRuntime({
    client, profile: 'default', bindings: createHostedRoomBindings({ storage, gatewayKey: 'http://127.0.0.1:1' }),
    readDataUrl: async (item) => item.body,
    onMessage: (message) => seen.push(message),
    sleep: async () => undefined,
    randomId: () => `id-${next += 1}`,
  });
  return { runtime, seen, storage };
}

const items = () => [
  { id: 'i1', kind: 'image', label: 'shot', dataUrl: PNG },
  { id: 'f1', kind: 'file', name: 'notes.md', mimeType: 'text/markdown', body: fileUrl('# hi') },
];

test('images and files are stored in the room first and named in the message', async () => {
  const client = gateway();
  const { runtime, seen } = runtimeFor(client);
  const result = await runtime.send({ roomId: 'r', members: MEMBERS, text: 'look', attachments: items() });
  assert.equal(result.ok, true);
  assert.deepEqual(result.refused, []);
  const uploads = client.calls.filter((call) => call.method === 'groups.attachment.upload').map((call) => call.params);
  assert.deepEqual(uploads.map(({ kind, name, mime, profile }) => [kind, name, mime, profile]), [['image', 'shot.png', 'image/png', 'default'], ['file', 'notes.md', 'text/markdown', 'default']]);
  const send = client.calls.find((call) => call.method === 'groups.send').params;
  assert.deepEqual(send.payload.attachments.map((entry) => Object.keys(entry)), [['attachment_id', 'kind', 'name', 'size', 'mime'], ['attachment_id', 'kind', 'name', 'size', 'mime']]);
  assert.deepEqual(seen[0].attachments.map((item) => item.id), ['i1', 'f1']);
  assert.equal(seen[0].content, 'look');
});

test('a message of attachments alone is sent, and shows their names', async () => {
  const client = gateway();
  const { runtime, seen } = runtimeFor(client);
  await runtime.send({ roomId: 'r', members: MEMBERS, attachments: items() });
  assert.equal(client.calls.find((call) => call.method === 'groups.send').params.payload.text, '');
  assert.equal(seen[0].content, 'shot, notes.md');
  assert.equal(displayMessagesFromHostedLog(client.log, MEMBERS)[0].content, 'shot.png, notes.md');
});

test('a message without attachments sends none', async () => {
  const client = gateway();
  await runtimeFor(client).runtime.send({ roomId: 'r', members: MEMBERS, text: 'hi' });
  assert.deepEqual(client.calls.find((call) => call.method === 'groups.send').params.payload, { text: 'hi', thread_id: 'main' });
});

test('a refused item is handed back with the reason and the rest goes', async () => {
  const client = gateway({ refuse: (params) => (params.kind === 'image' ? refusal('invalid_params') : null) });
  const { runtime, seen } = runtimeFor(client);
  const result = await runtime.send({ roomId: 'r', members: MEMBERS, attachments: items() });
  assert.deepEqual(result.refused.map(({ item, reason }) => [item.id, reason]), [['i1', 'invalid_params']]);
  assert.equal(client.calls.find((call) => call.method === 'groups.send').params.payload.attachments.length, 1);
  assert.equal(seen[0].content, 'notes.md');
});

test('nothing is posted when every item of a message without text is refused', async () => {
  const client = gateway({ refuse: () => refusal('invalid_params') });
  await assert.rejects(runtimeFor(client).runtime.send({ roomId: 'r', members: MEMBERS, attachments: items() }), (error) => error.notSent === true && error.refused.length === 2);
  assert.equal(client.calls.some((call) => call.method === 'groups.send'), false);
});

test('a connection that drops during an upload posts nothing', async () => {
  const client = gateway({ refuse: () => new Error('WebSocket closed') });
  await assert.rejects(runtimeFor(client).runtime.send({ roomId: 'r', members: MEMBERS, text: 'hi', attachments: items() }), (error) => error.notSent === true && !error.refused);
  assert.equal(client.log.length, 0);
});

test('a resend after a lost answer keeps the message and its stored files', async () => {
  const client = gateway({ sendErrors: [new Error('WebSocket closed')] });
  const { runtime, storage } = runtimeFor(client);
  const attached = items();
  await assert.rejects(runtime.send({ roomId: 'r', members: MEMBERS, text: 'hi', attachments: attached }), (error) => error.deliveryUnknown === true);
  await runtime.send({ roomId: 'r', members: MEMBERS, text: 'hi', attachments: attached });
  const sends = client.calls.filter((call) => call.method === 'groups.send').map((call) => call.params);
  assert.deepEqual(sends[1], sends[0]);
  assert.equal(client.calls.filter((call) => call.method === 'groups.attachment.upload').length, 2);
  assert.equal(client.log.filter((event) => event.kind === 'message.user').length, 1);
  assert.equal(JSON.stringify(storage.data).includes('pendingSend'), false);
});

test('the same text with other attachments is a new message', async () => {
  const client = gateway({ sendErrors: [new Error('WebSocket closed')] });
  const { runtime } = runtimeFor(client);
  await assert.rejects(runtime.send({ roomId: 'r', members: MEMBERS, text: 'hi', attachments: items() }));
  await runtime.send({ roomId: 'r', members: MEMBERS, text: 'hi', attachments: [items()[0]] });
  assert.equal(client.log.filter((event) => event.kind === 'message.user').length, 2);
});

test('the declared type is only what Hermes will accept for the bytes', () => {
  const type = (item, url) => { const { kind, mime } = hostedUploadParams({ kind: 'file', name: 'a', ...item }, url); return [kind, mime]; };
  assert.deepEqual(type({ mimeType: 'application/pdf' }, fileUrl('%PDF-1.7')), ['pdf', 'application/pdf']);
  assert.deepEqual(type({ mimeType: 'text/plain' }, fileUrl('%PDF-1.7')), ['pdf', 'application/pdf']);
  assert.deepEqual(type({ mimeType: 'application/pdf' }, fileUrl('not one')), ['file', 'application/octet-stream']);
  assert.deepEqual(type({ mimeType: 'image/heic' }, fileUrl('heic')), ['file', 'application/octet-stream']);
  assert.deepEqual(type({ mimeType: 'text/csv; charset=utf-8' }, fileUrl('a,b')), ['file', 'text/csv']);
  assert.deepEqual(type({ mimeType: 'text/csv' }, fileUrl(Buffer.from([0xff, 0xfe, 0x00]))), ['file', 'application/octet-stream']);
  assert.deepEqual(type({ mimeType: 'video mp4' }, fileUrl('x')), ['file', 'application/octet-stream']);
  assert.equal(hostedUploadParams({ kind: 'file', name: 'a' }, 'data:,'), null);
  assert.equal(hostedUploadParams({ kind: 'image' }, fileUrl('no picture', 'image/png')), null);
  assert.equal(hostedUploadParams({ kind: 'file', name: 'C:\\x\\..\\a\nb.txt' }, fileUrl('x')).name, 'ab.txt');
  assert.equal(hostedUploadParams({ kind: 'file', name: '..' }, fileUrl('x')).name, 'attachment');
});

test('an item keeps its upload id until Hermes refuses it', async () => {
  const [image] = items();
  const ids = [];
  const run = (upload) => uploadHostedAttachments({ upload, roomId: 'r', items: [image], readDataUrl: async () => '', randomId: () => `id-${ids.length + 1}` });
  await run(async (params) => { ids.push(params.upload_id); return {}; });
  await run(async (params) => { ids.push(params.upload_id); throw refusal('no'); });
  await run(async (params) => { ids.push(params.upload_id); return {}; });
  assert.deepEqual(ids, ['id-1', 'id-1', 'id-3']);
});
