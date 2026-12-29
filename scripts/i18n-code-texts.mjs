import fs from 'node:fs';
import path from 'node:path';
import { Linter } from 'eslint';

const TEXT_PROPERTIES = new Set(['textContent', 'innerText', 'title', 'placeholder', 'ariaLabel', 'alt']);
const TEXT_ATTRIBUTES = new Set(['aria-label', 'title', 'placeholder', 'alt']);
const FILES = Object.freeze([
  'extension/sidepanel.js',
  'extension/lib/agent-profile-sections.mjs',
  'extension/lib/agent-model-picker.mjs',
  'extension/lib/history-sheet.mjs',
  'extension/lib/image-render.mjs',
  'extension/lib/page-annotation-content.mjs',
  'extension/lib/startup-screen.mjs',
]);
const NAMES = new Set(['Hermes', 'HERMES']);
const STORED_TEXT = /synced projection$/;

function literalTexts(node) {
  if (!node) return [];
  if (node.type === 'Literal') return typeof node.value === 'string' ? [node.value] : [];
  if (node.type === 'TemplateLiteral') return [node.quasis.map((part) => part.value.cooked).join('{}')];
  if (node.type === 'ConditionalExpression') return [...literalTexts(node.consequent), ...literalTexts(node.alternate)];
  if (node.type === 'LogicalExpression' || node.type === 'BinaryExpression') return [...literalTexts(node.left), ...literalTexts(node.right)];
  return [];
}

export function findCodeTexts(source) {
  const found = [];
  const report = (node, value) => {
    for (const text of literalTexts(value)) {
      if (/[A-Za-z]{3}/.test(text) && !NAMES.has(text) && !STORED_TEXT.test(text)) found.push({ line: node.loc.start.line, text });
    }
  };
  const rule = {
    create: () => ({
      AssignmentExpression(node) {
        if (node.left.type === 'MemberExpression' && TEXT_PROPERTIES.has(node.left.property.name)) report(node, node.right);
      },
      CallExpression(node) {
        if (node.callee.property?.name === 'setAttribute' && TEXT_ATTRIBUTES.has(node.arguments[0]?.value)) report(node, node.arguments[1]);
      },
    }),
  };
  const messages = new Linter({ configType: 'flat' }).verify(source, [{
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    linterOptions: { noInlineConfig: true },
    plugins: { hermes: { rules: { texts: rule } } },
    rules: { 'hermes/texts': 'error' },
  }]);
  const failure = messages.find((message) => message.fatal);
  if (failure) throw new Error(failure.message);
  return found;
}

export function codeTextErrors(root) {
  return FILES.flatMap((file) => findCodeTexts(fs.readFileSync(path.join(root, file), 'utf8'))
    .map(({ line, text }) => `${file}:${line} shows ${JSON.stringify(text)} in English only; move it to the language files`));
}
