import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  ATTACHMENT_PIXEL_ICONS,
  COMMAND_PIXEL_ICONS,
  PIXEL_UI_ICONS,
  commandPixelIcon,
  installPixelIconTips,
  pixelUiIcon,
  setPixelIconButton,
  setPixelIconLabel,
} from '../extension/lib/pixel-icon-button.mjs';
import { BUILTIN_COMMANDS } from '../extension/lib/commands.mjs';
import { createI18nRuntime } from '../extension/lib/i18n.mjs';
import { SUPPORTED_LOCALES, loadLocaleMessages } from '../extension/lib/i18n-registry.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('extension/sidepanel.html');
const panelSource = read('extension/sidepanel.js');
const PIXEL_DIR = 'extension/assets/icons/pixel';
const innerOf = (svg) => svg.trim().replace(/^<svg[^>]*>|<\/svg>$/g, '').replace(/><\/path>/g, '/>').replace(/>\s+</g, '><').trim();
const vendored = new Map(readdirSync(new URL(`../${PIXEL_DIR}`, import.meta.url))
  .filter((name) => name.endsWith('.svg'))
  .map((name) => [innerOf(read(`${PIXEL_DIR}/${name}`)), name.replace(/\.svg$/, '')]));
const vendoredOrDrawn = new Map([...vendored, ...readdirSync(new URL(`../${PIXEL_DIR}/drawn`, import.meta.url))
  .filter((name) => name.endsWith('.svg'))
  .map((name) => [innerOf(read(`${PIXEL_DIR}/drawn/${name}`)), name.replace(/\.svg$/, '')])]);
const panel = () => new JSDOM(html).window.document;
const locales = await Promise.all(SUPPORTED_LOCALES.map(async (locale) => [locale.id, await loadLocaleMessages(locale.id)]));

const ICON_ONLY = Object.freeze({
  createSessionButton: 'plus',
  refreshSessionsButton: 'reload',
  newProjectButton: 'folder-plus',
  refreshProjectsButton: 'reload',
  agentMenuRefreshButton: 'refresh',
  botModeSheetCloseButton: 'close',
  groupSettingsCloseButton: 'close',
  groupSettingsUploadButton: 'upload',
  groupSettingsGenerateButton: 'magic-edit',
  groupSettingsRemoveImageButton: 'trash',
  explicitSiteCaptureDismiss: 'close',
  stopButton: 'stop',
  modelMenuCloseButton: 'close',
  refreshModelsButton: 'reload',
  editModelsButton: 'settings-cog',
  contextPageRefreshButton: 'refresh',
  agentMenuCloseButton: 'close',
  agentMenuBackButton: 'arrow-left',
  savedConnectionAdd: 'plus',
  savedConnectionOptions: 'settings-cog',
  savedConnectionRename: 'pencil',
  savedConnectionDelete: 'trash',
  refreshProfilesButton: 'reload',
  settingsRefreshModelsButton: 'reload',
  inlineAssistAddTyped: 'plus',
  closeUpdateDialogButton: 'close',
  closeOperationToastButton: 'close',
  browserControlDismissButton: 'close',
  addConnectionClose: 'close',
  yoloModeClose: 'close',
  deleteConnectionClose: 'close',
});

const LABELLED_IN_SCRIPT = new Set(['explicitSiteCaptureDismiss']);
const OTHER_SCOPES = new Set(['sessionMenuButton']);
const TEXT_GLYPHS = /[×✕✖↻↺⌄▾▸■＋⚙▧▰▣↗▤☑↑↓📎📄📁🖼🔗]/u;

test('every converted control is an icon-only pixel button with a label and a tooltip', () => {
  const document = panel();
  for (const [id, icon] of Object.entries(ICON_ONLY)) {
    const button = document.getElementById(id);
    assert.ok(button, `${id} exists`);
    assert.ok(button.classList.contains('pixel-icon-button'), `${id} uses the shared icon button`);
    assert.equal(button.textContent.trim(), '', `${id} shows no words`);
    const svgs = button.querySelectorAll('svg[data-icon]');
    assert.equal(svgs.length, 1, `${id} draws one icon`);
    assert.equal(svgs[0].getAttribute('data-icon'), icon, `${id} draws ${icon}`);
    assert.equal(vendored.get(innerOf(svgs[0].outerHTML)), icon, `${id} draws the vendored ${icon} glyph unchanged`);
    assert.equal(button.hasAttribute('title'), false, `${id} has one tooltip, not the browser's too`);
    if (LABELLED_IN_SCRIPT.has(id)) continue;
    assert.ok(button.getAttribute('aria-label'), `${id} has an accessible name`);
    assert.ok(button.dataset.tip, `${id} has a hover tooltip`);
    assert.equal(button.getAttribute('data-i18n-aria-label'), button.getAttribute('data-i18n-tip'), `${id} speaks and shows the same words`);
  }
});

test('every pixel icon button in the panel names a key that every locale translates', () => {
  const document = panel();
  const buttons = [...document.querySelectorAll('.pixel-icon-button')];
  assert.ok(buttons.length >= Object.keys(ICON_ONLY).length);
  for (const button of buttons) {
    const where = button.id || button.className;
    assert.equal(button.querySelectorAll('svg[data-icon]').length, 1, `${where} draws one icon`);
    if (LABELLED_IN_SCRIPT.has(button.id)) continue;
    assert.ok(button.getAttribute('aria-label') && button.dataset.tip, `${where} has a name and a tooltip`);
    const key = button.getAttribute('data-i18n-tip');
    assert.ok(key, `${where} has a translated tooltip`);
    for (const [locale, messages] of locales) assert.ok(messages[key], `${locale} translates ${key}`);
  }
});

test('the icon buttons in the panel are all at least 28px to hit', () => {
  const css = read('extension/lib/pixel-icon-button.css');
  assert.match(css, /\.pixel-icon-button\s*\{[^}]*min-width:\s*28px;[^}]*min-height:\s*28px;/s);
  assert.match(html, /<link rel="stylesheet" href="lib\/pixel-icon-button\.css" \/>/);
});

test('no button in the panel draws a text glyph as its icon', () => {
  const document = panel();
  for (const button of document.querySelectorAll('button')) {
    if (OTHER_SCOPES.has(button.id)) continue;
    assert.doesNotMatch(button.textContent, TEXT_GLYPHS, `${button.id || button.dataset.attach || button.className} still draws a text glyph`);
  }
});

test('menu rows keep their words and lead with a vendored pixel icon', () => {
  const document = panel();
  const rows = {
    'files': 'file', 'folder': 'folder', 'images': 'image', 'paste-image': 'clipboard', 'url': 'link',
  };
  for (const [attach, icon] of Object.entries(rows)) {
    const row = document.querySelector(`[data-attach="${attach}"]`);
    assert.equal(row.querySelector('svg[data-icon]')?.getAttribute('data-icon'), icon);
    assert.ok(row.querySelector('span[data-i18n]').textContent.trim(), `${attach} keeps its words`);
  }
  const screenshotRow = document.getElementById('attachScreenshotRow');
  assert.equal(screenshotRow.querySelector('svg[data-icon]')?.getAttribute('data-icon'), 'camera');
  assert.ok(screenshotRow.querySelector('span[data-i18n="screenshot.menu"]').textContent.trim(), 'Screenshot keeps its words');
  for (const area of ['region', 'visible', 'full']) {
    const option = document.querySelector(`[data-snap="${area}"]`);
    const svg = option.querySelector('svg[data-icon]');
    assert.equal(svg?.getAttribute('data-icon'), `screenshot-${area}`);
    assert.equal(vendoredOrDrawn.get(innerOf(svg.outerHTML)), `screenshot-${area}`, `${area} draws the drawn screenshot-${area} glyph`);
    assert.ok(option.querySelector(`span[data-i18n="screenshot.${area}"]`).textContent.trim(), `${area} keeps its words`);
  }
  const labelled = { refreshAgentsButton: 'reload', scanAgentRosterButton: 'reload', agentMenuNewAgentButton: 'plus', agentMenuConnectionsButton: 'plug', inlineAssistAddSite: 'plus' };
  for (const [id, icon] of Object.entries(labelled)) {
    const button = document.getElementById(id);
    assert.equal(button.querySelector('svg[data-icon]')?.getAttribute('data-icon'), icon, `${id} leads with ${icon}`);
    assert.ok(button.querySelector('span[data-i18n]').textContent.trim(), `${id} keeps its words`);
  }
  assert.equal(document.querySelector('#taskStackToggle .task-stack-title svg')?.getAttribute('data-icon'), 'checkbox-on');
  assert.equal(document.querySelectorAll('.task-stack-chevron svg[data-icon="chevron-up"]').length, 2);
  assert.equal(document.querySelector('#inlineAssistModelButton svg')?.getAttribute('data-icon'), 'chevron-down');
  assert.equal(document.querySelector('#contextChip .context-chip-icon svg')?.getAttribute('data-icon'), 'attachment');
});

test('labels that now sit beside a pixel icon carry no text glyph in any language', () => {
  const keys = ['session.new_extension_session', 'ui.edit.models', 'agent.scan', 'bot_mode.refresh_agents', 'bot_mode.new_group', 'ui.add.this.site', 'ui.files', 'ui.folder', 'ui.images', 'ui.paste.image', 'ui.url', 'screenshot.menu', 'screenshot.region', 'screenshot.visible', 'screenshot.full', 'ui.prompt.snippets', 'ui.tasks'];
  for (const [locale, messages] of locales) {
    for (const key of keys) {
      assert.ok(messages[key], `${locale} has ${key}`);
      assert.doesNotMatch(messages[key], /^[＋+⚙↻▧▰▣↗◈▤☑➡]/u, `${locale} ${key} starts with a glyph`);
    }
  }
});

test('the new icon button names are translated in every language', () => {
  const keys = ['connections.rename_title', 'ui.add.site', 'bot_mode.picture_upload', 'bot_mode.picture_generate', 'bot_mode.picture_remove', 'bot_mode.picture_generating'];
  const english = Object.fromEntries(locales)['en'];
  for (const [locale, messages] of locales) {
    for (const key of keys) {
      assert.ok(messages[key], `${locale} has ${key}`);
      if (locale !== 'en') assert.notEqual(messages[key], english[key], `${locale} translates ${key}`);
    }
  }
});

test('scripted rows build icon buttons instead of words or glyphs', () => {
  const glyphButtons = [...panelSource.matchAll(/textContent = '(?:×|✕|ID)'/g)].map((match) => panelSource.lastIndexOf('\nfunction ', match.index));
  assert.deepEqual(glyphButtons.map((start) => panelSource.slice(start + 1, panelSource.indexOf('(', start))), [], 'no scripted row draws a glyph');
  assert.match(panelSource, /setPixelIconLabel\(els\.explicitSiteCaptureDismiss, captureDismissLabel\)/);
  assert.doesNotMatch(panelSource, /textContent = `\$\{cmd\.icon\}/);
  assert.match(panelSource, /name\.append\(commandPixelIcon\(document, cmd\)/);
  assert.match(panelSource, /setPixelIconButton\(copyButton, \{ icon: 'copy'/);
  assert.match(panelSource, /setPixelIconButton\(close, \{ icon: 'close', label: `\$\{t\('ui\.remove'\)\}/);
  for (const path of ['extension/lib/projects-panel.mjs', 'extension/lib/add-connection-dialog.mjs', 'extension/lib/context-menu-editor.mjs']) {
    assert.doesNotMatch(read(path), /(?:text: |textContent = |, )'[×✕↑↓▸]'\)?[,;]/, `${path} draws a text glyph`);
  }
});

test('every slash command and attachment kind has a pixel icon from the set', () => {
  for (const command of BUILTIN_COMMANDS) {
    const icon = COMMAND_PIXEL_ICONS[command.name];
    assert.ok(icon, `/${command.name} has a pixel icon`);
    assert.ok(PIXEL_UI_ICONS[icon], `/${command.name} uses a known icon`);
  }
  for (const icon of Object.values(ATTACHMENT_PIXEL_ICONS)) assert.ok(PIXEL_UI_ICONS[icon], `${icon} is a known icon`);
  const { document } = new JSDOM('<!doctype html><body></body>').window;
  assert.equal(commandPixelIcon(document, { name: 'issue' }).getAttribute('data-icon'), 'bug');
  assert.equal(commandPixelIcon(document, { name: 'unknown' }).getAttribute('data-icon'), 'terminal');
  assert.equal(pixelUiIcon(document, 'trash').getAttribute('aria-hidden'), 'true');
});

test('setPixelIconButton draws the icon and moves the words into the label and tooltip', () => {
  const { document } = new JSDOM('<!doctype html><body><button title="Old">Rename</button></body>').window;
  const button = document.querySelector('button');
  setPixelIconButton(button, { icon: 'pencil', label: 'Rename session' });
  assert.equal(button.textContent, '');
  assert.equal(button.querySelector('svg').getAttribute('data-icon'), 'pencil');
  assert.equal(button.getAttribute('aria-label'), 'Rename session');
  assert.equal(button.dataset.tip, 'Rename session');
  assert.equal(button.hasAttribute('title'), false);
  assert.ok(button.classList.contains('pixel-icon-button'));
  setPixelIconLabel(button, 'Renaming…');
  assert.equal(button.dataset.tip, 'Renaming…');
  assert.equal(button.querySelector('svg').getAttribute('data-icon'), 'pencil', 'relabelling keeps the icon');
});

test('one tooltip shows on hover after a short wait, and hides on leave, press and Escape', async () => {
  const dom = new JSDOM('<!doctype html><body><button id="a" class="pixel-icon-button" data-tip="Refresh models"></button><button id="b">plain</button></body>', { pretendToBeVisual: true });
  const { document } = dom.window;
  const { tip } = installPixelIconTips(document);
  assert.equal(installPixelIconTips(document).tip, tip, 'installs once');
  const a = document.getElementById('a');
  const b = document.getElementById('b');
  const over = (node) => node.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }));
  over(a);
  assert.equal(tip.hidden, true, 'a passing pointer does not flash the tooltip');
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal(tip.hidden, false);
  assert.equal(tip.textContent, 'Refresh models');
  assert.equal(tip.getAttribute('role'), 'tooltip');
  assert.equal(a.getAttribute('aria-describedby'), tip.id);
  over(b);
  assert.equal(tip.hidden, true);
  assert.equal(a.hasAttribute('aria-describedby'), false);
  over(a);
  await new Promise((resolve) => setTimeout(resolve, 320));
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(tip.hidden, true);
  over(b);
  over(a);
  await new Promise((resolve) => setTimeout(resolve, 320));
  a.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  assert.equal(tip.hidden, true, 'pressing the button hides its tooltip');
});

test('the tooltip opens below a button at the top edge and stays inside the panel', async () => {
  const dom = new JSDOM('<!doctype html><body><button id="a" class="pixel-icon-button" data-tip="Close settings"></button></body>', { pretendToBeVisual: true });
  const { document } = dom.window;
  const a = document.getElementById('a');
  a.getBoundingClientRect = () => ({ top: 4, bottom: 32, left: 390, right: 418, width: 28, height: 28 });
  const { tip } = installPixelIconTips(document);
  Object.defineProperty(tip, 'offsetWidth', { value: 120 });
  Object.defineProperty(tip, 'offsetHeight', { value: 22 });
  a.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal(tip.dataset.side, 'below');
  assert.equal(tip.style.top, '38px');
  assert.ok(parseInt(tip.style.left, 10) + 120 <= dom.window.innerWidth - 4, 'clamped to the right edge');
});

test('the panel translates tooltips with the same pass as labels', async () => {
  const { document } = new JSDOM('<!doctype html><body><button class="pixel-icon-button" data-tip="Close" aria-label="Close" data-i18n-tip="ui.close" data-i18n-aria-label="ui.close"></button></body>').window;
  const runtime = createI18nRuntime({ documentRef: document, storageArea: null, storageEvents: null, loadMessages: loadLocaleMessages });
  await runtime.init();
  await runtime.setLocale('de');
  const german = await loadLocaleMessages('de');
  const button = document.querySelector('button');
  assert.equal(button.dataset.tip, german['ui.close']);
  assert.equal(button.getAttribute('aria-label'), german['ui.close']);
  assert.notEqual(button.dataset.tip, 'Close');
});
