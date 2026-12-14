"""Companion plugin: damaged durable receipt state must not take the plugin down.

``register()`` configures durable receipts from the profile's persisted state, and that read is
strict on purpose: a row this build cannot read raises, and the state is left exactly as found so
the damage stays inspectable instead of being quietly replaced with fresh receipts. What it must
not do is take the plugin down with it — one damaged row used to remove every tool, hook and route
of the plugin from Hermes on every start.

So the halves are pinned separately:

* ``configure_durable_state`` still refuses damaged state and leaves it untouched (upstream
  contract, unchanged), and a refused call detaches the store, so a store reused by the next
  start cannot write over the damage with its stale binding.
* ``register()`` survives it: the plugin registers as usual and that profile runs with memory-only
  receipts, with the reason in the log.
* The runtime receipt paths are not strict: a row that appears after a clean start is skipped, so
  one bad row cannot make every later tool receipt raise, and the next recorded receipt writes the
  cleaned list back. Nothing unvalidated is ever returned, and a row carrying a field outside the
  receipt schema (args, results, page text) is dropped like any other bad row.
"""
import hashlib
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    'test_receipt_state_plugin',
    ROOT / 'companion-plugin' / '__init__.py',
    submodule_search_locations=[str(ROOT / 'companion-plugin')],
)
assert SPEC is not None and SPEC.loader is not None
PLUGIN = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = PLUGIN
SPEC.loader.exec_module(PLUGIN)
context_store = PLUGIN.context_store

RECEIPT_KEYS = {
    'tool_name', 'ok', 'duration_ms', 'controller_id',
    'tab_id', 'document_generation', 'observed_at',
}


class FakeState:
    """In-memory stand-in for Hermes' profile-scoped durable state."""

    def __init__(self, values=None):
        self.data = dict(values or {})

    def get(self, key, default=None):
        return self.data.get(key, default)

    def set(self, key, value):
        self.data[key] = value


class FakeContext:
    """The slice of Hermes' PluginContext that ``register()`` touches."""

    def __init__(self, *, state=None, config=None, profile='default'):
        self.state = state
        self.profile_name = profile
        self.config = dict(config or {})
        self.tools = []
        self.hooks = []
        self.skills = []
        self.platform_handlers = []

    def get_config(self, name, default=None):
        return self.config.get(name, default)

    def register_tool(self, **kwargs):
        self.tools.append(kwargs['name'])

    def register_hook(self, name, handler):
        self.hooks.append(name)

    def register_skill(self, name, path):
        self.skills.append(name)

    def register_platform_handler(self, *args, **kwargs):
        self.platform_handlers.append((args, kwargs))


def owner(session='s1', turn='t1', task='k1'):
    return context_store.ContextOwner(
        principal_id=f'session:{session}', session_id=session, turn_id=turn, task_id=task)


def fingerprint(value):
    material = '\0'.join((value.principal_id, value.session_id, value.turn_id, value.task_id))
    return hashlib.sha256(material.encode('utf-8')).hexdigest()


def valid_row(value):
    """One row shaped exactly as ``record_tool_receipt`` persists it."""
    return {
        'owner': fingerprint(value),
        'receipt': {
            'tool_name': 'tab_click',
            'ok': True,
            'duration_ms': 18,
            'controller_id': 'ctrl-1',
            'tab_id': 7,
            'document_generation': 2,
            'observed_at': 1000.0,
        },
    }


class DamagedReceiptStateTests(unittest.TestCase):
    def setUp(self):
        self.now = [1000.0]
        self.store = context_store.BrowserContextStore(clock=lambda: self.now[0])
        self.addCleanup(self.store.close)
        self.state = FakeState()

    def test_configure_still_refuses_damaged_state_and_preserves_it(self):
        self.state.set('receipts_v1', {'controller_id': 'forged'})

        with self.assertRaises(RuntimeError) as raised:
            self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)

        self.assertIn('Malformed durable companion receipt state', str(raised.exception))
        self.assertEqual(self.state.data, {'receipts_v1': {'controller_id': 'forged'}})

    def test_register_keeps_the_plugin_when_receipt_state_is_damaged(self):
        """The defect: one damaged row removed every tool, hook and route from Hermes."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState({'receipts_v1': {'controller_id': 'forged'}})
        ctx = FakeContext(state=state)

        PLUGIN.register(ctx)

        self.assertIn('browser_context_status', ctx.tools)
        self.assertEqual(ctx.hooks, ['pre_llm_call', 'pre_tool_call', 'post_tool_call'])
        self.assertIn('hermes-browser-extension', ctx.skills)
        # memory-only receipts: the damaged state is neither served nor rewritten
        self.assertEqual(state.data, {'receipts_v1': {'controller_id': 'forged'}})

    def test_register_enables_durable_receipts_on_a_clean_state(self):
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        ctx = FakeContext(state=state)

        PLUGIN.register(ctx)

        PLUGIN.STORE.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(len(state.data['receipts_v1']), 1)

    def test_a_reloaded_profile_does_not_write_over_damaged_state(self):
        """A named profile reload reuses the store; the refused reconfiguration must detach it.

        The store outlives one ``register()``. When the next start finds the persisted receipts
        damaged, ``configure_durable_state`` raises and leaves them untouched — but the store still
        carried the durable binding from the first start, so the next tool receipt wrote a cleaned
        list over the damage. The damage must stay exactly as found, and the profile must run with
        memory-only receipts.
        """
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state))
        store = PLUGIN.STORE
        damaged = [{'owner': 'x'}]
        state.set('receipts_v1', damaged)

        PLUGIN.register(FakeContext(state=state))
        store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)

        self.assertEqual(state.data['receipts_v1'], damaged)
        self.assertEqual(store.receipts_for_owner(owner()), [])

    def test_a_refused_configuration_leaves_no_durable_binding_armed(self):
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        self.state.set('receipts_v1', {'controller_id': 'forged'})

        with self.assertRaises(RuntimeError):
            self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)

        self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(self.state.data, {'receipts_v1': {'controller_id': 'forged'}})
        self.assertEqual(self.store.receipts_for_owner(owner()), [])

    def test_a_row_that_appears_later_is_skipped_and_healed_on_the_next_write(self):
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        self.state.set('receipts_v1', [{'owner': 'x'}])

        recorded = self.store.record_tool_receipt(
            owner(), tool_name='tab_click', ok=True, duration_ms=18)

        self.assertEqual(self.store.receipts_for_owner(owner()), [recorded])
        self.assertEqual(len(self.state.data['receipts_v1']), 1)
        self.assertEqual(set(self.state.data['receipts_v1'][0]['receipt']), RECEIPT_KEYS)

    def test_a_root_that_appears_later_is_replaced_on_the_next_write(self):
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        self.state.set('receipts_v1', {'not': 'a list'})

        recorded = self.store.record_tool_receipt(
            owner(), tool_name='tab_click', ok=True, duration_ms=18)

        self.assertEqual(self.store.receipts_for_owner(owner()), [recorded])
        self.assertEqual(len(self.state.data['receipts_v1']), 1)

    def test_row_carrying_a_forbidden_field_is_dropped_not_returned(self):
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        leaky = valid_row(owner())
        leaky['receipt']['args'] = {'value': 'super-secret-value'}
        self.state.set('receipts_v1', [leaky])

        self.assertEqual(self.store.receipts_for_owner(owner()), [])


if __name__ == '__main__':
    unittest.main()
