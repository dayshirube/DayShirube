"""serve の更新待ち、手動切り替え、読み込み失敗からの復旧を確認する。"""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import autoreload


class Restarted(Exception):
    pass


class AutoReload(unittest.TestCase):
    def setUp(self):
        autoreload.STATE.update(pending=False, since=None, waiting=False, error=False)
        autoreload.FORCE.clear()
        self.addCleanup(autoreload.FORCE.clear)
        self.files = {"a.py": 1}
        self.preflight = Mock(return_value=None)
        self.busy = Mock(return_value=True)
        self.stop_busy = Mock(side_effect=lambda: setattr(self.busy, "return_value", False))

    def run_loop(self, *steps):
        # 監視をテストのスレッドで1回ずつ進め、別のテストに処理を残さない。
        actions = iter(steps)
        with (
            patch.object(autoreload.time, "sleep", side_effect=lambda _: next(actions)()),
            patch.object(autoreload, "SETTLE", 0),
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
