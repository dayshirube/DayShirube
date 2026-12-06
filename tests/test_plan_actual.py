"""計画（時間割）と実績（AI と作業していた時間帯）の突き合わせ（tools/plan_actual.py）。"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plan_actual as pa  # noqa: E402

PROJECTS = [{"id": "dev", "name": "開発", "short": "開発"}, {"id": "home", "name": "家のこと"}]
PROJ_OF = {"DEV-1": "dev", "HOME-1": "home"}
BLOCKS = [
    {"start": "09:00", "end": "10:00", "title": "ジム", "task": "-"},
    {"start": "10:00", "end": "11:00", "title": "🎯 作業", "task": "DEV-1"},
    {"start": "11:00", "end": "12:00", "title": "🗓 定例", "task": "-"},
    {"start": "13:00", "end": "14:00", "title": "🎯 まとまった作業", "task": "-"},
]


def band(s, e, project):
    return {"s": s, "e": e, "project": project}


class BlockProjects(unittest.TestCase):
    def test_kinds(self):
        bp = lambda t, k="-": pa.block_projects(t, k, PROJ_OF, PROJECTS)  # noqa: E731
        self.assertEqual(bp("ジム"), set())
        self.assertEqual(bp("🎯 x", "DEV-1"), {"dev"})
        self.assertEqual(bp("開発の続き"), {"dev"})
        self.assertEqual(bp("🎯 まとまった作業"), {pa.ANY})
        self.assertEqual(bp("🗓 定例"), set())


class CompareDay(unittest.TestCase):
    def test_on_and_off_plan(self):
        bands = [band(9 * 60, 9 * 60 + 30, "dev"),      # ジムの時間に開発 → 計画外
                 band(10 * 60, 10 * 60 + 40, "dev"),     # 予定どおり
                 band(13 * 60, 13 * 60 + 20, "home")]    # 大枠を決めていない作業の枠 → 予定どおり
        r = pa.compare_day(BLOCKS, bands, PROJ_OF, PROJECTS)
        self.assertEqual(r["plan"], 120)
        self.assertEqual(r["on"], 60)
        self.assertEqual(r["off"], 30)
        self.assertEqual(r["off_spans"], [{"s": 540, "e": 570, "block": "ジム", "project": "dev"}])
        self.assertEqual(r["by_project"]["dev"], [60, 70])

    def test_other_project_in_planned_block_is_off(self):
        r = pa.compare_day(BLOCKS, [band(10 * 60, 10 * 60 + 15, "home")], PROJ_OF, PROJECTS)
        self.assertEqual((r["on"], r["off"]), (0, 15))

    def test_future_time_not_counted(self):
        r = pa.compare_day(BLOCKS, [band(10 * 60, 11 * 60, "dev")], PROJ_OF, PROJECTS, until_min=10 * 60 + 30)
        self.assertEqual((r["plan"], r["on"]), (30, 30))   # 10:30 までの計画の作業は、作業の枠の30分だけ（ジムは数えない）


if __name__ == "__main__":
    unittest.main()
