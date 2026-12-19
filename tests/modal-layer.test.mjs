import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { createModalLayer, createPopoverLayer, makeOutsideInert } from '../extension/lib/modal-layer.mjs';
import { focusableInDialog } from '../extension/lib/panel-style.mjs';

function page() {
  const dom = new JSDOM(`<!doctype html><body>
    <span id="live" role="status"></span>
    <main id="shell">
      <header id="bar"><button id="toggle">Chats</button><button id="other">New</button></header>
      <section id="chat"><button id="chatButton">Reply</button></section>
      <section id="sheet" role="dialog" hidden>
        <input id="search" />
        <button id="first">Open</button>
        <button id="gone" hidden>Gone</button>
        <button id="last">Close</button>
      </section>
      <form id="composer"><textarea id="input"></textarea></form>
    </main>
    <section id="settings" aria-hidden="false" hidden></section>
    <section id="already" inert aria-hidden="true"></section>
    <script></script>
  </body>`);
  const { document } = dom.window;
  const $ = (id) => document.getElementById(id);
  return { dom, window: dom.window, document, $ };
}

const isInert = (element) => element.hasAttribute('inert') && element.getAttribute('aria-hidden') === 'true';

test('everything around an open dialog goes inert, except what is kept, and comes back exactly as it was', () => {
  const { document, $ } = page();
  $('sheet').hidden = false;
  const restore = makeOutsideInert($('sheet'), { keep: [$('toggle')] });
  for (const id of ['live', 'chat', 'composer', 'settings', 'other']) assert.ok(isInert($(id)), `${id} is out of reach`);
  for (const id of ['sheet', 'shell', 'bar', 'toggle']) assert.equal($(id).hasAttribute('inert'), false, `${id} stays reachable`);
  assert.equal(document.querySelector('script').hasAttribute('inert'), false);
  restore();
  for (const id of ['live', 'chat', 'composer', 'other']) {
    assert.equal($(id).hasAttribute('inert'), false);
    assert.equal($(id).hasAttribute('aria-hidden'), false, `${id} gets no leftover aria-hidden`);
  }
  assert.equal($('settings').getAttribute('aria-hidden'), 'false', 'an aria-hidden that was there before is put back');
  assert.ok(isInert($('already')), 'something that was inert before stays inert');
  restore();
  assert.ok(isInert($('already')));
});

test('focusable items inside a dialog include fields and skip hidden or disabled ones', () => {
  const { $ } = page();
  $('sheet').hidden = false;
  assert.deepEqual(focusableInDialog($('sheet')).map((item) => item.id), ['search', 'first', 'last']);
});

test('an open layer is modal: Tab stays inside, Escape from anywhere closes it, and closing removes every trace', () => {
  const { window, document, $ } = page();
  const closed = [];
  const layer = createModalLayer({ dialog: $('sheet'), keep: () => [$('toggle')], onEscape: () => closed.push('escape') });
  $('sheet').hidden = false;
  layer.open();
  assert.equal(layer.isOpen, true);
  assert.equal($('sheet').getAttribute('aria-modal'), 'true');
  assert.ok(isInert($('composer')));
  const key = (target, init) => {
    const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  $('last').focus();
  assert.equal(key($('last'), { key: 'Tab' }).defaultPrevented, true);
  assert.equal(document.activeElement, $('search'), 'Tab from the last item wraps to the first, a field included');
  key($('search'), { key: 'Tab', shiftKey: true });
  assert.equal(document.activeElement, $('last'));
  $('toggle').focus();
  key($('toggle'), { key: 'Tab' });
  assert.equal(document.activeElement, $('search'), 'Tab from outside comes back in');
  const escape = key(document.body, { key: 'Escape' });
  assert.equal(escape.defaultPrevented, true);
  assert.deepEqual(closed, ['escape'], 'Escape works even when focus sits outside the dialog');
  $('first').addEventListener('keydown', (event) => { if (event.key === 'Escape') event.stopPropagation(); });
  key($('first'), { key: 'Escape' });
  assert.deepEqual(closed, ['escape'], 'an Escape something inside already handled is left alone');
  layer.close();
  assert.equal(layer.isOpen, false);
  assert.equal($('composer').hasAttribute('inert'), false);
  key(document.body, { key: 'Escape' });
  assert.deepEqual(closed, ['escape'], 'a closed layer no longer listens');
});

test('a modal layer closes on a press outside, but not on its own toggle', () => {
  const { window, $ } = page();
  const outside = [];
  const layer = createModalLayer({ dialog: $('sheet'), keep: () => [$('toggle')], onOutsidePointer: () => outside.push('outside') });
  $('sheet').hidden = false;
  layer.open();
  const press = (target) => target.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  press($('first'));
  press($('toggle'));
  assert.deepEqual(outside, []);
  press($('input'));
  assert.deepEqual(outside, ['outside']);
  layer.close();
  press($('input'));
  assert.deepEqual(outside, ['outside']);
});

test('a popover layer is honest about being non-modal: nothing goes inert, Tab is free, Escape and outside presses dismiss it', () => {
  const { window, document, $ } = page();
  const escapes = [];
  const outside = [];
  const layer = createPopoverLayer({
    popover: $('sheet'),
    keep: () => [$('toggle')],
    onEscape: ({ focusInside }) => escapes.push(focusInside),
    onOutsidePointer: () => outside.push('outside'),
  });
  $('sheet').hidden = false;
  layer.open();
  assert.equal(layer.isOpen, true);
  assert.equal($('sheet').getAttribute('aria-modal'), 'false');
  for (const element of document.querySelectorAll('body *')) {
    if (element.id === 'already') continue;
    assert.equal(element.hasAttribute('inert'), false, `${element.id || element.tagName} stays reachable`);
  }
  const key = (target, init) => {
    const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  $('last').focus();
  assert.equal(key($('last'), { key: 'Tab' }).defaultPrevented, false, 'Tab is not trapped');
  $('input').focus();
  assert.equal(key($('input'), { key: 'Escape' }).defaultPrevented, true);
  $('first').focus();
  key($('first'), { key: 'Escape' });
  assert.deepEqual(escapes, [false, true], 'Escape says whether focus was inside the popover');
  const press = (target) => target.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  press($('first'));
  press($('toggle'));
  press($('input'));
  assert.deepEqual(outside, ['outside']);
  layer.close();
  key(document.body, { key: 'Escape' });
  press($('input'));
  assert.deepEqual(escapes, [false, true]);
  assert.deepEqual(outside, ['outside'], 'a closed popover no longer listens');
});
