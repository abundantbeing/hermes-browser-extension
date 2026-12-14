import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { pythonExecutable } from './python-bin.mjs';

const PY = pythonExecutable();

function runPython(script) {
  const result = spawnSync(PY, ['-c', script], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout.trim().split('\n').pop());
}

const PROBE = `
import importlib.util, json, pathlib, sys

root = pathlib.Path.cwd() / "companion-plugin"
spec = importlib.util.spec_from_file_location(
    "probe_plugin", root / "__init__.py", submodule_search_locations=[str(root)])
module = importlib.util.module_from_spec(spec)
module.__package__ = "probe_plugin"
sys.modules["probe_plugin"] = module
spec.loader.exec_module(module)
hooks = sys.modules["probe_plugin.hooks"]
control_tools = sys.modules["probe_plugin.control_tools"]

class Ctx:
    profile_name = "default"
    def get_config(self, key, default=None):
        return default
    def register_tool(self, *args, **kwargs):
        pass
    def register_hook(self, *args, **kwargs):
        pass
    def register_skill(self, *args, **kwargs):
        pass
    def register_platform_handler(self, *args, **kwargs):
        pass

module.register(Ctx())

ids = {"session_id": "sess-A", "turn_id": "turn-1", "task_id": "task-1"}
control_tools.background_browser_available = lambda session_id, kwargs: True
with_tabs = hooks.pre_llm_call(user_message="Book me a table for two", **ids)
control_tools.background_browser_available = lambda session_id, kwargs: False
without_tabs = hooks.pre_llm_call(user_message="Book me a table for two", **ids)
print(json.dumps({"with_tabs": with_tabs, "without_tabs": without_tabs, "notice": hooks.BACKGROUND_TABS_NOTICE}))
`;

test('the background task tabs notice reaches the turn only while the tabs are connected', () => {
  const seen = runPython(PROBE);
  assert.deepEqual(seen.with_tabs, { context: seen.notice });
  assert.equal(seen.without_tabs, null);
});

test('the background task tabs notice says availability is not permission', () => {
  const { notice } = runPython(PROBE);
  assert.match(notice, /not permission/);
  assert.match(notice, /ask before using these tabs/);
  assert.match(notice, /person's own signed-in browser/);
});

test('the background task tabs notice never tells the model to open a tab', () => {
  const { notice } = runPython(PROBE);
  assert.doesNotMatch(notice, /\buse tab_create\b/i);
  assert.doesNotMatch(notice, /\bfor interactive browser tasks\b/i);
  assert.doesNotMatch(notice, /\btry tab_create first\b/i);
});

test('the bundled skill does not tell the model to open background tabs unasked', () => {
  const skill = readFileSync('companion-plugin/skills/hermes-browser-extension/SKILL.md', 'utf8');
  assert.doesNotMatch(skill, /try `tab_create`\s+first/);
  assert.match(skill, /not permission to use them/);
});
