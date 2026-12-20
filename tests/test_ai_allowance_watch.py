from contextlib import closing
from pathlib import Path
import json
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
    def test_warning_before_depletion_once_per_confirmed_window(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            now = time.time()
            def save(t, left, reset, account="a"):
                history.record_allowance(folder, "claude", "Claude Code", account,
                    {"five_hour": (now+t, left/100)}, resets={"five_hour": now+reset})

            save(-1860, 35, 7200)
            save(-900, 25, 7200)
            self.assertEqual(history.status(folder)["unread"], 0)
            save(-60, 15, 7200)
            save(0, 12, 7210)
            item, = history.status(folder)["items"]
            self.assertEqual(item["kind"], "ai-depletion")
            period, left, empty, reset = json.loads(item["link"])
            self.assertEqual((period, left, reset), ("5h", 15, now+7200))
            self.assertAlmostEqual(empty, now+1290)

    def test_no_warning_when_reset_comes_first_or_forecast_is_distant(self):
        for reset in (900, 7200):
            with self.subTest(reset=reset), tempfile.TemporaryDirectory() as path:
                folder = Path(path)
                now = time.time()
                for offset,left in [(-1800, 12), (-900, 11), (0, 10)]:
                    history.record_allowance(folder, "claude", "Claude Code", "a",
                        {"five_hour": (now+offset,left/100)}, resets={"five_hour": now+reset})
                self.assertEqual(history.status(folder)["unread"], 0)

    def test_low_balance_without_forecast_and_stale_or_changed_account(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            now = time.time()
            key = "codex:primary:300"
            for offset,left,account in [(-1000,20,"a"),(-950,9,"a"),(-90,8,"b")]:
                history.record_allowance(folder,"codex","Codex",account,
                    {key:(now+offset,left)},resets={key:now+5000})
            self.assertEqual(history.status(folder)["unread"], 0)
            history.record_allowance(folder,"codex","Codex","b",{key:(now,7)},resets={key:now+5000})
            item, = history.status(folder)["items"]
            self.assertEqual(json.loads(item["link"]), ["5h",7,None,now+5000])

    def test_mixed_writers_recover_only_changed_provider(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            profile = {"preferences": {watch.PREFERENCE: True}}
            monitor = watch.Watch(folder, folder, lambda: profile, None, None)
            calls = []
            now = time.time()
            def codex():
                calls.append("codex")
                monitor._save("codex", "Codex", "one", {"weekly": (now+len(calls), 80)}, {"weekly": now+900})
            monitor.codex = codex
            monitor.claude = monitor.cloud = monitor.antigravity = lambda: None
            monitor.tick()
            monitor.reconcile(100)
            self.assertEqual(len(calls), 1)
            # A still-running older server saves just the newer percentage.
            history.record_allowance(folder, "codex", "Codex", watch.hashlib.sha256(b"one").hexdigest(),
                                     {"weekly": (now+1.5, 80)})
            profile["preferences"][watch.PREFERENCE] = False
            monitor.reconcile(110)
            self.assertEqual(len(calls), 1)
            profile["preferences"][watch.PREFERENCE] = True
            monitor.reconcile(120)
            monitor.reconcile(140)
            self.assertEqual(len(calls), 2)
            with closing(history._connect(folder)) as db:
                self.assertEqual(db.execute("SELECT a.observed=w.observed FROM ai_allowance a "
                    "JOIN ai_allowance_window w USING(provider,bucket,account)").fetchone()[0], 1)
            self.assertEqual(history.status(folder)["unread"], 0)

    def test_recovery_is_bounded_and_never_probes_claude(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            profile = {"preferences": {watch.PREFERENCE: True}}
            monitor = watch.Watch(folder, folder, lambda: profile, None, None)
            calls = []
            monitor.cloud = lambda: calls.append("cloud")
            monitor.claude = lambda *, allow_probe: calls.append(allow_probe)
            now = time.time()
            for provider, bucket, latest in [("bridge-ai", "included_fraction", "period_end"),
                                              ("claude", "five_hour", "five_hour")]:
                history.record_allowance(folder, provider, provider, "a", {bucket:(now-20, .5)},
                                         resets={bucket:now+600})
                history.record_allowance(folder, provider, provider, "a", {latest:(now-10, .5)})
            monitor.reconcile(1)
            monitor.reconcile(16)
            self.assertEqual(calls, ["cloud", False])
            monitor.reconcile(1+watch.POLL_SECONDS)
            self.assertEqual(calls, ["cloud", False]*2)

    def test_missing_window_retries_after_timeout(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            monitor = watch.Watch(folder, folder, lambda: {"preferences": {watch.PREFERENCE: True}}, None, None)
            now = time.time()
            key = "codex:primary:10080"
            monitor._save("codex", "Codex", "one", {key:(now-700, 70)}, {})
            def fail():
                raise TimeoutError("secret")
            monitor.codex = fail
            with patch.object(watch, "_active", monitor):
                monitor.beat = time.monotonic()
                monitor.reconcile(1)
                status = watch.health(folder)
                self.assertEqual(status["providers"]["codex"]["result"], "timeout")
                self.assertNotIn("secret", str(status))
                monitor.codex = lambda: monitor._save("codex", "Codex", "one", {key:(now, 70)}, {key:now+600})
                monitor.reconcile(95)
                self.assertEqual(watch.health(folder)["providers"]["codex"]["result"], "received")
                with closing(history._connect(folder)) as db:
                    self.assertEqual(db.execute("SELECT observed FROM ai_allowance_window").fetchone()[0], now)

    def test_failure_does_not_skip_other_providers(self):
        with tempfile.TemporaryDirectory() as path:
            profile = {"preferences": {watch.PREFERENCE: True}}
            monitor = watch.Watch(Path(path), Path(path), lambda: profile, None, None)
            calls = []
            def fail():
                raise sqlite3.OperationalError("database busy")
            monitor.codex = fail
            monitor.antigravity = monitor.cloud = monitor.claude = lambda: calls.append(True)
            with patch.object(sys, "stderr"):
                monitor.tick()
            self.assertEqual(len(calls), 3)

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



class WindowContinuityTest(unittest.TestCase):
    def test_balance_only_writer_does_not_reset_forecast(self):
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            now = time.time()
            def save(at, left, account="a", reset=None):
                history.record_allowance(folder, "claude", "Claude", account,
                    {"seven_day": (at, left)}, resets={"seven_day": reset})
            start = now - 2105
            for i in range(8):
                at = start + i*300
                save(at-1, .9-i*.01)
                save(at, .9-i*.01, reset=now+3600)
            def since():
                with closing(history._connect(folder)) as db:
                    return db.execute("SELECT since FROM ai_allowance_window").fetchone()[0]
            self.assertEqual(since(), start)
            with closing(history._connect(folder)) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM ai_allowance_log WHERE observed>=?",
                                            (start,)).fetchone()[0], 8)
            save(now-4, .7, "b")
            save(now-3, .6)
            save(now-2, .6, reset=now+3600)
            self.assertEqual(since(), now-2)
            save(now-1, .6, reset=now+7200)
            self.assertEqual(since(), now-1)


if __name__ == "__main__":
    unittest.main()
