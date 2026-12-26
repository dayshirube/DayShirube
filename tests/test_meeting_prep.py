"""Local draft lifecycle, scope and weekly rehearsal."""
import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from test_plan_draft import projects, task, tasks
import meeting_prep as prep


class MeetingPrep(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.store = self.root / "meeting-prep.json"
        self.jobs = projects() + projects(pid="other")
        self.now = dt.datetime(2026, 11, 5, 10)
        self.event = dict(title="Review", time="15:00-15:10")
        self.profile = {"weekly_meetings": {"thu": [self.event]}}
        self.add()

    def add(self):
        self.ids = [f"QA-{self.now.day*10+i}" for i in (1, 2)]
        for key in self.ids:
            self.jobs[0]["tasks"].append(task(key, status="done", last_touched=self.now.date(), assignee="A"))

    def week(self):
        self.now += dt.timedelta(weeks=1)
        self.add()

    def call(self, action="read", **kwargs):
        return prep.handle(self.root, dict(action=action, **kwargs), self.jobs, self.profile, tasks.meetings_for, self.now)

    def args(self, **kwargs):
        r = self.call()
        e = r["events"][0]
        data = dict(key=e["key"], version=e["version"], revision=r["revision"], base=6, extra=3,
                    minimum=1, refs=[x for x in r["rows"] if x["id"] in self.ids])
        return {**data, **kwargs}

    def change(self, action, item=-1, **kwargs):
        r = self.call()
        return self.call(action, key=r["entries"][item]["event"]["key"], revision=r["revision"], **kwargs)

    def adopt(self, **kwargs):
        self.call("prepare", **self.args(**kwargs))
        return self.change("adopt", pick=0)["entries"][-1]

    def test_drafts_and_undo(self):
        start = repr(self.jobs)
        self.assertFalse(self.store.exists())
        args = self.args()
        self.assertFalse(self.store.exists())
        e = self.call("prepare", **args)["entries"][0]
        a, b = e["variants"]
        self.assertEqual((a["questions"], b["questions"]), (4, 1))
        self.assertEqual(a["reserve"], self.ids[1:])
        self.assertEqual(a["report"], b["report"])
        self.assertEqual(b["demo"], self.ids)
        self.assertEqual(self.change("hold")["entries"][0]["status"], "held")
        self.change("adopt", pick=1)
        self.assertEqual(self.call()["entries"][0]["pick"], 1)
        with self.assertRaises(ValueError):
            self.change("adopt", pick=1)
        self.assertNotIn("pick", self.change("undo")["entries"][0])
        self.assertFalse(self.change("remove")["entries"])
        self.assertEqual(repr(self.jobs), start)

    def test_shorter_meeting(self):
        args = self.args()
        self.call("prepare", **args)
        self.event["time"] = "15:00-15:07"
        with self.assertRaises(ValueError):
            self.change("adopt", pick=0)
        self.assertFalse(self.call()["entries"][0]["valid"])
        self.assertEqual(len(self.call("prepare", **self.args())["entries"][0]["variants"]), 1)
        with self.assertRaises(ValueError):
            self.call("prepare", **self.args(fixed=True))
        self.event["time"] = "15:00-15:06"
        with self.assertRaises(ValueError):
            self.call("prepare", **self.args())

    def test_stale_and_partial_write(self):
        args = self.args()
        self.call("prepare", **args)
        before = self.store.read_bytes()
        with self.assertRaises(ValueError):
            self.call("prepare", **args)
        with patch.object(prep.os, "replace", side_effect=OSError), self.assertRaises(OSError):
            self.change("adopt", pick=0)
        self.jobs[0]["tasks"][0]["title"] = "Changed"
        with self.assertRaises(ValueError):
            self.change("adopt", pick=1)
        self.assertEqual(before, self.store.read_bytes())
        self.assertEqual(len(list(self.root.iterdir())), 1)

    def test_scope_and_missing_input(self):
        self.jobs[1]["tasks"].append(task("T-1", status="done", last_touched=self.now.date()))
        for extra in ({"base": None}, {"minimum": 0}, {"base": True}, {"refs": self.call()["rows"][1:]}):
            with self.assertRaises(ValueError):
                self.call("prepare", **self.args(**extra))
        self.event["report_projects"] = ["other"]
        with self.assertRaises(ValueError):
            self.call("prepare", **self.args())
        self.profile["weekly_meetings"]["thu"].append(self.event.copy())
        self.assertEqual(self.call()["events"], [])

    def test_expired_and_snapshot(self):
        self.adopt(fixed=True)
        self.now = self.now.replace(hour=15)
        x = self.call()["entries"][0]
        self.assertFalse(x["valid"])
        self.assertEqual(x["variants"][0]["demo"], self.ids)
        self.change("undo")
        with self.assertRaises(ValueError):
            self.change("adopt", pick=0)

    def enable(self):
        for week in range(3):
            if week:
                self.week()
            self.assertEqual(self.adopt()["offer"], week == 2)
        with self.assertRaises(ValueError):
            self.change("repeat")
        self.change("once")
        self.week()

    def test_trial_requires_explicit_continuation(self):
        self.enable()
        self.assertEqual(self.call()["events"][0]["transfer"]["ids"], self.ids)
        entry = self.adopt(transfer=True)
        self.assertEqual(entry["transfer"]["mode"], "once")
        self.assertFalse(json.loads(self.store.read_text())["rules"])
        self.change("repeat")
        self.week()
        self.assertEqual(self.call()["events"][0]["transfer"]["mode"], "repeat")
        self.adopt(transfer=True)
        self.change("stop")
        self.week()
        self.assertIsNone(self.call()["events"][0]["transfer"])

    def test_transfer_safety(self):
        self.enable()
        self.jobs[0]["tasks"][-1]["assignee"] = "B"
        self.assertTrue(self.call()["events"][0]["transfer"]["blocked"])
        self.jobs[0]["tasks"][-1]["assignee"] = "A"
        self.jobs[0]["tasks"][0]["status"] = "dropped"
        self.assertTrue(self.call()["events"][0]["transfer"]["blocked"])

    def test_withdrawal_after_preview_blocks_adoption(self):
        self.enable()
        self.call("prepare", **self.args(transfer=True))
        self.change("stop", item=-2)
        self.assertFalse(self.call()["entries"][-1]["valid"])
        with self.assertRaises(ValueError):
            self.change("adopt", pick=0)

    def test_rehearsal_cannot_silently_switch_scope(self):
        self.enable()
        args = self.args(transfer=True)
        self.jobs[0]["tasks"].append(task("QA-999", status="done", last_touched=self.now.date(), assignee="B"))
        with self.assertRaises(ValueError):
            self.call("prepare", **args)

    def test_extra_report_entries_are_not_demos(self):
        self.jobs[0]["tasks"].append(task("QA-999", status="done", last_touched=self.now.date()))
        x = self.adopt(refs=self.call()["rows"], count=2)
        self.assertEqual(x["variants"][1]["demo"], self.ids)
        self.assertEqual(x["variants"][0]["reserve"], self.ids[1:])
        self.assertIn("QA-999", x["variants"][0]["report"])
