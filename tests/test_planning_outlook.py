"""Regression checks for weekly goal proposals and deadline budgets."""
import unittest
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
from test_week_schedule import DAILY, TODAY, MONDAY, TUESDAY, tasks
from test_plan_draft import projects, task, profile


class PlanningOutlook(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(tasks, "DATA", folder))
        self.enterContext(patch.object(tasks, "GEN", folder / ".bridge"))
        (folder / "daily").mkdir()
        self.mon = folder / "daily" / f"{MONDAY}.md"
        self.mon.write_text(DAILY, encoding="utf-8")
        self.jobs = projects(
            task("QA-2", kind="long-term", milestones=[dict(date=TUESDAY, title="Release")]),
            task("QA-3", parent="QA-2", estimate_h=1.5),
            task("QA-4", due=MONDAY, estimate_h=1),
            task("QA-5", due=TUESDAY))
        self.enterContext(patch.object(tasks, "load_projects", return_value=self.jobs))
        self.enterContext(patch.object(tasks, "load_profile", return_value=profile(buffer_minutes=0)))
        self.enterContext(patch.object(tasks, "holidays", return_value=set()))

    def capacity(self):
        return tasks.capacity(TODAY, now=True)

    def proposal(self):
        goal = self.capacity()["goals"][0]
        return dict(goal=goal["goal"], id=goal["id"], **goal["slot"])

    def test_missing_only_deadline_and_existing_order(self):
        c = self.capacity()
        self.assertEqual([r["need_h"] for r in c["rows"]], [1])
        self.assertEqual(c["missing"], ["QA-5"])
        self.assertEqual([r["unknown"] for r in c["checkpoints"]], [[], ["QA-5"]])
        self.assertEqual(c["checkpoints"][1]["need_min"], 60)
        self.assertEqual(c["budget"][1]["free_min"], 840)
        self.jobs[0]["tasks"][2]["estimate_h"] = None
        c = self.capacity()
        self.assertFalse(c["rows"])
        self.assertEqual(c["checkpoints"][0]["unknown"], ["QA-4"])

    def test_confirm_then_undo(self):
        before = self.mon.read_text()
        req = self.proposal()
        self.assertEqual(req, dict(goal="QA-2", id="QA-3", date=MONDAY, start="11:00", end="12:00"))
        self.assertEqual(self.mon.read_text(), before)
        saved = tasks.week_schedule_apply(req, TODAY)
        self.assertFalse(self.capacity()["goals"])
        self.assertIn("QA-3", self.mon.read_text())
        tasks.undo(saved["undo"])
        self.assertEqual(self.mon.read_text(), before)

    def test_calendar_changed_before_save(self):
        req = self.proposal()
        before = self.mon.read_text()
        state = dict(days={MONDAY:[[660,720]]}, first=MONDAY, stop="2026-12-30")
        with patch.object(tasks.availability, "snapshot", return_value=state):
            self.assertEqual(self.proposal()["start"], "13:00")
            with self.assertRaisesRegex(ValueError,"予定が変わりました"):
                tasks.week_schedule_apply(req, TODAY)
        self.assertEqual(self.mon.read_text(), before)
        with patch.object(tasks.availability, "snapshot", return_value={"pending":True}):
            self.assertFalse(self.capacity()["goals"])

    def test_no_slot_if_week_already_includes_descendant(self):
        child = task("QA-6", parent="QA-3", status="done")
        self.jobs[0]["tasks"].append(child)
        self.mon.write_text(DAILY.replace("QA-1", "QA-6"), encoding="utf-8")
        self.assertFalse(self.capacity()["goals"])

    def test_future_estimated_tasks_still_count_with_earlier_missing_date(self):
        jobs = self.jobs[0]["tasks"]
        jobs[2].pop("estimate_h")
        jobs[3]["estimate_h"] = 2
        c = self.capacity()
        self.assertEqual(c["checkpoints"][0]["unknown"], ["QA-4"])
        self.assertEqual(c["rows"][0]["need_h"], 2)
        self.assertEqual(c["budget"][1]["free_min"], c["rows"][0]["free_min"])
        self.assertGreater(c["budget"][-1]["free_min"], c["rows"][0]["free_min"])

    def test_protect_deadlines_waiting_and_holidays(self):
        self.jobs[0]["tasks"][2]["estimate_h"] = 9
        self.assertEqual(self.proposal()["date"], TUESDAY)
        with patch.object(tasks, "holidays", return_value={tasks.to_date(TUESDAY)}):
            self.assertIsNone(self.capacity()["goals"][0]["slot"])
        self.jobs[0]["tasks"][1]["depends_on"] = ["QA-4"]
        self.assertFalse(self.capacity()["goals"])
        self.jobs[0]["tasks"][1].update(depends_on=[], status="waiting")
        self.assertFalse(self.capacity()["goals"])
