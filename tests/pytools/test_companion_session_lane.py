"""Companion plugin: one session lane holds one controller, across transports.

``lane_scopes``/``scope_for_session`` define a lane as one principal, profile and session. Attach
used to terminalize lane siblings only within the *same* ``transport_family``, so moving the panel
from the local API to the remote API (or back) left the offline controller of the other transport
attached. The lane then held two scopes, ``scope_for_session`` answered ``None`` for good, and every
``tab_*`` call failed as ambiguous while the browser was attached and healthy.

A controller in the same lane is replaced whatever transport it attached over. Identity isolation is
untouched: the same identity still reconnects in place, and another principal is still refused.
"""
import importlib.util
import sys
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


if __name__ == '__main__':
    unittest.main()
