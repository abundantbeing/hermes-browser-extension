import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { createModalLayer } from '../extension/lib/modal-layer.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const js = read('extension/sidepanel.js');
const html = read('extension/sidepanel.html');

function functionSource(name) {
  const marker = js.includes(`async function ${name}(`) ? `async function ${name}(` : `function ${name}(`;
  const start = js.indexOf(marker);
  assert.ok(start >= 0, `${name} exists`);
  return js.slice(start, js.indexOf('\n}\n', start) + 2);
}

function harness() {
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const { window } = dom;
  const { document } = window;
  const sheetRoot = document.getElementById('historySheet');
  sheetRoot.innerHTML = '<input id="historySearchProbe" /><button id="historyCloseProbe" type="button">Close</button>';
  document.getElementById('promptInput').disabled = false;
  const context = vm.createContext({
    document,
    createModalLayer,
    els: {
      historySheet: sheetRoot,
      historyButton: document.getElementById('historyButton'),
      input: document.getElementById('promptInput'),
    },
    botModeRoster: ['atlas'],
    getHistorySheet: () => ({ setTab() {}, render() {}, focusSearch() { document.getElementById('historySearchProbe').focus(); } }),
    historySheetData: () => ({}),
    closeFloatingPanels: () => {},
    loadProfiles: async () => {},
    loadSessions: async () => {},
    renderHistorySheetIfOpen: () => {},
  });
  const names = ['historySheetModal', 'openHistorySheet', 'closeHistorySheet'];
  vm.runInContext(`let historySheetLayer = null;\n${names.map(functionSource).join('\n')}\nthis.api = { ${names.join(', ')}, layer: () => historySheetLayer };`, context);
  return { window, document, els: context.els, api: context.api };
}

const reachable = (element) => !element.closest('[inert]');

test('the history sheet is modal: the panel it covers is out of reach, its own button still closes it', () => {
  const { document, els, api } = harness();
  api.openHistorySheet();
  assert.equal(els.historySheet.hidden, false);
  assert.equal(els.historySheet.getAttribute('aria-modal'), 'true');
  assert.equal(document.activeElement.id, 'historySearchProbe');
  for (const id of ['promptInput', 'newSessionButton', 'agentMenuButton', 'botModePanel', 'settingsDialog']) {
    const element = document.getElementById(id);
    assert.ok(element, `${id} exists`);
    assert.equal(reachable(element), false, `${id} is out of reach while the sheet is open`);
  }
  assert.equal(reachable(els.historyButton), true, 'the history button stays reachable');
  assert.equal(reachable(els.historySheet), true);
  api.closeHistorySheet();
  assert.equal(api.layer().isOpen, false);
  for (const id of ['promptInput', 'newSessionButton', 'agentMenuButton']) {
    assert.equal(reachable(document.getElementById(id)), true, `${id} is reachable again`);
  }
  assert.equal(document.querySelector('[inert]'), null, 'nothing is left inert');
});

test('Tab stays in the history sheet and Escape from anywhere closes it and goes back to its button', () => {
  const { window, document, els, api } = harness();
  api.openHistorySheet();
  const key = (target, init) => {
    const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  document.getElementById('historyCloseProbe').focus();
  key(document.activeElement, { key: 'Tab' });
  assert.equal(document.activeElement.id, 'historySearchProbe');
  els.input.focus();
  assert.equal(document.activeElement, els.input);
  key(els.input, { key: 'Tab' });
  assert.equal(document.activeElement.id, 'historySearchProbe', 'Tab from the covered composer comes back into the sheet');
  els.input.focus();
  const escape = key(els.input, { key: 'Escape' });
  assert.equal(escape.defaultPrevented, true);
  assert.equal(els.historySheet.hidden, true, 'Escape closes the sheet even with focus outside it');
  assert.equal(document.activeElement, els.historyButton);
});

test('the panel-wide Escape handler leaves an open history sheet or comment tray to its own layer', () => {
  assert.match(js, /if \(event\.key === 'Escape'\) \{\n\s+if \(historySheetLayer\?\.isOpen \|\| pageCommentTrayLayer\?\.isOpen\) return;/);
  assert.doesNotMatch(js, /els\.historySheet\?\.addEventListener\('keydown'/, 'Escape is no longer bound only on the sheet itself');
  assert.match(functionSource('setPanelStyle'), /if \(currentPanelStyle !== 'new'\) closeHistorySheet\(\);/, 'Classic, which has no history sheet, never keeps one open');
});
