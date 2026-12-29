import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as cssTree from 'css-tree';
import * as espree from 'espree';
import * as parse5 from 'parse5';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST_PATH = path.join(root, 'scripts', 'card-shadow-allowlist.json');
export const SCAN_DIRS = Object.freeze(['extension', 'companion-plugin']);
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'artifacts', 'locales', '_locales', '__pycache__']);
const EXTENSIONS = new Set(['.css', '.html', '.js', '.mjs']);
const FIX = 'Separate the surface with its border and background instead (DESIGN.md, "No shadows").';
const SHADOW_HINT = /box-shadow|boxShadow|drop-shadow|feDropShadow|--[\w-]+\s*:/;
const LENGTH = /^[+-]?[\d.]+(?:[a-z]+|%)?$/i;
const MATH = /^(?:calc|min|max|clamp)\(/i;
const KEYWORDS = /^(?:none|initial|inherit|unset|revert|revert-layer)$/i;
const MAX_VARIANTS = 64;

export function splitTopLevel(value, separator) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of String(value)) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    const cut = separator === ' ' ? /\s/.test(ch) : ch === separator;
    if (cut && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function varParts(token) {
  const match = String(token).match(/^var\(([\s\S]*)\)$/i);
  if (!match) return null;
  const [name, ...rest] = splitTopLevel(match[1], ',');
  return { name: name || '', fallback: rest.join(', ') };
}

function tokensOf(value) {
  return splitTopLevel(value, ',').flatMap((layer, index) => [...(index ? [','] : []), ...splitTopLevel(layer, ' ')]);
}

export function expandValue(value, definitions, seen = new Set()) {
  let variants = [''];
  for (const token of tokensOf(value)) {
    const reference = varParts(token);
    let options = [token];
    if (reference) {
      const known = seen.has(reference.name) ? [] : [...(definitions.get(reference.name) || [])];
      const nested = new Set([...seen, reference.name]);
      const sources = reference.fallback ? [...known, reference.fallback] : known;
      const resolved = sources.flatMap((source) => expandValue(source, definitions, nested));
      if (resolved.length) options = [...new Set(resolved)];
    }
    variants = [...new Set(variants.flatMap((variant) => options.map((option) => `${variant} ${option}`.trim())))].slice(0, MAX_VARIANTS);
  }
  return variants;
}

function isZero(token) {
  return LENGTH.test(token) && Number.parseFloat(token) === 0;
}

export function layerProblem(layer) {
  const tokens = splitTopLevel(layer, ' ').filter((token) => token.toLowerCase() !== '!important');
  if (!tokens.length || tokens.every((token) => KEYWORDS.test(token))) return '';
  if (tokens.some((token) => token.toLowerCase() === 'inset')) return '';
  const lengths = tokens.filter((token) => LENGTH.test(token) || MATH.test(token));
  if (lengths.length < 2) return 'cannot tell what this value draws';
  const [x, y, blur = '0'] = lengths;
  if (!isZero(x) || !isZero(y)) return isZero(blur) ? 'hard offset shadow' : 'soft offset shadow';
  return isZero(blur) ? '' : 'blurred shadow';
}

export function boxShadowProblem(value, definitions = new Map()) {
  for (const variant of expandValue(value, definitions)) {
    for (const layer of splitTopLevel(variant, ',')) {
      const problem = layerProblem(layer);
      if (problem) return problem;
    }
  }
  return '';
}

export function filterProblem(value, definitions = new Map()) {
  for (const variant of expandValue(value, definitions)) {
    for (const part of splitTopLevel(variant, ' ')) {
      const inner = part.match(/^drop-shadow\(([\s\S]*)\)$/i)?.[1];
      if (inner == null) continue;
      for (const shadow of expandValue(inner, definitions)) {
        const problem = layerProblem(shadow);
        if (problem) return `drop-shadow: ${problem}`;
      }
    }
  }
  return '';
}

function selectorOf(node) {
  if (!node) return '';
  if (node.type === 'Rule') return cssTree.generate(node.prelude);
  return `@${node.name}${node.prelude ? ` ${cssTree.generate(node.prelude)}` : ''}`;
}

function declarationsFromCss(css, { context = 'stylesheet', line = 1, owner = '' } = {}) {
  const found = [];
  let ast;
  try {
    ast = cssTree.parse(css, { context, positions: true, line, parseValue: false, parseCustomProperty: false });
  } catch {
    return found;
  }
  const stack = [];
  cssTree.walk(ast, {
    enter(node) {
      if (node.type === 'Rule' || node.type === 'Atrule') stack.push(node);
      if (node.type !== 'Declaration') return;
      const rule = [...stack].reverse().find((entry) => entry.type === 'Rule');
      const keyframes = stack.find((entry) => entry.type === 'Atrule' && /keyframes$/i.test(entry.name));
      const selector = keyframes ? `${selectorOf(keyframes)} ${selectorOf(rule)}` : selectorOf(rule);
      found.push({
        property: node.property.toLowerCase(),
        name: node.property,
        value: node.value.type === 'Raw' ? node.value.value.trim() : cssTree.generate(node.value),
        selector: selector || owner,
        line: node.loc?.start.line || line,
      });
    },
    leave(node) {
      if (node.type === 'Rule' || node.type === 'Atrule') stack.pop();
    },
  });
  return found;
}

function walkHtml(node, visit) {
  visit(node);
  for (const child of node.childNodes || []) walkHtml(child, visit);
  if (node.content) walkHtml(node.content, visit);
}

function declarationsFromHtml(html) {
  const found = [];
  walkHtml(parse5.parse(html, { sourceCodeLocationInfo: true }), (node) => {
    const at = node.sourceCodeLocation;
    if (node.tagName === 'style') {
      const text = (node.childNodes || []).map((child) => child.value || '').join('');
      found.push(...declarationsFromCss(text, { line: node.childNodes?.[0]?.sourceCodeLocation?.startLine || at?.startLine || 1 }));
    }
    const inline = (node.attrs || []).find((attr) => attr.name === 'style')?.value;
    if (inline) found.push(...declarationsFromCss(inline, { context: 'declarationList', line: at?.startLine || 1, owner: `<${node.tagName}>` }));
    if (node.tagName?.toLowerCase() === 'fedropshadow') {
      found.push({ property: 'filter', name: 'feDropShadow', value: 'drop-shadow(1px 1px 1px)', selector: '<feDropShadow>', line: at?.startLine || 1 });
    }
  });
  return found;
}

function eachNode(node, visit, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const [key, child] of Object.entries(node)) {
    if (key === 'loc' || key === 'range' || key === 'parent') continue;
    if (Array.isArray(child)) for (const item of child) eachNode(item, visit, node);
    else if (child && typeof child.type === 'string') eachNode(child, visit, node);
  }
}

function textOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') return node.quasis.map((part, index) => `${part.value.cooked ?? part.value.raw}${index < node.expressions.length ? `var(--js-${index})` : ''}`).join('');
  return null;
}

function stringsIn(node) {
  const texts = [];
  eachNode(node, (child, parent) => {
    if (parent?.type === 'TemplateLiteral' && child.type === 'TemplateElement') return;
    const text = textOf(child);
    if (text != null) texts.push({ text, line: child.loc.start.line });
  });
  return texts;
}

function keyName(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type === 'Literal') return String(node.value);
  return '';
}

function propertyFor(name) {
  if (/^(webkit)?boxShadow$|^(-webkit-)?box-shadow$/i.test(name)) return 'box-shadow';
  if (/^(webkit)?filter$|^-webkit-filter$/i.test(name)) return 'filter';
  return name.startsWith('--') ? name : '';
}

function declarationsFromJs(source) {
  const found = [];
  const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true });
  const push = (name, node, owner) => {
    const property = propertyFor(name);
    if (!property) return;
    for (const { text, line } of stringsIn(node)) found.push({ property, name, value: text, selector: owner, line });
  };
  eachNode(ast, (node, parent) => {
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') push(keyName(node.left.property), node.right, `style.${keyName(node.left.property)}`);
    if (node.type === 'Property') push(keyName(node.key), node.value, `{ ${keyName(node.key)} }`);
    if (node.type === 'CallExpression' && keyName(node.callee.property) === 'setProperty' && node.arguments.length > 1) push(textOf(node.arguments[0]) || '', node.arguments[1], 'setProperty');
    if (parent?.type === 'TemplateLiteral') return;
    const text = textOf(node);
    if (text == null || !SHADOW_HINT.test(text)) return;
    if (/<feDropShadow/i.test(text)) found.push({ property: 'filter', name: 'feDropShadow', value: 'drop-shadow(1px 1px 1px)', selector: '<feDropShadow>', line: node.loc.start.line });
    const line = node.loc.start.line;
    if (text.includes('{')) found.push(...declarationsFromCss(text, { line }));
    else found.push(...declarationsFromCss(text, { context: 'declarationList', line, owner: 'inline style' }));
  });
  return found;
}

export function collectDeclarations(source, extension) {
  if (extension === '.css') return declarationsFromCss(source);
  if (extension === '.html') return declarationsFromHtml(source);
  return SHADOW_HINT.test(source) ? declarationsFromJs(source) : [];
}

export function customProperties(declarations) {
  const map = new Map();
  for (const { property, name, value } of declarations) {
    if (!property.startsWith('--') || !value) continue;
    if (!map.has(name)) map.set(name, new Set());
    map.get(name).add(value);
  }
  return map;
}

export function auditDeclarations(declarations, definitions = customProperties(declarations)) {
  const findings = [];
  for (const declaration of declarations) {
    let detail = '';
    if (/^(-webkit-)?box-shadow$/.test(declaration.property)) detail = boxShadowProblem(declaration.value, definitions);
    else if (/^(-webkit-)?filter$/.test(declaration.property)) detail = filterProblem(declaration.value, definitions);
    if (!detail) continue;
    findings.push({
      file: declaration.file || '',
      line: declaration.line,
      selector: declaration.selector.replace(/\s+/g, ' '),
      value: declaration.value.replace(/\s+/g, ' '),
      detail,
    });
  }
  return findings;
}

export function listFiles(rootDir = root) {
  const files = [];
  const visit = (relative) => {
    const absolute = path.join(rootDir, relative);
    if (!fs.existsSync(absolute)) return;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(next);
      } else if (EXTENSIONS.has(path.extname(entry.name))) {
        files.push(next);
      }
    }
  };
  for (const dir of SCAN_DIRS) visit(dir);
  return files.sort();
}

export function readAllowlist(file = ALLOWLIST_PATH) {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8')).entries || [];
}

export function applyAllowlist(findings, allowlist) {
  const used = new Set();
  const left = findings.filter((finding) => {
    const index = allowlist.findIndex((entry) => entry.file === finding.file && entry.selector === finding.selector);
    if (index < 0) return true;
    used.add(index);
    return false;
  });
  return { left, stale: allowlist.filter((_, index) => !used.has(index)) };
}

export function validateAllowlist(allowlist) {
  return allowlist.flatMap((entry, index) => {
    const problems = [];
    if (!entry.file || !entry.selector) problems.push(`entry ${index}: needs a file and a selector`);
    if (String(entry.reason || '').trim().length < 12) problems.push(`entry ${index}: needs a reason`);
    return problems;
  });
}

export function runCardShadowCheck({ rootDir = root, allowlist = readAllowlist() } = {}) {
  const files = listFiles(rootDir);
  const declarations = files.flatMap((file) => {
    try {
      return collectDeclarations(fs.readFileSync(path.join(rootDir, file), 'utf8'), path.extname(file)).map((declaration) => ({ ...declaration, file }));
    } catch (error) {
      throw new Error(`${file}: cannot be read (${error.message})`, { cause: error });
    }
  });
  const findings = auditDeclarations(declarations);
  const { left, stale } = applyAllowlist(findings, allowlist);
  return { files, findings: left, stale, problems: validateAllowlist(allowlist) };
}

function main() {
  const rootArg = process.argv.find((arg) => arg.startsWith('--root='));
  const { files, findings, stale, problems } = runCardShadowCheck({ rootDir: rootArg ? path.resolve(rootArg.slice('--root='.length)) : root });
  for (const problem of problems) process.stderr.write(`card-shadow-allowlist.json: ${problem}\n`);
  for (const entry of stale) process.stderr.write(`card-shadow-allowlist.json: stale entry ${entry.file} ${entry.selector} (no longer found, remove it)\n`);
  for (const finding of findings) process.stderr.write(`${finding.file}:${finding.line} ${finding.selector}: ${finding.detail} (${finding.value}). ${FIX}\n`);
  if (findings.length || stale.length || problems.length) process.exit(1);
  process.stdout.write(`card shadows OK (${files.length} files)\n`);
}

const entry = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href;
if (import.meta.url === entry) main();
