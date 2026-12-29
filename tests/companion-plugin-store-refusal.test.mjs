import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { pythonExecutable } from './python-bin.mjs';

const PY = pythonExecutable();

function runPython(script) {
  const result = spawnSync(PY, ['-c', script], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout.trim().split('\n').pop());
}

const SCRIPT = `
import asyncio, importlib.util, json, logging, pathlib, sys

try:
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
except ImportError:
    print(json.dumps({"skipped": True}))
    raise SystemExit(0)

root = pathlib.Path.cwd() / "companion-plugin"
spec = importlib.util.spec_from_file_location(
    "store_refusal_plugin", root / "__init__.py", submodule_search_locations=[str(root)])
module = importlib.util.module_from_spec(spec)
module.__package__ = "store_refusal_plugin"
sys.modules["store_refusal_plugin"] = module
spec.loader.exec_module(module)

records = []
class Capture(logging.Handler):
    def emit(self, record):
        records.append((record.levelname, record.getMessage()))
logging.getLogger("store_refusal_plugin").addHandler(Capture())
logging.getLogger("store_refusal_plugin").setLevel(logging.DEBUG)

class PluginState:
    data_dir = None
    def get(self, key, default=None):
        return default

class Ctx:
    state = PluginState()
    def __init__(self, profile_name="default"):
        self.profile_name = profile_name
    def get_config(self, key, default=None):
        return default
    def register_tool(self, *a, **k): pass
    def register_hook(self, *a, **k): pass
    def register_skill(self, *a, **k): pass
    def register_platform_handler(self, platform, factory):
        self.factory = factory

class StoreWithoutOpener:
    def _check_auth(self, request):
        return None

class StoreThatRaises(StoreWithoutOpener):
    async def _ensure_store_async(self):
        raise PermissionError("state.db is not readable by example-user")

REGISTER = "/api/plugins/hermes-browser-extension/control/register"
BODY = {"protocol_version": 1, "controller_id": "ctl-1", "browser_profile_id": "bp-1",
        "session_id": "sess-secret-id", "capabilities": ["controller.noop", "browser_snapshot"]}

async def main():
    ctx = Ctx()
    module.register(ctx)
    second = Ctx("atlas")
    module.register(second)
    out = {}
    for label, context, adapter in (
        ("no_store", ctx, StoreWithoutOpener()),
        ("raises", ctx, StoreThatRaises()),
        ("second_profile", second, StoreThatRaises()),
    ):
        app = web.Application()
        context.factory(app, adapter)
        async with TestClient(TestServer(app)) as client:
            answers = []
            for _ in range(3):
                response = await client.post(REGISTER, json=BODY)
                payload = await response.json()
                answers.append([response.status, payload["error"]["code"], payload["error"]["message"]])
        out[label] = answers
    out["warnings"] = [message for level, message in records if level == "WARNING"]
    return out

print(json.dumps(asyncio.run(main())))
`;

test('a session store the plugin cannot open is refused with a message that says where to look, and logged once per profile and cause', () => {
  const data = runPython(SCRIPT);
  if (data.skipped) return;
  for (const label of ['no_store', 'raises', 'second_profile']) {
    for (const [status, code, message] of data[label]) {
      assert.equal(status, 503, label);
      assert.equal(code, 'session_db_unavailable', label);
      assert.match(message, /session store/, label);
      assert.match(message, /gateway log/, label);
    }
  }
  assert.equal(data.warnings.length, 3, JSON.stringify(data.warnings));
  assert.match(data.warnings[0], /no session store/);
  assert.match(data.warnings[0], /'default'/);
  assert.match(data.warnings[1], /PermissionError/);
  assert.match(data.warnings[1], /'default'/);
  assert.match(data.warnings[2], /PermissionError/);
  assert.match(data.warnings[2], /'atlas'/);
  for (const warning of data.warnings) {
    assert.doesNotMatch(warning, /sess-secret-id/, 'the log never names the session');
    assert.doesNotMatch(warning, /example-user/, 'the log never carries the error text, which can hold paths and names');
  }
});
