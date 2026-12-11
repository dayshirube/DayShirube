"""Plan health (tools/plan_health.py, tools/parts/33_plan_health.py)."""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plan_health as ph
import tasks

THU = dt.date(2026, 12, 10)
WED = dt.date(2026, 12, 9)


class MadeWhen(unittest.TestCase):
    def test_headers(self):
        cases = {
            "> 計画: 12/09 の棚卸で作成 / 朝の確認: 未": "night",
            "計画: 自動下書き・仮（12/09 22:00 にルールで作成。棚卸か朝の確認で確定する）": "night",
            "計画: 自動下書き・仮（12/10 08:00 にルールで作成。…）": "day",
            "計画: 当日朝に作成": "day",
            "計画: 当日（深夜）作成": "day",
            "計画: 自動下書きを画面で確定（12/10 09:00） / 朝の確認: 済": "",
            "計画: 前日の棚卸で作成": "night",
            "計画: 終日有給休暇": "",
        }
        for meta, want in cases.items():
            self.assertEqual(ph.made_when(meta, THU), want, meta)

    def test_year_boundary(self):
        self.assertEqual(ph.made_when("12/31 の棚卸で作成", dt.date(2027, 1, 4)), "night")


class Parts(unittest.TestCase):
    def test_planned_tasks(self):
        blocks = [{"title": "🎯 資料", "task": "A-1, A-2"}, {"title": "🗓 定例", "task": "A-3"}, {"title": "🎯 続き", "task": "A-1"}]
        self.assertEqual(ph.planned_tasks(blocks), ["A-1", "A-2"])

    def test_worked_on(self):
        t = {"log": [{"date": "2026-12-09", "note": "x"}]}
        self.assertTrue(ph.worked_on(t, WED, []))
        self.assertFalse(ph.worked_on(t, THU, []))
        self.assertTrue(ph.worked_on({}, THU, [{"log": [{"date": dt.date(2026, 12, 10), "note": "child"}]}]))

    def test_summarize(self):
        rows = [{"has_plan": True, "made": "night", "planned": ["A"], "followed": ["A"]},
                {"has_plan": True, "made": "", "planned": ["B", "C"], "followed": []},
                {"has_plan": False, "made": "", "planned": [], "followed": []}]
        s = ph.summarize(rows, 1, 4)
        self.assertEqual((s["plan_rate"], s["night_rate"], s["unknown_days"], s["overdue_rate"], s["follow_rate"]),
                         (0.67, 0.5, 1, 0.25, 0.33))
        self.assertIsNone(ph.summarize([], 0, 0)["plan_rate"])


DAILY = """# 2026-12-09(水)

> 計画: 12/08 の棚卸で作成 / 朝の確認: 済

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-10:00 | 🎯 資料 | A-1 | - |
| 10:00-11:00 | 🎯 返事 | A-2 | - |
"""


class Collect(unittest.TestCase):
    def test_plan_health(self):
        projects = [{"id": "w", "name": "w", "_file": "w.yaml", "tasks": [
            {"id": "A-1", "title": "資料", "status": "doing", "due": "2026-12-01", "log": [{"date": "2026-12-09", "note": "進めた"}]},
            {"id": "A-2", "title": "返事", "status": "todo", "due": "2026-12-01", "due_type": "target"},
            {"id": "A-3", "title": "先", "status": "todo", "due": "2026-12-20"}]}]
        with TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "daily").mkdir()
            (data / "daily" / "2026-12-09.md").write_text(DAILY, encoding="utf-8")
            with patch.object(tasks, "DATA", data), patch.object(tasks, "load_profile", return_value={}), \
                    patch.object(tasks, "load_projects", return_value=projects), patch.object(tasks, "holidays", return_value=set()):
                h = tasks.plan_health(THU, window=3)
        self.assertEqual([r["date"] for r in h["rows"]], ["2026-12-07", "2026-12-08", "2026-12-09"])
        self.assertEqual(h["rows"][-1], {"date": "2026-12-09", "has_plan": True, "made": "night", "planned": ["A-1", "A-2"], "followed": ["A-1"]})
        self.assertEqual((h["plan_days"], h["night_days"], h["overdue"], h["with_due"], h["follow_rate"]), (1, 1, 1, 3, 0.5))


if __name__ == "__main__":
    unittest.main()
