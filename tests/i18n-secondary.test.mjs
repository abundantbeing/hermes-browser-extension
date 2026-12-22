import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('permission status composites translate fixed copy without translating runtime errors', () => {
  const source = read('extension/request-permissions.js');
  assert.match(source, /import \{[^}]*\bt\b[^}]*\} from '\.\/lib\/i18n\.mjs';/s);
  assert.match(source, /t\('permissions\.state',\s*\{\s*state\s*\}\)/);
  assert.match(source, /t\('permissions\.not_granted',\s*\{\s*error:/);
  assert.doesNotMatch(source, /translateUiText\(`[^`]*\$\{error/s);
});

test('voice status composites preserve transcript and runtime error values', () => {
  const source = read('extension/voice-dictation.js');
  assert.match(source, /import \{[^}]*\bt\b[^}]*\} from '\.\/lib\/i18n\.mjs';/s);
  for (const key of [
    'voice.browser.preview',
    'voice.browser.stopped',
    'voice.transcript_sent',
    'voice.browser.start_failed',
    'voice.browser.stop_failed',
    'voice.transcription_failed',
    'voice.permission_blocked',
    'voice.start_failed',
    'voice.settings_load_failed',
  ]) {
    assert.match(source, new RegExp(`t\\('${escapeRegExp(key)}',\\s*\\{`), key);
  }
  assert.doesNotMatch(source, /translateUiText\(`[^`]*\$\{(?:error|transcript|preview)/s);
});

test('locale subscribers rerender application-owned dynamic regions without touching external values', () => {
  const sidepanel = read('extension/sidepanel.js');
  assert.match(sidepanel, /subscribeLocale\(\(\) => \{[\s\S]*renderGatewayHelp\(\);[\s\S]*renderContextScopeControls\(\);[\s\S]*renderTaskStack\(\);[\s\S]*\}\);/);
  for (const source of [sidepanel]) {
    assert.match(source, /const key = routingSupported \? 'assist\.routing\.exact' : 'assist\.routing\.fallback'/);
    assert.match(source, /const localized = t\(key\)/);
    assert.match(source, /ASSIST_ROUTING_FALLBACK_ENGLISH/);
  }
});

test('the + menu no longer carries a separate pick-element button or its strings', () => {
  const sidepanel = read('extension/sidepanel.js');
  const english = read('extension/lib/locales/en.mjs');
  assert.doesNotMatch(sidepanel, /function setPickButtonState\(/);
  for (const key of ['ui.pick.page.element', 'page_comments.pick_menu', 'picker.picking_element', 'picker.pick_different', 'ui.clear.picked.element']) {
    assert.equal(english.includes(`"${key}"`), false, key);
  }
});

test('Sidepanel status rendering never reverse-translates runtime errors, tab titles, URLs, or session truth', () => {
  const sidepanel = read('extension/sidepanel.js');
  assert.doesNotMatch(sidepanel, /error\?\.message \|\| String\(error\)\);/);
  assert.doesNotMatch(sidepanel, /error\?\.message \|\| String\(error\)\)\)\)/);
  assert.match(sidepanel, /diagnostic\.kind === 'unknown' \? diagnostic\.detail : translateUiText\(diagnostic\.detail\)/);
  assert.match(sidepanel, /tab\.title \|\| translateUiText\('Restricted page'\)[\s\S]*translateTitle: false, translateDetail: false/);
  assert.match(sidepanel, /session\.sourceLabel \|\| session\.source \|\| 'Hermes'[\s\S]*translateDetail: false/);
  assert.match(sidepanel, /t\('status\.profile_switch_unavailable', \{ error:/);
});

