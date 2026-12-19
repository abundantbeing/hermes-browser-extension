import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { COMPANION_STATUS_PATH, COMPANION_PLUGIN_NAME } from '../extension/lib/companion-plugin-status.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const agent = read('guides/agent-setup.md');
const readme = read('README.md');
const llms = read('llms.txt');
const packageScript = read('scripts/package.mjs');
const manifest = JSON.parse(read('extension/manifest.json'));
const pluginManifest = read('companion-plugin/plugin.yaml');
const REPO_INSTALL = 'https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin';
const GUIDE_URL = 'https://github.com/abundantbeing/hermes-browser-extension/blob/main/guides/agent-setup.md';

test('one link sets an agent up: the README gives it, and llms.txt points agents to the guide', () => {
  assert.ok(readme.includes(GUIDE_URL), 'the README shows the link to send');
  assert.ok(agent.includes(GUIDE_URL), 'the guide states its own stable address');
  assert.match(llms, /^# Hermes Browser Extension$/m);
  assert.ok(llms.includes('https://raw.githubusercontent.com/abundantbeing/hermes-browser-extension/main/guides/agent-setup.md'));
  assert.match(readme, /\]\(\.\/llms\.txt\)/);
});

test('the release commands in the guide name the files scripts/package.mjs publishes', () => {
  assert.match(packageScript, /chromium: `hermes-browser-extension-v\$\{version\}-chromium\.tar\.gz`/);
  assert.match(packageScript, /const checksumName = `SHA256SUMS-v\$\{version\}\.txt`;/);
  assert.match(packageScript, /'-C', relativeToRoot\(stageDir\), '\.'/, 'the archive holds the extension at its root, so the folder it is extracted into is the one to load');
  assert.ok(agent.includes('"$base/hermes-browser-extension-$tag-chromium.tar.gz"'));
  assert.ok(agent.includes('"$base/SHA256SUMS-$tag.txt"'));
  assert.match(agent, /sha256sum --ignore-missing -c/);
  assert.match(agent, /There is no Chrome Web Store listing/);
});

test('the release block extracts nothing when a download or the checksum fails', () => {
  const block = agent.split('```bash').map((part) => part.split('```')[0]).find((part) => part.includes('-chromium.tar.gz" -C'));
  assert.ok(block, 'the guide has the release install block');
  const steps = block.slice(block.indexOf('mkdir -p ~/Downloads')).trim().split('\n').map((line) => line.trim());
  const tarIndex = steps.findIndex((line) => line.startsWith('tar -xzf'));
  assert.ok(tarIndex > 0, 'extraction is the last step of the chain');
  assert.equal(tarIndex, steps.length - 1);
  for (const line of steps.slice(0, tarIndex)) assert.ok(line.endsWith('&&'), `"${line}" must gate the steps after it`);
  assert.ok(steps.some((line) => line.startsWith('sha256sum --ignore-missing -c')), 'the checksum check is part of the chain');
});

test('the shortcuts and the plugin status route in the guide are the ones the code uses', () => {
  const commands = JSON.stringify(manifest.commands || {});
  assert.match(commands, /"default":"Alt\+H"/);
  assert.match(agent, /press Alt\+H/);
  assert.match(agent, /Ctrl\+Shift\+H/);
  assert.ok(agent.includes(`http://127.0.0.1:8642${COMPANION_STATUS_PATH}`));
  assert.ok(agent.includes(`"plugin": "${COMPANION_PLUGIN_NAME}"`));
});

test('the guide installs the plugin from the repository and checks its version, because the catalog pin cannot attach Control', () => {
  const step = agent.slice(agent.indexOf('## 6. Optional: Hermes Control'), agent.indexOf('## 7. Confirm'));
  assert.ok(step.includes(`hermes plugins install ${REPO_INSTALL} --enable`));
  assert.ok(step.includes(`hermes -p <profile> plugins install ${REPO_INSTALL} --enable`));
  assert.match(step, /0\.4\.2 or later/);
  assert.match(step, /0\.4\.1 through Hermes 1\.0\.7/);
  assert.doesNotMatch(step, /^hermes plugins install hermes-browser-extension --enable$/m, 'no catalog install as a command line');
  const floor = /^requires_hermes: ">=(\d+\.\d+)"$/m.exec(pluginManifest)?.[1];
  assert.equal(floor, '0.22');
  assert.match(agent, /\| Older than 0\.22 \|/);
});

test('the guide never prints the key: every command that sends it reads it inside the command', () => {
  for (const line of agent.split('\n').filter((text) => /Authorization: Bearer/.test(text))) {
    assert.match(line, /\$\(hermes config get API_SERVER_KEY --raw \| tr -d '\\n'\)/, line);
  }
  assert.match(agent, /never print it in your own output/);
});

test('every failure the panel names has a row in the guide', () => {
  const failures = agent.slice(agent.indexOf('## 8. If something fails'), agent.indexOf('## Checklist'));
  const english = read('extension/lib/locales/en.mjs');
  for (const key of ['browser_control.plugin_store_detail', 'browser_control.socket_refused_detail']) {
    const message = new RegExp(`"${key.replace('.', '\\.')}": "([^"]+)"`).exec(english)?.[1] || '';
    const opening = message.split(/[,.]/)[0];
    assert.ok(opening && failures.includes(opening), `${key}: ${opening}`);
  }
});
