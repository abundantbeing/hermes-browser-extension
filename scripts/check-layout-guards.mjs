import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST_PATH = path.join(root, 'scripts', 'layout-guard-allowlist.json');
export const PANEL_PAGES = Object.freeze(['extension/sidepanel.html']);
export const LOOKS = Object.freeze(['new', 'classic']);
export const CHECKS = Object.freeze([
  'grid-overflow',
  'absolute-control-in-row',
  'ellipsis-without-clip',
  'ellipsis-ancestor-min-width',
  'icon-only-button-label',
  'new-look-square-control',
  'new-look-scrollbar',
  'classic-round-corner',
]);

const CONTROL_SELECTOR = 'button, select, textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"])';
const BOX_SELECTOR = `${CONTROL_SELECTOR}, dialog, [role="dialog"], [role="menu"], [role="listbox"]`;
const INTERACTIVE_SELECTOR = 'button, select, textarea, input:not([type="hidden"]), a[href], [role="button"]';
const SKIP_TAGS = new Set(['SCRIPT', 'TEMPLATE', 'STYLE', 'LINK', 'META', 'NOSCRIPT']);

export function loadPanelDom(htmlFile, { rootDir = root, look = 'new' } = {}) {
  const abs = path.join(rootDir, htmlFile);
  const html = fs.readFileSync(abs, 'utf8');
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM(html, { virtualConsole });
  const doc = dom.window.document;
  for (const link of [...doc.querySelectorAll('link[rel="stylesheet"][href]')]) {
    const href = link.getAttribute('href');
    if (/^[a-z]+:/i.test(href)) continue;
    const cssPath = path.join(path.dirname(abs), href);
    const style = doc.createElement('style');
    style.textContent = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
    link.replaceWith(style);
  }
  for (const script of [...doc.querySelectorAll('script')]) script.remove();
  setLook(dom.window, look);
  return dom;
}

export function setLook(window, look) {
  window.document.documentElement.dataset.panelStyle = look;
}

export function describeElement(el) {
  if (el.id) return `#${el.id}`;
  const own = `${el.tagName.toLowerCase()}${[...el.classList].map((name) => `.${name}`).join('')}`;
  let anchor = el.parentElement;
  while (anchor && !anchor.id) anchor = anchor.parentElement;
  return anchor ? `#${anchor.id} ${own}` : own;
}

function splitTopLevel(value) {
  const parts = [];
  let depth = 0;
  let bracket = 0;
  let current = '';
  for (const ch of String(value)) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket -= 1;
    if (/\s/.test(ch) && depth === 0 && bracket === 0) {
      if (current) parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function countGridTracks(value) {
  const text = String(value || '').trim();
  if (!text || /^(none|subgrid|masonry|auto|initial|inherit|unset)$/i.test(text)) return null;
  if (/var\(|auto-fill|auto-fit/i.test(text)) return null;
  let count = 0;
  for (const part of splitTopLevel(text)) {
    if (part.startsWith('[')) continue;
    const repeat = part.match(/^repeat\(\s*(\d+)\s*,(.*)\)$/i);
    if (repeat) {
      const inner = countGridTracks(repeat[2]);
      if (inner == null) return null;
      count += Number(repeat[1]) * inner;
      continue;
    }
    if (/^repeat\(/i.test(part)) return null;
    count += 1;
  }
  return count || null;
}

function style(window, el) {
  return window.getComputedStyle(el);
}

function placementSet(cs) {
  return ['grid-column', 'grid-row', 'grid-area', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end']
    .some((prop) => {
      const value = cs.getPropertyValue(prop).trim();
      return value && value !== 'auto' && value !== 'auto / auto';
    });
}

function gridItems(window, el) {
  const items = [];
  for (const child of el.children) {
    if (SKIP_TAGS.has(child.tagName)) continue;
    const cs = style(window, child);
    if (cs.display === 'none') continue;
    if (cs.display === 'contents') {
      items.push(...gridItems(window, child));
      continue;
    }
    if (cs.position === 'absolute' || cs.position === 'fixed') continue;
    items.push({ el: child, cs });
  }
  return items;
}

const STATE_CLASS = /^(is-|has-)|^(selected|active|current|checked|disabled|open|pressed|on|off|focused|hover)$/;

function signature(el) {
  return `${el.tagName}.${[...el.classList].filter((name) => !STATE_CLASS.test(name)).sort().join('.')}`;
}

function ruleList(sheetOrRule) {
  const out = [];
  let rules = [];
  try { rules = [...(sheetOrRule.cssRules || [])]; } catch { rules = []; }
  for (const rule of rules) {
    if (rule.cssRules && !rule.selectorText) out.push(...ruleList(rule));
    else if (rule.selectorText && rule.style) out.push(rule);
  }
  return out;
}

const PSEUDO_ELEMENT = /::?(before|after|placeholder|marker|selection|first-line|first-letter|backdrop|file-selector-button|-webkit-[a-z-]+|-moz-[a-z-]+)\b(\([^)]*\))?/gi;

export function candidates(window, properties) {
  const found = new Set();
  const wanted = properties.map((prop) => prop.toLowerCase());
  for (const sheet of window.document.styleSheets) {
    for (const rule of ruleList(sheet)) {
      const text = rule.style.cssText.toLowerCase();
      if (!wanted.some((prop) => text.includes(prop))) continue;
      for (const part of splitSelectors(rule.selectorText)) {
        const cleaned = part.replace(PSEUDO_ELEMENT, '').trim();
        if (!cleaned) continue;
        let matches = [];
        try { matches = window.document.querySelectorAll(cleaned); } catch { continue; }
        for (const el of matches) found.add(el);
      }
    }
  }
  return [...found];
}

function splitSelectors(selectorText) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of String(selectorText)) {
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function auditGridOverflow(window, look) {
  const findings = [];
  for (const el of candidates(window, ['grid-template-columns', 'grid:', 'grid-template:'])) {
    if (SKIP_TAGS.has(el.tagName)) continue;
    const cs = style(window, el);
    if (cs.display !== 'grid' && cs.display !== 'inline-grid') continue;
    const columns = countGridTracks(cs.getPropertyValue('grid-template-columns'));
    if (columns == null || columns < 2) continue;
    const areas = cs.getPropertyValue('grid-template-areas').trim();
    if (areas && areas !== 'none') continue;
    const flow = cs.getPropertyValue('grid-auto-flow').trim();
    if (/column|dense/.test(flow)) continue;
    const rows = countGridTracks(cs.getPropertyValue('grid-template-rows'));
    if (rows != null && rows > 1) continue;
    const items = gridItems(window, el);
    if (items.length <= columns) continue;
    if (items.some((item) => placementSet(item.cs))) continue;
    if (new Set(items.map((item) => signature(item.el))).size === 1) continue;
    findings.push({
      check: 'grid-overflow',
      look,
      target: describeElement(el),
      detail: `grid has ${columns} column${columns === 1 ? '' : 's'} (${cs.getPropertyValue('grid-template-columns').trim()}) but ${items.length} children, so ${items.length - columns} wrap onto a new row: ${items.map((item) => describeElement(item.el)).join(', ')}`,
    });
  }
  return findings;
}

export function auditAbsoluteControlsInRows(window, look) {
  const findings = [];
  const interactive = new Set(window.document.querySelectorAll(INTERACTIVE_SELECTOR));
  for (const el of candidates(window, ['position'])) {
    if (!interactive.has(el)) continue;
    const cs = style(window, el);
    if (cs.position !== 'absolute') continue;
    const parent = el.parentElement;
    if (!parent) continue;
    const parentDisplay = style(window, parent).display;
    if (!/flex|grid/.test(parentDisplay)) continue;
    const siblings = [...parent.children].filter((child) => child !== el
      && child.matches(INTERACTIVE_SELECTOR)
      && style(window, child).position !== 'absolute'
      && style(window, child).position !== 'fixed'
      && style(window, child).display !== 'none');
    if (!siblings.length) continue;
    findings.push({
      check: 'absolute-control-in-row',
      look,
      target: describeElement(el),
      detail: `absolutely positioned control sits in a ${parentDisplay} row with ${siblings.map(describeElement).join(', ')}, so it can cover them`,
    });
  }
  return findings;
}

function isRowFlex(cs) {
  return /flex/.test(cs.display) && !/column/.test(cs.getPropertyValue('flex-direction'));
}

function clips(cs) {
  const values = [cs.overflow, cs.getPropertyValue('overflow-x')].join(' ');
  return /hidden|clip|auto|scroll/.test(values);
}

function hasOwnWidth(cs) {
  const width = cs.width;
  const maxWidth = cs.getPropertyValue('max-width');
  return (width && width !== 'auto' && !/^(fit|max|min)-content/.test(width)) || (maxWidth && maxWidth !== 'none');
}

export function auditEllipsisLabels(window, look) {
  const findings = [];
  for (const el of candidates(window, ['text-overflow'])) {
    if (SKIP_TAGS.has(el.tagName)) continue;
    const cs = style(window, el);
    if (cs.getPropertyValue('text-overflow').trim() !== 'ellipsis') continue;
    if (cs.display === 'none' || cs.display === 'contents') continue;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) continue;
    if (!clips(cs)) {
      findings.push({
        check: 'ellipsis-without-clip',
        look,
        target: describeElement(el),
        detail: 'text-overflow: ellipsis is set but overflow is visible, so long text spills out instead of ending in "…"',
      });
      continue;
    }
    let node = el.parentElement;
    while (node && node !== window.document.body) {
      const nodeStyle = style(window, node);
      if (clips(nodeStyle) || hasOwnWidth(nodeStyle) || /absolute|fixed/.test(nodeStyle.position)) break;
      const parent = node.parentElement;
      if (!parent) break;
      const parentStyle = style(window, parent);
      if (/grid/.test(parentStyle.display)) break;
      const minWidth = nodeStyle.getPropertyValue('min-width').trim();
      const shrink = nodeStyle.getPropertyValue('flex-shrink').trim();
      if (isRowFlex(parentStyle) && (minWidth === 'auto' || minWidth === '') && shrink !== '0') {
        findings.push({
          check: 'ellipsis-ancestor-min-width',
          look,
          target: describeElement(el),
          detail: `${describeElement(node)} is a flex item with min-width: auto, so the "…" never shows and the row overflows; give it min-width: 0`,
        });
        break;
      }
      node = parent;
    }
  }
  return findings;
}

function hasVisibleText(el) {
  for (const node of el.childNodes) {
    if (node.nodeType === 3 && node.textContent.trim()) return true;
    if (node.nodeType === 1) {
      if (/^(SVG|IMG|svg|img)$/.test(node.tagName)) continue;
      if (node.getAttribute('aria-hidden') === 'true') continue;
      if (node.classList?.contains('sr-only')) continue;
      if (hasVisibleText(node)) return true;
    }
  }
  return false;
}

function hasGraphic(el) {
  return Boolean(el.querySelector('svg, img, [data-icon], .pixel-icon, [class*="icon"]'));
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function runtimeLabelling(source, id) {
  const ref = `els\\.${escapeRegExp(id)}\\b\\??`;
  const both = new RegExp(`setPixelIcon(?:Button|Label)\\(\\s*${ref}`).test(source);
  const named = both || new RegExp(`${ref}\\.setAttribute\\(\\s*['"]aria-label['"]`).test(source);
  const tipped = both
    || new RegExp(`${ref}\\.title\\s*=`).test(source)
    || new RegExp(`${ref}\\.setAttribute\\(\\s*['"]title['"]`).test(source)
    || new RegExp(`${ref}\\.dataset\\.tip\\s*=`).test(source);
  return { named, tipped };
}

function hiddenLabelText(el) {
  return [...el.querySelectorAll('.sr-only')].some((node) => node.textContent.trim());
}

export function auditIconOnlyButtons(window, panelSource = '') {
  const findings = [];
  for (const el of window.document.querySelectorAll('button, [role="button"]')) {
    if (hasVisibleText(el) || !hasGraphic(el)) continue;
    const runtime = el.id && panelSource ? runtimeLabelling(panelSource, el.id) : { named: false, tipped: false };
    const named = runtime.named || hiddenLabelText(el) || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('data-i18n-aria-label');
    const described = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
      .some((id) => window.document.getElementById(id)?.getAttribute('role') === 'tooltip');
    const tipped = runtime.tipped || described || el.hasAttribute('title') || el.hasAttribute('data-tip') || el.hasAttribute('data-i18n-title') || el.hasAttribute('data-i18n-tip');
    if (named && tipped) continue;
    const missing = [named ? '' : 'aria-label', tipped ? '' : 'tooltip (title or data-tip)'].filter(Boolean).join(' and ');
    findings.push({
      check: 'icon-only-button-label',
      look: 'any',
      target: describeElement(el),
      detail: `icon-only button has no ${missing}`,
    });
  }
  return findings;
}

function zeroLength(value) {
  const text = String(value || '').trim();
  return text === '' || /^0(px|em|rem|%)?$/.test(text);
}

function zeroRadius(cs) {
  const short = cs.getPropertyValue('border-radius').trim();
  if (/var\(|calc\(|max\(|min\(|clamp\(/.test(short)) return false;
  if (short) return short.split(/[\s/]+/).every(zeroLength);
  return ['top-left', 'top-right', 'bottom-right', 'bottom-left']
    .every((corner) => zeroLength(cs.getPropertyValue(`border-${corner}-radius`)));
}

function transparent(value) {
  const text = String(value || '').trim();
  return !text || text === 'transparent' || text === 'none' || /rgba\([^)]*,\s*0\)$/.test(text) || /\/\s*0\)$/.test(text);
}

function hasBox(cs) {
  const borderStyle = cs.getPropertyValue('border-top-style') || cs.getPropertyValue('border-style');
  const borderWidth = cs.getPropertyValue('border-top-width') || cs.getPropertyValue('border-width');
  const borderColor = cs.getPropertyValue('border-top-color') || cs.getPropertyValue('border-color');
  const bordered = borderStyle && !/none|hidden/.test(borderStyle) && !zeroLength(borderWidth) && !transparent(borderColor);
  const filled = !transparent(cs.getPropertyValue('background-color'))
    || (!transparent(cs.getPropertyValue('background')) && !/^none\b/.test(cs.getPropertyValue('background').trim()));
  return bordered || filled;
}

export function auditNewLookSquareControls(window) {
  const findings = [];
  for (const el of window.document.querySelectorAll(CONTROL_SELECTOR)) {
    const cs = style(window, el);
    if (cs.display === 'none') continue;
    if (!hasBox(cs) || !zeroRadius(cs)) continue;
    findings.push({
      check: 'new-look-square-control',
      look: 'new',
      target: describeElement(el),
      detail: 'control keeps square corners (border-radius 0) in the new look',
    });
  }
  return findings;
}

const NEW_LOOK_SCROLLBAR_ROOT = /^\s*(?::where\()?:root\[data-panel-style="new"\]/;
const SCROLLBAR_PSEUDO = /::-webkit-scrollbar(-[a-z]+)?/;
const SCROLLBAR_RULE_PROPS = Object.freeze({
  '': ['width', 'height', 'background', 'background-color'],
  '-track': ['margin', 'border', 'border-width', 'border-style', 'border-color', 'background', 'background-color', 'background-image'],
  '-thumb': ['min-height', 'min-width', 'border', 'border-width', 'border-style', 'border-color', 'border-radius', 'background', 'background-color', 'box-shadow'],
  '-button': ['display', 'width', 'height', 'background', 'background-color'],
  '-corner': ['display', 'background', 'background-color'],
});

function walkStyleRules(sheetOrRule, parents = []) {
  const out = [];
  let rules = [];
  try { rules = [...(sheetOrRule.cssRules || [])]; } catch { rules = []; }
  for (const rule of rules) {
    if (rule.selectorText && rule.style) out.push({ rule, parents });
    else if (rule.cssRules) out.push(...walkStyleRules(rule, [...parents, rule.conditionText || rule.media?.mediaText || '']));
  }
  return out;
}

export function selectorSpecificity(selector) {
  let text = String(selector).replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '');
  let a = 0;
  let b = 0;
  let c = 0;
  text = text.replace(/:(?:is|not|has)\(((?:[^()]|\([^()]*\))*)\)/g, (_, inner) => {
    const best = splitSelectors(inner).map(selectorSpecificity).sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]) || (y[2] - x[2]))[0] || [0, 0, 0];
    a += best[0];
    b += best[1];
    c += best[2];
    return ' ';
  });
  text = text.replace(/\[[^\]]*\]/g, () => { b += 1; return ' '; });
  text = text.replace(/::[a-z-]+(\([^)]*\))?/gi, () => { c += 1; return ' '; });
  text = text.replace(/#[\w-]+/g, () => { a += 1; return ' '; });
  text = text.replace(/\.[\w-]+/g, () => { b += 1; return ' '; });
  text = text.replace(/:[a-z-]+(\([^)]*\))?/gi, () => { b += 1; return ' '; });
  for (const word of text.split(/[\s>+~*]+/)) if (/^[a-z][\w-]*$/i.test(word)) c += 1;
  return [a, b, c];
}

function atLeast(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index];
  }
  return true;
}

function declared(style) {
  const props = [];
  for (let index = 0; index < style.length; index += 1) props.push(style[index]);
  return props;
}

function hidesScrollbar(style) {
  const props = declared(style);
  return props.length > 0 && props.every((prop) => (prop === 'display' && style.getPropertyValue(prop).trim() === 'none')
    || (/^(width|height)$/.test(prop) && zeroLength(style.getPropertyValue(prop))));
}

export function auditNewLookScrollbars(window) {
  const findings = [];
  const entries = [...window.document.styleSheets].flatMap((sheet) => walkStyleRules(sheet));
  const central = [0, 2, 1];
  const resetInWebkit = new Set();
  for (const { rule, parents } of entries) {
    if (!parents.some((condition) => /^selector\(::-webkit-scrollbar\)$/.test(String(condition).trim()))) continue;
    const width = rule.style.getPropertyValue('scrollbar-width').trim();
    const color = rule.style.getPropertyValue('scrollbar-color').trim();
    if ((!width || width === 'auto') && (!color || color === 'auto')) for (const part of splitSelectors(rule.selectorText)) resetInWebkit.add(part.trim());
  }
  for (const { rule, parents } of entries) {
    const firefoxOnly = parents.some((condition) => /^not\s+selector\(::-webkit-scrollbar\)$/.test(String(condition).trim()));
    for (const raw of splitSelectors(rule.selectorText)) {
      const part = raw.trim();
      if (NEW_LOOK_SCROLLBAR_ROOT.test(part) || /data-panel-style="classic"/.test(part)) continue;
      const pseudo = part.match(SCROLLBAR_PSEUDO);
      if (pseudo && !firefoxOnly) {
        if (hidesScrollbar(rule.style)) continue;
        const covered = SCROLLBAR_RULE_PROPS[pseudo[1] || ''] || [];
        const loose = declared(rule.style).filter((prop) => !covered.some((name) => prop === name || (prop.startsWith(`${name}-`) && name !== 'border-radius')));
        const beats = atLeast(selectorSpecificity(part), central);
        if (!beats && !loose.length) continue;
        findings.push({
          check: 'new-look-scrollbar',
          look: 'new',
          target: part,
          detail: beats
            ? 'this scrollbar rule outranks the one new-look scrollbar rule (lib/new-look-scrollbar.css); scope it to [data-panel-style="classic"]'
            : `sets ${loose.join(', ')}, which the new-look scrollbar rule does not, so it leaks into the new look; scope it to [data-panel-style="classic"]`,
        });
        continue;
      }
      if (pseudo) continue;
      const width = rule.style.getPropertyValue('scrollbar-width').trim();
      const color = rule.style.getPropertyValue('scrollbar-color').trim();
      const widthBreaks = width && !/^(auto|none)$/.test(width) && !firefoxOnly && !resetInWebkit.has(part);
      const colorBreaks = color && color !== 'auto' && (atLeast(selectorSpecificity(part), [0, 2, 0]) || (!firefoxOnly && !resetInWebkit.has(part)));
      if (!widthBreaks && !colorBreaks) continue;
      findings.push({
        check: 'new-look-scrollbar',
        look: 'new',
        target: part,
        detail: `sets ${[widthBreaks ? `scrollbar-width: ${width}` : '', colorBreaks ? `scrollbar-color: ${color}` : ''].filter(Boolean).join(' and ')}, which takes this scroller out of the new-look scrollbar rule; reset it to auto under @supports selector(::-webkit-scrollbar) or scope it to [data-panel-style="classic"]`,
      });
    }
  }
  return findings;
}

function literalRadius(cs) {
  const values = [cs.getPropertyValue('border-radius'), ...['top-left', 'top-right', 'bottom-right', 'bottom-left']
    .map((corner) => cs.getPropertyValue(`border-${corner}-radius`))];
  return values.map((value) => value.trim()).find((value) => value && value.split(/[\s/]+/).some((part) => /^\d*\.?\d+(px|em|rem|%)$/.test(part) && !zeroLength(part))) || '';
}

export function auditClassicRoundCorners(window) {
  const findings = [];
  for (const el of window.document.querySelectorAll(BOX_SELECTOR)) {
    const cs = style(window, el);
    if (cs.display === 'none' || !hasBox(cs)) continue;
    const radius = literalRadius(cs);
    if (!radius) continue;
    findings.push({
      check: 'classic-round-corner',
      look: 'classic',
      target: describeElement(el),
      detail: `rounded corner (border-radius ${radius}) in Classic, where boxes and controls are square`,
    });
  }
  return findings;
}

function panelScriptSource(htmlFile, rootDir) {
  const abs = path.join(rootDir, htmlFile.replace(/\.html$/, '.js'));
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
}

export function auditPanelPage(htmlFile, { rootDir = root } = {}) {
  const findings = [];
  const dom = loadPanelDom(htmlFile, { rootDir, look: 'new' });
  const { window } = dom;
  for (const look of LOOKS) {
    setLook(window, look);
    findings.push(...auditGridOverflow(window, look));
    findings.push(...auditAbsoluteControlsInRows(window, look));
    findings.push(...auditEllipsisLabels(window, look));
    if (look === 'new') findings.push(...auditNewLookSquareControls(window));
    else findings.push(...auditClassicRoundCorners(window));
  }
  findings.push(...auditIconOnlyButtons(window, panelScriptSource(htmlFile, rootDir)));
  findings.push(...auditNewLookScrollbars(window));
  window.close();
  return dedupe(findings).map((finding) => ({ file: htmlFile, ...finding }));
}

function dedupe(findings) {
  const byKey = new Map();
  for (const finding of findings) {
    const key = `${finding.check}|${finding.target}`;
    const seen = byKey.get(key);
    if (seen) {
      if (seen.look !== finding.look) seen.look = 'both';
      continue;
    }
    byKey.set(key, { ...finding });
  }
  return [...byKey.values()];
}

export function readAllowlist(file = ALLOWLIST_PATH) {
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(data.entries) ? data.entries : [];
}

export function applyAllowlist(findings, allowlist) {
  const used = new Set();
  const left = findings.filter((finding) => {
    const index = allowlist.findIndex((entry) => entry.check === finding.check && entry.target === finding.target && (!entry.file || entry.file === finding.file));
    if (index < 0) return true;
    used.add(index);
    return false;
  });
  const stale = allowlist.filter((_, index) => !used.has(index));
  return { left, stale };
}

export function validateAllowlist(allowlist) {
  const problems = [];
  allowlist.forEach((entry, index) => {
    if (!CHECKS.includes(entry.check)) problems.push(`entry ${index}: unknown check "${entry.check}"`);
    if (!entry.target) problems.push(`entry ${index}: missing target`);
    if (!entry.reason || String(entry.reason).trim().length < 12) problems.push(`entry ${index}: needs a reason`);
  });
  return problems;
}

export function runLayoutGuards({ rootDir = root, pages = PANEL_PAGES, allowlist = readAllowlist() } = {}) {
  const findings = pages.flatMap((page) => auditPanelPage(page, { rootDir }));
  const problems = validateAllowlist(allowlist);
  const { left, stale } = applyAllowlist(findings, allowlist);
  return { findings: left, stale, problems };
}

function main() {
  const rootArg = process.argv.find((arg) => arg.startsWith('--root='));
  const rootDir = rootArg ? path.resolve(rootArg.slice('--root='.length)) : root;
  const { findings, stale, problems } = runLayoutGuards({ rootDir });
  for (const problem of problems) process.stderr.write(`layout-guard-allowlist.json: ${problem}\n`);
  for (const entry of stale) process.stderr.write(`layout-guard-allowlist.json: stale entry ${entry.check} ${entry.target} (no longer found, remove it)\n`);
  for (const finding of findings) {
    process.stderr.write(`${finding.file} [${finding.check}] ${finding.target} (${finding.look} look): ${finding.detail}\n`);
  }
  if (findings.length || stale.length || problems.length) {
    process.stderr.write(`\n${findings.length} layout problem${findings.length === 1 ? '' : 's'}. Fix the markup or CSS; allowlist only with a reason in scripts/layout-guard-allowlist.json.\n`);
    process.exit(1);
  }
  process.stdout.write('layout guards OK\n');
}

const entry = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href;
if (import.meta.url === entry) main();
