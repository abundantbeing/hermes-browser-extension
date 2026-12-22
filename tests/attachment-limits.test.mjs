import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTACHMENT_ROUTES,
  HERMES_ATTACHMENT_LIMITS,
  attachmentKindForFile,
  imageBytes,
  imageTypeFromBytes,
  imageUploadName,
  inlineImages,
  planAttachments,
} from '../extension/lib/attachment-limits.mjs';

const MIB = 1024 * 1024;
const { SOCKET, LEGACY_SOCKET, API, HOSTED_GROUP, MEMBER_GROUP } = ATTACHMENT_ROUTES;
const HEADS = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/gif': [...Buffer.from('GIF89a')],
  'image/webp': [...Buffer.from('RIFF0000WEBP')],
  'image/bmp': [...Buffer.from('BM')],
  'image/tiff': [...Buffer.from('II*\0')],
};

function image(bytes = 64, type = 'image/png', extra = {}) {
  const data = Buffer.alloc(bytes);
  Buffer.from(HEADS[type]).copy(data);
  return { id: `i-${Math.random()}`, kind: 'image', label: 'shot.png', dataUrl: `data:${type};base64,${data.toString('base64')}`, ...extra };
}
const file = (size = 10, extra = {}) => ({ id: `f-${Math.random()}`, kind: 'file', label: 'notes.txt', size, ...extra });
const many = (count, make) => Array.from({ length: count }, () => make());
const outcome = (items, options) => {
  const plan = planAttachments(items, options);
  return { going: plan.going, reasons: plan.rows.filter((row) => !row.goes).map((row) => row.reason) };
};

test('an agent chat takes ten images and any number of files, and the eleventh image waits', () => {
  assert.deepEqual(outcome(many(1, image), { route: SOCKET }), { going: 1, reasons: [] });
  assert.deepEqual(outcome(many(10, image), { route: SOCKET }), { going: 10, reasons: [] });
  assert.deepEqual(outcome([...many(12, image), ...many(4, file)], { route: SOCKET }), { going: 14, reasons: ['count', 'count'] });
  assert.deepEqual(outcome(many(30, image), { route: SOCKET }), { going: 10, reasons: many(20, () => 'count') });
  assert.deepEqual(outcome(many(40, file), { route: SOCKET }), { going: 40, reasons: [] });
});

test('the held images are the last ones, in the order they were attached', () => {
  const plan = planAttachments(many(12, image), { route: SOCKET });
  assert.deepEqual(plan.rows.map((row) => row.goes), [...many(10, () => true), false, false]);
  assert.deepEqual(plan.rows[10].values, { max: 10, kind: 'image' });
});

test('an older dashboard socket has no image count', () => {
  assert.deepEqual(outcome(many(30, image), { route: LEGACY_SOCKET }), { going: 30, reasons: [] });
  assert.deepEqual(outcome([image(64, 'image/bmp')], { route: LEGACY_SOCKET }), { going: 1, reasons: [] });
});

test('an agent chat bounds one image at 25 MiB, all images at 128 MiB and one file at 256 MiB', () => {
  const sized = (bytes) => ({ id: `s-${bytes}`, kind: 'image', label: 'big.png', localPath: '/p.png', size: bytes });
  assert.deepEqual(outcome([sized(25 * MIB), sized(25 * MIB + 1)], { route: SOCKET }), { going: 1, reasons: ['size'] });
  assert.deepEqual(outcome(many(6, () => sized(25 * MIB)), { route: SOCKET }), { going: 5, reasons: ['total'] });
  assert.deepEqual(outcome(many(6, () => sized(25 * MIB)), { route: LEGACY_SOCKET }), { going: 6, reasons: [] });
  assert.deepEqual(outcome([file(256 * MIB), file(256 * MIB + 1)], { route: SOCKET }), { going: 1, reasons: ['size'] });
});

test('the API route takes ten images inside a ten megabyte request, and no files', () => {
  assert.deepEqual(outcome([...many(12, image), ...many(4, file)], { route: API }), { going: 10, reasons: ['count', 'count', ...many(4, () => 'route')] });
  assert.deepEqual(outcome(many(8, () => image(1_441_188)), { route: API }), { going: 5, reasons: ['total', 'total', 'total'] });
  const plan = planAttachments([image(5_000_000), image(5_000_000, 'image/png', { localPath: '/p.png' })], { route: API });
  assert.deepEqual(plan.rows.map((row) => row.reason), ['', 'total']);
});

test('an image saved on the Hermes machine still has to fit the request, since the model only sees what is in it', () => {
  const saved = many(3, () => image(5_000_000, 'image/png', { localPath: '/p.png' }));
  assert.deepEqual(outcome(saved, { route: API }), { going: 1, reasons: ['total', 'total'] });
});

test('the images sent inline are the ones the plan counted', () => {
  const items = [...many(12, () => image(64)), file()];
  assert.deepEqual(inlineImages(items).map((item) => item.id), items.slice(0, 10).map((item) => item.id));
  const heavy = many(3, () => image(5_000_000, 'image/png', { localPath: '/p.png' }));
  assert.equal(inlineImages(heavy).length, 1);
});

test('a group chat Hermes hosts takes eight items of 15 MB each, 25 MB together', () => {
  assert.deepEqual(outcome([...many(12, image), ...many(4, file)], { route: HOSTED_GROUP }), { going: 8, reasons: many(8, () => 'count') });
  assert.deepEqual(outcome([file(15_000_000), file(15_000_001)], { route: HOSTED_GROUP }), { going: 1, reasons: ['size'] });
  assert.deepEqual(outcome([file(15_000_000), file(10_000_000), file(1)], { route: HOSTED_GROUP }), { going: 2, reasons: ['total'] });
  assert.deepEqual(outcome([{ id: 'n', kind: 'text', label: 'note' }], { route: HOSTED_GROUP }), { going: 0, reasons: ['route'] });
});

test('a group chat the panel drives itself takes images, not files', () => {
  assert.deepEqual(outcome([...many(12, image), ...many(4, file)], { route: MEMBER_GROUP }), { going: 12, reasons: many(4, () => 'route') });
});

test('the type comes from the bytes, not from the name', () => {
  for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp']) assert.equal(imageTypeFromBytes(image(64, type).dataUrl), type);
  assert.equal(imageTypeFromBytes('data:image/png;base64,aGVsbG8='), '');
  assert.deepEqual(outcome([image(64, 'image/tiff'), image(64, 'image/bmp')], { route: SOCKET }), { going: 0, reasons: ['type', 'type'] });
});

test('an upload name ends in what the bytes are, since Hermes reads the ending first', () => {
  const jpeg = image(64, 'image/jpeg').dataUrl;
  const png = image().dataUrl;
  assert.equal(imageUploadName('photo.jfif', jpeg), 'photo.jpg');
  assert.equal(imageUploadName('photo.JPEG', jpeg), 'photo.JPEG');
  assert.equal(imageUploadName('Screenshot 2026-12-22 at 05.28.59', png), 'Screenshot 2026-12-22 at 05.28.59.png');
  assert.equal(imageUploadName('scan.png', jpeg), 'scan.jpg');
  assert.equal(imageUploadName('C:\\Users\\me\\shot.png', png), 'shot.png');
  assert.equal(imageUploadName('', png), 'image.png');
});

test('an item with no picture left, and one Hermes refused, stay with their reason', () => {
  assert.deepEqual(outcome([{ id: 'x', kind: 'image', label: 'gone.png' }], { route: SOCKET }), { going: 0, reasons: ['missing'] });
  const plan = planAttachments([image(64, 'image/png', { refusal: 'invalid_params' })], { route: SOCKET });
  assert.deepEqual([plan.rows[0].reason, plan.rows[0].values], ['refused', { reason: 'invalid_params' }]);
});

test('a held item leaves its place to the next one', () => {
  assert.deepEqual(outcome([image(64, 'image/tiff'), ...many(10, image)], { route: SOCKET }), { going: 10, reasons: ['type'] });
});

test('a list too long for one message is held instead of being cut', () => {
  const long = () => file(10, { label: 'n'.repeat(320), detail: 'd'.repeat(700), localPath: `/${'p'.repeat(699)}` });
  const plan = planAttachments(many(60, long), { route: SOCKET });
  assert.ok(plan.going >= 20 && plan.held > 0);
  assert.ok(plan.rows.filter((row) => !row.goes).every((row) => row.reason === 'list'));
});

test('images Hermes cannot take as pictures are attached as files', () => {
  assert.equal(attachmentKindForFile({ type: 'image/png', size: 10 }), 'image');
  assert.equal(attachmentKindForFile({ type: 'image/heic', size: 10 }), 'file');
  assert.equal(attachmentKindForFile({ type: 'image/svg+xml', size: 10 }), 'file');
  assert.equal(attachmentKindForFile({ type: 'image/png', size: 25 * MIB + 1 }), 'file');
  assert.equal(attachmentKindForFile({ type: 'text/plain', size: 10 }), 'file');
});

test('image bytes are counted from the data, padding included', () => {
  for (const bytes of [64, 65, 66, 67]) assert.equal(imageBytes(image(bytes)), bytes);
  assert.equal(imageBytes({ kind: 'image', size: 42 }), 42);
});

test('every limit is a number Hermes sets, in one frozen place', () => {
  assert.ok(Object.isFrozen(HERMES_ATTACHMENT_LIMITS));
  for (const limits of Object.values(HERMES_ATTACHMENT_LIMITS)) assert.ok(Object.isFrozen(limits));
  assert.equal(HERMES_ATTACHMENT_LIMITS[SOCKET].maxImages, 10);
  assert.equal(HERMES_ATTACHMENT_LIMITS[SOCKET].maxItems, Infinity);
  assert.equal(HERMES_ATTACHMENT_LIMITS[API].requestBytes, 10_000_000);
  assert.equal(HERMES_ATTACHMENT_LIMITS[HOSTED_GROUP].maxItems, 8);
});
