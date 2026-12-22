"""Agent settings route: real HTTP requests, auth, served profiles and what never leaves the host."""
import asyncio
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

try:
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
except ImportError as exc:
    raise unittest.SkipTest('aiohttp is required for companion HTTP tests') from exc

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('test_settings_plugin', ROOT / 'companion-plugin' / '__init__.py', submodule_search_locations=[str(ROOT / 'companion-plugin')])
assert SPEC is not None and SPEC.loader is not None
PLUGIN = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = PLUGIN
SPEC.loader.exec_module(PLUGIN)
agent_routes = PLUGIN.agent_routes
CONFIG = {
    'model': {'provider': 'stand-in', 'default': 'small', 'api_key': 'never-share-this'},
    'agent': {'max_turns': 40, 'personalities': {'captain': 'never-share-this either'}},
    'tts': {'provider': 'openai', 'openai': {'voice': 'alloy', 'api_key': 'never-share-this'}},
    'approvals': {'mode': 'smart'},
    'command_allowlist': ['git status'],
    'fallback_providers': [{'provider': 'spare', 'model': 'one', 'api_key': 'never-share-this', 'base_url': 'https://never-share-this.example'}, 'odd'],
    'auxiliary': {'vision': {'provider': 'spare', 'model': 'eyes', 'api_key': 'never-share-this', 'base_url': 'https://never-share-this.example'}},
    'moa': {'default_preset': 'duo', 'presets': {'duo': {
        'reference_models': [{'provider': 'spare', 'model': 'one', 'api_key': 'never-share-this'}],
        'aggregator': {'provider': 'spare', 'model': 'two', 'api_key': 'never-share-this'}}}},
}


class Adapter:
    gateway_runner = SimpleNamespace(config=SimpleNamespace(multiplex_profiles=True))

    def _expected_api_key(self) -> str:
        return 'owner-key'

    def _check_auth(self, request):
        if request.headers.get('Authorization') == 'Bearer owner-key':
            return None
        return web.json_response({'error': 'unauthorized'}, status=401)


class AgentSettingsRouteTests(unittest.TestCase):
    def test_only_the_owner_reads_a_served_agent_and_no_key_is_in_the_answer(self):
        async def exercise():
            with tempfile.TemporaryDirectory() as tmp:
                home = Path(tmp) / 'worker'
                home.mkdir()
                (home / 'SOUL.md').write_text('You are Worker.', encoding='utf-8')
                app = web.Application()
                agent_routes.wire_extra(app.router, Adapter())
                with patch.object(agent_routes, '_served_profiles', return_value={'worker': home}), \
                        patch.object(agent_routes, '_read_config', return_value=CONFIG), \
                        patch.object(agent_routes, '_description', return_value='Works'), \
                        patch.object(agent_routes, '_is_listener_home', return_value=False):
                    async with TestClient(TestServer(app)) as client:
                        path = '/api/plugins/hermes-browser-extension/profiles/worker/settings'
                        owner = {'Authorization': 'Bearer owner-key'}
                        self.assertEqual((await client.get(path)).status, 401)
                        self.assertEqual((await client.get(path, headers={'Authorization': 'Bearer wrong'})).status, 401)
                        self.assertEqual((await client.get(path.replace('worker', 'other'), headers=owner)).status, 404)
                        for method in ('post', 'put', 'patch', 'delete'):
                            self.assertEqual((await getattr(client, method)(path, headers=owner)).status, 405)
                        answer = await client.get(path, headers=owner)
                        self.assertEqual(answer.status, 200)
                        self.assertEqual(answer.headers['Cache-Control'], 'no-store')
                        body = await answer.json()
                        self.assertEqual(body['soul'], 'You are Worker.')
                        self.assertEqual(body['model'], {'provider': 'stand-in', 'default': 'small'})
                        self.assertEqual(body['config']['tts'], {'provider': 'openai', 'openai': {'voice': 'alloy'}})
                        self.assertEqual(body['config']['command_allowlist'], ['git status'])
                        self.assertEqual(body['config']['fallback_providers'], [{'provider': 'spare', 'model': 'one'}])
                        self.assertEqual(body['config']['auxiliary'], {'vision': {'provider': 'spare', 'model': 'eyes'}})
                        self.assertEqual(body['config']['moa'], {'default_preset': 'duo', 'presets': {'duo': {
                            'reference_models': [{'provider': 'spare', 'model': 'one'}], 'aggregator': {'provider': 'spare', 'model': 'two'}}}})
                        self.assertNotIn('never-share-this', json.dumps(body))
                        self.assertNotIn(tmp, json.dumps(body))
        asyncio.run(exercise())


if __name__ == '__main__':
    unittest.main()
