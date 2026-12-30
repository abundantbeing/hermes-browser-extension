import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  autoNameStillAllowed,
  hermesChosenTitle,
  isTitleTakenFailure,
  numberedTitleCandidates,
  renameFailedBecauseTitleTaken,
  sessionCreateTitle,
} from '../extension/lib/hermes-chat-title.mjs';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) return '';
  const end = source.indexOf('\n}', start);
  return end === -1 ? source.slice(start) : source.slice(start, end + 2);
}

const placeholder = 'Hermes Browser Extension · Dec 29, 4:20:41 PM';

test('a new chat is created without the placeholder title so Hermes can name it', () => {
  assert.equal(sessionCreateTitle(placeholder), undefined);
  assert.equal(sessionCreateTitle('Hermes Browser Extension'), undefined);
  assert.equal(sessionCreateTitle(''), undefined);
  assert.equal(sessionCreateTitle('Trip plan'), 'Trip plan');
});

test('with automatic names off, the placeholder is still sent so Hermes leaves the chat alone', () => {
  assert.equal(sessionCreateTitle(placeholder, { letHermesName: false }), placeholder);
  assert.equal(sessionCreateTitle('', { letHermesName: false }), undefined);
});

test('only a real title from Hermes is adopted', () => {
  assert.equal(hermesChosenTitle({ title: 'Lemmy instance comparison' }), 'Lemmy instance comparison');
  assert.equal(hermesChosenTitle({ title: placeholder }), '');
  assert.equal(hermesChosenTitle({ title: '   ' }), '');
  assert.equal(hermesChosenTitle(null), '');
});

test('automatic naming stops as soon as the chat changes, its rename sheet opens or it gets a real name', () => {
  const base = { sessionId: 's1', activeSessionId: 's1', editingSessionId: '', title: placeholder };
  assert.equal(autoNameStillAllowed(base), true);
  assert.equal(autoNameStillAllowed({ ...base, activeSessionId: 's2' }), false);
  assert.equal(autoNameStillAllowed({ ...base, editingSessionId: 's1' }), false);
  assert.equal(autoNameStillAllowed({ ...base, editingSessionId: 's9' }), true);
  assert.equal(autoNameStillAllowed({ ...base, title: 'Mine' }), false);
  assert.equal(autoNameStillAllowed({ ...base, sessionId: '' }), false);
});

test('a taken title is retried with a number', () => {
  assert.deepEqual(numberedTitleCandidates('About'), ['About', 'About (2)', 'About (3)', 'About (4)']);
  assert.deepEqual(numberedTitleCandidates(''), []);
  assert.deepEqual(numberedTitleCandidates('About', 1), ['About']);
});

test('Hermes refusing a title another chat holds is told apart from other failures', () => {
  assert.equal(isTitleTakenFailure({ reason: 'rest-400', code: 'invalid_title', detail: 'x' }), true);
  assert.equal(isTitleTakenFailure({ reason: 'rpc-rejected', detail: "conflicting concurrent state on session_title 'About'" }), true);
  assert.equal(isTitleTakenFailure({ reason: 'rest-401', detail: 'unauthorized' }), false);
  assert.equal(isTitleTakenFailure(null), false);
  const taken = Object.assign(new Error('Hermes did not confirm the rename.'), {
    renameFailures: [{ reason: 'session-not-live' }, { reason: 'rest-400', code: 'invalid_title' }],
  });
  assert.equal(renameFailedBecauseTitleTaken(taken), true);
  assert.equal(renameFailedBecauseTitleTaken(new Error('offline')), false);
});

test('the panel creates chats with sessionCreateTitle on every transport', () => {
  const calls = sidepanel.match(/title: newChatTitleForHermes\(/g) || [];
  assert.equal(calls.length, 3);
  assert.match(functionBody(sidepanel, 'newChatTitleForHermes'), /sessionCreateTitle\(title, \{ letHermesName: settings\.autoNameSessions !== false \}\)/);
  assert.doesNotMatch(sidepanel, /createBody: \(\) => \(\{\n\s+id: settings\.sessionId,\n\s+title: settings\.sessionTitle,/);
});

test('automatic naming adopts Hermes\'s title first and numbers a taken one', () => {
  const body = functionBody(sidepanel, 'maybeAutoNameCurrentSession');
  assert.match(body, /await adoptHermesChosenTitle\(sessionId\)/);
  assert.match(body, /scheduleHermesTitleUpgradeCheck\(sessionId\)/);
  assert.match(body, /for \(const candidate of numberedTitleCandidates\(cleanTitle\)\) \{\n\s+if \(!autoNameStillAllowedFor\(sessionId\)\) return false;/);
  assert.match(body, /if \(renameFailedBecauseTitleTaken\(error\)\) continue;/);
  assert.ok(body.indexOf('adoptHermesChosenTitle') < body.indexOf('numberedTitleCandidates'));
  const rest = functionBody(sidepanel, 'renameSessionViaGatewayRest');
  assert.match(rest, /code: String\(payload\?\.error\?\.code \|\| ''\)/);
  const rename = functionBody(sidepanel, 'renameHermesSessionTitle');
  assert.match(rename, /error\.renameFailures = failures;/);
});

test('the guard before each numbered try reads the live title and the rename sheet', () => {
  const body = functionBody(sidepanel, 'autoNameStillAllowedFor');
  assert.match(body, /editingSessionId: sessionRenameEditor \? sessionRenameEditor\.sessionId : ''/);
  assert.match(body, /title: live\?\.title \|\| settings\.sessionTitle \|\| DEFAULT_SETTINGS\.sessionTitle/);
  assert.match(functionBody(sidepanel, 'adoptHermesChosenTitle'), /sessionRenameEditor && String\(sessionRenameEditor\.sessionId\) === id/);
});

test('the later check only takes Hermes\'s better title while the chat and its title are unchanged', () => {
  const body = functionBody(sidepanel, 'scheduleHermesTitleUpgradeCheck');
  assert.match(body, /String\(settings\.sessionId \|\| ''\)\.trim\(\) !== id/);
  assert.match(body, /String\(settings\.sessionTitle \|\| ''\)\.trim\(\) !== adopted/);
  assert.match(body, /sessionRenameEditor/);
});
