import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { applyStartupComposerLock, startupComposerLocked } from '../extension/lib/startup-composer-lock.mjs';
import { deriveStartupView, initialStartupReadiness, reduceStartupReadiness } from '../extension/lib/readiness.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const js = read('extension/sidepanel.js');

function functionSource(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

const STEPS = ['settings', 'gateway', 'capabilities', 'models', 'selectedModel', 'skills', 'profiles', 'sessions', 'sessionBinding'];

function readyState() {
  return STEPS.reduce((state, step) => reduceStartupReadiness(state, { step, status: 'ready' }), initialStartupReadiness());
}

function harness({ connectDeferred = false } = {}) {
  const composerMarkup = /<form id="composer"[^>]*>/.exec(html)[0];
  const inputMarkup = /<textarea id="promptInput"[^>]*><\/textarea>/.exec(html)[0];
  const dom = new JSDOM(`<!doctype html><body><section id="startupScreen"></section>${composerMarkup}${inputMarkup}<button id="sendButton">Ask</button><button id="inlineSendButton">Send</button><button id="modelMenuButton">Model</button></form></body>`);
  const { document } = dom.window;
  const els = {
    startupScreen: document.getElementById('startupScreen'),
    composer: document.getElementById('composer'),
    input: document.getElementById('promptInput'),
    sendButton: document.getElementById('sendButton'),
    inlineSendButton: document.getElementById('inlineSendButton'),
    modelMenuButton: document.getElementById('modelMenuButton'),
  };
  const calls = { busy: 0 };
  const context = vm.createContext({
    document,
    els,
    startupReadiness: initialStartupReadiness(),
    composerStartupLocked: true,
    connectDeferred,
    deriveStartupView,
    reduceStartupReadiness,
    applyStartupComposerLock,
    startupComposerLocked,
    maybeOpenOnboarding: () => {},
    translateUiText: (text) => text,
    positionStartupSettings: () => {},
    startupScreenUi: () => null,
    startupOffersNewChat: () => false,
    updateComposerBusyState: () => { calls.busy += 1; },
    hbeBootEmit: () => {},
  });
  vm.runInContext(`${functionSource('renderStartupReadiness')}\n${functionSource('setStartupReadiness')}`, context);
  return { context, els, calls, document };
}

test('the panel starts with the composer locked before any script runs', () => {
  const { document } = new JSDOM(html).window;
  const composer = document.getElementById('composer');
  assert.ok(composer.classList.contains('startup-blocked'));
  assert.equal(composer.getAttribute('aria-busy'), 'true');
  assert.equal(document.getElementById('promptInput').disabled, true);
});

test('typing and sending stay locked while startup checks run, then unlock when ready', () => {
  const { context, els, calls } = harness();
  context.renderStartupReadiness();
  assert.equal(els.input.disabled, true);
  assert.equal(els.sendButton.disabled, true);
  assert.equal(els.inlineSendButton.disabled, true);
  assert.equal(els.composer.getAttribute('aria-busy'), 'true');
  assert.equal(vm.runInContext('composerStartupLocked', context), true);

  for (const step of STEPS.slice(0, -1)) {
    context.setStartupReadiness({ step, status: 'ready' });
    assert.equal(els.input.disabled, true, `still locked after ${step}`);
    assert.equal(vm.runInContext('composerStartupLocked', context), true);
  }
  assert.equal(calls.busy, 0);

  context.setStartupReadiness({ step: 'sessionBinding', status: 'ready' });
  assert.equal(els.input.disabled, false);
  assert.equal(els.composer.classList.contains('startup-blocked'), false);
  assert.equal(els.composer.hasAttribute('aria-busy'), false);
  assert.equal(vm.runInContext('composerStartupLocked', context), false);
  assert.equal(els.startupScreen.hidden, true);
  assert.equal(calls.busy, 1);
});

test('a failed check keeps the composer locked, and a rerun locks it again', () => {
  const { context, els } = harness();
  context.setStartupReadiness({ step: 'settings', status: 'ready' });
  context.setStartupReadiness({ step: 'gateway', status: 'unreachable', detail: 'down' });
  assert.equal(els.input.disabled, true);
  assert.equal(vm.runInContext('composerStartupLocked', context), true);

  context.startupReadiness = readyState();
  context.renderStartupReadiness();
  assert.equal(els.input.disabled, false);
  context.startupReadiness = initialStartupReadiness();
  context.renderStartupReadiness();
  assert.equal(els.input.disabled, true);
  assert.equal(vm.runInContext('composerStartupLocked', context), true);
});

test('choosing to connect later opens the panel unpaired, so typing is allowed', () => {
  const { context, els } = harness({ connectDeferred: true });
  context.setStartupReadiness({ step: 'settings', status: 'ready' });
  context.setStartupReadiness({ step: 'gateway', status: 'unconfigured', detail: 'not paired' });
  assert.equal(els.input.disabled, false);
  assert.equal(vm.runInContext('composerStartupLocked', context), false);
});

test('the submit handler drops a send while startup holds the composer', () => {
  const start = js.indexOf("els.composer.addEventListener('submit', async (event) => {");
  assert.ok(start > 0);
  const body = js.slice(start, start + 200);
  assert.match(body, /event\.preventDefault\(\);\s*if \(composerStartupLocked\) return;/);
});

test('the lock helper only ever disables controls, and releases the input', () => {
  const { document } = new JSDOM('<form id="c"><textarea></textarea><button></button></form>').window;
  const composer = document.getElementById('c');
  const input = document.querySelector('textarea');
  const button = document.querySelector('button');
  assert.equal(applyStartupComposerLock({ composer, input, controls: [button, null] }, true), true);
  assert.equal(input.disabled, true);
  assert.equal(button.disabled, true);
  assert.equal(applyStartupComposerLock({ composer, input, controls: [button] }, false), false);
  assert.equal(input.disabled, false);
  assert.equal(button.disabled, true, 'the busy state decides the send buttons once startup is done');
  assert.equal(startupComposerLocked(deriveStartupView(readyState())), false);
  assert.equal(startupComposerLocked(deriveStartupView(initialStartupReadiness())), true);
  assert.equal(startupComposerLocked(null), false);
});
