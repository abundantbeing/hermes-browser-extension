import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const releaseBlock = agent.split('```bash').map((part) => part.split('```')[0]).find((part) => part.includes('-chromium.tar.gz" -C'));

test('the release block extracts nothing when a download or the checksum fails, and swaps a fresh folder in at the same path', () => {
  assert.ok(releaseBlock, 'the guide has the release install block');
  const steps = releaseBlock.slice(releaseBlock.indexOf('mkdir -p ~/Downloads')).trim().split('\n').map((line) => line.trim());
  for (const line of steps.slice(0, -1)) assert.ok(line.endsWith('&&'), `"${line}" must gate the steps after it`);
  const checkIndex = steps.findIndex((line) => line.startsWith('sha256sum --ignore-missing -c'));
  const tarIndex = steps.findIndex((line) => line.startsWith('tar -xzf'));
  const swapIndex = steps.findIndex((line) => line.startsWith('{ mv ~/hermes-browser-extension.new ~/hermes-browser-extension ||'));
  assert.ok(checkIndex > 0, 'the checksum check is part of the chain');
  assert.ok(tarIndex > checkIndex, 'extraction comes after the checksum check');
  assert.ok(steps[tarIndex].endsWith('-C ~/hermes-browser-extension.new &&'), 'the release is extracted into a fresh folder');
  assert.ok(swapIndex > tarIndex, 'the fresh folder is moved to the path Chrome loads after extraction');
  for (const line of steps.slice(0, checkIndex)) assert.doesNotMatch(line, /rm -rf|mv /, `"${line}" changes nothing before the check`);
  const oldRemovals = steps.map((line, index) => [line, index]).filter(([line]) => /rm -rf ~\/hermes-browser-extension\.old/.test(line));
  for (const [line, index] of oldRemovals) {
    assert.ok(index === steps.length - 1 || /\[ ! -e ~\/hermes-browser-extension \] \|\|/.test(line), `"${line}" removes the previous folder only after the swap, or when the current folder replaces it`);
  }
});

function runReleaseBlock(archiveFiles, { tamper = false, existing = null, previous = null, failSwap = false, retry = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'release-block-'));
  try {
    const home = join(root, 'home');
    const bin = join(root, 'bin');
    const served = join(root, 'served');
    const stage = join(root, 'stage');
    for (const dir of [home, bin, served, stage]) mkdirSync(dir, { recursive: true });
    for (const [name, body] of Object.entries(archiveFiles)) writeFileSync(join(stage, name), body);
    const archive = join(served, 'hermes-browser-extension-v9.9.9-chromium.tar.gz');
    const packed = spawnSync('tar', ['-czf', archive, '-C', stage, '.'], { encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    const sum = spawnSync('sha256sum', ['hermes-browser-extension-v9.9.9-chromium.tar.gz'], { cwd: served, encoding: 'utf8' });
    assert.equal(sum.status, 0, sum.stderr);
    writeFileSync(join(served, 'SHA256SUMS-v9.9.9.txt'), sum.stdout);
    if (tamper) writeFileSync(archive, 'not the published archive');
    for (const [name, files] of [['hermes-browser-extension', existing], ['hermes-browser-extension.old', previous]]) {
      if (!files) continue;
      const folder = join(home, name);
      mkdirSync(folder);
      for (const [file, body] of Object.entries(files)) writeFileSync(join(folder, file), body);
    }
    const realMv = spawnSync('sh', ['-c', 'command -v mv'], { encoding: 'utf8' }).stdout.trim();
    const mv = join(bin, 'mv');
    writeFileSync(mv, [
      '#!/bin/sh',
      `if [ -e "${join(root, 'fail-swap')}" ]; then case "$1" in *.new) exit 1 ;; esac; fi`,
      `exec "${realMv}" "$@"`,
      '',
    ].join('\n'));
    chmodSync(mv, 0o755);
    if (failSwap) writeFileSync(join(root, 'fail-swap'), '');
    const curl = join(bin, 'curl');
    writeFileSync(curl, [
      '#!/bin/sh',
      'for last in "$@"; do :; done',
      'case "$1" in',
      `  -fsSLI) printf '%s' 'https://github.com/example/releases/tag/v9.9.9' ;;`,
      `  -fsSLO) cp "${served}/$(basename "$last")" . ;;`,
      '  *) exit 2 ;;',
      'esac',
      '',
    ].join('\n'));
    chmodSync(curl, 0o755);
    const runBlock = () => spawnSync('bash', ['-c', releaseBlock], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` },
    });
    const first = runBlock();
    let run = first;
    if (retry) {
      rmSync(join(root, 'fail-swap'), { force: true });
      run = runBlock();
    }
    const folder = join(home, 'hermes-browser-extension');
    return {
      firstStatus: first.status,
      status: run.status,
      output: `${run.stdout}${run.stderr}`,
      files: existsSync(folder) ? readdirSync(folder).sort() : null,
      manifest: existsSync(join(folder, 'manifest.json')) ? readFileSync(join(folder, 'manifest.json'), 'utf8') : null,
      leftovers: readdirSync(home).filter((name) => name.startsWith('hermes-browser-extension.')).sort(),
      previous: existsSync(join(home, 'hermes-browser-extension.old')) ? readdirSync(join(home, 'hermes-browser-extension.old')).sort() : null,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const canRunReleaseBlock = ['bash', 'tar', 'sha256sum'].every((tool) => spawnSync(tool, ['--version']).status === 0);

test('running the release block installs, updates without leaving old files, and changes nothing when the checksum fails', { skip: !canRunReleaseBlock }, () => {
  const release = { 'manifest.json': '{"version":"9.9.9"}', 'sidepanel.js': 'new' };

  const fresh = runReleaseBlock(release);
  assert.equal(fresh.status, 0, fresh.output);
  assert.deepEqual(fresh.files, ['manifest.json', 'sidepanel.js']);
  assert.deepEqual(fresh.leftovers, []);

  const update = runReleaseBlock(release, { existing: { 'manifest.json': '{"version":"0.0.1"}', 'removed-in-new-release.js': 'old' } });
  assert.equal(update.status, 0, update.output);
  assert.deepEqual(update.files, ['manifest.json', 'sidepanel.js'], 'no file of the older release is left behind');
  assert.equal(update.manifest, '{"version":"9.9.9"}');
  assert.deepEqual(update.leftovers, []);

  const tampered = runReleaseBlock(release, { tamper: true, existing: { 'manifest.json': '{"version":"0.0.1"}', 'kept.js': 'old' } });
  assert.notEqual(tampered.status, 0, 'a checksum that does not match stops the block');
  assert.deepEqual(tampered.files, ['kept.js', 'manifest.json'], 'the installed folder is untouched');
  assert.equal(tampered.manifest, '{"version":"0.0.1"}');
  assert.deepEqual(tampered.leftovers, [], 'nothing was extracted');
});

test('the release block keeps the previous folder until the swap succeeds and puts it back when the swap fails', { skip: !canRunReleaseBlock }, () => {
  const release = { 'manifest.json': '{"version":"9.9.9"}', 'sidepanel.js': 'new' };
  const installed = { 'manifest.json': '{"version":"0.0.1"}', 'kept.js': 'old' };

  const failedSwap = runReleaseBlock(release, { existing: installed, failSwap: true });
  assert.notEqual(failedSwap.status, 0, 'a failed swap stops the block');
  assert.deepEqual(failedSwap.files, ['kept.js', 'manifest.json'], 'the previous folder is moved back into place');
  assert.equal(failedSwap.manifest, '{"version":"0.0.1"}');
  assert.equal(failedSwap.previous, null);

  const retried = runReleaseBlock(release, { existing: installed, failSwap: true, retry: true });
  assert.notEqual(retried.firstStatus, 0);
  assert.equal(retried.status, 0, retried.output);
  assert.deepEqual(retried.files, ['manifest.json', 'sidepanel.js']);
  assert.deepEqual(retried.leftovers, []);

  const interrupted = { 'manifest.json': '{"version":"0.0.1"}', 'kept.js': 'old' };
  const tamperedAfterInterrupt = runReleaseBlock(release, { tamper: true, previous: interrupted });
  assert.notEqual(tamperedAfterInterrupt.status, 0);
  assert.equal(tamperedAfterInterrupt.files, null);
  assert.deepEqual(tamperedAfterInterrupt.previous, ['kept.js', 'manifest.json'], 'a failed checksum leaves the previous folder alone');

  const failedSwapAfterInterrupt = runReleaseBlock(release, { previous: interrupted, failSwap: true });
  assert.notEqual(failedSwapAfterInterrupt.status, 0);
  assert.deepEqual(failedSwapAfterInterrupt.files, ['kept.js', 'manifest.json'], 'the previous folder is put back even when it was left by an earlier run');

  const retryAfterInterrupt = runReleaseBlock(release, { previous: interrupted });
  assert.equal(retryAfterInterrupt.status, 0, retryAfterInterrupt.output);
  assert.deepEqual(retryAfterInterrupt.files, ['manifest.json', 'sidepanel.js']);
  assert.deepEqual(retryAfterInterrupt.leftovers, []);

  const staleOld = runReleaseBlock(release, { existing: installed, previous: { 'stale.js': 'stale' } });
  assert.equal(staleOld.status, 0, staleOld.output);
  assert.deepEqual(staleOld.files, ['manifest.json', 'sidepanel.js'], 'a stale previous folder is not nested inside the new one');
  assert.deepEqual(staleOld.leftovers, []);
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
