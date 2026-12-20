import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import allowance_overview
import notification_history


class OverviewTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.now = time.time()

    def add(self, provider, bucket, value, age=0, account="first"):
        notification_history.record_allowance(self.folder, provider, provider, account,
                                               {bucket: (self.now - age, value)})

    def test_close_sample_is_scoped_to_current_account(self):
        for age, left, reset in [(600, .33, -300), (60, 1, 6000)]:
            notification_history.record_allowance(self.folder, "claude", "Claude", "first",
                {"five_hour": (self.now-age, left)}, resets={"five_hour": self.now+reset})
        self.assertEqual(allowance_overview.snapshot(self.folder)[0]["resets"][0][2], 33)
        self.add("claude", "five_hour", .5, account="second")
        self.assertNotIn("resets", allowance_overview.snapshot(self.folder)[0])

    def test_only_current_percentage_windows(self):
        self.assertEqual(allowance_overview.snapshot(self.folder), [])
        self.assertFalse(list(self.folder.iterdir()))
        self.add("claude", "five_hour", .25)
        self.add("claude", "seven_day", .31, 90000)
        self.add("codex", "codex:secondary:10080", 91)
        self.add("codex", "codex:credits", 55)
        self.add("bridge-ai", "included_microusd", 5000000)
        self.add("antigravity", "gemini-weekly:fraction", .6)
        self.assertEqual([(r["period"], r["left"]) for r in allowance_overview.snapshot(self.folder)],
                         [("gemini-weekly", 60), ("5h", 25), ("7d", 91)])

    def test_active_account_and_limited_history(self):
        self.add("claude", "five_hour", .9, 80)
        for i in range(30):
            self.add("claude", "five_hour", i / 100, 50-i, "second")
        rows = allowance_overview.snapshot(self.folder)
        self.assertEqual([p[1] for p in rows[0]["points"]], list(range(6, 30)))
        self.add("claude", "five_hour", 0, 2, "third")
        self.add("claude", "five_hour", 1, 1, "third")
        row, = allowance_overview.snapshot(self.folder)
        self.assertEqual([p[1] for p in row["points"]], [0, 100])
        self.assertNotIn("third", str(row))

    def test_forecast_filters_and_clamps(self):
        f = allowance_overview.forecast
        points = [(0, 100), (900, 95), (1800, 90)]
        self.assertEqual(f(points, 1800, 90, 3600, 0, 1800)["left"], 80)
        self.assertEqual(f(points, 1800, 90, 30000, 0, 1800)["left"], 0)
        for reset, since, now in [(1800, 0, 1800), (3600, 1, 1800), (90000, 0, 1800), (9000, 0, 5401)]:
            self.assertIsNone(f(points, 1800, 90, reset, since, now))
        for values in [points[1:], [(0, 80), *points[1:]], [(1, 100), *points[1:]]]:
            self.assertIsNone(f(values, 1800, 90, 3600, 0, 1800))

    def test_new_window_cannot_borrow_old_history(self):
        key = "five_hour"
        for i, v in enumerate([1, .95, .9, .85]):
            reset = self.now + (3600 if i < 3 else 15000)
            notification_history.record_allowance(self.folder, "claude", "Claude", "first",
                {key: (self.now - 2700 + 900*i, v)}, resets={key: reset})
            row, = allowance_overview.snapshot(self.folder)
            self.assertEqual(row["reset"], reset)
            self.assertEqual(bool(row["forecast"]), i == 2)

    def test_provider_timestamps(self):
        import ai_allowance_watch as watch
        resets = {}
        watch.codex_readings({"rateLimits": {"secondary": {"windowDurationMins": 300,
            "usedPercent": 5, "resetsAt": 700}}}, 1, resets)
        watch.claude_readings({"unifiedWindows": {"seven_day": {"utilization": .5, "resetsAt": 900}}}, 1, resets)
        watch.antigravity_readings({"status": "SUCCESS", "command": {"name": "usage", "data": {"groups": [
            {"buckets": [{"id": "weekly", "remaining_fraction": .6, "reset_time": "1970-01-01T00:10:00Z"}]}]}}}, 1, resets)
        self.assertEqual(resets, {"codex:secondary:300": 700, "seven_day": 900, "weekly:fraction": 600})

    def test_included_balance_settlement_does_not_notify(self):
        for age, v in [(60, .7), (0, .8)]:
            self.add("bridge-ai", "included_fraction", v, age)
        row, = allowance_overview.snapshot(self.folder)
        self.assertEqual(row["left"], 80)
        self.assertEqual(notification_history.status(self.folder)["unread"], 0)

    def test_cached_reading_backfills_reset_without_notification(self):
        self.add("claude", "five_hour", .5)
        notification_history.record_allowance(self.folder, "claude", "Claude", "first",
            {"five_hour": (self.now, .5)}, resets={"five_hour": self.now + 800})
        self.assertEqual(allowance_overview.snapshot(self.folder)[0]["reset"], self.now + 800)
        self.assertEqual(notification_history.status(self.folder)["unread"], 0)

    def test_old_reset_is_display_only(self):
        def put(account, at, resets=None):
            notification_history.record_allowance(self.folder, "claude", "Claude", account,
                {"five_hour": (at, .5)}, resets=resets)
        put("first", self.now-120, {"five_hour": self.now+800})
        put("first", self.now-60)
        row, = allowance_overview.snapshot(self.folder)
        self.assertNotIn("reset", row)
        self.assertEqual(row["previousReset"], self.now+800)
        put("other", self.now)
        self.assertNotIn("previousReset", allowance_overview.snapshot(self.folder)[0])
