"""Regression tests for browser_control preservation on reference-context turns (#299)."""
import importlib.util
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    'test_ref_browser_control_plugin',
    ROOT / 'companion-plugin' / '__init__.py',
    submodule_search_locations=[str(ROOT / 'companion-plugin')],
)
assert SPEC is not None and SPEC.loader is not None
PLUGIN = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = PLUGIN
SPEC.loader.exec_module(PLUGIN)
context_store = PLUGIN.context_store


def _full_envelope(context_hash: str, browser_control: dict) -> str:
    return json.dumps({
        'protocol': context_store.BCP_TURN_PROTOCOL_ID,
        'human_input': {'source': 'composer', 'text': 'Attachment-only turn.'},
        'attachment_context': {'items': []},
        'browser_context': {
            'delivery': 'full',
            'payload': {
                'protocol': context_store.BCP_CONTEXT_PROTOCOL_ID,
                'contextScope': {'mode': 'follow-active'},
                'settings': {},
                'activeTab': {'id': 1, 'title': 'Docs', 'url': 'https://example.com/docs'},
                'tabs': [],
                'selectedTabs': [],
                'pageContext': {'restricted': False, 'text': 'page body'},
            },
        },
        'source_receipt': {
            'protocol': context_store.BCP_TURN_PROTOCOL_ID,
            'version': 2,
            'delivery': 'full',
            'context_hash': context_hash,
        },
        'browser_control': browser_control,
    })


def _reference_envelope(context_hash: str, browser_control: dict | None = None) -> str:
    payload = {
        'protocol': context_store.BCP_TURN_PROTOCOL_ID,
        'human_input': {'text': 'Click the next link'},
        'browser_context': {
            'delivery': 'reference',
            'context_hash': context_hash,
        },
        'source_receipt': {
            'protocol': context_store.BCP_TURN_PROTOCOL_ID,
            'version': 2,
            'delivery': 'reference',
            'context_hash': context_hash,
        },
    }
    if browser_control is not None:
        payload['browser_control'] = browser_control
    return json.dumps(payload)


class ReferenceBrowserControlTest(unittest.TestCase):
    def test_adopt_upload_preserves_reference_turn_browser_control_when_available(self) -> None:
        store = context_store.BrowserContextStore()
        owner = context_store.ContextOwner(
            principal_id='principal-a',
            session_id='sess-299',
            turn_id='turn-2',
            task_id='task-2',
        )
        ctx_hash = 'a1b2c3d4e5f60789'

        # Even if an uploaded envelope had empty/unavailable browser_control,
        # the reference turn's current browser_control state is preserved.
        upload_res = store.put_session_upload('sess-299', _full_envelope(ctx_hash, {}))
        self.assertTrue(upload_res['available'])

        ref_text = _reference_envelope(
            ctx_hash,
            {
                'route': 'extension-controller',
                'isolated_fallback': 'forbidden',
                'availability': 'available',
                'lease_owned': True,
                'controller_id': 'ctrl-1',
                'browser_profile_id': 'bp-1',
                'tab_id': 42,
                'frame_id': 0,
                'document_generation': 1,
            },
        )
        adopted = store.adopt_upload_for_owner(ref_text, owner)
        self.assertTrue(adopted['available'])

        status = store.control_status_for_owner(owner)
        self.assertEqual(status['control']['availability'], 'available')
        self.assertTrue(status['control']['lease_owned'])
        self.assertEqual(status['control']['tab_id'], 42)

    def test_adopt_upload_stays_fail_closed_when_reference_turn_is_unavailable(self) -> None:
        store = context_store.BrowserContextStore()
        owner = context_store.ContextOwner(
            principal_id='principal-a',
            session_id='sess-299-closed',
            turn_id='turn-2',
            task_id='task-2',
        )
        ctx_hash = 'b1c2d3e4f5a60789'

        upload_res = store.put_session_upload(
            'sess-299-closed',
            _full_envelope(ctx_hash, {'availability': 'available', 'scope': 'this-tab'}),
        )
        self.assertTrue(upload_res['available'])

        ref_text = _reference_envelope(
            ctx_hash,
            {
                'route': 'extension-controller',
                'isolated_fallback': 'forbidden',
                'availability': 'unavailable',
                'reason': 'lease_revoked',
            },
        )
        adopted = store.adopt_upload_for_owner(ref_text, owner)
        self.assertTrue(adopted['available'])

        status = store.control_status_for_owner(owner)
        self.assertEqual(status['control']['availability'], 'unavailable')


if __name__ == '__main__':
    unittest.main()
