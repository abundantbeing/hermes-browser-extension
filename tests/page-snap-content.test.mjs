import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPageSnapController, snapSelectionRect, snapStyles } from '../extension/lib/page-snap-content.mjs';

function page(body = '<main style="height:3000px">Notes</main>') {
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, { pretendToBeVisual: true });
  const { window } = dom;
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });
  let scrollY = 0;
  Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
  window.scrollTo = (_x, y) => { scrollY = y; };
  return { window, document: window.document, setScroll: (value) => { scrollY = value; } };
}

function pointer(window, target, type, x, y, button = 0) {
  target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button }));
}

const host = (document) => document.querySelector('[data-hermes-page-snap]');

function boxes(document, map) {
  for (const [id, [top, height]] of Object.entries(map)) {
    document.getElementById(id).getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100 });
  }
}

test('a dragged region resolves with its box, and the overlay is off the page before it resolves', async () => {
  const { window, document } = page();
  const snap = createPageSnapController({ document, window });
  const result = snap.selectRegion({ strings: {}, theme: {} });
  const overlay = host(document);
  assert.ok(overlay, 'the overlay covers the page');
  pointer(window, overlay, 'pointerdown', 120, 80);
  pointer(window, overlay, 'pointermove', 220, 160);
  pointer(window, overlay, 'pointerup', 320, 230);
  const value = await result;
  assert.equal(host(document), null, 'the overlay is removed before the picture is taken');
  assert.deepEqual(value, { ok: true, rect: { x: 120, y: 80, width: 200, height: 150 }, viewport: { width: 1000, height: 600 } });
  assert.equal(snap.regionActive, false);
});

test('Escape, a right-click and leaving the page each cancel the region', async () => {
  for (const cancel of [
    (window) => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    (window, document) => pointer(window, host(document), 'pointerdown', 10, 10, 2),
    (window, document) => host(document).dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    (window) => window.dispatchEvent(new window.Event('blur')),
  ]) {
    const { window, document } = page();
    const snap = createPageSnapController({ document, window });
    const result = snap.selectRegion();
    cancel(window, document);
    assert.deepEqual(await result, { ok: false, cancelled: true });
    assert.equal(host(document), null);
  }
});

test('a box smaller than eight pixels keeps the overlay open for another try', async () => {
  const { window, document } = page();
  const snap = createPageSnapController({ document, window });
  let settled = false;
  const result = snap.selectRegion().then((value) => { settled = true; return value; });
  const overlay = host(document);
  pointer(window, overlay, 'pointerdown', 50, 50);
  pointer(window, overlay, 'pointerup', 54, 90);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(settled, false, 'a tiny box does not snap');
  assert.ok(host(document), 'the overlay stays');
  pointer(window, overlay, 'pointerdown', 50, 50);
  pointer(window, overlay, 'pointerup', 90, 90);
  const value = await result;
  assert.equal(value.ok, true);
  assert.deepEqual(value.rect, { x: 50, y: 50, width: 40, height: 40 });
});

test('the selection is clamped to the viewport', () => {
  assert.deepEqual(snapSelectionRect({ x: 900, y: 500 }, { x: 1400, y: -40 }, { width: 1000, height: 600 }), { x: 900, y: 0, width: 100, height: 500 });
});

test('the panel can cancel an open region from outside', async () => {
  const { window, document } = page();
  const snap = createPageSnapController({ document, window });
  const result = snap.selectRegion();
  assert.deepEqual(snap.cancelRegion(), { ok: true, active: true });
  assert.deepEqual(await result, { ok: false, cancelled: true });
  assert.deepEqual(snap.cancelRegion(), { ok: true, active: false });
});

test('a cancel that reaches the page before its region opens still cancels that region', async () => {
  const { window, document } = page();
  const snap = createPageSnapController({ document, window });
  assert.deepEqual(snap.cancelRegion('snap-2'), { ok: true, active: false });
  assert.deepEqual(await snap.selectRegion({ token: 'snap-2' }), { ok: false, cancelled: true });
  assert.equal(host(document), null, 'no overlay is left on the page');
  const next = snap.selectRegion({ token: 'snap-3' });
  assert.ok(host(document), 'the next snap opens as usual');
  assert.deepEqual(snap.cancelRegion('snap-1'), { ok: true, active: false }, 'a cancel left over from an older snap does not close it');
  assert.ok(host(document));
  assert.deepEqual(snap.cancelRegion('snap-3'), { ok: true, active: true });
  assert.deepEqual(await next, { ok: false, cancelled: true });
});

test('full page scrolling hides fixed and sticky bars after the first screen and puts everything back', async () => {
  const { window, document, setScroll } = page('<header id="bar" style="position:fixed;top:0">Bar</header><nav id="side" style="position:sticky;visibility:visible">Side</nav><main id="body" style="height:3000px">Notes</main>');
  setScroll(420);
  boxes(document, { bar: [0, 48], side: [0, 120] });
  const snap = createPageSnapController({ document, window });
  const first = await snap.scrollTo({ y: 0 });
  assert.deepEqual(first, { ok: true, scrollY: 0 });
  assert.equal(document.getElementById('bar').style.visibility, '', 'the first screen keeps the header');
  assert.equal(document.documentElement.style.getPropertyValue('scroll-behavior'), 'auto');
  const second = await snap.scrollTo({ y: 600, hideFixed: true });
  assert.equal(second.scrollY, 600);
  assert.equal(document.getElementById('bar').style.visibility, 'hidden');
  assert.equal(document.getElementById('side').style.visibility, 'hidden');
  assert.equal(document.getElementById('body').style.visibility, '', 'ordinary content stays');
  assert.deepEqual(snap.restore(), { ok: true, restored: true });
  assert.equal(window.scrollY, 420, 'the page goes back where it was');
  assert.equal(document.getElementById('bar').style.visibility, '');
  assert.equal(document.getElementById('side').style.visibility, 'visible');
  assert.equal(document.documentElement.style.getPropertyValue('scroll-behavior'), '');
  assert.deepEqual(snap.restore(), { ok: true, restored: false });
});

test('a tall sticky column or a fixed sidebar stays in every screen; only bars on screen are hidden', async () => {
  const { window, document } = page('<header id="bar" style="position:fixed;top:0">Bar</header><aside id="column" style="position:sticky;top:0">Column</aside><nav id="rail" style="position:fixed;left:0">Rail</nav><div id="later" style="position:sticky">Later</div><footer id="foot" style="position:fixed;bottom:0">Foot</footer><main style="height:3000px">Notes</main>');
  boxes(document, { bar: [0, 56], column: [0, 600], rail: [0, 600], later: [1800, 40], foot: [560, 40] });
  const snap = createPageSnapController({ document, window });
  await snap.scrollTo({ y: 0 });
  await snap.scrollTo({ y: 600, hideFixed: true });
  assert.equal(document.getElementById('bar').style.visibility, 'hidden');
  assert.equal(document.getElementById('foot').style.visibility, 'hidden');
  assert.equal(document.getElementById('column').style.visibility, '', 'a sticky column holds content');
  assert.equal(document.getElementById('rail').style.visibility, '', 'a full-height fixed sidebar holds content');
  assert.equal(document.getElementById('later').style.visibility, '', 'a sticky header further down is left alone');
  snap.restore();
});

test('measure reports the page height and the viewport without the scrollbar', () => {
  const { window, document } = page();
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 3000, configurable: true });
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 985, configurable: true });
  const snap = createPageSnapController({ document, window });
  const metrics = snap.measure();
  assert.equal(metrics.ok, true);
  assert.equal(metrics.scrollHeight, 3000);
  assert.equal(metrics.viewportHeight, 600);
  assert.equal(metrics.viewportWidth, 1000);
  assert.equal(metrics.clientWidth, 985);
});

test('the region picker label is rounded in the new look, square in Classic, and never casts a shadow', () => {
  const rule = (css, name) => css.split('\n').find((line) => line.trim().startsWith(`${name} {`)) || '';
  const fresh = snapStyles({ look: 'new' });
  const classic = snapStyles({ look: 'classic' });
  assert.match(rule(fresh, '.pill'), /border-radius: 999px/);
  assert.match(rule(classic, '.pill'), /border-radius: 0;/);
  assert.match(rule(snapStyles({}), '.pill'), /border-radius: 0;/);
  for (const css of [fresh, classic]) {
    assert.doesNotMatch(rule(css, '.pill'), /box-shadow/);
    assert.doesNotMatch(css, /box-shadow:\s*0\s+\d+px\s+\d+px/, 'no offset drop shadows');
  }
});
