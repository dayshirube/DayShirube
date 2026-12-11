"""Tests for the one-minute review (tools/quick_review.py, parts/35_quick_review.py, remote gate)."""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import quick_review as qr
import remote
import tasks

NOW = dt.datetime(2026, 12, 11, 18, 5)   # Friday
PROJECT = """name: Work
key: W
tasks:
  - id: W-1
    title: Expense report
    status: doing
    log:
      - {date: 2026-12-11, note: "[作業] receipts"}
  - id: W-2
    title: Weekly draft
    status: todo
  - id: W-3
    title: Already closed
    status: done
"""
DAILY = """# 2026-12-11(金)

> 計画: 前夜に作成 / 朝の確認: 済

## 今日のゴール

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-10:00 | 🎯 Expense report | W-1 | receipts |
| 10:00-11:00 | 🗓 Standup | - | - |
| 11:00-12:00 | 🎯 Weekly draft | W-2 | outline |
| 14:00-15:00 | 🎯 Closed | W-3 | - |
| 15:00-16:00 | 🎯 Expense again | W-1 | - |

## 変更履歴

## 棚卸
（終業時 /review で記入）
"""


class Pure(unittest.TestCase):
    def test_validate(self):
        items, note = qr.validate([{"id": "W-1", "result": "done"}], "  good   day ")
        self.assertEqual((items, note), ([{"id": "W-1", "result": "done"}], "good day"))
        for bad in ([], "x", [{"id": "W-1", "result": "later"}], [{"id": "../x", "result": "done"}],
                    [{"id": "W-1", "result": "done"}, {"id": "W-1", "result": "carry"}], [{"id": "W-1", "result": "done", "x": 1}]):
            with self.assertRaises(ValueError):
                qr.validate(bad)
        with self.assertRaises(ValueError):
            qr.validate([{"id": "W-1", "result": "done"}], "x" * 201)

    def test_put_review_replaces_placeholder(self):
        out = qr.put_review(DAILY + "\n## 後で\nkeep\n", "1分の棚卸（画面で 18:05）\n- できた: W-1")
        self.assertNotIn("終業時 /review", out)
        self.assertIn("## 棚卸\n1分の棚卸", out)
        self.assertIn("## 後で\nkeep", out)
        self.assertIn("## 棚卸\nbody", qr.put_review("# x\n", "body"))


class Flow(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        root = Path(self.tmp.name)
        self.projects, self.data = root / "projects", root / "data"
        self.projects.mkdir()
        (self.data / "daily").mkdir(parents=True)
        (self.projects / "work.yaml").write_text(PROJECT, encoding="utf-8")
        self.daily = self.data / "daily" / "2026-12-11.md"
        self.daily.write_text(DAILY, encoding="utf-8")
        self.before = (PROJECT, DAILY)

        def fake_draft(day, now=None, dry=False):
            (self.data / "daily" / f"{day.isoformat()}.md").write_text("# next\n\n> 計画: 自動下書き・仮\n", encoding="utf-8")
            return {"made": True}
        self.patches = [patch.object(tasks, "PROJECTS", self.projects), patch.object(tasks, "DATA", self.data), patch.object(tasks, "GEN", root / "gen"),
                        patch.object(tasks, "check", return_value=0), patch.object(tasks, "holidays", return_value=set()),
                        patch.object(tasks, "load_profile", return_value={}), patch.object(tasks, "plan_draft_make", side_effect=fake_draft)]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def test_list(self):
        res = tasks.quick_review_list("2026-12-11", NOW)
        self.assertEqual([(x["id"], x["suggest"], x["worked"]) for x in res["items"]],
                         [("W-1", "carry", True), ("W-2", "carry", False), ("W-3", "done", False)])
        self.assertEqual(res["items"][0]["slots"], ["09:00-10:00", "15:00-16:00"])
        self.assertEqual((res["next"], res["reviewed"], res["next_plan"]), ("2026-12-14", False, "none"))

    def test_apply_and_undo(self):
        res = tasks.quick_review_apply("2026-12-11", [{"id": "W-1", "result": "done"}, {"id": "W-2", "result": "carry"},
                                                      {"id": "W-3", "result": "done"}], "tired", NOW)
        self.assertEqual((res["done"], res["carry"], res["drafted"]), (["W-1", "W-3"], ["W-2"], True))
        t = {x["id"]: x for p in tasks.load_projects() for x in p["tasks"]}
        self.assertEqual((t["W-1"]["status"], t["W-2"]["status"]), ("done", "todo"))
        review = tasks.parse_daily(self.daily)["review"]
        self.assertIn("できた: W-1 Expense report、W-3 Already closed", review)
        self.assertIn("持ち越し: W-2 Weekly draft", review)
        self.assertIn("ひとこと: tired", review)
        self.assertIn("12/14 の計画: ルールで下書き", review)
        nxt = self.data / "daily" / "2026-12-14.md"
        self.assertTrue(nxt.exists())
        self.assertTrue(tasks.quick_review_list("2026-12-11", NOW)["reviewed"])
        tasks.undo(res["undo"])
        self.assertEqual(((self.projects / "work.yaml").read_text(encoding="utf-8"), self.daily.read_text(encoding="utf-8")), self.before)
        self.assertFalse(nxt.exists())

    def test_preserves_existing_review_and_plan(self):
        nxt = self.data / "daily" / "2026-12-14.md"
        nxt.write_text("# Existing plan\n", encoding="utf-8")
        items = [{"id": "W-1", "result": "carry"}]
        self.assertFalse(tasks.quick_review_apply("2026-12-11", items, "first", NOW)["drafted"])
        with self.assertRaises(ValueError):
            tasks.quick_review_apply("2026-12-11", items, "second", NOW)
        self.assertIn("first", self.daily.read_text(encoding="utf-8"))
        self.assertEqual(nxt.read_text(encoding="utf-8"), "# Existing plan\n")

    def test_rejects_other_tasks_and_days(self):
        with self.assertRaises(ValueError):
            tasks.quick_review_apply("2026-12-11", [{"id": "W-9", "result": "done"}], "", NOW)
        with self.assertRaises(ValueError):
            tasks.quick_review_list("2026-12-01", NOW)
        with self.assertRaises(ValueError):
            tasks.quick_review_list("2026-12-12", NOW)
        self.assertEqual(self.daily.read_text(encoding="utf-8"), DAILY)


class Gate(unittest.TestCase):
    def test_remote(self):
        ok = remote._post_ok("/api/daily", {"action": "quick_review", "items": [{"id": "W-1", "result": "done"}], "note": " hi "})
        self.assertEqual(ok, {"action": "quick_review", "date": None, "items": [{"id": "W-1", "result": "done"}], "note": "hi"})
        for body in ({"action": "quick_review", "items": [{"id": "W-1", "result": "dropped"}]},
                     {"action": "quick_review", "items": [{"id": "W-1", "result": "done"}], "blocks": []},
                     {"action": "quick_review", "date": "../x", "items": [{"id": "W-1", "result": "done"}]},
                     {"date": "2026-12-11", "blocks": []}):
            self.assertIsNone(remote._post_ok("/api/daily", body))
        self.assertIn("/api/review-quick", remote.ALLOW_GET)


if __name__ == "__main__":
    unittest.main()
