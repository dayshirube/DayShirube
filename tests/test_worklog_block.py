"""作業の記録で時間割の枠にタスクを付けるのは、予定どおりの作業のときだけ（tools/parts/06_status.py の link_now_block）。"""
import datetime as dt
import os
from pathlib import Path
import sys
import tempfile
import unittest

CORE = Path(__file__).resolve().parents[1]
_tmp = tempfile.TemporaryDirectory()
WS = Path(_tmp.name)
os.environ["BRIDGE_HOME"] = str(WS)
sys.path.insert(0, str(CORE / "tools"))
(WS / "data/projects").mkdir(parents=True)
(WS / "data/daily").mkdir(parents=True)
(WS / "data/profile.yaml").write_text("{}\n", encoding="utf-8")
for pid, name, n in (("dev", "開発", 3), ("home", "家のこと", 1)):
    tasks = "".join(f"  - id: {pid.upper()}-{i}\n    title: t{i}\n    status: todo\n" for i in range(1, n + 1))
    (WS / f"data/projects/{pid}.yaml").write_text(f"id: {pid}\nname: {name}\nshort: {name}\ntasks:\n{tasks}", encoding="utf-8")
import tasks  # noqa: E402

DAY = "2026-01-05"
DAILY = WS / f"data/daily/{DAY}.md"
TABLE = """# {day}

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-10:00 | ジム | - | - |
| 10:00-11:00 | 開発の続き | - | - |
| 11:00-12:00 | 🎯 作業 | DEV-1 | x |
| 12:00-13:00 | 🎯 片付け | HOME-1 | y |
| 13:00-14:00 | 🎯 まとまった作業 | - | - |
| 14:00-15:00 | 🗓 定例 | - | - |
"""


def at(h):
    return dt.datetime.fromisoformat(f"{DAY}T{h:02d}:30")


def task_of(start):
    return next(b["task"] for b in tasks.parse_daily(DAILY)["blocks"] if b["start"] == start)


class LinkNowBlock(unittest.TestCase):
    def setUp(self):
        # 先に別のテストが tasks を読み込んでいると、そのときのワークスペースを指したままなので、この試しの場所に向け直す
        from unittest.mock import patch
        for name, value in (("ROOT", WS), ("DATA", WS / "data"), ("GEN", WS / ".bridge"), ("PROJECTS", WS / "data/projects")):
            self.enterContext(patch.object(tasks, name, value))
        DAILY.write_text(TABLE.format(day=DAY), encoding="utf-8")

    def test_private_block_is_left_alone(self):
        self.assertIsNone(tasks.link_now_block("DEV-2", at(9)))
        self.assertIn(task_of("09:00"), ("", "-", None))

    def test_untagged_block_named_after_project(self):
        self.assertTrue(tasks.link_now_block("DEV-2", at(10)))
        self.assertEqual(task_of("10:00"), "DEV-2")

    def test_same_project_block_gets_added(self):
        self.assertTrue(tasks.link_now_block("DEV-2", at(11)))
        self.assertEqual(task_of("11:00"), "DEV-1, DEV-2")

    def test_other_project_block_is_left_alone(self):
        self.assertIsNone(tasks.link_now_block("DEV-2", at(12)))
        self.assertEqual(task_of("12:00"), "HOME-1")

    def test_generic_work_block_gets_task(self):
        self.assertTrue(tasks.link_now_block("DEV-2", at(13)))
        self.assertEqual(task_of("13:00"), "DEV-2")

    def test_meeting_is_left_alone(self):
        self.assertIsNone(tasks.link_now_block("DEV-2", at(14)))


if __name__ == "__main__":
    unittest.main()
