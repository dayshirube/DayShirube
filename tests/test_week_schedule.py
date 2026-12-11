"""Weekly timetable edits share one undo and preserve other changes."""
from contextlib import ExitStack
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import remote
import tasks

TODAY = dt.date(2026, 12, 7)
MONDAY, TUESDAY = "2026-12-07", "2026-12-08"
DAILY = """# Monday

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-10:00 | 🎯 Write draft | QA-1 | Outline |
| 10:00-11:00 | 🗓 Planning | - | - |

## メモ
Keep this note.
"""


class WeekSchedule(unittest.TestCase):
    def setUp(self):
        with ExitStack() as stack:
            d = Path(stack.enter_context(TemporaryDirectory()))
            stack.enter_context(patch.object(tasks, "DATA", d))
            stack.enter_context(patch.object(tasks, "GEN", d / ".bridge"))
            stack.enter_context(patch.object(tasks, "load_profile", return_value={"lunch": {"start": "12:00", "end": "13:00"}}))
            stack.enter_context(patch.object(tasks, "load_projects", return_value=[
                {"id": "qa", "tasks": [{"id": "QA-1", "status": "todo", "title": "Write draft"}]},
            ]))
            (d / "daily").mkdir()
            self.mon = d / "daily" / f"{MONDAY}.md"
            self.tue = d / "daily" / f"{TUESDAY}.md"
            self.mon.write_text(DAILY, encoding="utf-8")
            self.addCleanup(stack.pop_all().close)
        self.source = {"date": MONDAY, **tasks.parse_daily(self.mon)["blocks"][0]}
        self.request = {"source": self.source, "date": TUESDAY, "start": "11:00", "end": "12:00"}

    def test_move_and_undo_preserve_both_days(self):
        result = tasks.week_schedule_apply(self.request, TODAY)
        self.assertIn("Keep this note.", self.mon.read_text(encoding="utf-8"))
        self.assertEqual([b["title"] for b in tasks.parse_daily(self.mon)["blocks"]], ["🗓 Planning"])
        self.assertEqual([b["title"] for b in tasks.parse_daily(self.tue)["blocks"]], ["🎯 Write draft", "昼休み"])
        self.assertEqual(tasks.parse_daily(self.tue)["blocks"][0]["action"], "Outline")
        tasks.undo(result["undo"])
        self.assertEqual(self.mon.read_text(encoding="utf-8"), DAILY)
        self.assertFalse(self.tue.exists())

    def test_stale_source_and_failed_second_write_leave_both_days_intact(self):
        stale = {"source": {**self.source, "title": "A stale title"}}
        with self.assertRaisesRegex(ValueError, "元の作業枠が変更"):
            tasks.week_schedule_apply({**self.request, **stale}, TODAY)
        replace = tasks._replace_task_file

        def fail_destination(path, text):
            if path == self.tue:
                raise OSError("disk error")
            replace(path, text)

        with patch.object(tasks, "_replace_task_file", side_effect=fail_destination):
            with self.assertRaisesRegex(OSError, "disk error"):
                tasks.week_schedule_apply(self.request, TODAY)
        self.assertEqual(self.mon.read_text(encoding="utf-8"), DAILY)
        self.assertFalse(self.tue.exists())

    def test_add_keeps_other_rows_and_rejects_duplicate(self):
        req = {"date": MONDAY, "start": "13:00", "end": "13:30", "id": "QA-1"}
        result = tasks.week_schedule_apply(req, TODAY)
        self.assertEqual([b["start"] for b in tasks.parse_daily(self.mon)["blocks"]], ["09:00", "10:00", "13:00"])
        with self.assertRaisesRegex(ValueError, "同じ作業枠"):
            tasks.week_schedule_apply(req, TODAY)
        tasks.undo(result["undo"])
        self.assertEqual(self.mon.read_text(encoding="utf-8"), DAILY)
        self.assertIsNone(remote._post_ok("/api/daily", {"action": "week_schedule", **req}))

    def test_move_from_timetable_without_a_header(self):
        original = DAILY.replace("| 時間 | 内容 | タスク | 一手 |\n|---|---|---|---|\n", "")
        self.mon.write_text(original, encoding="utf-8")
        result = tasks.week_schedule_apply(self.request, TODAY)
        self.assertEqual([b["title"] for b in tasks.parse_daily(self.mon)["blocks"]], ["🗓 Planning"])
        self.assertIn("Keep this note.", self.mon.read_text(encoding="utf-8"))
        tasks.undo(result["undo"])
        self.assertEqual(self.mon.read_text(encoding="utf-8"), original)

    def test_invalid_times_and_past_days(self):
        for update in ({"start": "11:60"}, {"end": "10:00"}, {"date": "2026-12-06"}):
            with self.assertRaises(ValueError):
                tasks.week_schedule_apply({**self.request, **update}, TODAY)
        self.assertEqual(self.mon.read_text(encoding="utf-8"), DAILY)
        self.assertFalse(self.tue.exists())
