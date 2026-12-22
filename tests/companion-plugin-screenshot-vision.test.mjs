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

const PRELUDE = `
import asyncio, base64, importlib.util, json, pathlib, sys, tempfile, threading

root = pathlib.Path.cwd() / "companion-plugin"
spec = importlib.util.spec_from_file_location(
    "probe_plugin", root / "__init__.py", submodule_search_locations=[str(root)])
module = importlib.util.module_from_spec(spec)
module.__package__ = "probe_plugin"
sys.modules["probe_plugin"] = module
spec.loader.exec_module(module)
broker_module = sys.modules["probe_plugin.control_broker"]
tools = sys.modules["probe_plugin.control_tools"]

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
DATA_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()

class NativeImage:
    def __init__(self, data_url):
        self.text = "Image loaded into your context."
        self.data_url = data_url
        self.summary = "Image attached natively."

class Media:
    def __init__(self, accepts=True, data_url="data:image/jpeg;base64,/9j/AAAA", fail=None):
        self.accepts, self.data_url, self.fail = accepts, data_url, fail
        self.asked = []
    def accepts_images(self):
        return self.accepts
    async def native_image(self, source, question):
        self.asked.append((source, question, pathlib.Path(source).read_bytes()[:4].hex()))
        await asyncio.sleep(0)
        if self.fail:
            raise self.fail
        return NativeImage(self.data_url)

class Ctx:
    def __init__(self, media=None, media_error=None):
        self._media, self._media_error = media, media_error
        self.registered = []
    @property
    def media(self):
        if self._media_error:
            raise self._media_error
        return self._media
    def register_tool(self, **kwargs):
        self.registered.append(kwargs["name"])

def install(ctx, profile="atlas"):
    shots = tempfile.mkdtemp(prefix="hbe-vision-")
    broker = broker_module.get_control_broker(profile)
    broker.reset()
    tools.register_control_tools(ctx, broker=broker, profile=profile, data_dir=shots)
    return broker

def attach(broker, profile="atlas", session="sess-vision"):
    scope = broker_module.ControllerScope(
        principal_id="principal:atlas:example", profile_id=profile, session_id=session,
        controller_id="ctl-vision", browser_profile_id="browser-profile-example", transport_family="local-api",
        capabilities=frozenset({"controller.noop", "browser_screenshot"}))
    def send(frame):
        if frame.get("method") == "browser.controller.command":
            broker.complete(frame["params"]["command_id"], scope=scope, ok=True,
                            result={"status": "captured", "dataUrl": DATA_URL})
    broker.attach(scope, send, owner=object())
    return scope

def shoot(profile="atlas", session="sess-vision"):
    return tools.run_control_action("browser_screenshot", {}, {"session_id": session, "task_id": "task-1", "profile_name": profile})

def describe(result):
    if isinstance(result, str):
        return {"kind": "text", "keys": sorted(json.loads(result))}
    text, image = result["content"]
    summary = json.loads(result["text_summary"])
    return {
        "kind": "multimodal",
        "flag": result["_multimodal"],
        "image": image,
        "text_starts_with_summary": text["type"] == "text" and text["text"].startswith(result["text_summary"]),
        "summary_keys": sorted(summary),
        "meta_path_matches": result["meta"]["screenshot_path"] == summary["screenshot_path"],
        "file": pathlib.Path(summary["screenshot_path"]).read_bytes()[:4].hex(),
    }
`;

test('a screenshot comes back as an inline image when the profile model takes images in tool results', () => {
  const data = runPython(`${PRELUDE}
media = Media()
ctx = Ctx(media=media)
broker = install(ctx)
attach(broker)
seen = {"registered": "tab_screenshot" in ctx.registered}
seen["worker_thread"] = describe(shoot())

async def inside_a_loop():
    return describe(shoot())

seen["inside_loop"] = asyncio.run(inside_a_loop())
seen["asked"] = [[question, magic] for _, question, magic in media.asked]
print(json.dumps(seen))
`);
  assert.equal(data.registered, true);
  for (const key of ['worker_thread', 'inside_loop']) {
    const shot = data[key];
    assert.equal(shot.kind, 'multimodal', key);
    assert.equal(shot.flag, true);
    assert.deepEqual(shot.image, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/AAAA' } });
    assert.equal(shot.text_starts_with_summary, true);
    assert.deepEqual(shot.summary_keys, ['media', 'screenshot_path', 'status']);
    assert.equal(shot.meta_path_matches, true);
    assert.equal(shot.file, '89504e47');
  }
  assert.equal(data.asked.length, 2);
  for (const [question, magic] of data.asked) {
    assert.match(question, /screenshot/i);
    assert.equal(magic, '89504e47');
  }
});

test('a screenshot stays a file path when the model, the Hermes version or the image preparation cannot inline it', () => {
  const data = runPython(`${PRELUDE}
cases = {
    "no_vision": Ctx(media=Media(accepts=False)),
    "prepare_fails": Ctx(media=Media(fail=PermissionError("route refuses tool images"))),
    "not_an_image": Ctx(media=Media(data_url="https://example.com/shot.png")),
    "older_hermes": Ctx(media=None),
    "media_raises": Ctx(media_error=RuntimeError("no media facade")),
}
seen = {}
for name, ctx in cases.items():
    broker = install(ctx)
    attach(broker)
    seen[name] = describe(shoot())
print(json.dumps(seen))
`);
  for (const [name, shot] of Object.entries(data)) {
    assert.equal(shot.kind, 'text', name);
    assert.deepEqual(shot.keys, ['media', 'screenshot_path', 'status'], name);
  }
});

test("one profile's media facade never inlines another profile's screenshot", () => {
  const data = runPython(`${PRELUDE}
media = Media()
install(Ctx(media=media), profile="atlas")
other = install(Ctx(media=None), profile="quill")
attach(other, profile="quill", session="sess-quill")
print(json.dumps({"quill": describe(shoot(profile="quill", session="sess-quill")), "asked": len(media.asked)}))
`);
  assert.equal(data.quill.kind, 'text');
  assert.equal(data.asked, 0);
});

test('a timed-out inline image inside a running loop returns without waiting for the worker', () => {
  const out = runPython(`${PRELUDE}
import time
tools._INLINE_SCREENSHOT_TIMEOUT_SECONDS = -4.7
async def no_limit(coro, _timeout):
    return await coro
asyncio.wait_for = no_limit
async def slow():
    time.sleep(3)
async def main():
    begin = time.monotonic()
    try:
        tools._run_coroutine(lambda: slow())
        outcome = "returned"
    except Exception as error:
        outcome = type(error).__name__
    took = time.monotonic() - begin
    return outcome, took
outcome, took = asyncio.run(main())
print(json.dumps({"outcome": outcome, "fast": took < 1.5}))
`);
  assert.equal(out.fast, true);
  assert.notEqual(out.outcome, 'returned');
});
