import datetime as dt
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import launcher_actions as la
import routines
import tasks


class Actions(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.gen = self.root / ".bridge"
        self.data = self.root / "data"
        self.enabled = {"pc", "board", "bookkeeping"}
        self.now = dt.datetime(2026, 12, 25, 17, 1)

    def call(self, cmd, **kw):
        return la.execute(self.data, self.gen, dict(action="action_"+cmd, **kw), lambda: [], self.enabled, self.now)

    def test_revision_and_pack(self):
        row = self.call("save", name="test", operation="receipt", source="not saved")["actions"][0]
        self.assertNotIn("not saved", (self.data / "launcher-actions.yaml").read_text())
        self.assertRaises(ValueError, self.call, "begin", id=row["id"], revision=0)
        self.enabled.remove("bookkeeping")
        self.assertRaises(ValueError, self.call, "begin", id=row["id"], revision=1)
        self.assertRaises(ValueError, self.call, "save", name="bad", operation="shell")
        self.assertEqual(len(self.call("list")["actions"]), 1)

    def test_follow(self):
        item = self.call("save", name="test", operation="receipt", follow="meeting")["actions"][0]
        rid = self.call("begin", id=item["id"], revision=1)["id"]
        self.assertRaises(ValueError, self.call, "follow", id=rid)
        for state in ("draft", "sent", "review"):
            self.call("event", id=rid, state=state, session="demo")
        self.assertEqual(self.call("follow", id=rid)["operation"], "meeting")
        self.enabled.remove("board")
        self.assertRaises(ValueError, self.call, "follow", id=rid)

    def test_events(self):
        key = self.call("begin", id="meeting")["id"]
        for state in ("draft", "sent", "review", "closed"):
            self.call("event", id=key, state=state)
        self.assertRaises(ValueError, self.call, "event", id=key, state="sent")
        self.now += dt.timedelta(days=31)
        self.assertEqual(self.call("list")["runs"], [])

    def test_report_range(self):
        report = la._report([dict(name="Demo", tasks=[dict(title="Test", log=[
            dict(date="2026-12-18", note="outside"), dict(date="2026-12-19", note="included"),
            dict(date="2026-12-25", note="today"), dict(date="2026-12-26", note="future")])])], self.now.date())
        self.assertIn("included", report)
        self.assertIn("today", report)
        self.assertNotIn("outside", report)
        self.assertNotIn("future", report)

    def test_schedule(self):
        items = lambda: [la.routine()]
        rt = routines.Routines(self.root, items, lambda _: True, tasks._routine_launch, tasks._routine_watch)
        with patch.object(tasks, "_routine_items", items), patch.object(tasks, "DATA", self.data), patch.object(tasks, "GEN", self.gen), patch.object(tasks, "load_projects", return_value=[]), patch.object(tasks, "_routine_agent", side_effect=AssertionError()):
            self.assertIsNone(rt.tick(self.now))
            rt.save(la.WEEKLY, {"on": True}, self.now-dt.timedelta(hours=1))
            rt.tick(self.now)
            rt.tick(self.now)
            self.assertEqual(rt.status(self.now)[0]["last"]["state"], "done")
            self.assertEqual(len(self.call("list")["runs"]), 1)
