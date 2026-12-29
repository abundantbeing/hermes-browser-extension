import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sidepanel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');

test('the Hermes Web button opens the chat on screen when Hermes already has it', () => {
  assert.match(sidepanel, /function hermesWebChatId\(\) \{\s*if \(activeGroupProjection\) return '';\s*if \(!messages\.some\(\(message\) => message\?\.role === 'assistant'\)\) return '';/);
  assert.match(sidepanel, /if \(isUnsavedBrowserDraftSession\(\{ sessionId, sessions: availableSessions \}\)\) return '';\s*return sessionId;\s*\}/);
  assert.match(sidepanel, /opener: hermesWebOpener\(\),\s*sessionId: hermesWebChatId\(\),/);
});

test('nothing is awaited before the permission request, so the click still counts', () => {
  const start = sidepanel.indexOf('async function openHermesWeb()');
  const body = sidepanel.slice(start, sidepanel.indexOf('const result = await openHermesWebapp(', start));
  assert.doesNotMatch(body, /await /);
});
