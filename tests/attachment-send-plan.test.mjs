import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { installAttachmentHarness } from './helpers/attachment-harness.mjs';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const image = (index, extra = {}) => ({ id: `i${index}`, kind: 'image', label: `photo-${index}.png`, dataUrl: PNG, ...extra });
const file = (index, extra = {}) => ({ id: `f${index}`, kind: 'file', label: `notes-${index}.txt`, size: 10, ...extra });
const list = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const authority = { client: { readyPayload: { session_authority: true } } };
const plain = (value) => JSON.parse(JSON.stringify(value));

function panel(overrides = {}) {
  return installAttachmentHarness({ activeDashboardWsConnection: authority, ...overrides }, source);
}

test('attachmentSendPlan names every item, says which go and gives one sentence for each that waits', () => {
  const context = panel({ attachments: [...list(12, image), ...list(4, file)] });
  const plan = plain(context.attachmentSendPlan());
  assert.equal(plan.rows.length, 16);
  assert.deepEqual(plan.rows[0], { id: 'i0', goes: true, reason: '', text: '' });
  assert.deepEqual(plan.rows[10], { id: 'i10', goes: false, reason: 'count', text: 'Hermes takes up to 10 images in one message.' });
  assert.equal(plan.rows[12].goes, true);
  assert.deepEqual([plan.going, plan.held], [14, 2]);
  assert.equal(plan.summary, 'Sending 14 of 16. Staying in the chat box: 2.');
  assert.deepEqual(plain(context.attachmentSendPlan([])), { rows: [], going: 0, held: 0, summary: '' });
});

test('the route decides the limit', () => {
  const items = [...list(12, image), ...list(4, file)];
  const going = (overrides) => panel({ attachments: items, ...overrides }).attachmentSendPlan().going;
  assert.equal(going({}), 14);
  assert.equal(going({ activeDashboardWsConnection: { client: { readyPayload: {} } } }), 16);
  assert.equal(going({ usesDashboardWsChatTransport: () => false }), 10);
  assert.equal(going({ activeGroupProjection: {}, activeGroupRuntime: { hosted: true } }), 8);
  assert.equal(going({ activeGroupProjection: {}, activeGroupRuntime: {} }), 12);
});

test('pictures of waiting page comments count first, and comments whose picture does not fit wait', () => {
  const pins = list(13, (index) => ({ id: `p${index}`, number: index + 1, imageDataUrl: index < 12 ? PNG : '' }));
  const context = panel({ pendingPageAnnotations: () => pins, attachments: [image(0)] });
  assert.deepEqual(plain(context.attachmentSendPlan()).rows.map((row) => [row.id, row.goes, row.reason]), [['i0', false, 'count']]);
  assert.deepEqual(plain(context.commentPinsThatFit(pins)).map((pin) => pin.id), [...list(10, (index) => `p${index}`), 'p12']);
});

test('the split keeps page comments ahead of what was attached', () => {
  const context = panel();
  const items = [...list(9, image), { ...image('c1'), source: 'page-annotations' }, { ...image('c2'), source: 'page-annotations' }];
  const split = plain(context.splitTurnAttachments(items));
  assert.deepEqual(split.held.map((item) => item.id), ['i8']);
  assert.equal(split.firstReason, 'Hermes takes up to 10 images in one message.');
});

test('held items stay when a draft comes back, once each', () => {
  const context = panel({ attachments: [image(1), image(2)], heldAttachmentIds: new Set(['i1', 'i2']) });
  assert.equal(context.composerIsFree(), true);
  assert.deepEqual(plain(context.withHeldAttachments([image(0), image(1)])).map((item) => item.id), ['i0', 'i1', 'i2']);
  context.attachments = [...context.attachments, image(3)];
  assert.equal(context.composerIsFree(), false);
  context.keepInComposer([image(4)]);
  assert.deepEqual(plain(context.attachments).map((item) => item.id), ['i1', 'i2', 'i3', 'i4']);
  assert.equal(context.heldAttachmentIds.has('i4'), true);
});

test('Hermes\'s own refusal is shown in its words', () => {
  const context = panel();
  const plan = plain(context.attachmentSendPlan([image(0, { refusal: 'invalid_params: bad picture' })]));
  assert.equal(plan.rows[0].text, 'Hermes refused this: invalid_params: bad picture');
  assert.equal(plain(context.takeRefusedAttachments([image(0, { refusal: 'x' }), image(1)])).refused.length, 1);
});

test('sizes read the way Hermes counts them', () => {
  const context = panel();
  assert.deepEqual([10_000_000, 15_000_000, 25 * 1024 * 1024, 128 * 1024 * 1024, 256 * 1024 * 1024].map(context.limitSizeLabel), ['10 MB', '15 MB', '25 MB', '128 MB', '256 MB']);
});

test('the send path holds, sends and returns through the same plan', () => {
  const ask = source.slice(source.indexOf('async function askHermes('));
  assert.match(ask, /await draftImagesReady;\n\s*const split = splitTurnAttachments\(turnAttachments\);/);
  assert.match(ask, /attachments = \[\.\.\.split\.held\];/);
  assert.match(ask, /keepInComposer\(returnAfterSend\);/);
  assert.doesNotMatch(source, /slice\(0, 6\)\.map\(/);
  assert.doesNotMatch(source, /MAX_TURN_SCREENSHOTS|PASTE_ARTIFACT_MAX_ATTACHMENTS/);
});

test('every locale has every limit sentence with its values', async () => {
  const locales = readdirSync(new URL('../extension/lib/locales/', import.meta.url)).filter((name) => name.endsWith('.mjs'));
  assert.equal(locales.length, 21);
  const values = {
    count_images: ['max'], count_items: ['max'], list: [], refused: ['reason'], route_file: [], route_group: [], route_note: [],
    size_file: ['size', 'max'], size_image: ['size', 'max'], summary: ['going', 'total', 'held'], total: ['max'], type: [],
  };
  for (const name of locales) {
    const { default: messages } = await import(`../extension/lib/locales/${name}`);
    for (const [key, names] of Object.entries(values)) {
      const text = messages[`attachments.limit.${key}`];
      assert.ok(text, `${name}: ${key}`);
      assert.deepEqual([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(), [...names].sort(), `${name}: ${key}`);
    }
    assert.match(messages['attachments.attachment_too_large'], /\{max\}/, name);
  }
});

test('a queued message with nothing Hermes can take is refused before the run starts', () => {
  const context = panel({ usesDashboardWsChatTransport: () => false });
  const split = plain(vm.runInContext('splitTurnAttachments([{ id: "f", kind: "file", size: 1 }])', context));
  assert.equal(split.going.length, 0);
  assert.equal(split.firstReason, 'This connection takes images, not files. Use a dashboard connection to send files.');
});
