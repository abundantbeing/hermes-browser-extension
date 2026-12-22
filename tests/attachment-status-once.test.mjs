import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const lines = source.split('\n');
function functionSource(name) {
  const start = lines.findIndex((line) => new RegExp(`^(async )?function ${name}[(]`).test(line));
  assert.ok(start >= 0, `${name} exists`);
  let end = start + 1;
  while (end < lines.length && lines[end] !== '}') end += 1;
  return lines.slice(start, end + 1).join('\n');
}

function check(markup) {
  const { document } = new JSDOM(`<body>${markup}</body>`).window;
  const context = vm.createContext({
    els: { attachmentFloatNotes: document.querySelector('#float'), attachmentList: document.querySelector('#list') },
  });
  vm.runInContext(`${functionSource('attachmentLineShows')}\nthis.result = attachmentLineShows();`, context);
  return context.result;
}

test('the line above the chat box counts when it shows the held or kept note', () => {
  assert.equal(check('<div id="float"><p class="attachment-held-notice">Sending 14 of 16.</p></div><div id="list" hidden></div>'), true);
  assert.equal(check('<div id="float" hidden></div><div id="list"><p class="attachment-kept-notice">Left: 2</p></div>'), true);
});

test('with no line in the composer the message still goes on top', () => {
  assert.equal(check('<div id="float" hidden><p class="attachment-held-notice">x</p></div><div id="list"></div>'), false);
  assert.equal(check('<div id="float"></div><div id="list"></div>'), false);
});

test('every held-attachment status and summary asks first whether the line already shows', () => {
  const calls = lines.filter((line) => /attachments\.limit\.summary'.*showOperationToast|showOperationToast.*attachments\.limit\.summary|setStatus\('warn', t\('ui\.attachment'\), split\.firstReason/.test(line));
  assert.equal(calls.length, 4);
  const guarded = lines.filter((line, index) => /showOperationToast.*attachments\.limit\.summary/.test(line) && /attachmentLineShows\(\)/.test(lines[index - 1]));
  const statuses = calls.filter((line) => /setStatus/.test(line) && /attachmentLineShows\(\)/.test(line));
  assert.equal(guarded.length + statuses.length, 4);
});
