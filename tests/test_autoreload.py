"""serve の更新待ち、手動切り替え、読み込み失敗からの復旧を確認する。"""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import autoreload


class Restarted(BaseException):   # like a real exec, nothing in the loop can catch it
    pass


class AutoReload(unittest.TestCase):
    def setUp(self):
        autoreload.STATE.update(pending=False, since=None, waiting=False, error=False)
        autoreload.FORCE.clear()
        self.addCleanup(autoreload.FORCE.clear)
        self.files = {"a.py": 1}
        self.preflight = Mock(return_value=None)
        self.log = Mock()
        self.busy = Mock(return_value=True)
        self.stop_busy = Mock(side_effect=lambda: setattr(self.busy, "return_value", False))

    def run_loop(self, *steps):
        # 監視をテストのスレッドで1回ずつ進め、別のテストに処理を残さない。
        actions = iter(steps)
        with (
            patch.object(autoreload.time, "sleep", side_effect=lambda _: next(actions)()),
            patch.object(autoreload, "SETTLE", 0),
            patch.object(autoreload, "RETRY", 0),
            patch.object(autoreload, "_log", self.log),
            patch.object(autoreload, "snapshot", side_effect=lambda _: self.files.copy()),
            patch.object(autoreload, "preflight", self.preflight),
            patch.object(autoreload.os, "execv", side_effect=Restarted),
        ):
            with self.assertRaises(Restarted):
                autoreload.loop(Path("."), self.busy, self.stop_busy)

    def change(self, stamp):
        self.files["a.py"] = stamp

    def assert_waiting(self):
        self.assertTrue(autoreload.state()["pending"])
        self.assertTrue(autoreload.state()["waiting"])
        self.preflight.assert_not_called()
        self.stop_busy.assert_not_called()

    def test_waits_until_chat_finishes(self):
        def finish_chat():
            self.assert_waiting()
            self.busy.return_value = False

        self.run_loop(lambda: self.change(2), lambda: None, finish_chat)
        self.preflight.assert_called_once()
        self.stop_busy.assert_not_called()

    def test_force_validates_then_stops_chat(self):
        def request_force():
            self.assert_waiting()
            autoreload.force()

        self.run_loop(lambda: self.change(2), lambda: None, request_force)
        self.preflight.assert_called_once()
        self.stop_busy.assert_called_once()

    def test_failed_preflight_keeps_chat_and_retries_after_edit(self):
        def request_force():
            self.assert_waiting()
            self.preflight.return_value = "SyntaxError"
            autoreload.force()

        def fix():
            self.assertTrue(autoreload.state()["error"])
            self.assertFalse(autoreload.state()["waiting"])
            self.assertFalse(autoreload.FORCE.is_set())
            self.stop_busy.assert_not_called()
            self.change(3)
            self.preflight.return_value = None
            self.busy.return_value = False

        self.run_loop(lambda: self.change(2), lambda: None, request_force, fix, lambda: None)
        self.assertEqual(self.preflight.call_count, 2)
        self.stop_busy.assert_not_called()

    def test_error_while_checking_running_work_does_not_end_the_watcher(self):
        self.busy.side_effect = OSError("database is locked")

        def unlock():
            self.assert_waiting()   # shown on the screen, and queued requests are not held
            self.assertFalse(autoreload.holding())
            self.busy.side_effect = None
            self.busy.return_value = False

        self.run_loop(lambda: self.change(2), lambda: None, lambda: None, unlock)
        self.log.assert_any_call("進行中の処理を確かめられません（あとでもう一度確かめます）: OSError('database is locked')")
        self.assertEqual(self.log.call_count, 2)   # the repeated error is logged once, then the restart

    def test_force_restarts_even_when_running_work_cannot_be_checked(self):
        self.busy.side_effect = OSError("database is locked")
        self.stop_busy.side_effect = None
        self.run_loop(lambda: self.change(2), lambda: None, autoreload.force)
        self.stop_busy.assert_called_once()

    def test_unexpected_error_does_not_end_the_watcher(self):
        self.busy.return_value = False
        self.preflight.side_effect = [RuntimeError("boom"), None]
        self.run_loop(lambda: self.change(2), lambda: None, lambda: None)
        self.assertEqual(self.preflight.call_count, 2)

    def test_failed_preflight_is_tried_again_without_an_edit(self):
        self.busy.return_value = False
        self.preflight.side_effect = ["timed out", None]

        def failed():
            self.assertTrue(autoreload.state()["error"])

        self.run_loop(lambda: self.change(2), lambda: None, failed)
        self.assertEqual(self.preflight.call_count, 2)

    def test_retries_of_the_same_code_are_spaced_out(self):
        self.busy.return_value = False
        self.preflight.side_effect = lambda _: "SyntaxError"
        now, calls = [0.0], []

        def tick(at):
            def go():
                calls.append(self.preflight.call_count)
                now[0] = at
            return go

        def stop():
            calls.append(self.preflight.call_count)
            raise Restarted

        steps = iter([lambda: self.change(2), tick(1), tick(10), tick(32), tick(60), tick(95), stop])
        with patch.object(autoreload.time, "sleep", side_effect=lambda _: next(steps)()), \
             patch.object(autoreload.time, "monotonic", side_effect=lambda: now[0]), \
             patch.object(autoreload, "SETTLE", 0), patch.object(autoreload, "_log", self.log), \
             patch.object(autoreload, "snapshot", side_effect=lambda _: self.files.copy()), \
             patch.object(autoreload, "preflight", self.preflight), self.assertRaises(Restarted):
            autoreload.loop(Path("."), self.busy, self.stop_busy)
        self.assertEqual(calls, [0, 1, 1, 2, 2, 3])   # at 1, 32 (30 later) and 95 (60 later)
        self.log.assert_called_once()

    def test_change_during_startup_is_noticed(self):
        self.busy.return_value = False
        with patch.object(autoreload, "_LOADED", {"a.py": 0}):   # a.py was replaced before the watcher started
            self.run_loop(lambda: None, lambda: None)
        self.preflight.assert_called_once()

    def test_windows_arguments_with_spaces_are_quoted(self):
        with patch.object(autoreload.sys, "platform", "win32"), \
             patch.object(autoreload.sys, "executable", r"C:\My Apps\python.exe"), \
             patch.object(autoreload.sys, "argv", [r"C:\My Apps\tasks.py", "serve", "8765"]), \
             patch.object(autoreload.os, "execv") as execv:
            autoreload._exec()
        execv.assert_called_once_with(r"C:\My Apps\python.exe",
                                      [r'"C:\My Apps\python.exe"', r'"C:\My Apps\tasks.py"', "serve", "8765"])

    def test_windows_app_starts_the_server_again_only_when_asked(self):
        import first_run
        again = Mock(wait=Mock(return_value=3))
        launch = Mock(return_value=again)
        self.assertEqual(first_run.serve_managed(Mock(wait=Mock(return_value=75)), launch), 3)
        launch.assert_called_once_with()

    def test_holds_new_requests_only_while_a_restart_is_imminent(self):
        held = []

        def record(busy=None):
            held.append(autoreload.holding())
            if busy is not None:
                self.busy.return_value = busy

        def preflight(_):
            record()   # nothing is running any more: keep requests queued for the new process
            return None

        self.preflight.side_effect = preflight
        self.run_loop(lambda: self.change(2), record, lambda: record(busy=False))
        self.assertEqual(held, [True, False, True])

    def test_failed_preflight_and_force_decide_whether_requests_are_held(self):
        autoreload.STATE.update(pending=True, waiting=False, error=True)
        self.assertFalse(autoreload.holding())
        autoreload.STATE.update(waiting=True, error=False)
        self.assertFalse(autoreload.holding())
        autoreload.force()
        self.assertTrue(autoreload.holding())

    def test_mac_restart_exits_for_launchd(self):
        self.addCleanup(autoreload.RESTARTING.clear)
        with patch.object(autoreload.threading, "Thread", side_effect=lambda target, **kw: Mock(start=target)), \
             patch.object(autoreload.time, "sleep"), \
             patch.object(autoreload.os, "_exit", side_effect=Restarted) as exit_process, \
             patch.object(autoreload.os, "execv") as execv:
            with self.assertRaises(Restarted):
                autoreload.restart(fresh_process=True)
        self.assertTrue(autoreload.RESTARTING.is_set())
        exit_process.assert_called_once_with(75)
        execv.assert_not_called()

if __name__ == "__main__":
    unittest.main()
