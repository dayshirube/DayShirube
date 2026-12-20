from contextlib import closing
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import ai_allowance_watch as watch
import notification_history as history


class AllowanceWatchTest(unittest.TestCase):
    def test_only_new_increases_notify_and_notification_survives_restart(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)

            def save(account, readings):
                history.record_allowance(folder, "codex", "Codex", account, readings)

            save("account1", {"5h": (1, 80), "week": (1, 42)})
            save("account1", {"5h": (2, 20)})
            save("account1", {"5h": (1, 99)})  # stale data
            self.assertEqual(history.status(folder)["unread"], 0)
            save("account1", {"5h": (3, 60), "week": (3, 83)})
            save("account1", {"5h": (3, 60), "week": (3, 83)})
            save("account2", {"5h": (4, 100), "week": (4, 100)})
            result = history.status(folder)
            self.assertEqual(result["unread"], 1)
            item, = result["items"]
            self.assertEqual((item["kind"], item["title"]), ("ai-allowance", "Codex"))
            self.assertEqual(history.status(folder, read_ids=[item["id"]])["unread"], 0)

    def test_log_keeps_changes_and_drops_old_rows(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            now = time.time()
            old = now - history.ALLOWANCE_SECONDS - 10
            for observed, remaining in ((old, 90), (now - 4, 37), (now - 3, 37), (now - 2, 100), (now - 2, 100)):
                history.record_allowance(folder, "claude", "Claude Code", "account", {"week": (observed, remaining)})
            with closing(sqlite3.connect(folder / "notifications.sqlite3")) as db:
                rows = db.execute("SELECT observed, remaining FROM ai_allowance_log ORDER BY observed").fetchall()
            self.assertEqual(rows, [(now - 4, 37), (now - 2, 100)])

    def test_claude_does_not_notify_on_a_clock_boundary_without_confirmation(self):
        before = {"unifiedWindows": {"five_hour": {
            "status": "rejected", "resetsAt": 1000, "at": "1970-01-01T00:10:00Z",
        }}}
        after = {"unifiedWindows": {"five_hour": {"utilization": 0.05, "resetsAt": 19000}}}
        profile = {"preferences": {watch.PREFERENCE: True}}
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            monitor = watch.Watch(folder, folder, lambda: profile, lambda: before, lambda **_: {})
            with (patch("claude_setup.find_bin", return_value="claude"),
                  patch.object(watch, "_run", return_value='{"loggedIn":true,"authMethod":"claude.ai","email":"user@example.com"}'),
                  patch.object(watch.time, "time", return_value=1010)):
                monitor.claude()
                self.assertEqual(history.status(folder)["unread"], 0)
                monitor.claude_refresh = lambda **_: after
                monitor.claude()
                self.assertEqual(history.status(folder)["unread"], 1)
                monitor.claude_refresh = lambda **_: self.fail("This reset is already confirmed")
                monitor.claude()
                self.assertEqual(history.status(folder)["unread"], 1)

    def test_missing_or_disabled_readings_do_not_look_like_recovery(self):
        self.assertEqual(watch.codex_readings({"rateLimits": {"primary": {"usedPercent": None}}}, 1), {})
        data = {"status": "SUCCESS", "command": {"name": "usage", "data": {"groups": [
            {"buckets": [{"id": "gemini-weekly", "remaining_fraction": 0.3},
                         {"id": "disabled", "remaining_fraction": 1, "disabled": True}]}]}}}
        self.assertEqual(watch.antigravity_readings(data, 1), {"gemini-weekly:fraction": (1, 0.3)})
        self.assertEqual(watch.cloud_readings({"included_microusd": 100, "included_remaining_microusd": 50}, 1),
                         {"included_microusd": (1, 100)})


if __name__ == "__main__":
    unittest.main()
