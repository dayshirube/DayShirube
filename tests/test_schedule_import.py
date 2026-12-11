"""Tests for importing one-off events read from a calendar screenshot (tools/schedule_import.py, parts/34_events.py)."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import schedule_import as si
import tasks
import yaml

PROFILE = """# comment kept
work_hours: {start: "09:00", end: "18:00"}
every_weekday:
  - {time: "09:30-09:45", title: "Morning standup"}

schedule_exceptions:
  # one-off events
  - {date: 2026-12-14, time: "13:00-14:00", title: "Dentist"}

notify: {}
"""


class CheckTest(unittest.TestCase):
    def test_statuses(self):
        known = [{"date": "2026-12-14", "time": "13:00-14:00", "title": "Dentist"}]
        fixed = [{"time": "09:30-09:45", "title": "Morning standup"}]
        st = lambda ev: si.check_event(ev, known, fixed)["status"]
        self.assertEqual(st({"date": "2026-12-14", "time": "10:00-11:00", "title": "PROJ review"}), "add")
        self.assertEqual(st({"date": "2026-12-14", "time": "13:00-14:00", "title": "dentist "}), "known")
        self.assertEqual(st({"date": "2026-12-14", "time": "09:30-09:45", "title": "Standup"}), "fixed")
        self.assertEqual(st({"date": "12/14", "time": "10:00-11:00", "title": "x"}), "bad")
        self.assertEqual(st({"date": "2026-12-14", "time": "11:00-10:00", "title": "x"}), "bad")
        self.assertEqual(st({"date": "2026-12-14", "time": "10:00-11:00", "title": " "}), "bad")
        self.assertEqual(st("x"), "bad")

    def test_time_is_normalized(self):
        r = si.check_event({"date": "2026-12-14", "time": "10:00 〜 11:30", "title": "a"}, [], [])
        self.assertEqual(r["event"]["time"], "10:00-11:30")
        self.assertEqual(si.check_event({"date": "2026-12-14", "time": "00:00-24:00", "title": "Off"}, [], [])["status"], "add")


class InsertTest(unittest.TestCase):
    ev = {"date": "2026-12-15", "time": "10:00-11:00", "title": "田中さんと打ち合わせ", "project": "proj"}

    def test_appends_and_keeps_comments(self):
        out = si.insert(PROFILE, [self.ev])
        self.assertIn("# comment kept", out)
        self.assertIn("  # one-off events", out)
        data = yaml.safe_load(out)
        self.assertEqual(data["schedule_exceptions"][-1]["title"], "田中さんと打ち合わせ")
        self.assertEqual(data["schedule_exceptions"][-1]["source"], "screenshot")
        self.assertEqual(data["notify"], {})

    def test_empty_list_and_missing_key(self):
        data = yaml.safe_load(si.insert("a: 1\nschedule_exceptions: []\nb: 2\n", [self.ev]))
        self.assertEqual(len(data["schedule_exceptions"]), 1)
        self.assertEqual(data["b"], 2)
        data = yaml.safe_load(si.insert("a: 1\n", [self.ev]))
        self.assertEqual(data["schedule_exceptions"][0]["time"], "10:00-11:00")

    def test_overlaps_skip_meetings(self):
        blocks = [{"start": "09:00", "end": "10:30", "title": "🎯 PROJ-1"}, {"start": "10:30", "end": "11:00", "title": "🗓 Sync"},
                  {"start": "11:00", "end": "12:00", "title": "🎯 PROJ-2"}]
        self.assertEqual([b["title"] for b in si.overlaps(blocks, "10:00-11:00")], ["🎯 PROJ-1"])


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.data = Path(self.tmp.name)
        (self.data / "daily").mkdir()
        (self.data / "profile.yaml").write_text(PROFILE, encoding="utf-8")
        self.p = patch.object(tasks, "DATA", self.data)
        self.p.start()

    def tearDown(self):
        self.p.stop()
        self.tmp.cleanup()

    def test_dry_then_write(self):
        evs = [{"date": "2026-12-14", "time": "10:00-11:00", "title": "PROJ review"},
               {"date": "2026-12-14", "time": "10:00-11:00", "title": "PROJ review"},
               {"date": "2026-12-14", "time": "09:30-09:45", "title": "Morning standup"}]
        res = tasks.event_import(evs, dry=True)
        self.assertEqual([r["status"] for r in res["rows"]], ["add", "known", "fixed"])
        self.assertEqual((self.data / "profile.yaml").read_text(encoding="utf-8"), PROFILE)
        res = tasks.event_import(evs)
        self.assertEqual(res["added"], 1)
        again = tasks.event_import(evs[:1])
        self.assertEqual(again["rows"][0]["status"], "known")


if __name__ == "__main__":
    unittest.main()
