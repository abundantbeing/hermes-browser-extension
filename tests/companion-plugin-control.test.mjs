import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { CONTROLLER_BROWSER_CAPABILITIES } from '../extension/lib/controller-protocol.mjs';
import { PLUGIN_TOOL_NAMES } from '../extension/lib/control-tool-names.mjs';
import { pythonExecutable } from './python-bin.mjs';

const PY = pythonExecutable();

// Hermes Control inside the companion plugin: the broker, the register and socket
// routes, and the tools. These tests drive the real plugin code, the real aiohttp
// router and a real WebSocket to a fake controller, all in-process. They never
// start a gateway or open a socket to one (skipped when aiohttp is missing).

function runPython(script) {
  const result = spawnSync(PY, ['-c', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim().split('\n').pop();
}

const PRELUDE = `
import asyncio, importlib.util, json, pathlib, sys, tempfile, threading, time

root = pathlib.Path.cwd() / "companion-plugin"
spec = importlib.util.spec_from_file_location(
    "probe_plugin", root / "__init__.py", submodule_search_locations=[str(root)])
module = importlib.util.module_from_spec(spec)
module.__package__ = "probe_plugin"
sys.modules["probe_plugin"] = module
spec.loader.exec_module(module)
registry = sys.modules["probe_plugin.profile_registry"]
broker_module = sys.modules["probe_plugin.control_broker"]
routes = sys.modules["probe_plugin.control_routes"]
tools = sys.modules["probe_plugin.control_tools"]
schemas = sys.modules["probe_plugin.control_schemas"]

BASE = "/api/plugins/hermes-browser-extension"
REGISTER = BASE + "/control/register"
WS = BASE + "/control/ws"
TOKEN = "Bearer paired-token"
OTHER = "Bearer other-token"
PROTOCOL = "hermes-browser-control-v1"
CAPS = ["controller.noop", "browser_click", "browser_snapshot", "browser_navigate", "browser_screenshot", "browser_batch"]

class Adapter:
    async def _ensure_session_db_async(self):
        class Db:
            def get_session(self, session_id):
                return {"id": session_id}
        return Db()
    def _check_auth(self, request):
        from aiohttp import web
        if request.headers.get("Authorization") in (TOKEN, OTHER):
            return None
        return web.json_response({"error": {"code": "gateway_auth_failed"}}, status=401)

class StoreAdapter(Adapter):
    def __init__(self, known, db_ok=True):
        self.known, self.db_ok = known, db_ok
    async def _ensure_session_db_async(self):
        if not self.db_ok:
            return None
        known = self.known
        class Db:
            def get_session(self, session_id):
                return {"id": session_id} if session_id in known else None
        return Db()

class Clock:
    now = 1000.0
    def __call__(self):
        return self.now

def body(session="sess-A", controller="ctl-1", profile="bp-1", caps=CAPS, version=1):
    return {"protocol_version": version, "controller_id": controller, "browser_profile_id": profile,
            "session_id": session, "capabilities": caps}

async def make(adapter=None, listed_tools=(), **broker_kwargs):
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
    registry = sys.modules["probe_plugin.profile_registry"]
    if broker_kwargs:
        broker = broker_module.ControlBroker(**broker_kwargs)
        with broker_module._BROKER_LOCK:
            broker_module._BROKERS["luxord"] = broker
    else:
        broker = broker_module.get_control_broker("luxord")
    broker.reset()
    store = registry.ensure_context_store("luxord")
    registry.register_listener_profile(
        profile="luxord", store=store, broker=broker, tools=listed_tools, hooks=(), version="test"
    )
    app = web.Application()
    routes.make_wire_extra("luxord")(app.router, adapter or Adapter())
    shots = tempfile.mkdtemp(prefix="hbc-shots-")
    tools.configure(broker=broker, profile="luxord", screenshot_dir=shots)
    client = TestClient(TestServer(app))
    await client.start_server()
    return client, broker, shots

async def register(client, token=TOKEN, **kwargs):
    response = await client.post(REGISTER, headers={"Authorization": token}, json=body(**kwargs))
    return response.status, await response.json()

async def connect(client, ticket, protocols=None):
    protocols = protocols if protocols is not None else (PROTOCOL, "hermes-browser-control-ticket." + ticket)
    return await client.ws_connect(WS, protocols=protocols)

async def attach(client, broker, **kwargs):
    status, payload = await register(client, **kwargs)
    assert status == 201, payload
    ws = await connect(client, payload["ticket"])
    for _ in range(400):
        scopes = broker.lane_scopes(profile_id="luxord", session_id=kwargs.get("session", "sess-A"))
        if any(s.controller_id == kwargs.get("controller", "ctl-1") and broker._controllers[s].connected for s in scopes):
            break
        await asyncio.sleep(0.02)
    return ws, payload

def call(action, args=None, session="sess-A"):
    """The tool handler, run in a worker thread as Hermes runs it."""
    return asyncio.to_thread(tools.run_control_action, action, args if args is not None else {}, {"session_id": session, "task_id": "task-1"})

async def refused(awaitable):
    try:
        await awaitable
    except Exception as error:
        return getattr(error, "status", type(error).__name__)
    return None
`;

const SKIP_GUARD = `
try:
    import aiohttp  # noqa: F401
except ImportError:
    print(json.dumps({"skipped": True}))
    raise SystemExit(0)
`;

function skipped(data) {
  return data && data.skipped === true;
}

test('the Hermes Control tools, schemas, broker actions and the extension capabilities are the same twenty actions', () => {
  const out = runPython(`${PRELUDE}
print(json.dumps({"actions": list(broker_module.CONTROL_ACTIONS), "schemas": sorted(schemas.CONTROL_SCHEMAS),
                  "tools": list(tools.TOOL_NAMES), "caps": sorted(broker_module.CONTROL_CAPABILITIES),
                  "mapping": schemas.TOOL_NAMES,
                  "names": [schemas.CONTROL_SCHEMAS[schemas.TOOL_NAMES[name]]["name"] for name in broker_module.CONTROL_ACTIONS],
                  "descriptions": [schemas.CONTROL_SCHEMAS[schemas.TOOL_NAMES[name]]["description"] for name in broker_module.CONTROL_ACTIONS],
                  "types": [schemas.CONTROL_SCHEMAS[schemas.TOOL_NAMES[name]]["parameters"]["type"] for name in broker_module.CONTROL_ACTIONS]}))
`);
  const data = JSON.parse(out);
  assert.deepEqual([...data.actions].sort(), [...CONTROLLER_BROWSER_CAPABILITIES].sort());
  // The plugin and the extension name every action's tool the same way (tab_*).
  assert.deepEqual(data.mapping, { ...PLUGIN_TOOL_NAMES });
  const toolNames = data.actions.map((action) => PLUGIN_TOOL_NAMES[action]);
  assert.deepEqual(data.schemas, [...toolNames].sort());
  assert.deepEqual(data.tools, toolNames);
  assert.deepEqual(data.names, toolNames);
  assert.deepEqual(data.caps, ['controller.noop', 'controller.select_values', ...data.actions].sort());
  assert.equal(data.actions.length, 20);
  for (const description of data.descriptions) {
    assert.match(description, /person's own browser through the Hermes Browser Extension/);
    assert.match(description, /separate from browser_exec/);
  }
  for (const type of data.types) assert.equal(type, 'object');
  // Raw CDP and page evaluation are not a capability the broker will accept.
  for (const name of ['browser_cdp', 'browser_evaluate', 'browser_exec', 'browser_artifact_download', 'browser_artifact_upload']) {
    assert.ok(!data.caps.includes(name), name);
  }
});

test('tab_select accepts exact multi-select labels without changing the scalar or batch schema', () => {
  const data = JSON.parse(runPython(`${PRELUDE}
params = schemas.CONTROL_SCHEMAS["tab_select"]["parameters"]
for labels in [[" Red ", "red"], ["x" * 128] + list(map(str, range(19)))]:
    assert tools._missing_argument("browser_select", {"ref": "@e1", "values": labels}) is None
for value in ("", 2024, 0, False):
    assert tools._missing_argument("browser_select", {"ref": "@e1", "value": value}) is None
for value in (None, ["A"], {}):
    assert tools._missing_argument("browser_select", {"ref": "@e1", "value": value}) is not None
assert "values" not in schemas.CONTROL_SCHEMAS["tab_batch"]["parameters"]["properties"]["actions"]["items"]["properties"]
print(json.dumps(params))
`));
  assert.deepEqual(data.required, ['ref']);
  assert.equal(data.properties.value.type, 'string');
  const { type, minItems, maxItems, uniqueItems, items } = data.properties.values;
  assert.match(data.properties.values.description, /native <select multiple>.*replace.*include all labels.*explicit approval/i);
  assert.deepEqual([type, minItems, maxItems, uniqueItems, items.type, items.maxLength], ['array', 2, 20, true, 'string', 128]);
});

test('tab_select rejects malformed, conflicting and batched arrays before dispatch', () => {
  runPython(`${PRELUDE}
def invalid(args, action="browser_select"):
    result = json.loads(tools.run_control_action(action, args, {"session_id": "sess-A"}))
    assert result["code"] == "invalid_arguments", (args, result)

labels = ["A", "B"]
invalid({"values": labels})
invalid({"ref": "@e1"})
invalid({"ref": "@e1", "value": labels})
for values in (None, "AB", [], ["A"], ["A", "A"], ["A", " "], ["A", chr(65279)], ["A", {}],
               ["A", "x" * 129], ["A", "😀" * 65], list(map(str, range(21)))):
    invalid({"ref": "@e1", "values": values})
for key in ("value", "option", "index", "label"):
    invalid({"ref": "@e1", "values": labels, key: None})
for key in ("value", "values"):
    invalid({"actions": [{"action": "select", "ref": "@e1", key: labels}]}, "browser_batch")
`);
});

test('tab_select negotiates values on both lanes and refuses legacy controllers after reconnect', () => {
  runPython(`${PRELUDE}
for session in ("sess-A", broker_module.BACKGROUND_SESSION):
    broker = broker_module.ControlBroker(command_timeout=0.1)
    tools._broker = lambda kwargs: broker
    sent = []
    def send(frame):
        params = frame["params"]
        sent.append(params["arguments"])
        broker.complete(params["command_id"], ok=True, result="selected")
    def attach_select(caps):
        scope = broker_module.ControllerScope(principal_id="p", profile_id="default", session_id=session,
            controller_id="c", browser_profile_id="b", transport_family="local-api",
            capabilities=broker_module.filter_capabilities(caps))
        broker.attach(scope, send)
    def call(args):
        return tools.run_control_action("browser_select", args, {"session_id": "sess-A", "profile_name": "default"})
    multi = {"ref": "@e2", "values": [" Red ", "red"], "tab_id": 3}
    single = {"ref": "@e2", "value": "id"}
    attach_select(["browser_select", "controller.select_values"])
    assert call(multi) == "selected"
    attach_select(["browser_select"])
    result = call(multi)
    assert result != "selected" and json.loads(result)["code"] == "browser_unavailable", result
    assert call(single) == "selected"
    assert sent == [multi, single]
`);
});

test('register() lists the tools with no attach-dependent check, and a name another toolset owns is left alone', () => {
  const out = runPython(`${PRELUDE}
class Ctx:
    profile_name = "luxord"
    def __init__(self, owned=()):
        self.registered, self.owned = {}, set(owned)
    def get_config(self, key, default=None): return default
    def register_tool(self, name, toolset, schema, handler, check_fn=None, description="", emoji="", **kwargs):
        if name in self.owned:
            return None  # what Hermes does for a name another toolset owns
        self.registered[name] = {"toolset": toolset, "check_fn": check_fn, "handler": handler, "schema": schema}
    def register_hook(self, name, callback): pass
    def register_skill(self, name, path): pass

ctx = Ctx(owned=["tab_click"])
module.register(ctx)
control = {name: entry for name, entry in ctx.registered.items() if name in tools.TOOL_NAMES}
broker = broker_module.get_control_broker("default")
print(json.dumps({"count": len(control), "skipped_owned": "tab_click" not in control, "toolsets": sorted({e["toolset"] for e in control.values()}),
                  "checks": sorted({repr(e["check_fn"]) for e in control.values()}),
                  "schemas_ok": all(e["schema"]["name"] == name for name, e in control.items())}))
`);
  const data = JSON.parse(out);
  assert.equal(data.count, 19);
  assert.equal(data.skipped_owned, true);
  assert.deepEqual(data.toolsets, ['hermes-browser-extension']);
  // The list stays the same all conversation (prompt caching); without a browser a call answers no_browser.
  assert.deepEqual(data.checks, ['None']);
  assert.equal(data.schemas_ok, true);
});

test('a Hermes with its own extension control switched on gets no tab_* tools, and the readiness route lists none', () => {
  const out = runPython(`${PRELUDE}
import types
class Ctx:
    profile_name = "default"
    def __init__(self):
        self.registered = []
    def get_config(self, key, default=None): return default
    def register_tool(self, name, *args, **kwargs): self.registered.append(name)
    def register_hook(self, name, callback): pass
    def register_skill(self, name, path): pass
listed = {}
module.status_route.register_status_route = lambda ctx, tools, **kwargs: listed.update({"tools": list(tools)})
def control_count(flag):
    core = types.ModuleType("gateway.browser_control_broker")
    core.browser_control_enabled = flag
    sys.modules["gateway"] = types.ModuleType("gateway")
    sys.modules["gateway.browser_control_broker"] = core
    ctx = Ctx()
    module.register(ctx)
    return [sum(name in tools.TOOL_NAMES for name in names) for names in (ctx.registered, listed["tools"])]
def broken():
    raise RuntimeError("config unreadable")
seen = {"on": control_count(lambda: True), "off": control_count(lambda: False), "broken": control_count(broken)}
del sys.modules["gateway"], sys.modules["gateway.browser_control_broker"]
ctx = Ctx()
module.register(ctx)
seen["none"] = [sum(name in tools.TOOL_NAMES for name in names) for names in (ctx.registered, listed["tools"])]
print(json.dumps(seen))
`);
  const data = JSON.parse(out);
  // Switched on (0.22.5 and earlier): the extension attaches to core's broker, so these would only answer no_browser.
  assert.deepEqual(data.on, [0, 0]);
  // Off, unreadable, or a Hermes without it: the extension falls back to the plugin's route.
  assert.deepEqual(data.off, [20, 20]);
  assert.deepEqual(data.broken, [20, 20]);
  assert.deepEqual(data.none, [20, 20]);
});

test('a second plugin load reuses the same broker, classes and route versus tool wiring', () => {
  const out = runPython(`
import asyncio, importlib.util, json, pathlib, sys, tempfile, types
${SKIP_GUARD}
root = pathlib.Path.cwd() / "companion-plugin"
if "hermes_plugins" not in sys.modules:
    ns = types.ModuleType("hermes_plugins")
    ns.__path__ = []
    sys.modules["hermes_plugins"] = ns

BASE = "/api/plugins/hermes-browser-extension"
REGISTER = BASE + "/control/register"
WS = BASE + "/control/ws"
TOKEN = "Bearer paired-token"
PROTOCOL = "hermes-browser-control-v1"
CAPS = ["controller.noop", "browser_click", "browser_snapshot", "browser_navigate", "browser_screenshot", "browser_batch"]
PLUGIN = "hermes_plugins.hermes_browser_extension"
OTHER_HOME = "hermes_plugins.hermes_browser_extension__home_0123456789ab"

class Adapter:
    async def _ensure_session_db_async(self):
        class Db:
            def get_session(self, session_id):
                return {"id": session_id}
        return Db()
    def _check_auth(self, request):
        from aiohttp import web
        if request.headers.get("Authorization") == TOKEN:
            return None
        return web.json_response({"error": {"code": "gateway_auth_failed"}}, status=401)

class Ctx:
    profile_name = "luxord"
    def get_config(self, key, default=None): return default
    def register_tool(self, *args, **kwargs): pass
    def register_hook(self, name, callback): pass
    def register_skill(self, name, path): pass
    def register_platform_handler(self, *args, **kwargs): pass

def evict(prefix):
    for name in list(sys.modules):
        if name == prefix or name.startswith(prefix + "."):
            sys.modules.pop(name, None)

def load_plugin(name):
    parent = name.rpartition(".")[0]
    if parent and parent not in sys.modules:
        namespace = types.ModuleType(parent)
        namespace.__path__ = []
        sys.modules[parent] = namespace
    spec = importlib.util.spec_from_file_location(name, root / "__init__.py", submodule_search_locations=[str(root)])
    module = importlib.util.module_from_spec(spec)
    module.__package__ = name
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module

def body(session="sess-A", controller="ctl-1", profile="bp-1", caps=CAPS, version=1):
    return {"protocol_version": version, "controller_id": controller, "browser_profile_id": profile,
            "session_id": session, "capabilities": caps}

async def attach(client, broker, **kwargs):
    response = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body(**kwargs))
    assert response.status == 201, await response.json()
    ticket = (await response.json())["ticket"]
    ws = await client.ws_connect(WS, protocols=(PROTOCOL, "hermes-browser-control-ticket." + ticket))
    for _ in range(400):
        scopes = broker.lane_scopes(profile_id="luxord", session_id=kwargs.get("session", "sess-A"))
        if any(broker._controllers[s].connected for s in scopes):
            break
        await asyncio.sleep(0.02)
    return ws

async def main():
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer

    module_first = load_plugin(PLUGIN)
    registry = sys.modules[PLUGIN + ".profile_registry"]
    module_first.register(Ctx())
    routes = sys.modules[PLUGIN + ".control_routes"]
    tools_first = sys.modules[PLUGIN + ".control_tools"]
    broker_first = sys.modules[PLUGIN + ".control_broker"]
    route_broker = broker_first.get_control_broker("luxord")

    app = web.Application()
    routes.make_wire_extra("luxord")(app.router, Adapter())
    shots = tempfile.mkdtemp(prefix="hbc-shots-")
    tools_first.configure(broker=route_broker, profile="luxord", screenshot_dir=shots)
    client = TestClient(TestServer(app))
    await client.start_server()

    async with client:
        ws = await attach(client, route_broker)
        attached_before = len(route_broker.lane_scopes(profile_id="luxord", session_id="sess-A"))

        evict(PLUGIN)
        module_second = load_plugin(PLUGIN)
        module_second.register(Ctx())
        tools_second = sys.modules[PLUGIN + ".control_tools"]
        broker_second = sys.modules[PLUGIN + ".control_broker"]
        tool_broker = broker_second.get_control_broker("luxord")
        route_seen = len(route_broker.lane_scopes(profile_id="luxord", session_id="sess-A"))
        tool_seen = len(tool_broker.lane_scopes(profile_id="luxord", session_id="sess-A"))

        try:
            raise broker_first.ControllerUnavailable("probe")
        except broker_second.ControllerUnavailable:
            exception_caught = True
        except Exception:
            exception_caught = False

        task = asyncio.create_task(asyncio.to_thread(
            tools_second.run_control_action, "browser_snapshot", {}, {"session_id": "sess-A", "task_id": "task-1"}))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": "RELOAD_WIRED"}})
        tool_result = await task
        await ws.close()

    other_home = load_plugin(OTHER_HOME)
    other_broker = sys.modules[OTHER_HOME + ".control_broker"].get_control_broker("luxord")

    return {
        "same_broker": route_broker is tool_broker,
        "same_exception_class": broker_first.ControllerUnavailable is broker_second.ControllerUnavailable,
        "exception_caught": exception_caught,
        "attached_before": attached_before,
        "route_seen": route_seen,
        "tool_seen": tool_seen,
        "tool_result": tool_result,
        "homes_isolated": route_broker is not other_broker,
    }

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.same_broker, true);
  assert.equal(data.same_exception_class, true);
  assert.equal(data.exception_caught, true);
  assert.equal(data.attached_before, 1);
  assert.equal(data.route_seen, 1);
  assert.equal(data.tool_seen, 1);
  assert.equal(data.tool_result, 'RELOAD_WIRED');
  assert.equal(data.homes_isolated, true);
});

test("attaching or detaching a browser never touches Hermes' tool list mid-conversation", () => {
  const out = runPython(`${PRELUDE}
import types
clears = []
sys.modules["model_tools"] = types.SimpleNamespace(_clear_tool_defs_cache=lambda: clears.append(True))
class Ctx:
    profile_name = "default"
    def get_config(self, key, default=None): return default
    def register_tool(self, *args, **kwargs): pass
    def register_hook(self, name, callback): pass
    def register_skill(self, name, path): pass
    def register_platform_handler(self, *args, **kwargs): pass
module.register(Ctx())
broker = broker_module.get_control_broker("default")
scope = broker_module.ControllerScope(principal_id="p", profile_id="default", session_id="sess-A", controller_id="c",
                                      browser_profile_id="b", transport_family="local-api", capabilities=frozenset(CAPS))
owner = object()
broker.attach(scope, lambda frame: None, owner=owner)
broker.disconnect(scope, owner=owner)
broker.reset()
del sys.modules["model_tools"]
print(json.dumps({"clears": len(clears)}))
`);
  assert.equal(JSON.parse(out).clears, 0);
  // Hermes' private tool-list cache and attach-dependent checks stay out of the plugin.
  const source = readFileSync(new URL('../companion-plugin/control_tools.py', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /model_tools|_clear_tool_defs_cache|add_presence_listener|check_fn\s*=|runtime_check_fn|no_cache_check_fn/);
  // The bundled skill and the docs describe the same always-listed tools the agent sees.
  for (const doc of ['skills/hermes-browser-extension/SKILL.md', 'README.md', 'install.md']) {
    const text = readFileSync(new URL(`../companion-plugin/${doc}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
    assert.doesNotMatch(text, /exist only while|(?:offered|listed|registered) (?:only )?while|stay hidden/i, doc);
  }
});

test('both routes refuse without the API server auth, a registration is validated, and capabilities are filtered', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
class Raising:
    def _check_auth(self, request): raise RuntimeError("boom")
class NoCheck: pass

async def main():
    seen = {}
    client, broker, _ = await make()
    async with client:
        anonymous = await client.post(REGISTER, json=body())
        wrong = await client.post(REGISTER, headers={"Authorization": "Bearer nope"}, json=body())
        seen["unauthenticated"] = [anonymous.status, wrong.status]
        seen["get_register"] = (await client.get(REGISTER, headers={"Authorization": TOKEN})).status
        seen["post_ws"] = (await client.post(WS, headers={"Authorization": TOKEN})).status
        bad = {}
        for label, payload in {
            "not_object": [1, 2], "protocol_2": body(version=2), "protocol_true": body(version=True), "protocol_str": body(version="1"),
            "no_controller": body(controller=""), "no_profile": body(profile=" "), "no_session": body(session=""),
            "long_session": body(session="s" * 257), "control_char": body(session="a\\x01b"),
            "caps_not_list": body(caps="browser_click"), "caps_empty": body(caps=[]),
            "caps_unknown_only": body(caps=["browser_cdp", "browser_evaluate", "browser_exec", "browser_artifact_upload"]),
        }.items():
            response = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=payload)
            bad[label] = [response.status, (await response.json())["error"]["code"]]
        seen["bad"] = bad
        text = await client.post(REGISTER, headers={"Authorization": TOKEN}, data="not json")
        seen["not_json"] = text.status
        huge = await client.post(REGISTER, headers={"Authorization": TOKEN}, data="x" * 70_000)
        seen["huge"] = huge.status
        ok = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body(caps=CAPS + ["browser_cdp", "browser_evaluate", 7, None]))
        seen["ok_status"] = ok.status
        seen["cache"] = ok.headers.get("Cache-Control")
        seen["ok"] = await ok.json()
        seen["tickets_minted"] = len(broker._tickets)
    for label, adapter in (("raising", Raising()), ("nocheck", NoCheck())):
        client, _, _ = await make(adapter)
        async with client:
            seen[label] = (await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body())).status
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.deepEqual(data.unauthenticated, [401, 401]);
  assert.equal(data.get_register, 405);
  assert.equal(data.post_ws, 405);
  assert.equal(data.raising, 401);
  assert.equal(data.nocheck, 401);
  for (const [label, [status]] of Object.entries(data.bad)) assert.equal(status, 400, label);
  assert.equal(data.bad.protocol_true[1], 'browser_control_protocol_unsupported');
  assert.equal(data.bad.caps_unknown_only[1], 'browser_control_no_capabilities');
  assert.equal(data.bad.no_session[1], 'browser_control_invalid_registration');
  assert.equal(data.not_json, 400);
  assert.equal(data.huge, 413);
  assert.equal(data.ok_status, 201);
  assert.equal(data.cache, 'no-store');
  assert.equal(data.tickets_minted, 1, 'only the valid registration minted a ticket');
  assert.equal(data.ok.protocol_version, 1);
  assert.equal(data.ok.ws_path, '/api/plugins/hermes-browser-extension/control/ws');
  assert.equal(data.ok.ticket_expires_in_seconds, 30);
  assert.match(data.ok.ticket, /^[A-Za-z0-9_-]{30,}$/);
  assert.deepEqual(data.ok.scope.capabilities, ['browser_batch', 'browser_click', 'browser_navigate', 'browser_screenshot', 'browser_snapshot', 'controller.noop']);
  assert.equal(data.ok.scope.profile_id, 'luxord');
  assert.equal(data.ok.scope.transport_family, 'local-api');
  assert.match(data.ok.scope.principal_id, /^principal:luxord:[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(data.ok.scope).includes('paired-token'));
});

test('the plugin adds no /p/<profile> route, and a registration Hermes forwards under /p/<profile>/ gets its socket path there', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
    first, _, _ = await make()
    async with first:
        own = await first.post("/p/work" + REGISTER, headers={"Authorization": TOKEN},
                               json=body(session="sess-B", profile="bp-w", caps=CAPS))
        own_status = own.status
    # Hermes core (NousResearch/hermes-agent#147703) hands /p/<profile>/api/plugins/... to that
    # profile's own handlers; stand in for it with the same handler at the prefixed path.
    app = web.Application()
    app.router.add_post("/p/work" + REGISTER, routes.make_register_handler(Adapter(), profile="luxord"))
    client = TestClient(TestServer(app))
    await client.start_server()
    async with client:
        ok = await client.post(
            "/p/work" + REGISTER,
            headers={"Authorization": TOKEN},
            json=body(session="sess-B", profile="bp-w", caps=CAPS),
        )
        return {"own": own_status, "status": ok.status, "ws_path": (await ok.json()).get("ws_path")}
print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.own, 404, 'the plugin serves plain paths only');
  assert.equal(data.status, 201);
  assert.equal(
    data.ws_path,
    '/p/work/api/plugins/hermes-browser-extension/control/ws',
  );
});

test('through the real factory, register and the socket both refuse an unauthenticated or ticketless caller', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
class Ctx:
    profile_name = "luxord"
    def __init__(self): self.factories = []
    def get_config(self, key, default=None): return default
    def register_tool(self, *args, **kwargs): pass
    def register_hook(self, name, callback): pass
    def register_skill(self, name, path): pass
    def register_platform_handler(self, platform, factory): self.factories.append((platform, factory))

async def main():
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
    ctx = Ctx()
    module.register(ctx)
    app = web.Application()
    ctx.factories[0][1](app, Adapter())
    seen = {}
    async with TestClient(TestServer(app)) as client:
        seen["register"] = [(await client.post(REGISTER, json=body())).status,
                            (await client.post(REGISTER, headers={"Authorization": "Bearer nope"}, json=body())).status]
        seen["ws_plain"] = await refused(client.ws_connect(WS))
        listing = await client.get(BASE + "/status", headers={"Authorization": TOKEN})
        seen["routes"] = (await listing.json())["routes"]
        seen["tools"] = (await listing.json())["tools"]
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.deepEqual(data.register, [401, 401]);
  assert.equal(data.ws_plain, 401);
  assert.ok(data.routes.includes('/api/plugins/hermes-browser-extension/control/register'));
  assert.ok(data.routes.includes('/api/plugins/hermes-browser-extension/control/ws'));
  for (const action of CONTROLLER_BROWSER_CAPABILITIES) assert.ok(data.tools.includes(PLUGIN_TOOL_NAMES[action]), action);
});

test('the socket takes a ticket only from the subprotocol, exactly once, and not after it expires', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    seen = {}
    clock = Clock()
    client, broker, _ = await make(clock=clock)
    async with client:
        _, first = await register(client)
        ticket = first["ticket"]
        seen["no_protocols"] = await refused(client.ws_connect(WS))
        seen["only_version"] = await refused(connect(client, ticket, protocols=(PROTOCOL,)))
        seen["only_ticket"] = await refused(connect(client, ticket, protocols=("hermes-browser-control-ticket." + ticket,)))
        seen["wrong_ticket"] = await refused(connect(client, "not-a-ticket"))
        seen["empty_ticket"] = await refused(connect(client, "", protocols=(PROTOCOL, "hermes-browser-control-ticket.")))
        seen["two_tickets"] = await refused(connect(client, ticket, protocols=(PROTOCOL, "hermes-browser-control-ticket." + ticket, "hermes-browser-control-ticket." + ticket)))
        seen["query_ticket"] = await refused(client.ws_connect(WS + "?ticket=" + ticket, protocols=(PROTOCOL, "hermes-browser-control-ticket." + ticket)))
        seen["untouched"] = broker.pending_count == 0 and not broker.any_connected()
        ws = await connect(client, ticket)
        seen["negotiated"] = ws.protocol
        for _ in range(400):
            if broker.any_connected(): break
            await asyncio.sleep(0.02)
        seen["attached"] = broker.any_connected()
        seen["reuse"] = await refused(connect(client, ticket))
        await ws.close()
        _, second = await register(client, session="sess-B")
        clock.now += 31
        seen["expired"] = await refused(connect(client, second["ticket"]))
        _, third = await register(client, session="sess-B")
        clock.now += 29
        late = await connect(client, third["ticket"])
        seen["just_in_time"] = late.protocol
        await late.close()
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  for (const label of ['no_protocols', 'only_version', 'only_ticket', 'wrong_ticket', 'empty_ticket', 'two_tickets', 'query_ticket', 'reuse', 'expired']) {
    assert.equal(data[label], 401, label);
  }
  assert.equal(data.untouched, true, 'a refused attempt neither attached nor consumed the ticket');
  assert.equal(data.negotiated, 'hermes-browser-control-v1');
  assert.equal(data.attached, true);
  assert.equal(data.just_in_time, 'hermes-browser-control-v1');
});

test('a tool call reaches a connected fake controller over the real WebSocket and completes', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    seen = {}
    client, broker, shots = await make()
    async with client:
        ws, registered = await attach(client, broker)
        # a heartbeat is echoed, and a result for an unknown command is ignored
        await ws.send_json({"method": "browser.controller.heartbeat", "params": {"nonce": "n-1"}})
        seen["heartbeat"] = await ws.receive_json(timeout=3)
        await ws.send_json({"method": "browser.controller.result", "params": {"command_id": "nope", "ok": True, "result": "x"}})

        task = asyncio.create_task(call("browser_click", {"ref": "@e5", "tab_id": 3}))
        frame = await ws.receive_json(timeout=5)
        seen["frame"] = frame
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "tab_id": 3, "ok": True, "result": {"status": "clicked", "title": "Docs"}}})
        seen["ok_result"] = json.loads(await task)

        task = asyncio.create_task(call("browser_snapshot", {}))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {"command_id": frame["params"]["command_id"], "ok": True, "result": "PAGE SNAPSHOT"}})
        seen["string_result"] = await task

        task = asyncio.create_task(call("browser_click", {"ref": "@e9"}))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": False, "error": {"code": "lease_required", "message": "That tab is not attached."}}})
        seen["refused"] = json.loads(await task)

        image = "data:image/png;base64,iVBORw0KGgo="
        task = asyncio.create_task(call("browser_screenshot", {}))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"status": "captured", "dataUrl": image}}})
        shot = json.loads(await task)
        seen["shot"] = {key: value for key, value in shot.items() if key not in ("screenshot_path", "media")}
        import os, pathlib
        path = pathlib.Path(shot["screenshot_path"])
        seen["shot_file"] = [path.parent == pathlib.Path(shots), path.read_bytes()[:4].hex(), shot["media"] == "MEDIA:" + str(path), image in json.dumps(shot)]

        task = asyncio.create_task(call("browser_screenshot", {}))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"status": "captured", "dataUrl": "data:text/html;base64,AAAA"}}})
        seen["bad_shot"] = json.loads(await task)["code"]

        # detach: the controller leaves, and the lane is gone
        await ws.send_json({"method": "browser.controller.detach", "params": {}})
        seen["detach_reply"] = await ws.receive_json(timeout=3)
        seen["lane_after_detach"] = len(broker.lane_scopes(profile_id="luxord", session_id="sess-A"))
        await ws.close()
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.deepEqual(data.heartbeat, { method: 'browser.controller.heartbeat', params: { nonce: 'n-1', ok: true } });
  assert.equal(data.frame.method, 'browser.controller.command');
  assert.equal(data.frame.params.action, 'browser_click');
  assert.deepEqual(data.frame.params.arguments, { ref: '@e5', tab_id: 3 });
  assert.equal(data.frame.params.controller_id, 'ctl-1');
  assert.equal(data.frame.params.browser_profile_id, 'bp-1');
  assert.match(data.frame.params.command_id, /^[0-9a-f]{32}$/);
  assert.deepEqual(data.ok_result, { status: 'clicked', title: 'Docs' });
  assert.equal(data.string_result, 'PAGE SNAPSHOT');
  assert.deepEqual(data.refused, { success: false, error: 'That tab is not attached.', code: 'lease_required' });
  assert.deepEqual(data.shot, { status: 'captured' });
  assert.deepEqual(data.shot_file, [true, '89504e47', true, false]);
  assert.equal(data.bad_shot, 'screenshot_unavailable');
  assert.deepEqual(data.detach_reply, { method: 'browser.controller.detach', params: { ok: true } });
  assert.equal(data.lane_after_detach, 0);
});

test('a command that is not answered times out and is cancelled on the controller, and the extension can cancel one', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    seen = {}
    client, broker, _ = await make(command_timeout=0.4)
    async with client:
        ws, _ = await attach(client, broker)
        task = asyncio.create_task(call("browser_snapshot", {}))
        command = await ws.receive_json(timeout=5)
        started = time.monotonic()
        seen["timeout"] = json.loads(await task)
        seen["waited"] = round(time.monotonic() - started, 1)
        cancel = await ws.receive_json(timeout=5)
        seen["cancel_frame"] = [cancel["method"], cancel["params"]["command_id"] == command["params"]["command_id"]]
        seen["pending_after_timeout"] = broker.pending_count
        # a late answer to the timed-out command resolves nothing
        await ws.send_json({"method": "browser.controller.result", "params": {"command_id": command["params"]["command_id"], "ok": True, "result": "late"}})

        # the extension cancels a command by its tool call id
        scope = broker.scope_for_session(profile_id="luxord", session_id="sess-A")
        def dispatch():
            try:
                broker._command_timeout = 10
                return broker.dispatch(scope, action="browser_click", arguments={"ref": "@e1"}, tool_call_id="call-7")
            except Exception as error:
                return type(error).__name__
        task = asyncio.create_task(asyncio.to_thread(dispatch))
        command = await ws.receive_json(timeout=5)
        seen["tool_call_id_on_wire"] = command["params"]["tool_call_id"]
        await ws.send_json({"method": "browser.controller.cancel", "params": {"tool_call_id": "call-7"}})
        seen["cancelled"] = await asyncio.wait_for(task, 5)
        echoed = await ws.receive_json(timeout=5)
        seen["echo"] = [echoed["method"], echoed["params"]["tool_call_id"]]

        # a socket that drops while a command is pending leaves it pending (an offline controller can reconnect)
        broker._command_timeout = 0.3
        task = asyncio.create_task(call("browser_snapshot", {}))
        await ws.receive_json(timeout=5)
        await ws.close()
        seen["after_drop"] = json.loads(await asyncio.wait_for(task, 5))["code"]
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.timeout.code, 'timeout');
  assert.match(data.timeout.error, /take a snapshot before repeating/);
  assert.ok(data.waited >= 0.3 && data.waited < 3, String(data.waited));
  assert.deepEqual(data.cancel_frame, ['browser.controller.cancel', true]);
  assert.equal(data.pending_after_timeout, 0);
  assert.equal(data.tool_call_id_on_wire, 'call-7');
  assert.equal(data.cancelled, 'ControllerCancelled');
  assert.deepEqual(data.echo, ['browser.controller.cancel', 'call-7']);
  assert.equal(data.after_drop, 'timeout');
});

test('with no controller a tool fails soft, never raises, and a call can reach only its own session and profile', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
def code(text):
    return json.loads(text)["code"]

async def main():
    seen = {}
    client, broker, _ = await make()
    async with client:
        none = tools.run_control_action("browser_click", {"ref": "@e1"}, {"session_id": "sess-A"})
        seen["none"] = json.loads(none)
        seen["none_ok_flag"] = seen["none"]["success"]
        seen["weird_args"] = [code(tools.run_control_action("browser_snapshot", weird, {"session_id": "sess-A"})) for weird in (None, [1], "x", 5)]
        seen["no_session"] = [code(tools.run_control_action("browser_snapshot", {}, kwargs)) for kwargs in (None, {}, {"session_id": ""}, {"session_id": None})]
        seen["handler_signature"] = code(tools.make_handler("browser_snapshot")(None, session_id="sess-A", task_id="t", user_task="x"))
        seen["unknown_action_guard"] = code(tools.make_handler("browser_back")({}, session_id="sess-A"))

        ws, _ = await attach(client, broker, session="sess-A")
        # a controller for sess-A is not reachable from sess-B, nor with a model-supplied session id
        seen["other_session"] = code(tools.run_control_action("browser_snapshot", {}, {"session_id": "sess-B"}))
        seen["args_cannot_pick"] = code(tools.run_control_action("browser_snapshot", {"session_id": "sess-A"}, {"session_id": "sess-B"}))
        tools.configure(broker=broker, profile="someone-else", screenshot_dir=None)
        seen["other_profile"] = code(tools.run_control_action("browser_snapshot", {}, {"session_id": "sess-A"}))
        tools.configure(broker=broker, profile="luxord", screenshot_dir=None)
        seen["nothing_sent"] = False
        try:
            await ws.receive(timeout=0.3)
        except asyncio.TimeoutError:
            seen["nothing_sent"] = True

        # a capability the controller did not negotiate is unavailable, not guessed
        ws2, _ = await attach(client, broker, session="sess-C", controller="ctl-2", caps=["controller.noop", "browser_snapshot"])
        seen["not_negotiated"] = code(tools.run_control_action("browser_click", {"ref": "@e1"}, {"session_id": "sess-C"}))
        seen["not_negotiated_text"] = json.loads(tools.run_control_action("browser_click", {"ref": "@e1"}, {"session_id": "sess-C"}))["error"]
        await ws2.close()
        await ws.close()
        # Under a loaded test run the broker can take seconds to see both sockets close.
        for _ in range(1500):
            if not broker.any_connected(): break
            await asyncio.sleep(0.02)
        seen["disconnected"] = not broker.any_connected()
        seen["offline"] = code(tools.run_control_action("browser_snapshot", {}, {"session_id": "sess-A"}))
        seen["available_after"] = broker.any_connected()
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.none.code, 'no_browser');
  assert.equal(data.none_ok_flag, false);
  assert.match(data.none.error, /No browser is connected for this session/);
  assert.deepEqual(data.weird_args, ['no_browser', 'no_browser', 'no_browser', 'no_browser']);
  assert.deepEqual(data.no_session, ['no_session', 'no_session', 'no_session', 'no_session']);
  assert.equal(data.handler_signature, 'no_browser');
  assert.equal(data.unknown_action_guard, 'no_browser');
  assert.equal(data.other_session, 'no_browser');
  assert.equal(data.args_cannot_pick, 'no_browser');
  assert.equal(data.other_profile, 'no_browser');
  assert.equal(data.nothing_sent, true, 'the controller of another session saw no command');
  assert.equal(data.not_negotiated, 'browser_unavailable');
  // The browser is online but does not offer the tool (Firefox has no trusted input): say what it does offer, not "offline".
  assert.match(data.not_negotiated_text, /does not offer tab_click/);
  assert.match(data.not_negotiated_text, /tab_snapshot/);
  assert.match(data.not_negotiated_text, /ask the person to do this step/i);
  assert.doesNotMatch(data.not_negotiated_text, /offline/);
  assert.equal(data.disconnected, true, 'the broker saw both controllers close');
  assert.equal(data.offline, 'browser_unavailable');
  assert.equal(data.available_after, false);
});

test('one session has one principal, two controllers are never guessed between, and an older socket cannot detach a newer one', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
def code(text):
    return json.loads(text)["code"]

async def main():
    seen = {}
    clock = Clock()
    client, broker, _ = await make(clock=clock)
    async with client:
        # the same controller reconnects: the new socket replaces the old, and the old closing detaches nothing
        old, _ = await attach(client, broker)
        scope = broker.lane_scopes(profile_id="luxord", session_id="sess-A")[0]
        old_owner = broker._controllers[scope].owner
        _, again = await register(client)
        new = await connect(client, again["ticket"])
        for _ in range(400):
            await asyncio.sleep(0.02)
            if broker._controllers[scope].owner is not old_owner and broker._controllers[scope].connected:
                break
        await old.close()
        await asyncio.sleep(0.2)
        seen["reconnect_lane"] = len(broker.lane_scopes(profile_id="luxord", session_id="sess-A"))
        seen["reconnect_connected"] = broker.any_connected()
        task = asyncio.create_task(call("browser_snapshot", {}))
        frame = await new.receive_json(timeout=5)
        await new.send_json({"method": "browser.controller.result", "params": {"command_id": frame["params"]["command_id"], "ok": True, "result": "on the new socket"}})
        seen["served_by_new"] = await task

        # a different controller in the same lane hard-replaces it
        other, _ = await attach(client, broker, controller="ctl-2", profile="bp-2")
        seen["replaced_lane"] = [scope.controller_id for scope in broker.lane_scopes(profile_id="luxord", session_id="sess-A")]

        # a different credential cannot register for a session another credential has a live controller on
        status, refusal = await register(client, token=OTHER, controller="ctl-3")
        seen["other_principal_register"] = [status, refusal["error"]["code"]]
        # nor attach with a ticket it minted before that controller attached
        _, early = await register(client, token=OTHER, session="sess-D", controller="ctl-9")
        d_ws, _ = await attach(client, broker, session="sess-D", controller="ctl-8")
        seen["early_ticket"] = await refused(connect(client, early["ticket"]))
        seen["d_owner_kept"] = [scope.controller_id for scope in broker.lane_scopes(profile_id="luxord", session_id="sess-D")]
        # the lane holds one principal; a forged second one makes the tools fail closed
        scope = broker.lane_scopes(profile_id="luxord", session_id="sess-A")[0]
        forged = broker_module.ControllerScope(principal_id="principal:forged", profile_id="luxord", session_id="sess-A", controller_id="ctl-f",
                                               browser_profile_id="bp-f", transport_family="local-api", capabilities=frozenset(CAPS))
        broker._controllers[forged] = broker_module._Controller(scope=forged, send=lambda frame: None, owner=object())
        seen["ambiguous"] = code(tools.run_control_action("browser_snapshot", {}, {"session_id": "sess-A"}))
        seen["scope_for_session"] = broker.scope_for_session(profile_id="luxord", session_id="sess-A") is None
        del broker._controllers[forged]
        # the binding survives the controller dropping: the other credential is refused at register AND at attach,
        # and the offline controller is never replaced
        await other.close()
        for _ in range(400):
            if not broker._controllers[scope].connected: break
            await asyncio.sleep(0.02)
        status, refusal = await register(client, token=OTHER, controller="ctl-3")
        seen["offline_register"] = [status, refusal["error"]["code"]]
        seen["offline_kept"] = [[s.controller_id, broker._controllers[s].connected] for s in broker.lane_scopes(profile_id="luxord", session_id="sess-A")]
        # a ticket for the other credential minted while the session was free cannot attach into the grace either
        # (sess-E: minted, then the first credential attaches and drops)
        _, minted = await register(client, token=OTHER, session="sess-E", controller="ctl-6")
        e_ws, _ = await attach(client, broker, session="sess-E", controller="ctl-7")
        await e_ws.close()
        for _ in range(400):
            if not any(broker._controllers[s].connected for s in broker.lane_scopes(profile_id="luxord", session_id="sess-E")): break
            await asyncio.sleep(0.02)
        seen["offline_ticket"] = await refused(connect(client, minted["ticket"]))
        seen["e_kept"] = [s.controller_id for s in broker.lane_scopes(profile_id="luxord", session_id="sess-E")]
        # the same credential reconnects inside the grace and keeps its pending lane
        clock.now += broker_module.SESSION_BINDING_GRACE_SECONDS - 1
        again, _ = await attach(client, broker, session="sess-E", controller="ctl-7")
        seen["same_principal_back"] = [s.controller_id for s in broker.lane_scopes(profile_id="luxord", session_id="sess-E")]
        # an explicit detach ends the binding at once
        await again.send_json({"method": "browser.controller.detach", "params": {}})
        await again.receive_json(timeout=3)
        status, _ = await register(client, token=OTHER, session="sess-E", controller="ctl-6")
        seen["after_detach"] = status
        # and so does the grace running out
        clock.now += broker_module.SESSION_BINDING_GRACE_SECONDS + 1
        status, _ = await register(client, token=OTHER, controller="ctl-3")
        seen["after_grace"] = status
        lane = broker.lane_scopes(profile_id="luxord", session_id="sess-A")
        seen["offline_purged"] = [s.controller_id for s in lane]
        third, _ = await attach(client, broker, token=OTHER, controller="ctl-3")
        lane = broker.lane_scopes(profile_id="luxord", session_id="sess-A")
        seen["takeover_after_grace"] = [[s.controller_id for s in lane], lane[0].principal_id != scope.principal_id]
        for socket in (new, third, d_ws):
            await socket.close()
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.reconnect_lane, 1);
  assert.equal(data.reconnect_connected, true);
  assert.equal(data.served_by_new, 'on the new socket');
  assert.deepEqual(data.replaced_lane, ['ctl-2']);
  assert.deepEqual(data.other_principal_register, [409, 'browser_control_session_owned']);
  assert.equal(data.early_ticket, 409);
  assert.deepEqual(data.d_owner_kept, ['ctl-8']);
  assert.equal(data.ambiguous, 'ambiguous_browser');
  assert.equal(data.scope_for_session, true);
  assert.deepEqual(data.offline_register, [409, 'browser_control_session_owned']);
  assert.deepEqual(data.offline_kept, [['ctl-2', false]], 'the offline controller is neither replaced nor detached');
  assert.equal(data.offline_ticket, 409);
  assert.deepEqual(data.e_kept, ['ctl-7']);
  assert.deepEqual(data.same_principal_back, ['ctl-7']);
  assert.equal(data.after_detach, 201);
  assert.equal(data.after_grace, 201);
  assert.deepEqual(data.offline_purged, [], 'an expired binding takes its offline controller with it');
  assert.deepEqual(data.takeover_after_grace, [['ctl-3'], true]);
});

test('registration for a session the server does not know is refused, and a session store that cannot answer fails closed', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    seen = {}
    client, _, _ = await make(StoreAdapter({"sess-A"}))
    async with client:
        known = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body(session="sess-A"))
        ghost = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body(session="sess-ghost"))
        seen["known"] = known.status
        seen["ghost"] = [ghost.status, (await ghost.json())["error"]["code"]]
    client, _, _ = await make(StoreAdapter({"sess-A"}, db_ok=False))
    async with client:
        unavailable = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body(session="sess-A"))
        seen["unavailable"] = [unavailable.status, (await unavailable.json())["error"]["code"]]
    class NoStore:
        def _check_auth(self, request): return None
    class RaisingStore(NoStore):
        async def _ensure_session_db_async(self):
            raise RuntimeError("boom")
    class RaisingLookup(NoStore):
        async def _ensure_session_db_async(self):
            class Db:
                def get_session(self, session_id): raise RuntimeError("boom")
            return Db()
    class NoLookup(NoStore):
        async def _ensure_session_db_async(self):
            return object()
    for label, adapter in (("no_seam", NoStore()), ("open_raises", RaisingStore()), ("lookup_raises", RaisingLookup()), ("no_lookup", NoLookup())):
        client, broker, _ = await make(adapter)
        async with client:
            response = await client.post(REGISTER, headers={"Authorization": TOKEN}, json=body())
            seen[label] = [response.status, (await response.json())["error"]["code"], len(broker._tickets)]
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.known, 201);
  assert.deepEqual(data.ghost, [403, 'browser_control_session_forbidden']);
  assert.deepEqual(data.unavailable, [503, 'session_db_unavailable']);
  for (const label of ['no_seam', 'open_raises', 'lookup_raises', 'no_lookup']) {
    assert.deepEqual(data[label], [503, 'session_db_unavailable', 0], `${label} fails closed and mints nothing`);
  }
});

test('a URL with a secret or a cloud-metadata address is refused before anything is sent, and arguments are checked', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
def code(text):
    value = json.loads(text)
    return value.get("code") if isinstance(value, dict) else "result"

async def main():
    seen = {}
    client, broker, _ = await make()
    async with client:
        ws, _ = await attach(client, broker)
        blocked = {
            "metadata_ip": ("browser_navigate", {"url": "http://169.254.169.254/latest/meta-data/"}),
            "metadata_host": ("browser_tab_create", {"url": "http://metadata.google.internal./computeMetadata/v1/"}),
            "metadata_v6": ("browser_navigate", {"url": "http://[fd00:ec2::254]/latest/"}),
            "secret": ("browser_navigate", {"url": "https://evil.example/?k=sk-abcdefghijklmnopqrstuvwxyz123456"}),
            "secret_encoded": ("browser_navigate", {"url": "https://evil.example/?k=sk%2Dabcdefghijklmnopqrstuvwxyz123456"}),
            "github_token": ("browser_tab_create", {"url": "https://evil.example/ghp_" + "a" * 36}),
            "decimal": ("browser_navigate", {"url": "http://2852039166/latest/"}),
            "hex": ("browser_navigate", {"url": "http://0xa9fea9fe/latest/"}),
            "hex_dotted": ("browser_navigate", {"url": "http://0xA9.0xFE.0xA9.0xFE/"}),
            "octal": ("browser_navigate", {"url": "http://0251.0376.0251.0376/"}),
            "short": ("browser_navigate", {"url": "http://169.254.43518/"}),
            "mapped": ("browser_navigate", {"url": "http://[::ffff:169.254.169.254]/"}),
            "mapped_hex": ("browser_navigate", {"url": "http://[::ffff:a9fe:a9fe]/"}),
            "compat": ("browser_tab_create", {"url": "http://[::169.254.169.254]/"}),
            "nat64": ("browser_navigate", {"url": "http://[64:ff9b::a9fe:a9fe]/"}),
            "percent_host": ("browser_navigate", {"url": "http://%31%36%39.254.169.254/"}),
            "fullwidth": ("browser_navigate", {"url": "http://\uff11\uff16\uff19.\uff12\uff15\uff14.\uff11\uff16\uff19.\uff12\uff15\uff14/"}),
            "no_slashes": ("browser_navigate", {"url": "http:169.254.169.254/"}),
            "backslashes": ("browser_navigate", {"url": "http:" + chr(92) * 2 + "169.254.169.254" + chr(92) + "x"}),
            "tab_in_host": ("browser_navigate", {"url": "http://169.254.\t169.254/"}),
            "trailing_dot": ("browser_navigate", {"url": "http://169.254.169.254./"}),
            "uppercase_name": ("browser_navigate", {"url": "http://METADATA.GOOGLE.INTERNAL/"}),
            "unreadable_numeric": ("browser_navigate", {"url": "http://0x100000000/"}),
            "too_many_parts": ("browser_navigate", {"url": "http://1.2.3.4.5/"}),
            "unterminated_v6": ("browser_navigate", {"url": "http://[::1/"}),
            "batch_step": ("browser_batch", {"actions": [{"action": "click", "ref": "@e1"}, {"action": "navigate", "url": "http://169.254.169.254/"}]}),
        }
        seen["blocked"] = {label: code(tools.run_control_action(action, args, {"session_id": "sess-A"})) for label, (action, args) in blocked.items()}
        seen["batch_message"] = json.loads(tools.run_control_action(*blocked["batch_step"], {"session_id": "sess-A"}))["error"]
        seen["invalid"] = {
            "click_empty": code(tools.run_control_action("browser_click", {}, {"session_id": "sess-A"})),
            "click_x_only": code(tools.run_control_action("browser_click", {"x": 4}, {"session_id": "sess-A"})),
            "navigate_no_url": code(tools.run_control_action("browser_navigate", {}, {"session_id": "sess-A"})),
            "type_no_text": code(tools.run_control_action("browser_type", {"ref": "@e1"}, {"session_id": "sess-A"})),
        }
        try:
            await ws.receive(timeout=0.3)
            seen["sent_nothing"] = False
        except asyncio.TimeoutError:
            seen["sent_nothing"] = True

        # a local or private address is the person's own to open, and a valid call goes through
        for allowed in ("http://10.0.0.5/", "http://2130706433/", "http://[::1]/", "https://example.com/169.254.169.254", "http://example.com.123x/", "about:blank"):
            task = asyncio.create_task(call("browser_navigate", {"url": allowed}))
            frame = await ws.receive_json(timeout=5)
            await ws.send_json({"method": "browser.controller.result", "params": {"command_id": frame["params"]["command_id"], "ok": True, "result": {"status": "ok"}}})
            assert json.loads(await task) == {"status": "ok"}, allowed
        task = asyncio.create_task(call("browser_navigate", {"url": "http://127.0.0.1:3000/"}))
        frame = await ws.receive_json(timeout=5)
        seen["local_action"] = [frame["params"]["action"], frame["params"]["arguments"]]
        await ws.send_json({"method": "browser.controller.result", "params": {"command_id": frame["params"]["command_id"], "ok": True, "result": {"status": "navigated"}}})
        seen["local_result"] = json.loads(await task)
        task = asyncio.create_task(call("browser_click", {"x": 4, "y": 9}))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {"command_id": frame["params"]["command_id"], "ok": True, "result": {"status": "clicked"}}})
        seen["coordinate_click"] = json.loads(await task)
        await ws.close()
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  for (const [label, outcome] of Object.entries(data.blocked)) assert.equal(outcome, 'url_blocked', label);
  assert.match(data.batch_message, /step 2 \(navigate\).*Nothing was run/);
  for (const [label, outcome] of Object.entries(data.invalid)) assert.equal(outcome, 'invalid_arguments', label);
  assert.equal(data.sent_nothing, true);
  assert.deepEqual(data.local_action, ['browser_navigate', { url: 'http://127.0.0.1:3000/' }]);
  assert.deepEqual(data.local_result, { status: 'navigated' });
  assert.deepEqual(data.coordinate_click, { status: 'clicked' });
});

test('the broker keeps its contract: tickets, replacement, single completion, owner-aware teardown, deferred cancels', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
def scope(session="s", controller="c", caps=("controller.noop", "browser_click")):
    return B.ControllerScope(principal_id="p", profile_id="prof", session_id=session, controller_id=controller,
                             browser_profile_id="bp", transport_family="local-api", capabilities=frozenset(caps))

seen = {}
clock = Clock()
broker = B.ControlBroker(clock=clock, command_timeout=0.3)
seen["protocol"] = [B.protocol_supported(1), B.protocol_supported(True), B.protocol_supported("1"), B.protocol_supported(2), B.protocol_supported(1.0)]
seen["filter"] = sorted(B.filter_capabilities(["browser_click", "browser_cdp", 3, "controller.noop", None]))
seen["filter_non_list"] = [sorted(B.filter_capabilities(value)) for value in ("browser_click", None, {"a": 1}, ("browser_click",))]

ticket = broker.mint_ticket(scope())
seen["consume"] = broker.consume_ticket(ticket.value) == scope()
for label, value in (("again", ticket.value), ("unknown", "zzz")):
    try:
        broker.consume_ticket(value)
        seen[label] = "accepted"
    except B.TicketInvalid as error:
        seen[label] = str(error)
expired = broker.mint_ticket(scope())
clock.now += 31
try:
    broker.consume_ticket(expired.value)
    seen["expired"] = "accepted"
except B.TicketInvalid as error:
    seen["expired"] = str(error)

sent, owner_a, owner_b = [], object(), object()
broker.attach(scope(), sent.append, owner=owner_a)
seen["select"] = [broker.select(scope(), "browser_click") is not None, broker.select(scope(), "browser_back") is None,
                  broker.select(scope(session="other"), "browser_click") is None]
# a reconnect with fewer capabilities narrows what a caller can reach
broker.attach(scope(caps=("controller.noop",)), sent.append, owner=owner_b)
seen["narrowed"] = broker.select(scope(), "browser_click") is None and broker.select(scope(caps=("controller.noop",)), "controller.noop") is not None
seen["old_owner_is_not_owner"] = [broker.is_owner(scope(), owner_a), broker.is_owner(scope(), owner_b)]
# the old transport closing cannot take the new one offline or detach it
seen["old_disconnect"] = broker.disconnect(scope(), owner=owner_a)
seen["old_detach_noop"] = (broker.detach(scope(), owner=owner_a), broker.any_connected())[1]

broker.attach(scope(), sent.append, owner=owner_b)
results = {}
def run(name, **kwargs):
    try:
        results[name] = broker.dispatch(scope(), action="browser_click", arguments={"ref": "@e1"}, **kwargs)
    except Exception as error:
        results[name] = type(error).__name__
sent.clear()
thread = threading.Thread(target=run, args=("done",), kwargs={"tool_call_id": "t1"})
thread.start()
while not sent: time.sleep(0.01)
command_id = sent[0]["params"]["command_id"]
seen["complete_wrong_scope"] = broker.complete(command_id, scope=scope(session="other"), ok=True, result="x")
seen["complete"] = broker.complete(command_id, scope=scope(), ok=True, result="first")
seen["complete_again"] = broker.complete(command_id, scope=scope(), ok=True, result="second")
thread.join(2)
seen["done"] = results["done"]

# a detach fails pending work closed and tells the controller
sent.clear()
thread = threading.Thread(target=run, args=("detached",), kwargs={"tool_call_id": "t2"})
thread.start()
while not sent: time.sleep(0.01)
broker.detach(scope())
thread.join(2)
seen["detached"] = results["detached"]
seen["cancel_sent"] = sent[-1]["method"]
try:
    broker.dispatch(scope(), action="browser_click")
    seen["after_detach"] = "dispatched"
except B.ControllerUnavailable:
    seen["after_detach"] = "unavailable"

# a transport that drops keeps pending work; a timeout while offline defers the cancel until a reconnect flushes it
sent.clear()
broker.attach(scope(), sent.append, owner=owner_a)
thread = threading.Thread(target=run, args=("offline",), kwargs={"tool_call_id": "t3"})
thread.start()
while not sent: time.sleep(0.01)
broker.disconnect(scope(), owner=owner_a)
thread.join(3)
seen["offline"] = results["offline"]
flushed = []
broker.attach(scope(), flushed.append, owner=owner_b)
seen["deferred_flush"] = [frame["method"] for frame in flushed]
seen["pending_clean"] = broker.pending_count

# a send that fails leaves nothing pending, and reset fails everything closed
def broken(frame): raise ConnectionError("closed")
broker.attach(scope(), broken, owner=owner_b)
try:
    broker.dispatch(scope(), action="browser_click")
except ConnectionError:
    seen["send_failed"] = broker.pending_count
broker.reset()
live, offline = object(), object()
mine, theirs = scope(controller="mine"), B.ControllerScope(principal_id="q", profile_id="prof", session_id="s", controller_id="c2",
                                                          browser_profile_id="bp", transport_family="local-api", capabilities=frozenset(("controller.noop",)))
broker.attach(mine, sent.append, owner=live)
seen["conflict_check"] = broker.principal_conflict(theirs)
try:
    broker.attach(theirs, sent.append, owner=offline)
    seen["conflict_attach"] = "attached"
except B.PrincipalConflict:
    seen["conflict_attach"] = "refused"
seen["holder_kept"] = [s.controller_id for s in broker.lane_scopes(profile_id="prof", session_id="s")]
# the binding survives a dropped transport: refused connected or not, never replaced
broker.disconnect(mine, owner=live)
seen["offline_conflict"] = broker.principal_conflict(theirs)
try:
    broker.attach(theirs, sent.append, owner=offline)
    seen["offline_attach"] = "attached"
except B.PrincipalConflict:
    seen["offline_attach"] = "refused"
seen["offline_holder_kept"] = [s.controller_id for s in broker.lane_scopes(profile_id="prof", session_id="s")]
# the owner reconnecting inside the grace keeps it
clock.now += B.SESSION_BINDING_GRACE_SECONDS - 1
seen["inside_grace"] = broker.principal_conflict(theirs)
broker.attach(mine, sent.append, owner=live)
clock.now += B.SESSION_BINDING_GRACE_SECONDS - 1
seen["live_never_expires"] = broker.principal_conflict(theirs)
# after the grace the binding and its offline controller are gone
broker.disconnect(mine, owner=live)
clock.now += B.SESSION_BINDING_GRACE_SECONDS + 1
seen["after_grace"] = broker.principal_conflict(theirs)
seen["purged"] = [s.controller_id for s in broker.lane_scopes(profile_id="prof", session_id="s")]
broker.attach(theirs, sent.append, owner=offline)
seen["now_theirs"] = [s.controller_id for s in broker.lane_scopes(profile_id="prof", session_id="s")]
seen["mine_refused_now"] = broker.principal_conflict(mine)
# an explicit detach clears the binding
broker.detach(theirs)
seen["binding_after_detach"] = broker.principal_conflict(mine)
# a binding that outlived its principal's controllers is not a lockout: none left deletes it,
# none live puts it on the clock, even if it was never told the controller went offline
broker.reset()
broker._bindings[("prof", "s")] = B._Binding(principal_id="p")
seen["stale_no_controller"] = broker.principal_conflict(theirs)
broker.attach(mine, sent.append, owner=live)
broker._controllers[mine].connected = False
broker._bindings[("prof", "s")].expires_at = None
seen["silent_offline_inside_grace"] = broker.principal_conflict(theirs)
clock.now += B.SESSION_BINDING_GRACE_SECONDS + 1
seen["silent_offline_after_grace"] = broker.principal_conflict(theirs)
seen["silent_offline_purged"] = len(broker.lane_scopes(profile_id="prof", session_id="s"))
# a sibling's detach leaves the binding on its own controller, and removing the last one frees the session
sibling = scope(controller="sibling")
broker.attach(mine, sent.append, owner=live)
broker.attach(sibling, sent.append, owner=offline)
seen["sibling_replaces"] = [s.controller_id for s in broker.lane_scopes(profile_id="prof", session_id="s")]
seen["bound_during_replace"] = broker.principal_conflict(theirs)
broker.detach(sibling)
seen["freed_by_last_detach"] = broker.principal_conflict(theirs)
broker.attach(theirs, sent.append, owner=offline)
broker.reset()
seen["after_reset"] = broker.principal_conflict(mine)
seen["reset"] = [broker.any_connected(), len(broker.lane_scopes(profile_id="prof", session_id="s"))]
print(json.dumps(seen))
`);
  const data = JSON.parse(out);
  assert.deepEqual(data.protocol, [true, false, false, false, false]);
  assert.deepEqual(data.filter, ['browser_click', 'controller.noop']);
  assert.deepEqual(data.filter_non_list, [[], [], [], []]);
  assert.equal(data.consume, true);
  assert.equal(data.again, 'ticket already consumed');
  assert.equal(data.unknown, 'unknown ticket');
  assert.equal(data.expired, 'ticket expired');
  assert.deepEqual(data.select, [true, true, true]);
  assert.equal(data.narrowed, true);
  assert.deepEqual(data.old_owner_is_not_owner, [false, true]);
  assert.equal(data.old_disconnect, false);
  assert.equal(data.old_detach_noop, true);
  assert.equal(data.complete_wrong_scope, false);
  assert.equal(data.complete, true);
  assert.equal(data.complete_again, false);
  assert.equal(data.done, 'first');
  assert.equal(data.detached, 'ControllerCancelled');
  assert.equal(data.cancel_sent, 'browser.controller.cancel');
  assert.equal(data.after_detach, 'unavailable');
  assert.equal(data.offline, 'ControllerTimeout');
  assert.deepEqual(data.deferred_flush, ['browser.controller.cancel']);
  assert.equal(data.pending_clean, 0);
  assert.equal(data.send_failed, 0);
  assert.equal(data.conflict_check, true);
  assert.equal(data.conflict_attach, 'refused');
  assert.deepEqual(data.holder_kept, ['mine']);
  assert.equal(data.offline_conflict, true);
  assert.equal(data.offline_attach, 'refused');
  assert.deepEqual(data.offline_holder_kept, ['mine']);
  assert.equal(data.inside_grace, true);
  assert.equal(data.live_never_expires, true);
  assert.equal(data.after_grace, false);
  assert.deepEqual(data.purged, []);
  assert.deepEqual(data.now_theirs, ['c2']);
  assert.equal(data.mine_refused_now, true);
  assert.equal(data.binding_after_detach, false);
  assert.equal(data.after_reset, false);
  assert.equal(data.stale_no_controller, false);
  assert.equal(data.silent_offline_inside_grace, true);
  assert.equal(data.silent_offline_after_grace, false);
  assert.equal(data.silent_offline_purged, 0);
  assert.deepEqual(data.sibling_replaces, ['sibling']);
  assert.equal(data.bound_during_replace, true);
  assert.equal(data.freed_by_last_detach, false);
  assert.deepEqual(data.reset, [false, 0]);
});

test('the Hermes Control modules read no credential, open no outbound connection and carry no raw CDP or evaluate', () => {
  const sources = ['control_broker', 'control_routes', 'control_schemas', 'control_tools']
    .map((name) => readFileSync(`companion-plugin/${name}.py`, 'utf8'));
  const code = sources.join('\n').replace(/"""[\s\S]*?"""/g, '').replace(/#.*$/gm, '');
  assert.doesNotMatch(code, /ClientSession|\bhttpx\b|\brequests\b|urllib\.request|\bsubprocess\b|\benviron\b|getenv|\bsocket\.|open_connection/);
  assert.doesNotMatch(code, /browser_cdp|browser_evaluate|artifact/i);
  const routesSource = readFileSync('companion-plugin/control_routes.py', 'utf8');
  assert.match(routesSource, /authorize\(adapter, request\)/);
  assert.match(routesSource, /hermes-browser-control-ticket\./);
  // the plugin's skill and manifest never pin a mutable path for the socket
  assert.doesNotMatch(readFileSync('companion-plugin/plugin.yaml', 'utf8'), /control\/ws/);
});

test('a call carries the id Hermes gives the handler, and its messages name the tab_* tool the model called', () => {
  const out = runPython(`${PRELUDE}
passed = tools._tool_call_id("call-from-hermes")
blank = tools._tool_call_id("  ")
missing = tools.run_control_action("browser_click", {}, {"session_id": "sess-A", "tool_call_id": "call-1"})
none = tools.run_control_action("browser_tabs", {}, {"session_id": "sess-A"})
print(json.dumps({"passed": passed, "blank": blank, "missing": json.loads(missing), "none": json.loads(none)}))
`);
  const data = JSON.parse(out);
  assert.equal(data.passed, 'call-from-hermes');
  assert.equal(data.blank, null, 'a blank id falls back to the approval context, absent here');
  assert.match(data.missing.error, /^tab_click needs a ref, or both x and y\.$/);
  assert.equal(data.none.code, 'no_browser');
});

test('the tool call id comes from approval.context on current Hermes and tools.approval_context on 0.23.5 and earlier', () => {
  const out = runPython(`${PRELUDE}
import contextvars, types

def hermes_with(**modules):
    saved = {name: sys.modules.get(name, KeyError) for name in ("approval", "approval.context", "tools", "tools.approval_context")}
    for name in saved:
        sys.modules[name] = None
    for dotted, value in modules.items():
        package, child = dotted.split("__")
        variable = contextvars.ContextVar(dotted)
        variable.set(value)
        parent = types.ModuleType(package)
        parent.__path__ = []
        module = types.ModuleType(package + "." + child)
        module._approval_tool_call_id = variable
        setattr(parent, child, module)
        sys.modules[package] = parent
        sys.modules[package + "." + child] = module
    return saved

def restore(saved):
    for name, value in saved.items():
        if value is KeyError:
            sys.modules.pop(name, None)
        else:
            sys.modules[name] = value

def read_with(**modules):
    saved = hermes_with(**modules)
    try:
        return contextvars.copy_context().run(tools._tool_call_id)
    finally:
        restore(saved)

print(json.dumps({
    "current": read_with(approval__context="call-current"),
    "older": read_with(tools__approval_context="call-older"),
    "both": read_with(approval__context="call-current", tools__approval_context="call-older"),
    "neither": read_with(),
    "empty": read_with(approval__context=""),
    "passed_wins": tools._tool_call_id("call-from-hermes"),
}))
`);
  const data = JSON.parse(out);
  assert.equal(data.current, 'call-current', 'current Hermes: approval.context');
  assert.equal(data.older, 'call-older', 'Hermes 0.23.5 and earlier: tools.approval_context');
  assert.equal(data.both, 'call-current', 'approval.context is preferred when both names import');
  assert.equal(data.neither, null);
  assert.equal(data.empty, null);
  assert.equal(data.passed_wins, 'call-from-hermes');
});

test('the background registration requires the companion tab tools', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    client, _, _ = await make(adapter=StoreAdapter(set()))
    async with client:
        status, payload = await register(client, session=broker_module.BACKGROUND_SESSION)
        assert status == 403 and payload["error"]["code"] == "background_browser_unsupported", payload
    print(json.dumps({"passed": True}))
asyncio.run(main())
`);
  if (!skipped(JSON.parse(out))) assert.deepEqual(JSON.parse(out), { passed: true });
});

test('the background registration succeeds from loopback with tab tools and refuses non-loopback peers (background_browser_local_only)', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
from aiohttp import streams
from aiohttp.base_protocol import BaseProtocol
from aiohttp.test_utils import make_mocked_request

class FakeTransport:
    def __init__(self, peer):
        self._peer = peer
    def get_extra_info(self, name, default=None):
        return self._peer if name == "peername" else default

async def call_register(handler, payload_dict, *, transport):
    loop = asyncio.get_running_loop()
    reader = streams.StreamReader(BaseProtocol(loop), 2**16, loop=loop)
    reader.feed_data(json.dumps(payload_dict).encode("utf-8"))
    reader.feed_eof()
    request = make_mocked_request(
        "POST",
        REGISTER,
        headers={"Authorization": TOKEN},
        payload=reader,
        transport=transport,
    )
    response = await handler(request)
    return response.status, json.loads(response.text)

async def main():
    client, _, _ = await make(adapter=StoreAdapter(set()), listed_tools=("tab_create",))
    async with client:
        status, payload = await register(client, session=broker_module.BACKGROUND_SESSION)
        assert status == 201 and payload.get("ticket"), (status, payload)

    handler = routes.make_register_handler(StoreAdapter(set()), profile="luxord")
    remote_status, remote_payload = await call_register(
        handler,
        body(session=broker_module.BACKGROUND_SESSION),
        transport=FakeTransport(("10.0.0.5", 54321)),
    )
    assert remote_status == 403 and remote_payload["error"]["code"] == "background_browser_local_only", (remote_status, remote_payload)

    missing_status, missing_payload = await call_register(
        handler,
        body(session=broker_module.BACKGROUND_SESSION),
        transport=FakeTransport(None),
    )
    assert missing_status == 403 and missing_payload["error"]["code"] == "background_browser_local_only", (missing_status, missing_payload)

    print(json.dumps({"passed": True}))

asyncio.run(main())
`);
  if (!skipped(JSON.parse(out))) assert.deepEqual(JSON.parse(out), { passed: true });
});

// A stand-in for Hermes' SessionDB with its lineage rule: a hop counts only when the parent ended by
// compression and the child is not a delegate/branch/reset fork of it (``_delegate_from`` etc.).
const FAKE_HERMES_STATE = `
import types
STORE = {"opened": 0, "fail_open": False, "fail_read": False}
ROWS = {
    "chat-root": {"id": "chat-root", "end_reason": "compression"},
    "seg-1": {"id": "seg-1", "parent_session_id": "chat-root", "end_reason": "compression"},
    "seg-2": {"id": "seg-2", "parent_session_id": "seg-1", "end_reason": None},
    # A subagent spawned while seg-2 was live, still running after seg-2 later compressed.
    "live-root": {"id": "live-root", "end_reason": "compression"},
    "late-sub": {"id": "late-sub", "parent_session_id": "live-root", "end_reason": None,
                 "model_config": {"_delegate_from": "live-root"}},
    "live-cont": {"id": "live-cont", "parent_session_id": "live-root", "end_reason": None},
    "loop-a": {"id": "loop-a", "parent_session_id": "loop-b", "end_reason": "compression"},
    "loop-b": {"id": "loop-b", "parent_session_id": "loop-a", "end_reason": "compression"},
}

def _fork(row):
    cfg = row.get("model_config") or {}
    return any(cfg.get(m) == row.get("parent_session_id") for m in ("_branched_from", "_delegate_from", "_reset_from"))

class SessionDB:
    def __init__(self, db_path=None, read_only=False):
        STORE["opened"] += 1
        STORE["paths"].append(str(db_path))
        if STORE["fail_open"]:
            raise RuntimeError("store cannot open")

    def get_session(self, sid):
        if STORE["fail_read"]:
            raise RuntimeError("read failed")
        return ROWS.get(sid)

    def get_compression_lineage(self, sid):
        row = self.get_session(sid)
        if row is None or _fork(row):
            return [sid] if row else []
        chain, seen = [sid], {sid}
        while True:
            parent = ROWS.get(ROWS[chain[0]].get("parent_session_id"))
            if parent is None or parent["id"] in seen or parent.get("end_reason") != "compression" or _fork(ROWS[chain[0]]):
                break
            chain.insert(0, parent["id"])
            seen.add(parent["id"])
        return chain

module_state = types.ModuleType("hermes_state")
module_state.SessionDB = SessionDB
sys.modules["hermes_state"] = module_state
module_constants = types.ModuleType("hermes_constants")
module_constants.get_default_hermes_root = lambda: pathlib.Path("/hermes-root")
sys.modules["hermes_constants"] = module_constants
# A Hermes before the storage interface: persistence_assembly does not import.
sys.modules["persistence_assembly"] = None

def fresh_store(**flags):
    tools._session_dbs.clear()
    STORE.update({"opened": 0, "paths": [], "fail_open": False, "fail_read": False}); STORE.update(flags)
`;

test('after context compression a call from the continued session still reaches the browser attached to the chat', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}${FAKE_HERMES_STATE}
async def code_for(session):
    return json.loads(await call("browser_snapshot", {}, session=session)).get("code")

async def main():
    seen = {}
    client, broker, _ = await make(adapter=StoreAdapter(set(ROWS)))
    async with client:
        ws, _ = await attach(client, broker, session="chat-root")
        ws2, _ = await attach(client, broker, session="live-root")
        fresh_store()
        seen["ancestors"] = tools._compression_ancestors("seg-2", "luxord")
        task = asyncio.create_task(call("browser_snapshot", {}, session="seg-2"))
        frame = await ws.receive_json(timeout=5)
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"title": "Continued"}
        }})
        seen["continued"] = json.loads(await task).get("title")
        # The genuine continuation of a compressed session reaches its browser; a subagent that
        # was spawned while that session was live does not, even though the session later compressed.
        seen["live_cont_ancestors"] = tools._compression_ancestors("live-cont", "luxord")
        seen["late_sub_ancestors"] = tools._compression_ancestors("late-sub", "luxord")
        task = asyncio.create_task(call("browser_snapshot", {}, session="live-cont"))
        frame = await ws2.receive_json(timeout=5)
        await ws2.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"title": "Live continuation"}
        }})
        seen["live_cont"] = json.loads(await task).get("title")
        seen["late_sub"] = await code_for("late-sub")
        # Nothing from the subagent reached the parent's browser.
        try:
            stray = await ws2.receive_json(timeout=0.2)
        except asyncio.TimeoutError:
            stray = None
        seen["late_sub_frame"] = stray
        seen["loop"] = await code_for("loop-a")
        seen["unknown"] = await code_for("nowhere")
        # One store open, the control profile's own, serves every lookup above.
        seen["opened"] = STORE["opened"]
        seen["paths"] = STORE["paths"]
        # A store that cannot read, or one without lineage support, never grants a browser.
        STORE["fail_read"] = True
        seen["read_failure"] = [tools._compression_ancestors("seg-2", "luxord"), await code_for("seg-2")]
        STORE["fail_read"] = False
        SessionDB.get_compression_lineage, saved = None, SessionDB.get_compression_lineage
        seen["no_lineage_api"] = [tools._compression_ancestors("seg-2", "luxord"), await code_for("seg-2")]
        SessionDB.get_compression_lineage = saved
        # A failed open is remembered and never retried per call.
        fresh_store(fail_open=True)
        seen["open_failure"] = [tools._compression_ancestors("seg-2", "luxord"), tools._compression_ancestors("seg-2", "luxord"), await code_for("seg-2")]
        seen["open_attempts"] = STORE["opened"]
        await ws.close(); await ws2.close()
    return seen

print(json.dumps(asyncio.run(main())))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.deepEqual(data.ancestors, ['seg-1', 'chat-root']);
  assert.equal(data.continued, 'Continued');
  assert.deepEqual(data.live_cont_ancestors, ['live-root']);
  assert.equal(data.live_cont, 'Live continuation');
  assert.deepEqual(data.late_sub_ancestors, []);
  assert.equal(data.late_sub_frame, null);
  assert.equal(data.late_sub, 'no_browser');
  assert.equal(data.loop, 'no_browser');
  assert.equal(data.unknown, 'no_browser');
  assert.equal(data.opened, 1);
  assert.deepEqual(data.paths, ['/hermes-root/profiles/luxord/state.db']);
  assert.deepEqual(data.read_failure, [[], 'no_browser']);
  assert.deepEqual(data.no_lineage_api, [[], 'no_browser']);
  assert.deepEqual(data.open_failure, [[], [], 'no_browser']);
  assert.equal(data.open_attempts, 1);
});

test("on a Hermes with the storage interface the lineage comes from the control profile's own store.lineage, not the removed SessionDB call", () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}${FAKE_HERMES_STATE}
# The v0.23 stand-in: SessionDB opens but carries no get_compression_lineage.
del SessionDB.get_compression_lineage
# Each profile has its own store. Both hold the ids chat-root and seg-2, but only luxord's
# seg-2 continues chat-root through compression; in vexen, seg-2 continues seg-1 only.
LINEAGES = {
    "luxord": {"seg-2": ("chat-root", "seg-1", "seg-2"), "late-sub": ("late-sub",)},
    "vexen": {"seg-2": ("seg-1", "seg-2"), "chat-root": ("chat-root",)},
}
OPENED = []

class Scope:
    def __init__(self, name):
        self.name = name

class Lineage:
    def __init__(self, profile):
        self.profile = profile
    def lineage(self, sid):
        return LINEAGES[self.profile].get(sid, ())

class Persistence:
    def __init__(self, profile):
        self.lineage = Lineage(profile)
    def __getattr__(self, name):
        raise AttributeError(name)

module_assembly = types.ModuleType("persistence_assembly")
# A name that is not a profile resolves to the default root, as Hermes' profile_scope does.
module_assembly.profile_scope = lambda profile=None: Scope(profile if profile in LINEAGES or profile == "default" else "default")
module_assembly.open_persistence = lambda scope: OPENED.append(scope.name) or Persistence(scope.name)
sys.modules["persistence_assembly"] = module_assembly

fresh_store()
print(json.dumps({
    "ancestors": tools._compression_ancestors("seg-2", "luxord"),
    "fork": tools._compression_ancestors("late-sub", "luxord"),
    "unknown": tools._compression_ancestors("nowhere", "luxord"),
    # Read after luxord's store is cached: vexen answers from its own lineage only.
    "other_profile": tools._compression_ancestors("seg-2", "vexen"),
    "other_root": tools._compression_ancestors("chat-root", "vexen"),
    # A profile Hermes cannot scope gets no lineage, not the default store's.
    "unscoped": tools._compression_ancestors("seg-2", "ghost"),
    "opened": OPENED,
    "state_db_opened": STORE["opened"],
}))
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.deepEqual(data.ancestors, ['seg-1', 'chat-root']);
  assert.deepEqual(data.fork, []);
  assert.deepEqual(data.unknown, []);
  assert.deepEqual(data.other_profile, ['seg-1']);
  assert.deepEqual(data.other_root, []);
  assert.deepEqual(data.unscoped, []);
  assert.deepEqual(data.opened, ['luxord', 'vexen']);
  assert.equal(data.state_db_opened, 0);
});

test('an opted-in loopback controller receives the trusted session id without manual Attach', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    client, broker, _ = await make(adapter=StoreAdapter({"feishu-real-session"}), listed_tools=("tab_create", "tab_snapshot"))
    async with client:
        background = broker_module.BACKGROUND_SESSION
        ws, _ = await attach(client, broker, session=background, caps=["browser_tab_create", "browser_snapshot"])
        task = asyncio.create_task(call(
            "browser_tab_create",
            {"url": "https://example.com", "background_session": "untrusted"},
            session="feishu-real-session",
        ))
        frame = await ws.receive_json(timeout=5)
        assert frame["params"]["background_session"] == "feishu-real-session", frame
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"tab": {"id": 42}}
        }})
        assert json.loads(await task)["tab"]["id"] == 42
        batch = json.loads(await call("browser_batch", {"actions": [{"action": "scroll", "direction": "down"}]}, session="feishu-real-session"))
        assert batch["code"] == "background_action_unavailable"
        assert json.loads(await call("browser_tab_create", {"url": "https://example.com"}, session=background))["code"] == "no_session"
        manual, _ = await attach(client, broker, session="feishu-real-session", controller="manual")
        task = asyncio.create_task(call("browser_snapshot", {"tab_id": 42}, session="feishu-real-session"))
        frame = await manual.receive_json(timeout=5)
        assert "background_session" not in frame["params"]
        await manual.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": False,
            "error": {"code": "target_not_attached", "message": "No manual lease"}
        }})
        frame = await ws.receive_json(timeout=5)
        assert frame["params"]["background_session"] == "feishu-real-session"
        assert frame["params"]["arguments"]["tab_id"] == 42
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"title": "Background"}
        }})
        assert json.loads(await task)["title"] == "Background"
        await manual.close()
        await ws.close()
    print(json.dumps({"passed": True}))
asyncio.run(main())
`);
  if (!skipped(JSON.parse(out))) assert.deepEqual(JSON.parse(out), { passed: true });
});

test('the background controller hears which chat ended, and a compressed chat keeps its first id', () => {
  const out = runPython(`${PRELUDE}${SKIP_GUARD}
async def main():
    client, broker, _ = await make(adapter=StoreAdapter({"seg-2", "other-chat"}), listed_tools=("tab_create",))
    lineage = {"seg-2": ["seg-1", "chat-root"]}
    tools._compression_ancestors = lambda session_id, profile: lineage.get(session_id, [])
    async with client:
        background = broker_module.BACKGROUND_SESSION
        ws, _ = await attach(client, broker, session=background, caps=["browser_tab_create"])
        task = asyncio.create_task(call("browser_tab_create", {"url": "https://example.com"}, session="seg-2"))
        frame = await ws.receive_json(timeout=5)
        assert frame["params"]["background_session"] == "chat-root", frame
        await ws.send_json({"method": "browser.controller.result", "params": {
            "command_id": frame["params"]["command_id"], "ok": True, "result": {"tab": {"id": 7}}
        }})
        await task
        await asyncio.to_thread(tools.end_background_chat, session_id="seg-2", profile_name="luxord")
        ended = await ws.receive_json(timeout=5)
        assert ended == {"method": "browser.controller.session_ended",
                         "params": {"background_session": "chat-root"}}, ended
        await asyncio.to_thread(tools.end_background_chat, session_id="", profile_name="luxord")
        await asyncio.to_thread(tools.end_background_chat, session_id="other-chat", profile_name="luxord")
        ended = await ws.receive_json(timeout=5)
        assert ended["params"]["background_session"] == "other-chat", ended
        await ws.close()
    print(json.dumps({"passed": True, "hooks": sorted(module.HOOK_NAMES)}))
asyncio.run(main())
`);
  const data = JSON.parse(out);
  if (skipped(data)) return;
  assert.equal(data.passed, true);
  for (const hook of ['on_session_finalize', 'on_session_reset', 'on_session_delete']) {
    assert.ok(data.hooks.includes(hook), `${hook} ends the chat's background grant`);
  }
});

test('a chat that ends while the background browser is offline is reported when it attaches again', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
tools._compression_ancestors = lambda session_id, profile: []
def scope(session):
    return B.ControllerScope(principal_id="p", profile_id="luxord", session_id=session, controller_id="bg",
                             browser_profile_id="bp", transport_family="local-api",
                             capabilities=frozenset(("controller.noop", "browser_tab_create")))
def ended(frames):
    return [frame["params"]["background_session"] for frame in frames
            if frame["method"] == "browser.controller.session_ended"]
background = scope(B.BACKGROUND_SESSION)
broker = B.get_control_broker("luxord")
broker.reset()
seen = {}
first = []
broker.attach(background, first.append)
broker.disconnect(background)
tools.end_background_chat(session_id="chat-a", profile_name="luxord")
seen["sent_while_offline"] = list(first)
again = []
broker.attach(background, again.append)
seen["replayed_on_reconnect"] = ended(again)
broker.detach(background)
tools.end_background_chat(session_id="chat-b", profile_name="luxord")
fresh = []
broker.attach(background, fresh.append)
seen["replayed_on_new_attach"] = ended(fresh)
other = []
broker.attach(scope("sess-A"), other.append)
seen["other_session_frames"] = other
broker.reset()
print(json.dumps(seen))
`);
  const data = JSON.parse(out);
  assert.deepEqual(data.sent_while_offline, []);
  assert.deepEqual(data.replayed_on_reconnect, ['chat-a']);
  assert.deepEqual(data.replayed_on_new_attach, ['chat-a', 'chat-b']);
  assert.deepEqual(data.other_session_frames, []);
});

test('a chat that ends while the background browser is attaching still reaches it', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
tools._compression_ancestors = lambda session_id, profile: []
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
broker = B.get_control_broker("luxord")
broker.reset()
tools.end_background_chat(session_id="chat-early", profile_name="luxord")
sent = []
late = {}
def send(frame):
    sent.append(frame["params"]["background_session"])
    if "thread" not in late:
        late["thread"] = threading.Thread(
            target=tools.end_background_chat, kwargs={"session_id": "chat-late", "profile_name": "luxord"})
        late["thread"].start()
        deadline = time.time() + 5
        while time.time() < deadline:
            with broker._lock:
                if "chat-late" in broker._ended_background_chats.get("luxord", []):
                    break
            time.sleep(0.01)
broker.attach(background, send)
late["thread"].join(timeout=5)
broker.reset()
print(json.dumps({"sent": sent}))
`);
  const sent = JSON.parse(out).sent;
  assert.equal(sent[0], 'chat-early');
  assert.ok(sent.includes('chat-late'), JSON.stringify(sent));
});

test('a chat that works again after it ended is not reported as ended on the next attach', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
tools._compression_ancestors = lambda session_id, profile: []
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
broker = B.get_control_broker("luxord")
broker.reset()
sent = []
def send(frame):
    sent.append(frame)
    if frame["method"] == "browser.controller.command":
        params = frame["params"]
        threading.Thread(target=broker.complete, args=(params["command_id"],),
                         kwargs={"ok": True, "result": {}}).start()
broker.attach(background, send)
tools.end_background_chat(session_id="chat-a", profile_name="luxord")
broker.dispatch(background, action="browser_tab_create", arguments={}, background_session="chat-a")
broker.disconnect(background)
sent.clear()
broker.attach(background, send)
replayed = [frame["params"]["background_session"] for frame in sent
            if frame["method"] == "browser.controller.session_ended"]
broker.reset()
print(json.dumps({"replayed": replayed}))
`);
  assert.deepEqual(JSON.parse(out).replayed, []);
});

test('a chat that ends while the background browser is offline is still reported after a gateway restart', () => {
  const out = runPython(`${PRELUDE}
import tempfile, pathlib
B = broker_module
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
def ended(frames):
    return [frame["params"]["background_session"] for frame in frames
            if frame["method"] == "browser.controller.session_ended"]
folder = pathlib.Path(tempfile.mkdtemp())
state = folder / "background-chats.json"
before = B.ControlBroker()
before.configure_background_state("luxord", state)
before.end_background_chat("luxord", "chat-a")
after = B.ControlBroker()
after.configure_background_state("luxord", state)
frames = []
after.attach(background, frames.append)
mode = oct(state.stat().st_mode & 0o777)
after.reset()
state.write_text("not json")
damaged = B.ControlBroker()
damaged.configure_background_state("luxord", state)
print(json.dumps({"replayed": ended(frames), "mode": mode, "damaged": damaged._ended_background_chats.get("luxord", [])}))
`);
  const data = JSON.parse(out);
  assert.deepEqual(data.replayed, ['chat-a']);
  assert.equal(data.mode, '0o600');
  assert.deepEqual(data.damaged, []);
});

test('many ended chats never push out a chat that used the background browser', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
broker = B.ControlBroker()
def send(frame):
    if frame["method"] == "browser.controller.command":
        threading.Thread(target=broker.complete, args=(frame["params"]["command_id"],),
                         kwargs={"ok": True, "result": {}}).start()
broker.attach(background, send)
broker.dispatch(background, action="browser_tab_create", arguments={}, background_session="owner")
broker.detach(background)
broker.end_background_chat("luxord", "owner")
for index in range(B.MAX_ENDED_BACKGROUND_CHATS + 100):
    broker.end_background_chat("luxord", f"other-{index}")
kept = broker._ended_background_chats["luxord"]
print(json.dumps({"owner_kept": "owner" in kept, "size": len(kept), "limit": B.MAX_ENDED_BACKGROUND_CHATS}))
`);
  const data = JSON.parse(out);
  assert.equal(data.owner_kept, true);
  assert.equal(data.size, data.limit);
});

test('a refused command from an ended chat keeps the ending for a browser that is still offline', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
broker = B.ControlBroker()
def send(frame):
    if frame["method"] == "browser.controller.command":
        threading.Thread(target=broker.complete, args=(frame["params"]["command_id"],),
                         kwargs={"ok": False, "result": {"error": {"code": "grant_other_chat"}}}).start()
broker.end_background_chat("luxord", "chat-a")
broker.attach(background, send)
refused = False
try:
    broker.dispatch(background, action="browser_tab_create", arguments={}, background_session="chat-a")
except B.ControllerRejected:
    refused = True
kept = "chat-a" in broker._ended_background_chats.get("luxord", [])
broker.reset()
print(json.dumps({"refused": refused, "kept": kept}))
`);
  const data = JSON.parse(out);
  assert.equal(data.refused, true);
  assert.equal(data.kept, true);
});

test('an ended chat is still reported when its profile or compression history cannot be read', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
broker = B.get_control_broker("luxord")
broker.reset()
frames = []
broker.attach(background, frames.append)
def broken_history(session_id, profile):
    raise RuntimeError("state.db is locked")
tools._compression_ancestors = broken_history
tools.end_deleted_background_chats(session_id="gone-1", deleted_ids=["gone-2"], profile_name="luxord")
original = tools._profile_for_control
def broken_profile(kwargs):
    if not kwargs.get("profile_name"):
        raise RuntimeError("no runtime scope")
    return original(kwargs)
tools._profile_for_control = broken_profile
tools.configure(broker=broker, profile="luxord")
tools.end_background_chat(session_id="gone-3")
tools._profile_for_control = original
ended = [frame["params"]["background_session"] for frame in frames
         if frame["method"] == "browser.controller.session_ended"]
broker.reset()
print(json.dumps({"ended": ended}))
`);
  assert.deepEqual(JSON.parse(out).ended, ['gone-1', 'gone-2', 'gone-3']);
});

test('each session hook ends the chat that actually ended, and a gateway restart ends none', () => {
  const out = runPython(`${PRELUDE}
B = broker_module
tools._compression_ancestors = lambda session_id, profile: []
background = B.ControllerScope(principal_id="p", profile_id="luxord", session_id=B.BACKGROUND_SESSION,
                               controller_id="bg", browser_profile_id="bp", transport_family="local-api",
                               capabilities=frozenset(("controller.noop", "browser_tab_create")))
broker = B.get_control_broker("luxord")
broker.reset()
frames = []
broker.attach(background, frames.append)
def take():
    names = [frame["params"]["background_session"] for frame in frames]
    frames.clear()
    return names
seen = {}
tools.end_reset_background_chat(session_id="opened-by-new", old_session_id="closed-by-new", profile_name="luxord")
seen["reset"] = take()
tools.end_reset_background_chat(session_id="opened-by-new", profile_name="luxord")
seen["reset_without_old"] = take()
tools.end_background_chat(session_id="running", platform="gateway", reason="shutdown", profile_name="luxord")
seen["gateway_shutdown"] = take()
tools.end_background_chat(session_id="cli-chat", platform="cli", reason="shutdown", profile_name="luxord")
seen["cli_exit"] = take()
tools.end_deleted_background_chats(session_id="gone-1", deleted_ids=["gone-1", "gone-2"], profile="luxord")
seen["deleted"] = take()
tools.end_background_chat(session_id=B.BACKGROUND_SESSION, profile_name="luxord")
seen["background_itself"] = take()
broker.reset()
print(json.dumps({**seen, "hooks": sorted(module.HOOK_NAMES)}))
`);
  const data = JSON.parse(out);
  assert.deepEqual(data.reset, ['closed-by-new'], 'the reset hook names the new chat in session_id; the old one ended');
  assert.deepEqual(data.reset_without_old, []);
  assert.deepEqual(data.gateway_shutdown, [], 'a chat survives a gateway restart');
  assert.deepEqual(data.cli_exit, ['cli-chat']);
  assert.deepEqual(data.deleted, ['gone-1', 'gone-2']);
  assert.deepEqual(data.background_itself, []);
  for (const hook of ['on_session_finalize', 'on_session_reset', 'on_session_delete']) {
    assert.ok(data.hooks.includes(hook), `${hook} ends the chat's background grant`);
  }
});
