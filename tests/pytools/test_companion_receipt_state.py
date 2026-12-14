"""Companion plugin: damaged durable receipt state must not take the plugin down.

``register()`` configures durable receipts from the profile's persisted state, and that read is
strict on purpose: a row this build cannot read raises, and the state is left exactly as found so
the damage stays inspectable instead of being quietly replaced with fresh receipts. What it must
not do is take the plugin down with it — one damaged row used to remove every tool, hook and route
of the plugin from Hermes on every start.

So the halves are pinned separately:

* ``configure_durable_state`` still refuses damaged state and leaves it untouched (upstream
  contract, unchanged). The call is all-or-nothing under the store lock: any failure (malformed
  state, a failing ``state.get`` or trim ``state.set``) leaves the store detached, so a store
  reused by the next start cannot write over the damage with a stale or half-configured binding.
* ``register()`` survives it: the plugin registers as usual and that profile runs with memory-only
  receipts, with the reason in the log. It catches only :class:`MalformedDurableReceiptState`; a
  failing host state backend (OSError, or a plain RuntimeError from get/set) still propagates and
  leaves the store detached. A registration without state (the catalog validator's recording
  context) detaches too, so a previous binding does not leak into a memory-only reload.
* The runtime receipt paths are not strict: a row that appears after a clean start is skipped, so
  one bad row cannot make every later tool receipt raise, and the next recorded receipt writes the
  cleaned list back. Nothing unvalidated is ever returned, and a row carrying a field outside the
  receipt schema (args, results, page text) is dropped like any other bad row.
* Reads, records and reconfigurations are mutually exclusive: a concurrent reader or recorder sees
  either the previous binding or the new one, never a torn combination.
"""
import hashlib
import importlib.util
import sys
import threading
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


class FailingGetState(FakeState):
    """A state whose read fails (OSError, ValueError, ...)."""

    def __init__(self, error, values=None):
        super().__init__(values)
        self.error = error

    def get(self, key, default=None):
        raise self.error


class FailingSetState(FakeState):
    """A state whose trim write fails."""

    def __init__(self, error, values=None):
        super().__init__(values)
        self.error = error

    def set(self, key, value):
        raise self.error


class BlockingState(FakeState):
    """A state that can hold one ``get`` until the test releases it."""

    def __init__(self, values=None):
        super().__init__(values)
        self.block_next_get = False
        self.get_entered = threading.Event()
        self.get_release = threading.Event()

    def get(self, key, default=None):
        if self.block_next_get:
            self.block_next_get = False
            self.get_entered.set()
            self.get_release.wait(5.0)
        return super().get(key, default)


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
        self.assertIsInstance(raised.exception, context_store.MalformedDurableReceiptState)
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

    def test_a_reloaded_default_profile_does_not_write_over_damaged_state(self):
        """The default-profile singleton is reused by ``register()``; a refusal must detach it.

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

    def test_a_reloaded_named_profile_does_not_write_over_damaged_state(self):
        """The per-profile registry hands the same store to the next ``register()`` as well."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        registry = PLUGIN.profile_registry
        name = 'reload-fixture'
        self.addCleanup(registry._registry.pop, registry._listener_key(name), None)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state, profile=name))
        store = registry.ensure_context_store(name)
        self.addCleanup(store.close)
        self.assertIs(PLUGIN.STORE, store)
        damaged = [{'owner': 'x'}]
        state.set('receipts_v1', damaged)

        PLUGIN.register(FakeContext(state=state, profile=name))
        self.assertIs(registry.ensure_context_store(name), store)
        store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)

        self.assertEqual(state.data['receipts_v1'], damaged)
        self.assertEqual(store.receipts_for_owner(owner()), [])

    def test_a_clean_reload_rearms_the_store_without_an_intermediate_detach(self):
        """No detach before configure when state is present: a concurrent receipt is not dropped."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state))
        store = PLUGIN.STORE
        calls = []
        real_configure = store.configure_durable_state
        real_detach = store.detach_durable_state

        def configure(*args, **kwargs):
            calls.append('configure')
            return real_configure(*args, **kwargs)

        def detach():
            calls.append('detach')
            return real_detach()

        store.configure_durable_state = configure
        store.detach_durable_state = detach
        self.addCleanup(setattr, store, 'configure_durable_state', real_configure)
        self.addCleanup(setattr, store, 'detach_durable_state', real_detach)

        PLUGIN.register(FakeContext(state=state))

        self.assertEqual(calls, ['configure'])

    def test_a_reload_without_state_is_memory_only(self):
        """The catalog validator's recording context has no state; it must not keep the old binding."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state))
        store = PLUGIN.STORE

        PLUGIN.register(FakeContext(state=None))
        store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)

        self.assertEqual(state.data, {})
        self.assertEqual(store.receipts_for_owner(owner()), [])

    def test_a_refused_configuration_leaves_no_durable_binding_armed(self):
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        self.state.set('receipts_v1', {'controller_id': 'forged'})

        with self.assertRaises(RuntimeError):
            self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)

        self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(self.state.data, {'receipts_v1': {'controller_id': 'forged'}})
        self.assertEqual(self.store.receipts_for_owner(owner()), [])

    def test_a_failing_trim_write_leaves_no_durable_binding_armed(self):
        """Validation passed, then trimming the rows failed: no half-configured binding may remain."""
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        rows = [valid_row(owner(turn=f't{index}')) for index in range(3)]
        failing = FailingSetState(RuntimeError('state write failed'), {'receipts_v1': rows})

        with self.assertRaises(RuntimeError):
            self.store.configure_durable_state(failing, enabled=True, receipt_limit=2)

        self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(self.state.data, {})
        self.assertEqual(failing.data['receipts_v1'], rows)
        self.assertEqual(self.store.receipts_for_owner(owner()), [])

    def test_a_state_read_error_leaves_no_durable_binding_armed(self):
        self.store.configure_durable_state(self.state, enabled=True, receipt_limit=8)
        failing = FailingGetState(OSError('state read failed'))

        with self.assertRaises(OSError):
            self.store.configure_durable_state(failing, enabled=True, receipt_limit=8)

        self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(self.state.data, {})
        self.assertEqual(self.store.receipts_for_owner(owner()), [])

    def test_register_propagates_a_state_read_error_and_stays_detached(self):
        """Only a malformed-state error is swallowed; other state errors still surface."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state))
        store = PLUGIN.STORE
        failing = FailingGetState(OSError('state read failed'))

        with self.assertRaises(OSError):
            PLUGIN.register(FakeContext(state=failing))

        store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(state.data, {})
        self.assertEqual(store.receipts_for_owner(owner()), [])

    def test_register_propagates_a_state_backend_runtime_error_and_stays_detached(self):
        """A backend RuntimeError is not malformed state; it must not be reported as one."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state))
        store = PLUGIN.STORE
        failing = FailingGetState(RuntimeError('state backend unavailable'))

        with self.assertRaises(RuntimeError) as raised:
            PLUGIN.register(FakeContext(state=failing))

        self.assertNotIsInstance(raised.exception, context_store.MalformedDurableReceiptState)
        store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(state.data, {})
        self.assertEqual(store.receipts_for_owner(owner()), [])

    def test_register_propagates_a_trim_runtime_error_and_stays_detached(self):
        """A RuntimeError from the trim write is a backend failure, not damaged state."""
        original = PLUGIN.STORE
        self.addCleanup(setattr, PLUGIN, 'STORE', original)
        state = FakeState()
        PLUGIN.register(FakeContext(state=state))
        store = PLUGIN.STORE
        rows = [valid_row(owner(turn=f't{index}')) for index in range(3)]
        failing = FailingSetState(RuntimeError('state backend unavailable'), {'receipts_v1': rows})

        with self.assertRaises(RuntimeError) as raised:
            PLUGIN.register(FakeContext(state=failing, config={'receipt_limit': 2}))

        self.assertNotIsInstance(raised.exception, context_store.MalformedDurableReceiptState)
        store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        self.assertEqual(state.data, {})
        self.assertEqual(failing.data['receipts_v1'], rows)
        self.assertEqual(store.receipts_for_owner(owner()), [])

    def test_receipts_read_waits_for_detach_and_never_sees_a_cleared_binding(self):
        state = BlockingState()
        self.store.configure_durable_state(state, enabled=True, receipt_limit=8)
        self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
        state.block_next_get = True
        result = {}

        def read():
            try:
                result['rows'] = self.store.receipts_for_owner(owner())
            except BaseException as error:  # noqa: BLE001 - reported by the assertions below
                result['error'] = error

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        self.assertTrue(state.get_entered.wait(5.0), 'reader never entered the state read')

        detached = threading.Event()

        def detach():
            self.store.detach_durable_state()
            detached.set()

        detacher = threading.Thread(target=detach, daemon=True)
        detacher.start()
        # the reader holds the lock across its check and read, so detach must wait for it
        self.assertFalse(detached.wait(0.2), 'detach cleared the binding under a live read')

        state.get_release.set()
        reader.join(5.0)
        detacher.join(5.0)
        self.assertNotIn('error', result)
        self.assertEqual(len(result.get('rows', [])), 1)
        self.assertTrue(detached.is_set())

    def test_a_record_waits_for_a_reconfiguration_instead_of_writing_the_old_state(self):
        old_state = BlockingState()
        self.store.configure_durable_state(old_state, enabled=True, receipt_limit=8)
        new_state = BlockingState()
        new_state.block_next_get = True
        configured = threading.Event()

        def configure():
            self.store.configure_durable_state(new_state, enabled=True, receipt_limit=8)
            configured.set()

        configurer = threading.Thread(target=configure, daemon=True)
        configurer.start()
        self.assertTrue(new_state.get_entered.wait(5.0), 'configure never entered validation')

        recorded = threading.Event()

        def record():
            self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
            recorded.set()

        recorder = threading.Thread(target=record, daemon=True)
        recorder.start()
        # the recorder must not write through the old binding while configure is validating
        self.assertFalse(recorded.wait(0.2), 'a record ran inside a reconfiguration')
        self.assertEqual(old_state.data, {})

        new_state.get_release.set()
        configurer.join(5.0)
        recorder.join(5.0)
        self.assertTrue(configured.is_set())
        self.assertEqual(old_state.data, {})
        self.assertEqual(len(new_state.data.get('receipts_v1', [])), 1)

    def test_a_record_waits_for_a_failed_reconfiguration_and_then_writes_nothing(self):
        old_state = BlockingState()
        self.store.configure_durable_state(old_state, enabled=True, receipt_limit=8)
        entered = threading.Event()
        release = threading.Event()

        class BlockingFailState(FakeState):
            def get(self, key, default=None):
                entered.set()
                release.wait(5.0)
                raise OSError('state read failed')

        configured = {}

        def configure():
            try:
                self.store.configure_durable_state(BlockingFailState(), enabled=True, receipt_limit=8)
            except OSError as error:
                configured['error'] = error

        configurer = threading.Thread(target=configure, daemon=True)
        configurer.start()
        self.assertTrue(entered.wait(5.0), 'configure never entered validation')

        recorded = threading.Event()

        def record():
            self.store.record_tool_receipt(owner(), tool_name='tab_click', ok=True, duration_ms=18)
            recorded.set()

        recorder = threading.Thread(target=record, daemon=True)
        recorder.start()
        self.assertFalse(recorded.wait(0.2), 'a record ran inside a failing reconfiguration')

        release.set()
        configurer.join(5.0)
        recorder.join(5.0)
        self.assertIn('error', configured)
        self.assertEqual(old_state.data, {})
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
