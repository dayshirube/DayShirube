"""Planning, capacity and re-planning use one local, title-free set of intervals."""
import datetime as dt
import unittest
from unittest.mock import patch

from test_midday import tasks, PLAN, THU, NOON, Workspace, profile, projects, task
import availability
import ics_subscriptions


class Availability(unittest.TestCase):
    def setUp(self):
        self.capacity = tasks.capacity
        self.prof = profile(buffer_minutes=0)
        self.ws = self.enterContext(Workspace(self.prof, projects(task("A-3", estimate_h=3, due=str(THU))), {THU: PLAN}))
        self.feeds = ics_subscriptions.Subscriptions(tasks.GEN)
        self.enterContext(patch("availability._zone", return_value="Asia/Tokyo"))
        self.google = self.enterContext(patch("google_calendar.calendar_range"))
        self.google.return_value = {"days": {str(THU): [
            {"start": "13:00", "end": "13:45", "title": "private"},
            {"start": None, "end": None, "busy": False}]}}
        tasks.GEN.mkdir()
        self.connection = tasks.GEN / "mock"
        self.connection.touch()
        self.enterContext(patch("google_calendar.credentials_path", return_value=self.connection))

    def test_shared_intervals(self):
        data = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:test\r\n"
                "DTSTART:20261210T043000Z\r\nDTEND:20261210T050000Z\r\nSUMMARY:private\r\n"
                "END:VEVENT\r\nBEGIN:VEVENT\r\nUID:free\r\nTRANSP:TRANSPARENT\r\n"
                "DTSTART:20261210T050000Z\r\nDTEND:20261210T060000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
        with patch.object(ics_subscriptions, "download", return_value=data):
            self.feeds.change(dict(action="add", name="private", url="https://example.test/calendar.ics"))
        self.assertIs(self.feeds.lock, ics_subscriptions.Subscriptions(tasks.GEN).lock)
        self.assertTrue(availability.refresh(tasks.GEN, self.feeds, THU))
        self.assertFalse(availability.refresh(tasks.GEN, self.feeds, THU))
        self.assertNotIn("private", (tasks.GEN / "availability.json").read_text())
        self.assertEqual(availability.snapshot(tasks.GEN)["days"], {str(THU): [[780, 840]]})
        self.assertEqual(tasks.day_free_minutes(self.prof, THU, set(), 780)[0], 165)
        c = self.capacity(THU)
        self.assertEqual(c["rows"][0]["free_min"], 285)
        self.assertEqual(sum(e-s for s,e in c["today_free"]), 285)
        self.assertNotIn("key", c["external"])
        for result in (tasks.midday_build(now=NOON), tasks.plan_draft_build(THU, NOON)):
            jobs = [b for b in result["blocks"] if b["task"]]
            self.assertTrue(jobs)
            self.assertTrue(all(b["start"] >= "14:00" for b in jobs))
        self.google.assert_called_once()

    def test_unchecked_does_not_write(self):
        for failed in (False, True):
            if failed:
                self.google.return_value["errors"] = ["partial"]
                availability.refresh(tasks.GEN, self.feeds, THU)
            with self.assertRaisesRegex(ValueError, "未確認"):
                tasks.midday_apply(now=NOON)
            with self.assertRaisesRegex(ValueError, "未確認"):
                tasks.plan_draft_build(THU, NOON)
            nxt = THU + dt.timedelta(days=1)
            self.assertEqual(tasks.plan_draft_make(nxt, NOON)["status"], "unchecked")
            self.assertIsNone(self.ws.text(nxt))
            self.assertEqual(self.ws.text(THU), PLAN)
        self.connection.unlink()
        self.assertEqual(availability.snapshot(tasks.GEN), {})

    def test_all_day_and_expiry(self):
        self.google.return_value = {"days": {str(THU): [{"start": None, "end": None}]}}
        availability.refresh(tasks.GEN, self.feeds, THU)
        self.assertEqual(tasks.day_free_minutes(self.prof, THU, set()), (0, 0))
        with patch("availability.time.time", return_value=availability.snapshot(tasks.GEN)["at"] + 1800):
            self.assertTrue(availability.pending(availability.snapshot(tasks.GEN), THU))
