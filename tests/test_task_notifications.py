"""タスク通知の発生条件と既読の保存を確かめる。"""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import notification_history as history
import tasks


class TaskNotifications(unittest.TestCase):
    def test_deadline_and_overdue_are_each_recorded_once(self):
        due = dt.date(2026, 12, 4)
        active = {"id": "MISC-1", "title": "提出", "due": due}
        dropped = {**active, "id": "MISC-2", "status": "dropped"}
        with TemporaryDirectory() as folder, patch.object(tasks, "load_profile", return_value={}), \
             patch.object(tasks, "load_projects", return_value=[{"tasks": [active, dropped]}]):
            folder = Path(folder)
            self.assertEqual(tasks._task_notifications(due - dt.timedelta(days=2)), [])
            due_items = tasks._task_notifications(due)
            self.assertEqual(due_items, [(history.event_id("due", "MISC-1", due.isoformat()), "due", "提出", "MISC-1")])
            history.record(folder, due_items)
            overdue = history.status(folder, tasks._task_notifications(due + dt.timedelta(days=1)))
            self.assertEqual([item["kind"] for item in overdue["items"]], ["overdue"])   # the later stage replaces the earlier one
            read = history.status(folder, tasks._task_notifications(due + dt.timedelta(days=2)),
                                  read_ids=[overdue["items"][0]["id"]])
            self.assertEqual(read["unread"], 0)
            self.assertEqual([item["kind"] for item in read["items"]], ["overdue"])
            self.assertEqual(tasks._task_notifications(due + dt.timedelta(days=31)), [])
            active["status"] = "done"
            self.assertEqual(tasks._task_notifications(due + dt.timedelta(days=2)), [])

    def test_due_soon_before_a_weekend_and_holiday(self):
        from_day = dt.date(2026, 12, 4)  # 金曜日
        holiday = dt.date(2026, 12, 7)
        due = dt.date(2026, 12, 8)
        active = {"id": "MISC-1", "title": "提出", "due": due}
        weekend = {**active, "id": "MISC-2", "due": dt.date(2026, 12, 6)}
        later = {**active, "id": "MISC-3", "due": dt.date(2026, 12, 9)}
        completed = {**active, "id": "MISC-4", "status": "done"}
        with TemporaryDirectory() as folder, patch.object(tasks, "load_profile", return_value={"holidays": [holiday]}), \
             patch.object(tasks, "load_projects", return_value=[{"tasks": [active, weekend, later, completed]}]):
            folder = Path(folder)
            self.assertEqual(tasks._task_notifications(from_day - dt.timedelta(days=1)), [])
            reminders = tasks._task_notifications(from_day)
            self.assertEqual([(kind, link) for _, kind, _, link in reminders], [("due-soon", "MISC-1"), ("due-soon", "MISC-2")])
            self.assertEqual(tasks._task_notifications(from_day + dt.timedelta(days=1)), reminders)
            status = history.status(folder, reminders)
            self.assertEqual({item["link"]: item["due"] for item in status["items"]},
                             {"MISC-1": "2026-12-08", "MISC-2": "2026-12-06"})
            ids = [item["id"] for item in status["items"]]
            status = history.status(folder, tasks._task_notifications(holiday), read_ids=ids)
            self.assertEqual(status["unread"], 1)  # 日曜日が期限のタスクの超過だけ
            self.assertEqual(sorted((item["kind"], item["link"]) for item in status["items"]), [("due-soon", "MISC-1"), ("overdue", "MISC-2")])
            self.assertIn((history.event_id("due", active["id"], due.isoformat()), "due", "提出", active["id"]),
                          tasks._task_notifications(due))

    def test_followup_observes_workdays_and_restarts_after_a_nudge(self):
        since = dt.date(2026, 11, 27)  # 金曜日
        waiting = {"id": "MISC-3", "title": "返信待ち", "status": "waiting", "last_touched": since}
        profile = {"holidays": [dt.date(2026, 11, 30)], "nudge_days": 2}
        with patch.object(tasks, "load_profile", return_value=profile), \
             patch.object(tasks, "load_projects", return_value=[{"tasks": [waiting]}]):
            first = dt.date(2026, 12, 2)
            self.assertEqual(tasks._task_notifications(first - dt.timedelta(days=1)), [])
            items = tasks._task_notifications(first)
            self.assertEqual(items, [(history.event_id("followup", "MISC-3", since.isoformat()), "followup", "返信待ち", "MISC-3")])
            self.assertEqual(tasks._task_notifications(first + dt.timedelta(days=1)), items)
            self.assertEqual(tasks._task_notifications(first + dt.timedelta(days=30)), [])
            waiting["last_nudged"] = first
            self.assertEqual(tasks._task_notifications(first + dt.timedelta(days=1)), [])
            again = tasks._task_notifications(first + dt.timedelta(days=2))
            self.assertEqual(again[0][0], history.event_id("followup", "MISC-3", first.isoformat()))


if __name__ == "__main__":
    unittest.main()
