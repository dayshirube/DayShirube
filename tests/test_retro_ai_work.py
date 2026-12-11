"""Retro: AI work outside the timetable blocks counts as focus work, without double counting."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks  # noqa: E402

BLOCKS = [
    {"start": "09:00", "end": "10:00", "title": "🎯 作業", "task": "DEV-1"},
    {"start": "10:00", "end": "11:00", "title": "🗓 定例", "task": "-"},
    {"start": "12:00", "end": "13:00", "title": "昼休み", "task": "-"},
]


def band(s, e, project):
    return {"s": s, "e": e, "project": project}


class AiExtra(unittest.TestCase):
    def test_counts_only_outside_work_blocks(self):
        # 08:30-09:30 overlaps the focus block by 30 minutes; 12:00-12:20 is in a non-work block
        r = tasks.ai_extra(BLOCKS, [band(510, 570, "dev"), band(720, 740, None)])
        self.assertEqual(r["min"], 50)
        self.assertEqual(r["by_project"], {"dev": 30, tasks.AI_OTHER: 20})

    def test_parallel_sessions_count_once(self):
        r = tasks.ai_extra([], [band(0, 60, "dev"), band(30, 90, "home")])
        self.assertEqual(r["min"], 90)
        self.assertEqual(r["by_project"], {"dev": 60, "home": 30})

    def test_no_timetable_and_until(self):
        self.assertEqual(tasks.ai_extra([], [band(1380, 1440, "dev")])["min"], 60)
        self.assertEqual(tasks.ai_extra([], [band(600, 700, "dev")], until_min=630)["min"], 30)


if __name__ == "__main__":
    unittest.main()
