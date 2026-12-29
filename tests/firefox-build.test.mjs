import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../dist/firefox/manifest.json', import.meta.url), 'utf8'));

test('Firefox build uses a module background script fallback instead of a Chromium-only service worker', () => {
  assert.deepEqual(manifest.background, {
    scripts: ['background.js'],
    type: 'module',
  });
});

test('Firefox build removes unsupported Chromium permissions while retaining sidebar support', () => {
  assert.equal(manifest.side_panel, undefined);
  assert.equal(manifest.permissions.includes('sidePanel'), false);
  assert.equal(manifest.permissions.includes('offscreen'), false);
  assert.equal(manifest.permissions.includes('debugger'), false);
  assert.equal(manifest.optional_permissions?.includes('audioCapture') || false, false);
  assert.ok(manifest.sidebar_action);
  assert.equal(existsSync(new URL('../dist/firefox/wake-listener.html', import.meta.url)), false);
  assert.equal(existsSync(new URL('../dist/firefox/wake-listener.js', import.meta.url)), false);
});

test('Firefox build declares a stable signed add-on identity for AMO updates', () => {
  assert.equal(manifest.browser_specific_settings?.gecko?.id, 'hermes-browser-extension@abundantbeing.github.io');
  assert.equal(manifest.browser_specific_settings?.gecko?.update_url, undefined);
});


test('Firefox build truthfully declares built-in data consent categories', () => {
  assert.equal(manifest.browser_specific_settings?.gecko?.strict_min_version, '142.0');
  assert.deepEqual(manifest.browser_specific_settings?.gecko?.data_collection_permissions, {
    required: ['websiteContent', 'personalCommunications'],
  });
});

test('Firefox build keeps the panel security policy, with blob frames for file previews and blob media for video and audio', () => {
  const source = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  const policy = manifest.content_security_policy?.extension_pages || '';
  assert.equal(policy, source.content_security_policy.extension_pages);
  assert.match(policy, /frame-src [^;]*\bblob:/);
  assert.match(policy, /media-src 'self' blob:/);
  assert.match(policy, /script-src 'self';/);
});
