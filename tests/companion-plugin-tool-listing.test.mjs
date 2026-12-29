import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { pythonExecutable } from './python-bin.mjs';

const PY = pythonExecutable();

function catalogLines() {
  const result = spawnSync(PY, ['-c', `
import importlib.util, json, pathlib, re
root = pathlib.Path.cwd() / "companion-plugin"
spec = importlib.util.spec_from_file_location("listing_schemas", root / "control_schemas.py")
schemas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(schemas)
end = re.compile(r"(?<!e\\.g)(?<!i\\.e)(?<!etc)[.!?](?=\\s|$)")
def first_sentence(text):
    text = " ".join(text.split())
    found = end.search(text)
    return text[:found.end()] if found else text
def short(text):
    sentence = first_sentence(text)
    if len(sentence) <= 80:
        return sentence
    clipped = sentence[:80]
    return (clipped.rsplit(" ", 1)[0] if " " in clipped else clipped).rstrip(",;: ") + "…"
print(json.dumps({name: short(schema["description"]) for name, schema in schemas.CONTROL_SCHEMAS.items()}))
`], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout.trim().split('\n').pop());
}

test('each Hermes Control tool says what it does in the line Hermes 1.0.x lists for a deferred tool', () => {
  const lines = catalogLines();
  const names = Object.keys(lines);
  assert.equal(names.length, 20);
  assert.equal(new Set(Object.values(lines)).size, names.length, JSON.stringify(lines, null, 1));
  for (const [name, line] of Object.entries(lines)) {
    assert.doesNotMatch(line, /^Hermes Control/, name);
  }
  assert.match(lines.tab_navigate, /Load a URL/);
  assert.match(lines.tab_screenshot, /screenshot/);
  assert.match(lines.tab_list, /List the tabs/);
});
