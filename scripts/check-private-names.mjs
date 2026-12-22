import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const PRIVATE_NAMES = Object.freeze([String.fromCharCode(105, 114, 105, 115)]);

export function privateNamePattern(names = PRIVATE_NAMES) {
  const words = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![A-Za-z0-9])(?:${words.join('|')})(?![A-Za-z0-9])`, 'i');
}

function isBinary(buffer) {
  return buffer.subarray(0, Math.min(buffer.length, 8000)).includes(0);
}

export function findPrivateNames(files, { read = (file) => fs.readFileSync(path.join(root, file)), names = PRIVATE_NAMES } = {}) {
  const pattern = privateNamePattern(names);
  const findings = [];
  for (const file of files) {
    if (pattern.test(file)) findings.push({ file, line: 0 });
    let buffer;
    try {
      buffer = read(file);
    } catch {
      continue;
    }
    if (!buffer || isBinary(Buffer.from(buffer))) continue;
    const lines = String(buffer).split('\n');
    lines.forEach((text, index) => {
      if (pattern.test(text)) findings.push({ file, line: index + 1 });
    });
  }
  return findings;
}

export function trackedFiles(dir = root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: dir, encoding: 'utf8' }).split('\0').filter(Boolean);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const findings = findPrivateNames(trackedFiles());
  if (findings.length) {
    for (const { file, line } of findings) console.error(`${file}${line ? `:${line}` : ''}: a private project name appears here`);
    process.exit(1);
  }
  console.log('Private-name check passed.');
}
