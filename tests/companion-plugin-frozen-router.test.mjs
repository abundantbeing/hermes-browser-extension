import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { pythonExecutable } from './python-bin.mjs';

const PY = pythonExecutable();

function run(script) {
  const result = spawnSync(PY, ['-c', script], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout.trim().split('\n').at(-1));
}

const harness = `
import importlib.util
import json
import logging
import pathlib
import sys

spec = importlib.util.spec_from_file_location("listener_routes", pathlib.Path.cwd() / "companion-plugin" / "listener_routes.py")
listener_routes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(listener_routes)

class Router:
    def __init__(self):
        self.frozen = False
        self.added = []
    def routes(self):
        return []
    def add_get(self, path, handler):
        if self.frozen:
            raise RuntimeError("Cannot register a resource into frozen router.")
        self.added.append(("GET", path))
    def add_post(self, path, handler):
        if self.frozen:
            raise RuntimeError("Cannot register a resource into frozen router.")
        self.added.append(("POST", path))

notes = []
class Keep(logging.Handler):
    def emit(self, record):
        notes.append(record.getMessage())
listener_routes.logger.addHandler(Keep())
listener_routes.logger.setLevel(logging.INFO)
`;

test('enabling the plugin on a running gateway leaves its routes for the restart instead of raising into the gateway log', () => {
  const result = run(`${harness}
router = Router()
router.frozen = True
listener_routes.add_get_route(router, "/api/plugins/hermes-browser-extension/status", lambda request: None)
listener_routes.add_post_route(router, "/api/plugins/hermes-browser-extension/control/register", lambda request: None)
print(json.dumps({"added": router.added, "notes": notes}))
`);
  assert.deepEqual(result.added, []);
  assert.deepEqual(result.notes, ['Hermes Browser Extension routes load when the gateway restarts']);
});

test('at gateway start the routes are added as before', () => {
  const result = run(`${harness}
router = Router()
listener_routes.add_get_route(router, "/api/plugins/hermes-browser-extension/status", lambda request: None)
listener_routes.add_post_route(router, "/api/plugins/hermes-browser-extension/control/register", lambda request: None)
print(json.dumps({"added": router.added, "notes": notes}))
`);
  assert.deepEqual(result.added, [['GET', '/api/plugins/hermes-browser-extension/status'], ['POST', '/api/plugins/hermes-browser-extension/control/register']]);
  assert.deepEqual(result.notes, []);
});

test('a real aiohttp router that the gateway froze is left alone', (t) => {
  const probe = spawnSync(PY, ['-c', 'import aiohttp'], { encoding: 'utf8' });
  if (probe.status !== 0) {
    t.skip('aiohttp is not installed for this Python');
    return;
  }
  const result = run(`${harness}
from aiohttp import web
app = web.Application()
listener_routes.add_get_route(app.router, "/api/plugins/hermes-browser-extension/status", lambda request: None)
app.freeze()
listener_routes.add_get_route(app.router, "/api/plugins/hermes-browser-extension/control/ws", lambda request: None)
print(json.dumps({"paths": sorted(r.resource.canonical for r in app.router.routes()), "notes": notes}))
`);
  assert.deepEqual(result.paths, ['/api/plugins/hermes-browser-extension/status', '/api/plugins/hermes-browser-extension/status']);
  assert.equal(result.notes.length, 1);
});
