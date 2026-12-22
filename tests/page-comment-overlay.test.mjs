import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

import {
  PAGE_ANNOTATION_MESSAGES,
  PAGE_COMMENT_MODES,
  createPageAnnotationController,
  highlightBoxForRect,
  hudPlacement,
  isSensitivePageElement,
  pageCommentTargetSnapshot,
  pageSectionPath,
  pinAnchorPoint,
  pinCornerPoint,
  overlayLook,
  placePageCommentCard,
  relativePinAnchor,
} from '../extension/lib/page-annotation-content.mjs';

const PAGE = `<!doctype html><html><head><title>Atlas demo</title></head><body>
<header id="top"><nav><a href="/docs" id="docs">Docs</a></nav></header>
<main>
  <section id="pricing"><h2>Plans</h2>
    <div class="cards"><button class="buy">Starter</button><button class="buy" data-testid="buy-pro">Pro</button><button class="buy">Team</button></div>
    <p class="fine">Billed yearly</p>
  </section>
  <form id="login"><label>Pass<input type="password" id="pw" value="hunter2"></label><input id="email" name="email" value="atlas@example.test"></form>
</main></body></html>`;

function setup({ trusted = true, width = 1200, height = 800 } = {}) {
  const { document, window, Event } = parseHTML(PAGE);
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
  window.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  const rects = new Map();
  const place = (element, rect) => {
    rects.set(element, rect);
    element.getBoundingClientRect = () => {
      const value = rects.get(element);
      return { ...value, x: value.left, y: value.top, right: value.left + value.width, bottom: value.top + value.height };
    };
  };
  const sent = [];
  const controller = createPageAnnotationController({
    document,
    sendMessage: (message) => sent.push(message),
    isTrustedEvent: trusted ? () => true : undefined,
  });
  const fire = (type, target, props = {}) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { button: 0, clientX: 0, clientY: 0 }, props);
    target.dispatchEvent(event);
    return event;
  };
  const click = (target, x, y) => {
    fire('pointermove', target, { clientX: x, clientY: y });
    fire('pointerdown', target, { clientX: x, clientY: y });
    fire('pointerup', target, { clientX: x, clientY: y });
    fire('click', target, { clientX: x, clientY: y });
  };
  const pinEvents = () => sent.filter((message) => message.type === PAGE_ANNOTATION_MESSAGES.PIN_EVENT);
  const q = (selector) => controller.root?.querySelector(selector) || null;
  const qa = (selector) => [...(controller.root?.querySelectorAll(selector) || [])];
  const key = (target, keyName, props = {}) => fire('keydown', target, { key: keyName, ...props });
  return { document, window, controller, sent, fire, click, place, pinEvents, q, qa, key };
}

function writeNote(ctx, note, keyProps = {}) {
  const textarea = ctx.q('textarea');
  assert.ok(textarea, 'the comment card is open');
  textarea.value = note;
  ctx.key(textarea, 'Enter', keyProps);
}

test('target snapshots carry a stable selector, section path and scrubbed html', () => {
  const { document } = setup();
  const pro = document.querySelector('[data-testid="buy-pro"]');
  const team = document.querySelectorAll('.buy')[2];
  assert.equal(pageCommentTargetSnapshot(pro).selector, 'button[data-testid="buy-pro"]');
  assert.equal(pageCommentTargetSnapshot(team).selector, 'section#pricing > div > button:nth-of-type(3)');
  assert.equal(pageSectionPath(team), 'main > section#pricing("Plans")');
  const docs = pageCommentTargetSnapshot(document.getElementById('docs'));
  assert.equal(docs.href, '/docs');
  assert.equal(docs.ancestors, 'header#top > nav');
  const form = pageCommentTargetSnapshot(document.getElementById('login'));
  assert.doesNotMatch(form.html, /hunter2|atlas@example\.test/);
  assert.equal(form.html, '');
  const email = pageCommentTargetSnapshot(document.getElementById('email'));
  assert.doesNotMatch(email.html, /atlas@example\.test/);
  assert.equal(isSensitivePageElement(document.getElementById('pw')), true);
  assert.equal(isSensitivePageElement(document.getElementById('login')), true);
  assert.equal(isSensitivePageElement(pro), false);
});

test('highlight, hud and card geometry stay inside the viewport', () => {
  assert.deepEqual(highlightBoxForRect({ left: 10.4, top: 20.6, width: 99.5, height: 30.2 }), { left: 10, top: 21, width: 100, height: 30 });
  assert.equal(highlightBoxForRect({ left: 0, top: 0, width: 0, height: 0 }), null);
  assert.deepEqual(hudPlacement({ left: 50, top: 200, height: 40 }, { width: 1200, height: 800 }), { left: 50, top: 154 });
  assert.deepEqual(hudPlacement({ left: 50, top: 20, height: 40 }, { width: 1200, height: 800 }), { left: 50, top: 66 });
  assert.deepEqual(placePageCommentCard({ x: 1100, y: 790 }, { width: 1200, height: 800 }), { left: 764, top: 582 });
  assert.deepEqual(placePageCommentCard({ x: 100, y: 100 }, { width: 1200, height: 800 }), { left: 118, top: 86 });
  const anchor = relativePinAnchor({ left: 100, top: 200, width: 200, height: 50 }, 150, 225);
  assert.deepEqual(anchor, { rx: 0.25, ry: 0.5 });
  assert.deepEqual(pinAnchorPoint({ left: 100, top: 100, width: 200, height: 50 }, anchor), { x: 150, y: 125 });
});

test('hovering an element draws the highlight box over its bounds', () => {
  const ctx = setup();
  const pro = ctx.document.querySelector('[data-testid="buy-pro"]');
  ctx.place(pro, { left: 120, top: 300, width: 90, height: 32 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.COMMENT });
  ctx.fire('pointermove', pro, { clientX: 130, clientY: 310 });
  const box = ctx.q('.box');
  assert.equal(box.style.display, 'block');
  assert.equal(box.style.transform, 'translate(120px, 300px)');
  assert.equal(box.style.width, '90px');
  assert.equal(box.style.height, '32px');
  assert.match(ctx.q('.hud').textContent, /Comment 1: button\[data-testid="buy-pro"\] \(90×32\)/);
});

test('a click opens a comment card and Enter attaches a numbered comment', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  const started = ctx.controller.start({ sessionId: 's1', mode: 'comment' });
  assert.equal(started.ok, true);
  assert.equal(ctx.sent[0].type, PAGE_ANNOTATION_MESSAGES.PICKING);
  ctx.click(starter, 120, 310);
  assert.equal(ctx.controller.cardOpen(), true);
  assert.equal(ctx.pinEvents().length, 0, 'nothing is attached before the note is confirmed');
  writeNote(ctx, 'Make the starter plan stand out');
  assert.equal(ctx.controller.cardOpen(), false);
  const [attach] = ctx.pinEvents();
  assert.equal(attach.event, 'attach');
  assert.equal(attach.sessionId, 's1');
  assert.equal(attach.pin.number, 1);
  assert.equal(attach.pin.kind, 'comment');
  assert.equal(attach.pin.note, 'Make the starter plan stand out');
  assert.equal(attach.pin.target.selector, 'section#pricing > div > button:nth-of-type(1)');
  assert.deepEqual(attach.pin.rect, { x: 100, y: 300, width: 80, height: 30 });
  const pin = ctx.qa('.pin')[0];
  assert.equal(pin.textContent, '1');
  assert.equal(pin.getAttribute('aria-label'), 'Comment 1: Make the starter plan stand out');
  assert.equal(pin.style.transform, 'translate(193px, 287px)');
});

test('several comments get their own numbers, list rows and pins', () => {
  const ctx = setup();
  const buttons = [...ctx.document.querySelectorAll('.buy')];
  buttons.forEach((button, index) => ctx.place(button, { left: 100 + index * 100, top: 300, width: 80, height: 30 }));
  ctx.controller.start({ sessionId: 's1' });
  buttons.forEach((button, index) => {
    ctx.click(button, 110 + index * 100, 310);
    writeNote(ctx, `note ${index + 1}`);
  });
  assert.deepEqual(ctx.pinEvents().map((event) => [event.event, event.pin.number, event.pin.note]), [
    ['attach', 1, 'note 1'],
    ['attach', 2, 'note 2'],
    ['attach', 3, 'note 3'],
  ]);
  assert.deepEqual(ctx.qa('.pin').map((pin) => pin.textContent), ['1', '2', '3']);
  const list = ctx.q('[aria-controls="hermes-page-comments-list"]');
  assert.equal(list.hidden, false);
  list.onclick();
  assert.equal(ctx.qa('.drawer .row').length, 3);
  assert.match(ctx.q('.drawer .foot').textContent, /3 on this page, 3 ready to send/);
  assert.equal(ctx.controller.nextNumber(), 4);
});

test('clicking a pin edits its note and the edit is reported as an update', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1' });
  ctx.click(starter, 120, 310);
  writeNote(ctx, 'first draft');
  ctx.qa('.pin')[0].onclick();
  const textarea = ctx.q('textarea');
  assert.equal(textarea.value, 'first draft');
  assert.match(ctx.q('[data-action="save"]').textContent, /Save/);
  textarea.value = 'second draft';
  ctx.q('[data-action="save"]').onclick();
  const update = ctx.pinEvents().at(-1);
  assert.equal(update.event, 'update');
  assert.equal(update.pin.number, 1);
  assert.equal(update.pin.note, 'second draft');
  assert.equal(ctx.qa('.pin').length, 1);
});

test('removing a comment from its card or the list reports a remove', () => {
  const ctx = setup();
  const buttons = [...ctx.document.querySelectorAll('.buy')].slice(0, 2);
  buttons.forEach((button, index) => ctx.place(button, { left: 100 + index * 100, top: 300, width: 80, height: 30 }));
  ctx.controller.start({ sessionId: 's1' });
  buttons.forEach((button, index) => {
    ctx.click(button, 110 + index * 100, 310);
    writeNote(ctx, `note ${index + 1}`);
  });
  const [first, second] = ctx.pinEvents().map((event) => event.pin.id);
  ctx.qa('.pin')[0].onclick();
  ctx.q('[data-action="remove"]').onclick();
  assert.deepEqual(ctx.pinEvents().at(-1), { ...ctx.pinEvents().at(-1), event: 'remove', id: first });
  ctx.q('[aria-controls="hermes-page-comments-list"]').onclick();
  ctx.q('.drawer [data-action="remove"]').onclick();
  assert.equal(ctx.pinEvents().at(-1).event, 'remove');
  assert.equal(ctx.pinEvents().at(-1).id, second);
  assert.equal(ctx.qa('.pin').length, 0);
});

test('clear all removes every pin and tells the panel once', () => {
  const ctx = setup();
  const buttons = [...ctx.document.querySelectorAll('.buy')];
  buttons.forEach((button, index) => ctx.place(button, { left: 100 + index * 100, top: 300, width: 80, height: 30 }));
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  buttons.forEach((button, index) => ctx.click(button, 110 + index * 100, 310));
  ctx.q('[aria-controls="hermes-page-comments-list"]').onclick();
  ctx.q('.drawer [data-action="clear"]').onclick();
  assert.deepEqual(ctx.pinEvents().filter((event) => event.event !== 'attach').map((event) => event.event), ['clear']);
  assert.equal(ctx.qa('.pin').length, 0);
});

test('Escape in the card cancels without attaching and leaves no ghost pin', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1' });
  ctx.click(starter, 120, 310);
  assert.equal(ctx.qa('.pin').length, 1, 'a ghost pin marks the spot while the card is open');
  ctx.q('textarea').value = 'never mind';
  ctx.key(ctx.q('textarea'), 'Escape');
  assert.equal(ctx.controller.cardOpen(), false);
  assert.equal(ctx.qa('.pin').length, 0);
  assert.equal(ctx.pinEvents().length, 0);
});

test('Escape on the page closes comment mode, keeps pins and frees the page when empty', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1' });
  ctx.click(starter, 120, 310);
  writeNote(ctx, 'keep me');
  ctx.key(ctx.document.body, 'Escape');
  assert.equal(ctx.sent.at(-1).type, PAGE_ANNOTATION_MESSAGES.CANCELLED);
  assert.equal(ctx.sent.at(-1).hasPins, true);
  assert.equal(ctx.q('.bar').hidden, true);
  assert.equal(ctx.qa('.pin').length, 1);
  assert.equal(ctx.qa('.pin')[0].classList.contains('passive'), true);
  let pageClicks = 0;
  ctx.document.addEventListener('click', () => { pageClicks += 1; });
  ctx.fire('click', starter);
  assert.equal(pageClicks, 1, 'the page gets its clicks back after Done');
  ctx.qa('.pin')[0].onclick();
  assert.match(ctx.q('.view-note').textContent, /keep me/);

  const empty = setup();
  empty.controller.start({ sessionId: 's2' });
  assert.ok(empty.document.querySelector('[data-hermes-page-annotation-host]'));
  empty.controller.cancel();
  assert.equal(empty.document.querySelector('[data-hermes-page-annotation-host]'), null);
});

test('pick mode attaches the element at once with no card and no note', () => {
  const ctx = setup();
  const pro = ctx.document.querySelector('[data-testid="buy-pro"]');
  ctx.place(pro, { left: 200, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.click(pro, 210, 310);
  assert.equal(ctx.controller.cardOpen(), false);
  const [attach] = ctx.pinEvents();
  assert.equal(attach.pin.kind, 'element');
  assert.equal(attach.pin.note, '');
  assert.equal(ctx.qa('.pin')[0].classList.contains('element'), true);
});

test('dragging an area opens a card for that area', () => {
  const ctx = setup();
  const section = ctx.document.getElementById('pricing');
  ctx.place(section, { left: 0, top: 0, width: 1200, height: 600 });
  ctx.document.elementFromPoint = () => section;
  ctx.controller.start({ sessionId: 's1' });
  ctx.fire('pointerdown', section, { clientX: 100, clientY: 100 });
  ctx.fire('pointermove', section, { clientX: 260, clientY: 180 });
  assert.equal(ctx.q('.drag').style.width, '160px');
  assert.match(ctx.q('.hud').textContent, /Area 160 × 80/);
  ctx.fire('pointerup', section, { clientX: 260, clientY: 180 });
  writeNote(ctx, 'this whole band feels cramped');
  const [attach] = ctx.pinEvents();
  assert.equal(attach.pin.area, true);
  assert.deepEqual(attach.pin.rect, { x: 100, y: 100, width: 160, height: 80 });
});

test('password and payment fields are refused', () => {
  const ctx = setup();
  const password = ctx.document.getElementById('pw');
  ctx.place(password, { left: 10, top: 500, width: 100, height: 20 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.click(password, 20, 505);
  assert.equal(ctx.pinEvents().length, 0);
  assert.match(ctx.q('.hud').textContent, /cannot be picked/);
});

test('events a page script fakes are ignored', () => {
  const ctx = setup({ trusted: false });
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.click(starter, 120, 310);
  assert.equal(ctx.pinEvents().length, 0);
  assert.equal(ctx.controller.cardOpen(), false);
});

test('arrow keys walk the highlight and Enter selects it', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  const cards = starter.parentElement;
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.place(cards, { left: 90, top: 290, width: 300, height: 50 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.controller.hover(starter);
  ctx.key(ctx.document.body, 'ArrowUp');
  assert.equal(ctx.q('.box').style.width, '300px');
  ctx.key(ctx.document.body, 'ArrowDown');
  assert.equal(ctx.q('.box').style.width, '80px');
  ctx.key(ctx.document.body, 'Enter');
  const [attach] = ctx.pinEvents();
  assert.equal(attach.pin.target.selector, 'section#pricing > div > button:nth-of-type(1)');
  assert.deepEqual([ctx.controller.pins()[0].x, ctx.controller.pins()[0].y], [193, 287]);
});

test('Ctrl+Enter attaches and sends in one step', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1' });
  ctx.click(starter, 120, 310);
  writeNote(ctx, 'ship it', { ctrlKey: true });
  const events = ctx.pinEvents();
  assert.deepEqual(events.map((event) => event.event), ['attach', 'send']);
  assert.deepEqual(events[1].ids, [events[0].pin.id]);
  assert.equal(ctx.qa('.pin')[0].classList.contains('sent'), true);
});

test('pins follow their element on scroll and hide when it leaves the viewport', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.click(starter, 120, 310);
  ctx.place(starter, { left: 100, top: 150, width: 80, height: 30 });
  ctx.controller.reposition();
  assert.deepEqual([ctx.controller.pins()[0].x, ctx.controller.pins()[0].y], [193, 137]);
  ctx.place(starter, { left: 100, top: -400, width: 80, height: 30 });
  ctx.controller.reposition();
  assert.equal(ctx.controller.pins()[0].hidden, true);
});

test('panel sync removes acknowledged pins, keeps new ones and restores saved ones', () => {
  const ctx = setup();
  const starter = ctx.document.querySelector('.buy');
  const pro = ctx.document.querySelector('[data-testid="buy-pro"]');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.place(pro, { left: 200, top: 300, width: 80, height: 30 });
  ctx.controller.start({
    sessionId: 's1',
    mode: PAGE_COMMENT_MODES.PICK,
    nextNumber: 5,
    pins: [{ id: 'saved-4', number: 4, kind: 'comment', note: 'from before', status: 'sent', selector: 'button[data-testid="buy-pro"]', rect: { x: 200, y: 300, width: 80, height: 30 } }],
  });
  assert.equal(ctx.controller.pins()[0].note, 'from before');
  assert.equal(ctx.controller.pins()[0].sent, true);
  ctx.click(starter, 120, 310);
  const fresh = ctx.pinEvents()[0].pin;
  assert.equal(fresh.number, 5);
  ctx.controller.sync([{ id: 'saved-4', number: 4, note: 'edited in the panel', status: 'saved' }], { nextNumber: 6 });
  assert.deepEqual(ctx.controller.pins().map((pin) => pin.id), ['saved-4', fresh.id], 'a pin the panel has not seen yet stays');
  ctx.controller.sync([{ id: 'saved-4', number: 4, note: 'edited in the panel' }, { id: fresh.id, number: 5, kind: 'element' }], { nextNumber: 6 });
  ctx.controller.sync([{ id: fresh.id, number: 5, kind: 'element' }], { nextNumber: 6 });
  assert.deepEqual(ctx.controller.pins().map((pin) => pin.id), [fresh.id]);
});

test('the toolbar speaks the panel language and labels every control', () => {
  const ctx = setup();
  ctx.controller.start({
    sessionId: 's1',
    strings: { toolbar: 'Seitenkommentare', modeComment: 'Kommentar', modePick: 'Auswahl', done: 'Fertig', doneTitle: 'Kommentarmodus schließen (Esc)' },
  });
  assert.equal(ctx.q('.bar').getAttribute('role'), 'toolbar');
  assert.equal(ctx.q('.bar').getAttribute('aria-label'), 'Seitenkommentare');
  assert.equal(ctx.q('.seg button[aria-pressed="true"]').textContent, 'Kommentar');
  const done = [...ctx.qa('.bar button')].at(-1);
  assert.equal(done.getAttribute('aria-label'), 'Kommentarmodus schließen (Esc)');
  assert.equal(done.title, 'Kommentarmodus schließen (Esc)');
  for (const button of ctx.qa('.bar button')) assert.ok(button.getAttribute('aria-label'), 'every toolbar button has a label');
  assert.ok(ctx.q('[role="status"][aria-live="polite"]'));
  assert.ok(ctx.qa('svg[data-icon]').length >= 4, 'controls carry pixel icons');
});

test('a click on the page while the list is open only closes the list', () => {
  const ctx = setup();
  const buttons = [...ctx.document.querySelectorAll('.buy')];
  buttons.forEach((button, index) => ctx.place(button, { left: 100 + index * 100, top: 300, width: 80, height: 30 }));
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.click(buttons[0], 110, 310);
  ctx.q('[aria-controls="hermes-page-comments-list"]').onclick();
  assert.equal(ctx.q('.drawer').hidden, false);
  assert.equal(ctx.q('.box').style.display, 'none');
  ctx.click(buttons[1], 210, 310);
  assert.equal(ctx.q('.drawer').hidden, true);
  assert.equal(ctx.pinEvents().length, 1);
  ctx.click(buttons[1], 210, 310);
  assert.equal(ctx.pinEvents().length, 2);
});

test('selectors start below body so they stay short', () => {
  const { document } = setup();
  assert.equal(pageCommentTargetSnapshot(document.querySelector('.fine')).selector, 'section#pricing > p');
  const { document: plain } = parseHTML('<!doctype html><html><body><main><p>One</p><p>Two</p></main></body></html>');
  assert.equal(pageCommentTargetSnapshot(plain.querySelectorAll('p')[1]).selector, 'main > p:nth-of-type(2)');
});

function overlayRule(ctx, selector) {
  const css = ctx.controller.root.querySelector('style').textContent;
  return css.split('\n').filter((line) => line.startsWith(`${selector}{`)).join('\n');
}

test('a pin sits just outside its element\'s top right corner, clear of the text', () => {
  const view = { width: 1200, height: 800 };
  assert.deepEqual(pinCornerPoint({ left: 100, top: 300, width: 80, height: 30 }, view), { x: 193, y: 287 });
  const pin = pinCornerPoint({ left: 100, top: 300, width: 80, height: 30 }, view);
  assert.ok(pin.x - 12 >= 180 && pin.y + 12 <= 300, 'the 24px pin does not overlap the element');
  assert.deepEqual(pinCornerPoint({ left: 100, top: 4, width: 80, height: 30 }, view), { x: 193, y: 47 });
  assert.deepEqual(pinCornerPoint({ left: 1100, top: 300, width: 95, height: 30 }, view), { x: 1087, y: 287 });
  assert.deepEqual(pinCornerPoint({ left: 0, top: 0, width: 1200, height: 800 }, view), { x: -13, y: 12 });
});

test('a clicked comment and a picked element both pin to the element corner, not the click point', () => {
  const ctx = setup();
  const [starter, pro] = ctx.document.querySelectorAll('.buy');
  ctx.place(starter, { left: 100, top: 300, width: 80, height: 30 });
  ctx.place(pro, { left: 300, top: 300, width: 80, height: 30 });
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.COMMENT });
  ctx.click(starter, 140, 315);
  assert.equal(ctx.q('.pins .pin').style.transform, 'translate(193px, 287px)', 'the ghost pin waits at the corner');
  writeNote(ctx, 'note');
  ctx.controller.start({ sessionId: 's1', mode: PAGE_COMMENT_MODES.PICK });
  ctx.click(pro, 330, 312);
  assert.deepEqual(ctx.controller.pins().map((pin) => [pin.x, pin.y]), [[193, 287], [393, 287]]);
});

test('the hover label keeps both lines inside its padding', () => {
  const ctx = setup();
  ctx.controller.start({ sessionId: 's1' });
  const hud = overlayRule(ctx, '.hud');
  assert.doesNotMatch(hud, /white-space:nowrap/, 'the label box itself does not force one long line');
  assert.match(overlayRule(ctx, '.hud span'), /display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap/);
  assert.match(overlayRule(ctx, '.hud small'), /white-space:normal/);
});

test('the note hint in the comment card uses the full row instead of half of it', () => {
  const ctx = setup();
  ctx.controller.start({ sessionId: 's1' });
  const rule = overlayRule(ctx, '.card-ft .hint');
  assert.match(rule, /flex:1 1 180px/);
  assert.match(rule, /max-width:none/);
  assert.doesNotMatch(rule, /max-width:150px/);
});

test('nothing on the page overlay casts a drop shadow', () => {
  const ctx = setup();
  ctx.controller.start({ sessionId: 's1' });
  const css = ctx.controller.root.querySelector('style').textContent;
  assert.doesNotMatch(css, /box-shadow:\s*-?\d+px\s+-?[1-9]\d*px/, 'no offset shadows');
  assert.doesNotMatch(css, /box-shadow:\s*-?[1-9]\d*px\s+-?\d+px/, 'no offset shadows');
  assert.doesNotMatch(css, /var\(--shadow\)/);
});

test('the overlay follows the panel look: rounded for the new look, square for Classic', () => {
  assert.equal(overlayLook({ look: 'new' }), 'new');
  assert.equal(overlayLook({ look: 'classic' }), 'classic');
  assert.equal(overlayLook({}), 'classic');
  assert.equal(overlayLook(null), 'classic');
  const ctx = setup();
  ctx.controller.start({ sessionId: 's1', theme: { look: 'new' } });
  assert.equal(ctx.q('.layer').dataset.look, 'new');
  ctx.controller.start({ sessionId: 's1', theme: { look: 'classic' } });
  assert.equal(ctx.q('.layer').dataset.look, 'classic');
  const css = ctx.controller.root.querySelector('style').textContent;
  assert.match(css, /\.layer\[data-look="new"\] :is\(\.bar,\.drawer,\.card\)\{border-width:1px;border-radius:12px\}/);
  assert.match(css, /\.layer\[data-look="new"\] \.pin\{border-radius:50%/);
  assert.doesNotMatch(overlayRule(ctx, '.bar'), /border-radius/, 'Classic keeps square corners');
});

test('a taller or wider hover label is placed by its measured size so it never covers the element', () => {
  const view = { width: 1200, height: 800 };
  const rect = { left: 500, top: 360, width: 1000, height: 90 };
  const place = hudPlacement(rect, view, { width: 420, height: 64 });
  assert.equal(place.top, 290);
  assert.ok(place.top + 64 <= rect.top, 'the label ends above the element');
  assert.equal(hudPlacement({ left: 1000, top: 360, height: 20 }, view, { width: 420, height: 40 }).left, 772);
  assert.equal(hudPlacement({ left: 50, top: 90, height: 40 }, view, { width: 300, height: 64 }).top, 136);
});
