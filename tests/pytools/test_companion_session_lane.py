"""Companion plugin: one session lane holds one controller, across transports.

``lane_scopes``/``scope_for_session`` define a lane as one principal, profile and session. Attach
used to terminalize lane siblings only within the *same* ``transport_family``, so moving the panel
from the local API to the remote API (or back) left the offline controller of the other transport
attached. The lane then held two scopes, ``scope_for_session`` answered ``None`` for good, and every
``tab_*`` call failed as ambiguous while the browser was attached and healthy.

A controller in the same lane is replaced whatever transport it attached over. Identity isolation is
untouched: the same identity still reconnects in place, and another principal is still refused. The
replacement detaches the old controller outside the broker lock (that is where its terminal cancel
frame is written), so the lane has no controller for a moment; the binding now reserves it for the
principal for that whole window, and a second principal that asks in the gap is refused.
"""
import importlib.util
import sys
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    'test_session_lane_plugin',
    ROOT / 'companion-plugin' / '__init__.py',
    submodule_search_locations=[str(ROOT / 'companion-plugin')],
)
assert SPEC is not None and SPEC.loader is not None
PLUGIN = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = PLUGIN
SPEC.loader.exec_module(PLUGIN)
control_broker = PLUGIN.control_broker


def scope(*, principal='principal-a', profile='default', session='sess-1', controller='ctrl-1',
          browser_profile='bp-1', transport='local-api', caps=('browser_click',)):
    return control_broker.ControllerScope(
        principal_id=principal,
        profile_id=profile,
        session_id=session,
        controller_id=controller,
        browser_profile_id=browser_profile,
        transport_family=transport,
        capabilities=frozenset(caps),
    )


class SessionLaneTests(unittest.TestCase):
    def setUp(self):
        self.now = [1000.0]
        self.broker = control_broker.ControlBroker(clock=lambda: self.now[0])
        self.addCleanup(self.broker.reset)

    def lane(self, session='sess-1'):
        return self.broker.lane_scopes(profile_id='default', session_id=session)

    def test_attach_over_another_transport_replaces_the_offline_controller(self):
        local = scope(transport='local-api')
        remote = scope(transport='remote-api')
        self.broker.attach(local, lambda _frame: None, owner='local-ws')
        self.assertIs(self.broker.disconnect(local, owner='local-ws'), True)

        self.broker.attach(remote, lambda _frame: None, owner='remote-ws')

        self.assertEqual(self.lane(), [remote])
        self.assertEqual(
            self.broker.scope_for_session(profile_id='default', session_id='sess-1'), remote)

    def test_attach_over_another_transport_replaces_a_connected_controller(self):
        local = scope(transport='local-api')
        remote = scope(transport='remote-api')
        self.broker.attach(local, lambda _frame: None, owner='local-ws')

        self.broker.attach(remote, lambda _frame: None, owner='remote-ws')

        self.assertEqual(self.lane(), [remote])
        self.assertTrue(self.broker.is_owner(remote, 'remote-ws'))
        self.assertFalse(self.broker.is_owner(local, 'local-ws'))

    def test_same_identity_reconnect_keeps_one_scope(self):
        live = scope()
        self.broker.attach(live, lambda _frame: None, owner='first')
        self.broker.attach(live, lambda _frame: None, owner='second')

        self.assertEqual(self.lane(), [live])
        self.assertTrue(self.broker.is_owner(live, 'second'))

    def test_a_different_principal_still_cannot_take_the_lane(self):
        self.broker.attach(scope(), lambda _frame: None, owner='local-ws')

        with self.assertRaises(control_broker.PrincipalConflict):
            self.broker.attach(
                scope(principal='principal-b', transport='remote-api'), lambda _frame: None,
                owner='remote-ws')

        self.assertEqual(len(self.lane()), 1)

    def test_another_session_is_its_own_lane(self):
        self.broker.attach(scope(), lambda _frame: None, owner='local-ws')
        self.broker.attach(
            scope(session='sess-2', transport='remote-api'), lambda _frame: None,
            owner='remote-ws')

        self.assertEqual(len(self.lane('sess-1')), 1)
        self.assertEqual(len(self.lane('sess-2')), 1)

    def test_another_principal_cannot_take_the_lane_while_a_transport_is_replaced(self):
        """The replacement is a gap with no controller; the binding must reserve the principal.

        Detaching the old controller runs outside the broker lock (it writes the terminal cancel
        frame), so another request can look at the lane while it is empty. Without a reservation
        that request's ``principal_conflict`` purges the binding, a second principal attaches, and
        the original replacement then raises ``PrincipalConflict`` while the lane belongs to the
        other key.
        """
        local = scope(transport='local-api')
        remote = scope(transport='remote-api')
        other = scope(
            principal='principal-b', controller='ctrl-b', browser_profile='bp-b',
            transport='remote-api')
        cancel_writing = threading.Event()
        release_cancel = threading.Event()

        def slow_local_send(frame):
            if frame.get('method') == control_broker.FRAME_CANCEL:
                cancel_writing.set()
                release_cancel.wait(5.0)

        self.broker.attach(local, slow_local_send, owner='local-ws')

        def dispatch():
            try:
                self.broker.dispatch(local, action='browser_click', arguments={})
            except control_broker.ControlError:
                pass

        worker = threading.Thread(target=dispatch, daemon=True)
        worker.start()
        for _ in range(200):
            if self.broker.pending_count == 1:
                break
            time.sleep(0.01)
        self.assertEqual(self.broker.pending_count, 1)

        replacement = {}

        def replace():
            try:
                self.broker.attach(remote, lambda _frame: None, owner='remote-ws')
                replacement['done'] = True
            except Exception as error:  # noqa: BLE001 - reported by the assertions below
                replacement['error'] = error

        replacer = threading.Thread(target=replace, daemon=True)
        replacer.start()
        self.assertTrue(cancel_writing.wait(5.0), 'replacement never reached its cancel write')

        try:
            with self.assertRaises(control_broker.PrincipalConflict):
                self.broker.attach(other, lambda _frame: None, owner='other-ws')
        finally:
            release_cancel.set()

        replacer.join(5.0)
        worker.join(5.0)

        self.assertTrue(replacement.get('done'), replacement.get('error'))
        self.assertEqual(self.lane(), [remote])
        self.assertEqual(
            self.broker.scope_for_session(profile_id='default', session_id='sess-1'), remote)


if __name__ == '__main__':
    unittest.main()
