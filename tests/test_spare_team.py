"""Exercise team transitions with isolated storage and no provider network."""
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import spare_queue as sq


class TeamTest(unittest.TestCase):
    def test_incomplete_short_window(self):
        week = dict(usedPercent=26, windowDurationMins=10080, resetsAt=10000)
        for reset in [None, 0, "invalid"]:
            short = dict(usedPercent=99, windowDurationMins=300, resetsAt=reset)
            self.assertIsNone(sq.codex_quota(dict(rateLimits=dict(primary=short, secondary=week)), 9000))
            self.assertIsNone(sq.claude_quota(dict(billing="subscription", unifiedWindows=dict(
                seven_day=dict(utilization=.26, resetsAt=10000), five_hour=dict(utilization=.99, resetsAt=reset))), 9000))


    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        folder = Path(tmp.name).resolve()
        self.available = {"claude", "codex"}
        self.calls = []
        self.q = sq.Spare(folder, binaries=lambda a: a, folders=lambda: [str(folder)],
            quotas=lambda a: {"left": .65, "short": .1, "reset": time.time() + (300 if a == "claude" else 900)}
                if a in self.available else None, chats_running=lambda: False)
        self.q.last_chat = 0
        self.q._execute = self.execute
        self.ident = self.q.add("TEST-1 Read docs", folder=str(folder), agent="team")

    def execute(self, item, agent, folder):
        self.calls.append((agent, item["message"]))
        return ("first" + "a"*6000 + "outside") if agent == "claude" else "verified"

    def step(self):
        self.assertEqual(self.q.tick(), self.ident)
        end = time.time() + 5
        while self.q.running() and time.time() < end:
            time.sleep(.01)
        self.assertFalse(self.q.running())

    def test_next_scheduled_block_precedes_later_due_date(self):
        import datetime as dt
        from unittest.mock import patch
        import tasks
        day = dt.date.today() + dt.timedelta(days=1)
        projects = [{"tasks":[{"id":"DEMO-1","due":day+dt.timedelta(days=3)}]}]
        with patch.object(tasks, "load_projects", return_value=projects), patch.object(tasks, "_daily_blocks",
                side_effect=lambda d: [{"start":"09:00","task":"DEMO-1"}] if d == day else []):
            self.assertEqual(tasks._spare_deadlines()["DEMO-1"], day.isoformat()+"T09:00")

    def test_deadline_history_and_usage(self):
        self.q.deadlines = lambda: {"TEST-2":"2026-12-21", "TEST-1":"2026-12-23"}
        other = self.q.add("TEST-2 Review", folder=self.q.folders()[0], agent="claude")
        self.q.pause(True)
        self.q.tick()
        self.q.tick()
        self.assertEqual(len(self.q.status()["activity"]), 1)
        self.q.pause(False)
        self.ident = other
        self.step()
        stats = self.q.status()
        self.assertIn("deadline", [r["event"] for r in stats["activity"]])
        self.assertIsNone(stats["runs"][0]["tokens"])
        self.assertEqual(sq.usage_tokens(dict(type="turn.completed",
            usage=dict(input_tokens=30, cached_input_tokens=15, output_tokens=2))), 32)

    def test_review_waits_then_counts_once(self):
        self.step()
        self.assertFalse(self.q.results())
        self.available.remove("codex")
        self.assertIsNone(self.q.tick())
        self.assertEqual(self.q.status()["items"][0]["agent"], "codex")
        self.available.add("codex")
        self.step()
        self.assertEqual([x[0] for x in self.calls], ["claude","codex"])
        self.assertIn("first", self.calls[1][1])
        self.assertNotIn("outside", self.calls[1][1])
        self.assertEqual(len(self.q._all("SELECT * FROM starts")), 2)
        row, = self.q.results()
        self.assertTrue(row["result"].startswith("verified"))
        self.assertIn("outside", row["result"])
        self.assertEqual(self.q.status()["outcomes"][0]["pending"], 1)
        self.assertEqual(self.q.status()["week"], dict(done=1, pending=1, used=0))
        self.q.decide(self.ident, "used")
        self.assertEqual(self.q.status()["breakdown"], [
            dict(kind="files", route="team", used=1, skipped=0, pending=0)])
        self.assertEqual(self.q.status()["outcomes"], [dict(route="team", done=1, used=1, skipped=0, pending=0)])
        self.assertEqual(self.q.status()["recent"], [{"task":"TEST-1"}])

    def test_failed_review_retains_draft(self):
        self.step()
        def fail(*args):
            raise RuntimeError("offline")
        self.q._execute = fail
        self.step()
        self.assertEqual(self.q.status()["items"][0]["state"], "failed")
        self.q.retry(self.ident)
        self.assertIsNone(self.q.tick())
        self.q.keep_draft(self.ident)
        row, = self.q.results()
        self.assertEqual(row["ran_by"], "claude")
        self.assertTrue(row["result"].startswith("first"))

    def test_removed_folder_and_web(self):
        with self.assertRaises(ValueError):
            self.q.add("Read", agent="team", kind="web")
        with self.assertRaises(ValueError):
            self.q.keep_draft(self.ident)
        self.q.folders = lambda: []
        self.assertIsNone(self.q.tick())

    def test_codex_first_and_pause_before_review(self):
        self.available.remove("claude")
        self.step()
        self.assertEqual(self.q.status()["items"][0]["agent"], "claude")
        self.available.add("claude")
        self.q.pause(True)
        self.assertIsNone(self.q.tick())
        self.q.pause(False)
        self.step()
        self.assertEqual([a for a, _ in self.calls], ["codex", "claude"])
        self.q.decide(self.ident, "skipped")
        self.assertEqual(self.q.status()["outcomes"][0]["skipped"], 1)

    def test_fixed_order_and_evaluation(self):
        self.q.remove(self.ident)
        self.ident = self.q.add("レビュー", agent="team-codex", folder=self.q.folders()[0])
        self.available.remove("codex")
        self.assertIsNone(self.q.tick())
        self.available.add("codex")
        self.step()
        self.step()
        self.assertEqual([a for a,_ in self.calls], ["codex", "claude"])
        with self.assertRaises(ValueError):
            self.q.decide(self.ident, "used", "invalid")
        for invalid in [True, -1441, 1.5, "5"]:
            with self.assertRaises(ValueError):
                self.q.decide(self.ident, "used", "good", invalid)
        self.q.decide(self.ident, "used", "good", -5)
        self.assertEqual(self.q.status()["performance"][0]["minutes"], -5)
        self.q.decide(self.ident, "used", "good", 20)
        self.assertEqual(self.q.status()["performance"][0]["minutes"], 20)
        row, = self.q.status()["performance"]
        self.assertEqual((row["job"], row["route"], row["used"], row["good"]), ("review","team",1,1))
        with self.assertRaises(ValueError):
            self.q.add("read", agent="team-claude", kind="web")

    def test_expired_cache_and_twenty_percent(self):
        now = time.time()
        q = sq.codex_quota({"rateLimits":{"primary":{"usedPercent":80,"windowDurationMins":10080,
                                                        "resetsAt":now+10}}}, now)
        self.assertEqual(sq.blocked(q, now), "")
        self.assertEqual(sq.blocked(q, now+10), "unknown")
        c = sq.claude_quota({"billing":"subscription","unifiedWindows":{
            "seven_day":{"utilization":.80,"resetsAt":now+10}}}, now)
        self.assertEqual(sq.blocked(c, now), "")
        self.assertEqual(sq.blocked({**c,"left":.1999},now), "low")

    def test_reset_formats(self):
        import ai_allowance_watch as watch
        for stamp in (1800000000, "1800000000", 1800000000000, "2027-01-15T08:00:00Z"):
            self.assertEqual(watch.reset_seconds(stamp), 1800000000)
        self.assertEqual(watch.reset_seconds(None), 0)
