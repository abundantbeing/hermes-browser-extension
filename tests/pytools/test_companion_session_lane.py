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
        frames = []
        command_sent = threading.Event()
        command_id = {}

        def first_send(frame):
            frames.append(frame.get('method'))
            if frame.get('method') == control_broker.FRAME_COMMAND:
                command_id['value'] = frame['params']['command_id']
                command_sent.set()

        self.broker.attach(live, first_send, owner='first')

        result = {}

        def run():
            try:
                result['value'] = self.broker.dispatch(live, action='browser_click', arguments={})
            except BaseException as error:  # noqa: BLE001 - reported by the assertions below
                result['error'] = error

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        self.assertTrue(command_sent.wait(5.0), 'dispatch never wrote its command frame')
        self.assertEqual(self.broker.pending_count, 1)

        second_frames = []
        self.broker.attach(live, second_frames.append, owner='second')

        self.assertEqual(self.lane(), [live])
        self.assertTrue(self.broker.is_owner(live, 'second'))
        # a reconnect refreshes the callback in place: the pending command is neither cancelled
        # nor written to the old connection again
        self.assertEqual(self.broker.pending_count, 1)
        self.assertEqual(frames, [control_broker.FRAME_COMMAND])
        self.assertEqual(second_frames, [])

        self.assertTrue(self.broker.complete(command_id['value'], scope=live, ok=True, result='ok'))
        worker.join(5.0)
        self.assertNotIn('error', result)
        self.assertEqual(result.get('value'), 'ok')
        self.assertEqual(frames, [control_broker.FRAME_COMMAND])

    def test_replacing_a_connected_controller_announces_presence_once(self):
        """The replacement window must not read as the browser going offline to a listener."""
        local = scope(transport='local-api')
        remote = scope(transport='remote-api')
        seen = []
        self.broker.add_presence_listener(seen.append)

        self.broker.attach(local, lambda _frame: None, owner='local-ws')
        self.broker.attach(remote, lambda _frame: None, owner='remote-ws')

        self.assertTrue(self.broker.any_connected())
        self.assertEqual(seen, [True])

        self.broker.disconnect(remote, owner='remote-ws')
        self.assertEqual(seen, [True, False])

    def test_a_replacement_releases_the_lane_for_the_next_principal_after_the_grace(self):
        """A leaked reservation would keep the binding for the old principal forever."""
        local = scope(transport='local-api')
        remote = scope(transport='remote-api')
        other = scope(
            principal='principal-b', controller='ctrl-b', browser_profile='bp-b',
            transport='remote-api')
        self.broker.attach(local, lambda _frame: None, owner='local-ws')

        self.broker.attach(remote, lambda _frame: None, owner='remote-ws')
        self.assertEqual(self.lane(), [remote])

        self.broker.disconnect(remote, owner='remote-ws')
        self.now[0] += control_broker.SESSION_BINDING_GRACE_SECONDS + 1
        self.broker.attach(other, lambda _frame: None, owner='other-ws')

        self.assertEqual(self.lane(), [other])

    def test_replacing_an_offline_controller_does_not_write_to_its_closed_transport(self):
        local = scope(transport='local-api')
        remote = scope(transport='remote-api')
        sent = []
        command_sent = threading.Event()

        def local_send(frame):
            sent.append(frame.get('method'))
            if frame.get('method') == control_broker.FRAME_COMMAND:
                command_sent.set()
            if frame.get('method') == control_broker.FRAME_CANCEL:
                raise ConnectionError('websocket is closed')

        self.broker.attach(local, local_send, owner='local-ws')
        result = {}

        def run():
            try:
                self.broker.dispatch(local, action='browser_click', arguments={})
            except BaseException as error:  # noqa: BLE001 - reported by the assertions below
                result['error'] = error

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        self.assertTrue(command_sent.wait(5.0), 'dispatch never wrote its command frame')

        self.broker.disconnect(local, owner='local-ws')
        self.broker.attach(remote, lambda _frame: None, owner='remote-ws')
        worker.join(5.0)

        # the pending command is failed closed, but no cancel frame goes to the closed socket
        self.assertEqual(sent, [control_broker.FRAME_COMMAND])
        self.assertIsInstance(result.get('error'), control_broker.ControllerTimeout)
        self.assertEqual(self.lane(), [remote])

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
        command_sent = threading.Event()

        def slow_local_send(frame):
            if frame.get('method') == control_broker.FRAME_COMMAND:
                command_sent.set()
            if frame.get('method') == control_broker.FRAME_CANCEL:
                cancel_writing.set()
                release_cancel.wait(5.0)

        self.broker.attach(local, slow_local_send, owner='local-ws')

        dispatch_error = {}

        def dispatch():
            try:
                self.broker.dispatch(local, action='browser_click', arguments={})
            except BaseException as error:  # noqa: BLE001 - reported by the assertions below
                dispatch_error['error'] = error

        worker = threading.Thread(target=dispatch, daemon=True)
        worker.start()
        self.assertTrue(command_sent.wait(5.0), 'dispatch never wrote its command frame')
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
        # a replacement is not a cancellation: the in-flight command ends as uncertain (timeout)
        # rather than cancelled, so a model does not retry an action that may have happened
        self.assertIsInstance(dispatch_error.get('error'), control_broker.ControllerTimeout)
        self.assertEqual(self.lane(), [remote])
        self.assertEqual(
            self.broker.scope_for_session(profile_id='default', session_id='sess-1'), remote)

    def test_overlapping_replacements_keep_the_lane_reserved_until_both_finish(self):
        """Two replacements can reserve one lane at once; the reservation is reference counted.

        The lane stays reserved while the second replacement is still in flight even after the
        first one has finished (2 -> 1), and opens again only once both are done (1 -> 0).
        """
        local = scope(transport='local-api')
        mid = scope(transport='remote-api', controller='ctrl-mid')
        first = scope(transport='remote-api', controller='ctrl-2')
        second = scope(transport='local-api', controller='ctrl-3')
        other = scope(
            principal='principal-b', controller='ctrl-b', browser_profile='bp-b',
            transport='remote-api')
        owners = {name: object() for name in ('local', 'mid', 'first', 'second', 'other')}

        local_command, cancel_local, release_local = (
            threading.Event(), threading.Event(), threading.Event())
        mid_command, cancel_mid, release_mid = (
            threading.Event(), threading.Event(), threading.Event())
        self.addCleanup(release_local.set)
        self.addCleanup(release_mid.set)

        def local_send(frame):
            if frame.get('method') == control_broker.FRAME_COMMAND:
                local_command.set()
            elif frame.get('method') == control_broker.FRAME_CANCEL:
                cancel_local.set()
                release_local.wait(5.0)

        def mid_send(frame):
            if frame.get('method') == control_broker.FRAME_COMMAND:
                mid_command.set()
            elif frame.get('method') == control_broker.FRAME_CANCEL:
                cancel_mid.set()
                release_mid.wait(5.0)

        def dispatch(target):
            try:
                self.broker.dispatch(target, action='browser_click', arguments={})
            except BaseException:  # noqa: BLE001 - a replacement ends it as uncertain
                pass

        def start_replace(name, target):
            outcome = {}

            def run():
                try:
                    self.broker.attach(target, lambda _frame: None, owner=owners[name])
                    outcome['value'] = 'done'
                except BaseException as error:  # noqa: BLE001 - reported by the assertions below
                    outcome['value'] = error

            thread = threading.Thread(target=run, daemon=True)
            thread.start()
            return thread, outcome

        self.broker.attach(local, local_send, owner=owners['local'])
        worker_local = threading.Thread(target=dispatch, args=(local,), daemon=True)
        worker_local.start()
        self.assertTrue(local_command.wait(5.0), 'dispatch never wrote its command frame')

        # the first replacement reserves the lane (0 -> 1) and blocks writing its cancel frame
        first_thread, first_outcome = start_replace('first', first)
        self.assertTrue(cancel_local.wait(5.0), 'first replacement never reached its cancel write')

        # the lane has no controller in that window; another controller of the same principal
        # attaches into it, with pending work of its own
        self.broker.attach(mid, mid_send, owner=owners['mid'])
        worker_mid = threading.Thread(target=dispatch, args=(mid,), daemon=True)
        worker_mid.start()
        self.assertTrue(mid_command.wait(5.0), 'mid dispatch never wrote its command frame')

        # the second replacement reserves the same lane (1 -> 2) and blocks on its cancel write
        second_thread, second_outcome = start_replace('second', second)
        self.assertTrue(cancel_mid.wait(5.0), 'second replacement never reached its cancel write')

        try:
            release_local.set()
            first_thread.join(5.0)
            self.assertEqual(first_outcome.get('value'), 'done', first_outcome)
            self.assertEqual(self.lane(), [first])

            # one reservation is left (2 -> 1): with the lane empty the other principal is refused
            self.broker.detach(first, owner=owners['first'], notify_controller=False)
            with self.assertRaises(control_broker.PrincipalConflict):
                self.broker.attach(other, lambda _frame: None, owner=owners['other'])
        finally:
            release_mid.set()

        second_thread.join(5.0)
        worker_local.join(5.0)
        worker_mid.join(5.0)
        self.assertEqual(second_outcome.get('value'), 'done', second_outcome)
        self.assertEqual(self.lane(), [second])

        # the last reservation is released (1 -> 0): the lane opens to another principal after
        # the grace
        self.assertTrue(self.broker.disconnect(second, owner=owners['second']))
        self.now[0] += control_broker.SESSION_BINDING_GRACE_SECONDS + 1
        self.broker.attach(other, lambda _frame: None, owner=owners['other'])

        self.assertEqual(self.lane(), [other])

if __name__ == '__main__':
    unittest.main()
