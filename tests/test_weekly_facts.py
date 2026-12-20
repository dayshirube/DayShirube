"""Weekly facts: the screen gets what happened in the week without a report file being written."""
import datetime as dt
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks  # noqa: E402

AUTO = f"{tasks.AUTO_BEGIN}\n## Numbers\n{tasks.AUTO_END}"


class WeeklyFacts(unittest.TestCase):
    def facts(self, folder, today):
        g = tasks.weekly_facts.__globals__
        with patch.dict(g, WEEKLY_DIR=Path(folder), _weekly_auto=lambda end: AUTO, week_end_index=lambda: 3):
            return tasks.weekly_facts(today)

    def test_this_week_and_the_closed_one(self):
        with tempfile.TemporaryDirectory() as folder:
            got = self.facts(folder, dt.date(2026, 12, 20))
            self.assertEqual(got, [{"date": "2026-12-24", "text": "## Numbers"}, {"date": "2026-12-17", "text": "## Numbers"}])
            self.assertEqual(list(Path(folder).iterdir()), [], "nothing is written")

    def test_a_written_report_wins(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "2026-12-17.md").write_text("# report", encoding="utf-8")
            self.assertEqual([x["date"] for x in self.facts(folder, dt.date(2026, 12, 20))], ["2026-12-24"])


if __name__ == "__main__":
    unittest.main()
