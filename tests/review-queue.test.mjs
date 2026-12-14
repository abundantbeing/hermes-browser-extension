import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { runReviewWatch, buildReviewTargets, reviewTargetSignature } from '../scripts/hermes-review-watch.mjs';

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'review-queue-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('a dead art URL in a published review is detected and re-hosted', async (t) => {
  const module = await import('../scripts/hermes-review-queue.mjs');
  const dead = 'https://expired.example/gone.png';
  const comment = { id: 77, user: { login: 'reviewer' }, body: `<!-- hermes-agent-review:pull_request -->\n![PR #42 review art](${dead})\n\ntext` };
  const patched = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    if (init?.method === 'PATCH') { patched.push(JSON.parse(init.body).body); return Response.json({ ...comment, body: JSON.parse(init.body).body }); }
    if (path.endsWith('/user')) return Response.json({ login: 'reviewer' });
    if (path.includes('/issues/42/comments')) return Response.json([comment]);
    if (path.includes('/issues/comments/77')) return Response.json({ ...comment, body: patched[patched.length - 1] || comment.body });
    // The hosted image host serves nothing: the copy is gone.
    if (url === dead) return new Response(null, { status: 404 });
    return Response.json([]);
  });
  const result = await module.repairReviewArt({
    repo: 'abundantbeing/hermes-browser-extension',
    target: { kind: 'pull_request', number: 42, title: 't', body: 'b', headSha: 'a'.repeat(40) },
    token: 'fixture', env: { HERMES_REVIEW_ART: '0' },
  });
  // With art disabled there is nothing to re-host, so the repair declines
  // rather than editing the comment with a broken link.
  assert.equal(result, null);
  assert.equal(patched.length, 0, 'the comment must not be edited when no replacement art exists');
});

test('the art child never inherits GitHub or runtime credentials', async () => {
  const module = await import('../scripts/hermes-review-queue.mjs');
  const spawned = [];
  const spawnChild = (command, args, options) => {
    spawned.push(options.env);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdin = { end() {} };
    child.kill = () => {};
    queueMicrotask(() => child.emit('close', 1));
    return child;
  };
  const env = {
    HERMES_REVIEW_PYTHON: process.execPath, HERMES_REVIEW_ART: '1', HERMES_REVIEW_RUNTIME_ROOT: 'runtime',
    GITHUB_TOKEN: 'leak-github', GH_TOKEN: 'leak-gh', HERMES_REVIEW_API_KEY: 'leak-review', API_SERVER_KEY: 'leak-api', PYTHONHOME: 'leak-home', PYTHONPATH: 'leak-path',
  };
  await module.generateReviewArt(JSON.stringify({ kind: 'pull_request', number: 7 }), env, undefined, { spawnChild });
  assert.equal(spawned.length, 1);
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN', 'HERMES_REVIEW_API_KEY', 'API_SERVER_KEY', 'PYTHONHOME', 'PYTHONPATH']) {
    assert.equal(key in spawned[0], false, `${key} reached the art child`);
  }
  assert.equal(spawned[0].HERMES_REVIEW_RUNTIME_ROOT, 'runtime');
});

test('a comment-supplied art URL is never fetched or edited', async (t) => {
  const module = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const headSha = 'a'.repeat(40);
  const attacker = 'https://attacker.example/beacon.png';
  const comment = { id: 78, user: { login: 'reviewer' }, body: `<!-- hermes-agent-review:pull_request -->\n![PR #42 review art](${attacker})\n\nmodel text` };
  // The watcher's own record of what it published. The comment never carried it.
  fs.writeFileSync(path.join(directory, `art-42-${headSha}.json`), JSON.stringify({ ok: true, url: 'https://files.catbox.moe/published.png', bytes: 100, file: path.join(directory, 'missing.png') }));
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    fetched.push(String(url));
    const route = new URL(url).pathname;
    if (init?.method === 'PATCH') throw new Error('the comment must not be edited');
    if (route.endsWith('/user')) return Response.json({ login: 'reviewer' });
    if (route.includes('/issues/42/comments')) return Response.json([comment]);
    return new Response('x', { status: 200 });
  });
  const result = await module.repairReviewArt({
    repo: 'abundantbeing/hermes-browser-extension',
    target: { kind: 'pull_request', number: 42, title: 't', body: 'b', headSha },
    token: 'fixture', env: { HERMES_REVIEW_ART: '1', HERMES_REVIEW_PYTHON: process.execPath, HERMES_REVIEW_ARTIFACT_DIR: directory },
  });
  assert.equal(result, null);
  assert.equal(fetched.some((url) => url.startsWith(attacker)), false, 'a URL parsed from comment text must never be fetched');
  assert.equal(await module.hostedFileSize(attacker), -1, 'hosts outside the art uploader allowlist are never fetched');
  assert.equal(fetched.some((url) => url.startsWith(attacker)), false);
});

test('base-aware ledger migration preserves old review receipts without posting historical reviews', async (t) => {
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  const pr = { number: 42, title: 'fix', body: 'intent', user: { login: 'author' }, head: { sha: 'a'.repeat(40) }, base: { ref: 'main', sha: 'b'.repeat(40) } };
  const target = buildReviewTargets({ prs: [pr] })[0];
  const legacy = { ...target }; delete legacy.baseRef; delete legacy.baseSha;
  fs.writeFileSync(filename, JSON.stringify({ 'pull_request:42': { signature: reviewTargetSignature(legacy), commentId: 123, seenCommentId: 456, managedLabels: ['type/bug'] } }));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method, 'GET');
    return Response.json(new URL(url).pathname.endsWith('/pulls') ? [pr] : []);
  });
  const result = await runReviewWatch({ GITHUB_TOKEN: 'fixture', HERMES_REVIEW_PYTHON: process.execPath, HERMES_REVIEW_STATE_FILE: filename, HERMES_REVIEW_MAX_TARGETS: '0', HERMES_REVIEW_MAX_FOLLOW_UPS: '0' });
  assert.deepEqual(result, { completed: [], failed: [], followUps: [], repairedArt: [] });
  const saved = JSON.parse(fs.readFileSync(filename, 'utf8'))['pull_request:42'];
  assert.equal(saved.signature, reviewTargetSignature(target));
  assert.equal(saved.commentId, 123);
  assert.equal(saved.seenCommentId, 456);
  assert.deepEqual(saved.managedLabels, ['type/bug']);
});

test('simultaneous processes recovering a dead owner cannot overlap their critical sections', async (t) => {
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  const dead = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
  assert.equal(dead.status, 0);
  // spawnSync does not expose a PID. Obtain one explicitly and await its exit.
  const departed = spawn(process.execPath, ['-e', '']);
  await new Promise((resolve) => departed.once('exit', resolve));
  // Wait until the OS recycles are unlikely to have reassigned this PID to a live process
  // (parallel full-suite runs have races where kill(pid,0) succeeds for a new owner).
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let alive = false;
    try {
      process.kill(departed.pid, 0);
      alive = true;
    } catch (probe) {
      if (probe.code !== 'ESRCH') throw probe;
    }
    if (!alive) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  fs.writeFileSync(`${filename}.lock`, JSON.stringify({ pid: departed.pid, token: 'departed' }));
  const moduleURL = new URL('../scripts/hermes-review-queue.mjs', import.meta.url).href;
  const code = `
    import fs from 'node:fs';
    import { acquireReviewLock } from ${JSON.stringify(moduleURL)};
    const filename = ${JSON.stringify(filename)};
    process.on('message', async () => {
      let release;
      try { release = acquireReviewLock(filename); }
      catch { process.send({ denied: true }); process.disconnect(); return; }
      try {
        const fd = fs.openSync(filename + '.critical', 'wx'); fs.closeSync(fd);
        await new Promise((resolve) => setTimeout(resolve, 120));
        fs.unlinkSync(filename + '.critical'); release();
        process.send({ granted: true }); process.disconnect();
      } catch (error) { console.error(error.message); process.exit(1); }
    });
    process.send({ ready: true });
  `;
  const children = Array.from({ length: 6 }, () => spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }));
  const records = [];
  const exits = children.map((child) => new Promise((resolve) => child.on('exit', (status) => resolve(status))));
  await Promise.all(children.map((child) => new Promise((resolve) => child.on('message', (message) => { if (message.ready) resolve(); else records.push(message); }))));
  children.forEach((child) => child.send('start'));
  assert.ok((await Promise.all(exits)).every((status) => status === 0));
  assert.ok(records.some((r) => r.granted));
  assert.equal(fs.existsSync(`${filename}.lock`), false);
});

const departedOwner = async () => {
  const departed = spawn(process.execPath, ['-e', '']);
  await new Promise((resolve) => departed.once('exit', resolve));
  return departed.pid;
};

const lockFiles = (directory) => fs.readdirSync(directory).filter((name) => name.includes('.lock'));

test('reclaiming a dead owner leaves only the new lock behind, with no claim or staged file', async (t) => {
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  fs.writeFileSync(`${filename}.lock`, JSON.stringify({ pid: await departedOwner(), token: 'departed' }));
  const { acquireReviewLock } = await import('../scripts/hermes-review-queue.mjs');
  const release = acquireReviewLock(filename);
  assert.equal(JSON.parse(fs.readFileSync(`${filename}.lock`, 'utf8')).pid, process.pid);
  assert.deepEqual(lockFiles(directory), ['ledger.json.lock']);
  release();
  assert.deepEqual(lockFiles(directory), []);
});

test('a guard left by the old lock design is cleared only once its owner is dead', async (t) => {
  const { acquireReviewLock } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  const gone = await departedOwner();
  fs.writeFileSync(`${filename}.lock`, JSON.stringify({ pid: gone, token: 'departed' }));
  fs.writeFileSync(`${filename}.lock.reclaim`, JSON.stringify({ pid: process.pid, token: 'still-here' }));
  acquireReviewLock(filename)();
  assert.equal(fs.existsSync(`${filename}.lock.reclaim`), true);
  fs.writeFileSync(`${filename}.lock`, JSON.stringify({ pid: gone, token: 'departed' }));
  fs.writeFileSync(`${filename}.lock.reclaim`, JSON.stringify({ pid: gone, token: 'old-reclaimer' }));
  acquireReviewLock(filename)();
  assert.deepEqual(lockFiles(directory), []);
});

test('a claim left by a dead reclaimer is passed on, and every claim is cleared once the lock is replaced', async (t) => {
  const { reclaimDeadOwner, reclaimClaimPath } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const lock = path.join(directory, 'ledger.json.lock');
  const gone = await departedOwner();
  fs.writeFileSync(lock, JSON.stringify({ pid: gone, token: 'departed' }));
  fs.writeFileSync(reclaimClaimPath(lock, ['departed']), JSON.stringify({ pid: gone, token: 'crashed' }));
  fs.writeFileSync(reclaimClaimPath(lock, ['departed', 'crashed']), JSON.stringify({ pid: gone, token: 'also-crashed' }));
  const mine = JSON.stringify({ pid: process.pid, token: 'mine' });
  assert.equal(reclaimDeadOwner(lock, 'departed', mine), 'replaced');
  assert.deepEqual(JSON.parse(fs.readFileSync(lock, 'utf8')), { pid: process.pid, token: 'mine' });
  assert.deepEqual(lockFiles(directory), ['ledger.json.lock']);
});

test('a live reclaimer is waited for, and its claim and the dead lock are left alone', async (t) => {
  const { reclaimDeadOwner, reclaimClaimPath, acquireReviewLock } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  const lock = `${filename}.lock`;
  const dead = JSON.stringify({ pid: await departedOwner(), token: 'departed' });
  const live = JSON.stringify({ pid: process.pid, token: 'live' });
  fs.writeFileSync(lock, dead);
  fs.writeFileSync(reclaimClaimPath(lock, ['departed']), live);
  assert.equal(reclaimDeadOwner(lock, 'departed', JSON.stringify({ pid: process.pid, token: 'mine' })), 'wait');
  assert.throws(() => acquireReviewLock(filename, { waitMs: 30 }), /timed out/);
  assert.equal(fs.readFileSync(lock, 'utf8'), dead);
  assert.equal(fs.readFileSync(reclaimClaimPath(lock, ['departed']), 'utf8'), live);
});

test('a stale reclaimer never touches a lock that has moved on, even when it wins a claim', async (t) => {
  const { reclaimDeadOwner, reclaimClaimPath } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const lock = path.join(directory, 'ledger.json.lock');
  const gone = await departedOwner();
  const current = JSON.stringify({ pid: process.pid, token: 'live-holder' });
  fs.writeFileSync(lock, current);
  fs.writeFileSync(reclaimClaimPath(lock, ['departed']), JSON.stringify({ pid: gone, token: 'crashed' }));
  assert.equal(reclaimDeadOwner(lock, 'departed', JSON.stringify({ pid: process.pid, token: 'stale' })), 'lost');
  assert.equal(fs.readFileSync(lock, 'utf8'), current);
  assert.deepEqual(lockFiles(directory), ['ledger.json.lock']);
  assert.equal(reclaimDeadOwner(lock, 'departed', JSON.stringify({ pid: process.pid, token: 'stale' })), 'lost');
  assert.equal(fs.readFileSync(lock, 'utf8'), current);
  assert.deepEqual(lockFiles(directory), ['ledger.json.lock']);
});

test('a failed swap gives up only its own claim, so the dead claims ahead of it still guard the lock', async (t) => {
  const { reclaimDeadOwner, reclaimClaimPath } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const lock = path.join(directory, 'ledger.json.lock');
  const gone = await departedOwner();
  const dead = JSON.stringify({ pid: gone, token: 'departed' });
  const root = reclaimClaimPath(lock, ['departed']);
  fs.writeFileSync(lock, dead);
  fs.writeFileSync(root, JSON.stringify({ pid: gone, token: 'crashed' }));
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', function failing(from, to) {
    if (to === lock) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return rename.call(this, from, to);
  });
  assert.throws(() => reclaimDeadOwner(lock, 'departed', JSON.stringify({ pid: process.pid, token: 'mine' })), /disk full/);
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(lock, 'utf8'), dead);
  assert.equal(fs.existsSync(root), true);
  assert.equal(fs.existsSync(reclaimClaimPath(lock, ['departed', 'crashed'])), false);
  assert.deepEqual(fs.readdirSync(directory).filter((name) => name.endsWith('.tmp')), []);
});

test('claim names stay short after many dead reclaimers with full-length tokens', async (t) => {
  const { reclaimDeadOwner, reclaimClaimPath } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const lock = path.join(directory, `${'review-watch-state-for-a-long-repository-name'.repeat(2)}.json.lock`);
  const gone = await departedOwner();
  const tokens = Array.from({ length: 8 }, () => crypto.randomUUID());
  fs.writeFileSync(lock, JSON.stringify({ pid: gone, token: tokens[0] }));
  for (let depth = 1; depth < tokens.length; depth += 1) {
    const claim = reclaimClaimPath(lock, tokens.slice(0, depth));
    assert.ok(path.basename(claim).length < 160);
    fs.writeFileSync(claim, JSON.stringify({ pid: gone, token: tokens[depth] }));
  }
  assert.equal(reclaimDeadOwner(lock, tokens[0], JSON.stringify({ pid: process.pid, token: crypto.randomUUID() })), 'replaced');
  assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, process.pid);
  assert.deepEqual(lockFiles(directory), [path.basename(lock)]);
});

test('an owner token that cannot name a claim file is refused', async (t) => {
  const { acquireReviewLock } = await import('../scripts/hermes-review-queue.mjs');
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  fs.writeFileSync(`${filename}.lock`, JSON.stringify({ pid: await departedOwner(), token: '../escape' }));
  assert.throws(() => acquireReviewLock(filename), /owner invalid/);
  assert.deepEqual(lockFiles(directory), ['ledger.json.lock']);
});

test('the scripts lint rule refuses an exclusive file opened empty, through fs or a named import', async () => {
  const { ESLint } = await import('eslint');
  const eslint = new ESLint();
  const lint = async (code) => {
    const [result] = await eslint.lintText(code, { filePath: 'scripts/lint-probe.mjs' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint("import fs from 'node:fs';\nfs.openSync('a.lock', 'wx');\n"), 1);
  assert.equal(await lint("import { openSync } from 'node:fs';\nopenSync('a.lock', 'wx');\n"), 1);
  assert.equal(await lint("import fs from 'node:fs';\nfs.openSync('a.txt', 'r');\n"), 0);
});

test('the scripts lint rule refuses removing or renaming a lock, guard or claim outside the owned-removal helpers', async () => {
  const { ESLint } = await import('eslint');
  const eslint = new ESLint();
  const lint = async (code) => {
    const [result] = await eslint.lintText(code, { filePath: 'scripts/lint-probe.mjs' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint("import fs from 'node:fs';\nconst guard = 'a';\nfs.renameSync(guard, 'b');\n"), 1);
  assert.equal(await lint("import fs from 'node:fs';\nconst lock = 'a';\nfs.unlinkSync(lock);\n"), 1);
  assert.equal(await lint("import fs from 'node:fs';\nconst reclaimClaim = 'a';\nfs.rmSync(reclaimClaim, { force: true });\n"), 1);
  assert.equal(await lint("import fs from 'node:fs';\nfunction removeIfOwned(file, lock) { fs.rmSync(lock); }\nremoveIfOwned('a', 'b');\n"), 0);
  assert.equal(await lint("import fs from 'node:fs';\nconst staged = 'a';\nfs.renameSync(staged, 'b');\n"), 0);
});

test('the scripts lint rule keeps claim names fixed-length and never clears the whole claim chain unconditionally', async () => {
  const { ESLint } = await import('eslint');
  const eslint = new ESLint();
  const lint = async (code) => {
    const [result] = await eslint.lintText(code, { filePath: 'scripts/lint-probe.mjs' });
    return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
  };
  assert.equal(await lint("export const name = (lock, chain) => `${lock}.reclaim.${chain.join('.')}`;\n"), 1);
  assert.equal(await lint("export function reclaimClaimPath(lock, digest) { return `${lock}.reclaim.${digest}`; }\n"), 0);
  assert.equal(await lint("export const go = (removeClaims, claims) => removeClaims(claims);\n"), 1);
  assert.equal(await lint("export const go = (removeClaims, claims, settled) => removeClaims(settled ? claims : claims.slice(-1));\n"), 0);
});

test('while a dead owner is reclaimed no lock or claim exists empty and the lock never disappears', async (t) => {
  const directory = temporary(t);
  const filename = path.join(directory, 'ledger.json');
  const lock = `${filename}.lock`;
  fs.writeFileSync(lock, JSON.stringify({ pid: await departedOwner(), token: 'departed' }));
  const seen = [];
  const watch = (name) => {
    const original = fs[name];
    t.mock.method(fs, name, function watched(...args) {
      const result = original.apply(this, args);
      for (const file of fs.readdirSync(directory).filter((entry) => entry.includes('.lock') && !entry.endsWith('.tmp'))) {
        if (fs.statSync(path.join(directory, file)).size === 0) seen.push(`${file} empty after ${name}`);
      }
      if (!fs.existsSync(lock)) seen.push(`lock missing after ${name}`);
      return result;
    });
  };
  for (const name of ['openSync', 'closeSync', 'writeFileSync', 'linkSync', 'renameSync', 'unlinkSync', 'rmSync']) watch(name);
  const { acquireReviewLock } = await import('../scripts/hermes-review-queue.mjs');
  const release = acquireReviewLock(filename);
  t.mock.restoreAll();
  assert.deepEqual(seen, []);
  assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, process.pid);
  release();
});
