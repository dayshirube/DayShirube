"""Finished work that was never a task: `tasks.py achieve` (tools/parts/44_achievements.py)."""
from contextlib import redirect_stderr, redirect_stdout
import datetime as dt
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks
import yaml


class Achievements(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        projects = root / "data" / "projects"
        projects.mkdir(parents=True)
        self.file = projects / "dev.yaml"
        self.file.write_text("id: dev\nprefix: DEV\nname: Dev\ntasks:\n  # keep me\n  - id: DEV-1\n    title: Registered\n    status: doing\n"
                             "    last_touched: 2026-01-01\n\nnotes: after\n", encoding="utf-8")
        (projects / "empty.yaml").write_text("id: empty\nprefix: EMP\nname: Empty\ntasks: []\n", encoding="utf-8")
        (root / "data" / "profile.yaml").write_text("{}\n", encoding="utf-8")
        for name, value in (("ROOT", root), ("DATA", root / "data"), ("GEN", root / ".bridge"), ("PROJECTS", projects),
                            ("WEEKLY_DIR", root / "data" / "weekly"), ("CLAUDE_HOME", root / "claude")):
            self.enterContext(patch.object(tasks, name, value))
        self.enterContext(patch("codex_stats.codex_home", return_value=root / "codex"))

    def run_cli(self, *args):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            code = tasks.main(["tasks.py", "achieve", *args])
        return code, out.getvalue()

    def rows(self, name="dev"):
        return yaml.safe_load((self.file.parent / f"{name}.yaml").read_text(encoding="utf-8"))["tasks"]

    def test_adds_a_done_task_and_keeps_the_rest(self):
        code, out = self.run_cli("DEV-1", "Search works", "--log", "Filter by name: and date")
        self.assertEqual(code, 0, out)
        got = self.rows()[-1]
        self.assertEqual((got["id"], got["status"], got["unplanned"], got["last_touched"]), ("DEV-2", "done", True, dt.date.today()))
        self.assertEqual(got["log"][0]["note"], "[実績] Filter by name: and date")
        text = self.file.read_text(encoding="utf-8")
        self.assertIn("# keep me", text)
        self.assertTrue(text.rstrip().endswith("notes: after"))
        self.assertNotIn("parent", got)

    def test_project_by_id_or_prefix_and_past_day(self):
        self.assertEqual(self.run_cli("empty", "First", "--log", "x")[0], 0)
        self.assertEqual(self.run_cli("EMP", "Another thing", "--log", "x", "--date", "2026-01-05")[0], 0)
        self.assertEqual([r["id"] for r in self.rows("empty")], ["EMP-1", "EMP-2"])
        self.assertEqual(self.rows("empty")[1]["last_touched"], dt.date(2026, 1, 5))

    def test_refuses_what_would_not_help(self):
        self.run_cli("dev", "Board shows a backlog", "--log", "x")
        before = self.file.read_text(encoding="utf-8")
        tomorrow = (dt.date.today() + dt.timedelta(days=1)).isoformat()
        for args, word in ((("dev", "Registered", "--log", "x"), "DEV-1"), (("dev", "Board shows the backlog", "--log", "x"), "DEV-2"),
                           (("dev", "No details"), "--log"), (("gone", "T", "--log", "x"), "大枠"), (("dev", "T", "--log", "x", "--date", tomorrow), "先の日付")):
            code, out = self.run_cli(*args)
            self.assertEqual(code, 1, args)
            self.assertIn(word, out)
        self.assertEqual(self.file.read_text(encoding="utf-8"), before)
        self.assertEqual(self.run_cli("dev", "Board shows the backlog", "--log", "x", "--force")[0], 0)

    def test_weekly_report_marks_and_counts_it(self):
        self.run_cli("dev", "Search works", "--log", "x")
        text = tasks._weekly_auto(self.week_end())
        self.assertIn("Search works（登録なし）", text)
        self.assertIn("1件（うち登録なし 1件）", text)

    def week_end(self):
        return dt.date.today() + dt.timedelta(days=(tasks.week_end_index() - dt.date.today().weekday()) % 7)


if __name__ == "__main__":
    unittest.main()
