"""Chat summaries need the all-time estimate factor, not the weekly AI history."""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks  # noqa: E402


class SummaryEstimatesTest(unittest.TestCase):
    def test_summary_keeps_estimates_without_loading_weekly_activity(self):
        today = dt.date.today()
        past = today - dt.timedelta(days=42)
        task = {"id": "WEB-1", "title": "Review", "status": "done", "last_touched": past,
                "estimate_orig_h": 1, "estimate_h": 2}
        project = {"id": "web", "name": "Web", "status": "active", "tasks": [task]}
        with tempfile.TemporaryDirectory() as tmp, patch.object(tasks, "DATA", Path(tmp)), \
                patch.object(tasks, "load_projects", return_value=[project]), \
                patch.object(tasks, "load_profile", return_value={}), \
                patch.object(tasks, "_week_bands", return_value={}) as weekly:
            daily = Path(tmp) / "daily"
            daily.mkdir()
            (daily / f"{past}.md").write_text("## 時間割\n| 09:00-10:30 | 🎯 Review | WEB-1 | - |\n", encoding="utf-8")
            summary = tasks.summary(today)
            self.assertIn(tasks.factor_text(1.5, 1), summary)
            weekly.assert_not_called()

            report = tasks.retro(today, now=True)
            weekly.assert_called()
            self.assertTrue(report["weeks"])
            self.assertEqual((report["factor"], report["factor_n"]), (1.5, 1))
