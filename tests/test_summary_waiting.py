import datetime as dt
import sys
import unittest
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))

import tasks  # noqa: E402


class SummaryWaitingTest(unittest.TestCase):
    def summary(self, due):
        day = dt.date(2026, 12, 17)
        task = {"id": "WEB-2", "title": "Get a quote", "status": "waiting", "due": due, "last_touched": day}
        project = {"id": "web", "name": "Web", "status": "active", "tasks": [task]}
        # No workspace data: a clean checkout has no data/profile.yaml.
        with mock.patch.object(tasks, "load_projects", return_value=[project]), \
                mock.patch.object(tasks, "load_profile", return_value={}):
            return tasks.summary(day)

    def test_waiting_task_with_a_near_deadline_is_named_under_waiting(self):
        self.assertIn("⏸ 待ち（他者の返答待ちなど）（1件）\n- 詳しくは上の期限の欄: `WEB-2`", self.summary(dt.date(2026, 12, 24)))

    def test_waiting_task_without_a_near_deadline_is_listed_once(self):
        text = self.summary(dt.date(2027, 3, 1))
        self.assertNotIn("詳しくは上の期限の欄", text)
        self.assertEqual(text.count("`WEB-2`"), 1)


if __name__ == "__main__":
    unittest.main()
