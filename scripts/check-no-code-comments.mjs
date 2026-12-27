import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as espree from 'espree';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const COMMENT_FREE_FILES = Object.freeze([
  'extension/lib/activity-icon.css',
  'extension/lib/activity-icon.mjs',
  'extension/lib/activity-pack-settings.mjs',
  'extension/lib/activity-packs.mjs',
  'extension/lib/activity-sprites.mjs',
  'extension/lib/agent-face.mjs',
  'extension/lib/agent-menu.mjs',
  'extension/lib/agent-model-picker.mjs',
  'extension/lib/agent-model-routes.mjs',
  'extension/lib/agent-presence.mjs',
  'extension/lib/agent-profile-dialog.css',
  'extension/lib/agent-profile-editor.mjs',
  'extension/lib/agent-profile-sections.css',
  'extension/lib/agent-profile-sections.mjs',
  'extension/lib/agent-profile-source.mjs',
  'extension/lib/arrow-step.mjs',
  'extension/lib/attach-page-controls.mjs',
  'extension/lib/attachment-limits.mjs',
  'extension/lib/attachment-thumbnail.mjs',
  'extension/lib/backdrop-dither.mjs',
  'extension/lib/backdrop-panel.mjs',
  'extension/lib/backdrop.css',
  'extension/lib/backdrop.mjs',
  'extension/lib/chat-context-header.mjs',
  'extension/lib/chat-only-toggle.mjs',
  'extension/lib/classic-composer.css',
  'extension/lib/classic-history-sheet.css',
  'extension/lib/composer-controls.css',
  'extension/lib/composer-drawer.css',
  'extension/lib/composer-drawer.mjs',
  'extension/lib/composer-float-row.css',
  'extension/lib/composer-float-row.mjs',
  'extension/lib/context-readings.mjs',
  'extension/lib/effort-canvas.mjs',
  'extension/lib/effort-picker-preview.mjs',
  'extension/lib/file-action-icons.mjs',
  'extension/lib/file-preview.mjs',
  'extension/lib/focus-ring.css',
  'extension/lib/group-dialog.css',
  'extension/lib/group-trigger.mjs',
  'extension/lib/history-sheet.mjs',
  'extension/lib/hosted-group-attachments.mjs',
  'extension/lib/message-branch.mjs',
  'extension/lib/message-glyphs.mjs',
  'extension/lib/modal-layer.mjs',
  'extension/lib/model-logos.mjs',
  'extension/lib/model-menu-list.mjs',
  'extension/lib/new-group-dialog.mjs',
  'extension/lib/new-look-bot-mode.css',
  'extension/lib/new-look-model-menu.css',
  'extension/lib/new-look-onboarding.css',
  'extension/lib/new-look-scrollbar.css',
  'extension/lib/new-look-startup.css',
  'extension/lib/new-look-topbar.css',
  'extension/lib/new-look.css',
  'extension/lib/panel-layout.css',
  'extension/lib/panel-style.mjs',
  'extension/lib/pet-cache.mjs',
  'extension/lib/pet-gallery.mjs',
  'extension/lib/pet-identity.mjs',
  'extension/lib/pet-picker.mjs',
  'extension/lib/pet-pixels.mjs',
  'extension/lib/pet-sample.mjs',
  'extension/lib/pet-sheet.mjs',
  'extension/lib/pet-source.mjs',
  'extension/lib/pet-stage.mjs',
  'extension/lib/pet-store.mjs',
  'extension/lib/pet-zip.mjs',
  'extension/lib/pets.css',
  'extension/lib/pets.mjs',
  'extension/lib/pixel-icon-button.css',
  'extension/lib/pixel-icon-button.mjs',
  'extension/lib/profile-key-refusal.mjs',
  'extension/lib/reply-activity.mjs',
  'extension/lib/reply-header.css',
  'extension/lib/reply-header.mjs',
  'extension/lib/room-agent-menu.mjs',
  'extension/lib/room-agents.css',
  'extension/lib/select-cards.mjs',
  'extension/lib/session-delete-dialog.mjs',
  'extension/lib/session-options-controller.mjs',
  'extension/lib/session-options.css',
  'extension/lib/session-options.mjs',
  'extension/lib/session-transcript-export.mjs',
  'extension/lib/settings-visual-cards.css',
  'extension/lib/startup-composer-lock.mjs',
  'extension/lib/startup-look.mjs',
  'extension/lib/steer-delivery.mjs',
  'extension/lib/theme-swatches.mjs',
  'extension/lib/thinking-faces.mjs',
  'extension/lib/thinking-phrases.mjs',
  'extension/lib/video-generation.mjs',
  'extension/lib/wing-dust.mjs',
  'extension/panel-style-boot.js',
]);

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function cssComments(source) {
  const found = [];
  let quote = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '/' && source[i + 1] === '*') {
      found.push(lineOf(source, i));
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
    }
  }
  return found;
}

function scriptComments(source) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', comment: true, loc: true });
  return ast.comments.map((comment) => comment.loc.start.line);
}

export function findComments(file, source) {
  const text = String(source);
  const lines = file.endsWith('.css') ? cssComments(text) : scriptComments(text.replace(/^#!.*/, ''));
  return lines.map((line) => ({ file, line }));
}

export function checkCommentFreeFiles(files = COMMENT_FREE_FILES, read = (file) => fs.readFileSync(path.join(root, file), 'utf8')) {
  const findings = [];
  for (const file of files) {
    let source;
    try {
      source = read(file);
    } catch {
      findings.push({ file, line: 0, missing: true });
      continue;
    }
    findings.push(...findComments(file, source));
  }
  return findings;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const findings = checkCommentFreeFiles();
  if (findings.length) {
    for (const { file, line, missing } of findings) console.error(missing ? `${file}: listed but not found` : `${file}:${line}: code comment`);
    process.exit(1);
  }
  console.log(`No-comment check passed: ${COMMENT_FREE_FILES.length} files.`);
}
