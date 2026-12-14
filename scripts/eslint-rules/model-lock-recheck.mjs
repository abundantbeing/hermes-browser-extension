function isCall(node, name) {
  return node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === name;
}

function collect(node, found) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'AwaitExpression') found.awaits.push(node);
  if (isCall(node, 'apiFetch')) found.fetches.push(node);
  if (isCall(node, 'modelLockPickIdentity')) found.rechecks.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent') continue;
    if (Array.isArray(value)) value.forEach((child) => collect(child, found));
    else if (value && typeof value.type === 'string') collect(value, found);
  }
}

export default {
  meta: {
    type: 'problem',
    messages: {
      stale: 'An await before this model write lets a newer pick land first: compare modelLockPickIdentity() after the last await, before writing.',
    },
    schema: [],
  },
  create(context) {
    return {
      'FunctionDeclaration[id.name="requestSessionModelLock"]'(fn) {
        const found = { awaits: [], fetches: [], rechecks: [] };
        collect(fn.body, found);
        for (const write of found.fetches) {
          const before = found.awaits.filter((wait) => wait.range[1] <= write.range[0]);
          if (!before.length) continue;
          const lastWait = Math.max(...before.map((wait) => wait.range[1]));
          const rechecked = found.rechecks.some((call) => call.range[0] >= lastWait && call.range[1] <= write.range[0]);
          if (!rechecked) context.report({ node: write, messageId: 'stale' });
        }
      },
    };
  },
};
