"""Looking after the backlog: which tasks come up, the AI's suggestions, and applying the person's choice."""
from contextlib import redirect_stderr, redirect_stdout
import datetime as dt
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import backlog_review
import tasks
import yaml

OLD = (dt.date.today() - dt.timedelta(days=20)).isoformat()
NOW = dt.date.today().isoformat()


def task(tid, touched=OLD, **more):
    return {"id": tid, "title": f"Task {tid}", "status": "todo", "priority": "mid", "next_action": "Look", "last_touched": touched,
            "log": [{"date": touched, "note": "added"}], **more}


class BacklogReview(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        projects = root / "data" / "projects"
        projects.mkdir(parents=True)
        self.root, self.file = root, projects / "dev.yaml"
        self.write([task("DEV-1"), task("DEV-2"), task("DEV-3"), task("DEV-4"), task("DEV-5"), task("DEV-6", NOW)])
        (root / "data" / "profile.yaml").write_text("{}\n", encoding="utf-8")
        for name, value in (("ROOT", root), ("DATA", root / "data"), ("GEN", root / ".bridge"), ("PROJECTS", projects),
                            ("WEEKLY_DIR", root / "data" / "weekly"), ("CLAUDE_HOME", root / "claude")):
            self.enterContext(patch.object(tasks, name, value))
        self.enterContext(patch("codex_stats.codex_home", return_value=root / "codex"))

    def write(self, rows):
        self.file.write_text("id: dev\nprefix: DEV\nname: Dev\nstatus: active\ntasks:\n" + "".join(
            "  - " + "\n    ".join(yaml.safe_dump(r, allow_unicode=True, sort_keys=False).strip().split("\n")) + "\n" for r in rows), encoding="utf-8")

    def rows(self):
        return {t["id"]: t for t in yaml.safe_load(self.file.read_text(encoding="utf-8"))["tasks"]}

    def cli(self, *args):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            code = tasks.main(["tasks.py", "backlog", *args])
        return code, out.getvalue()

    def propose(self, *rows):
        path = self.root / "in.json"
        path.write_text(json.dumps(rows), encoding="utf-8")
        return self.cli("propose", "--from", str(path))

    def old(self):
        found = backlog_review.candidates(tasks.load_projects(), backlog_review.load(tasks.DATA)["kept"], dt.date.today())
        return [x["task"]["id"] for x in found]

    def test_only_old_tasks_without_a_decision_come_up(self):
        self.write([task("DEV-1"), task("DEV-2", next_up=True), task("DEV-3", due="2099-01-01"), task("DEV-4", kind="long-term"),
                    task("DEV-5", status="doing"), task("DEV-6", NOW), task("DEV-7"), task("DEV-8", NOW, parent="DEV-7")])
        self.assertEqual(self.old(), ["DEV-1"])
        code, out = self.cli()
        self.assertEqual(code, 0)
        self.assertIn("DEV-1", out)
        self.assertNotIn("DEV-7", out)
        self.assertIn("propose --from", out)

    def test_suggestions_change_no_task_and_bad_ones_are_refused(self):
        before = self.file.read_text(encoding="utf-8")
        for bad in ([{"id": "DEV-9", "action": "keep", "why": "x"}], [{"id": "DEV-1", "action": "move", "why": "x"}], [{"id": "DEV-1", "action": "drop"}],
                    [{"id": "DEV-1", "action": "split", "why": "x", "parts": [{"title": "One", "next_action": "Go"}]}],
                    [{"id": "DEV-1", "action": "keep", "why": "x"}] * 2):
            code, out = self.propose(*bad)
            self.assertEqual(code, 1, out)
        self.assertFalse((tasks.DATA / "backlog_review.json").exists())
        code, out = self.propose({"id": "DEV-1", "action": "drop", "why": "Covered by DEV-6"})
        self.assertEqual(code, 0, out)
        self.assertEqual(self.file.read_text(encoding="utf-8"), before)
        shown = tasks.app_payload()["backlog_review"]
        self.assertEqual(([x["id"] for x in shown["items"]], shown["old"]), (["DEV-1"], 4))
        self.assertFalse(tasks.backlog_routine()["needed"](), "nothing new starts while suggestions wait")

    def test_the_choice_is_applied_at_once_and_taken_back_at_once(self):
        before = self.file.read_text(encoding="utf-8")
        self.assertEqual(self.propose(
            {"id": "DEV-1", "action": "next", "why": "w", "next_action": "Write the test: first"}, {"id": "DEV-2", "action": "keep", "why": "w"},
            {"id": "DEV-3", "action": "drop", "why": "w"}, {"id": "DEV-4", "action": "done", "why": "w"},
            {"id": "DEV-5", "action": "split", "why": "w", "parts": [{"title": "A", "next_action": "a"}, {"title": "B", "next_action": "b"}]})[0], 0)
        res = tasks.task_action({"action": "backlog", "items": [{"id": "DEV-1", "action": "next"}, {"id": "DEV-2", "action": "keep"},
                                 {"id": "DEV-3", "action": "keep"}, {"id": "DEV-4", "action": "done"}, {"id": "DEV-5", "action": "split"}]})
        got = self.rows()
        self.assertEqual((got["DEV-1"]["next_up"], got["DEV-1"]["next_action"]), (True, "Write the test: first"))
        self.assertEqual([got[i]["status"] for i in ("DEV-2", "DEV-3", "DEV-4", "DEV-5")], ["todo", "todo", "done", "todo"], "the person's choice wins")
        self.assertEqual([(got[i]["title"], got[i]["parent"], got[i]["next_action"]) for i in ("DEV-7", "DEV-8")], [("A", "DEV-5", "a"), ("B", "DEV-5", "b")])
        self.assertEqual(backlog_review.load(tasks.DATA)["items"], [])
        self.assertEqual(self.old(), [], "kept tasks rest, and a task that was split has fresh children")
        tasks.undo(res["undo"])
        self.assertEqual(self.file.read_text(encoding="utf-8"), before)

    def test_nothing_is_written_when_one_choice_fails(self):
        self.propose({"id": "DEV-1", "action": "drop", "why": "w"}, {"id": "DEV-2", "action": "keep", "why": "w"})
        before = self.file.read_text(encoding="utf-8")
        for choice in ([{"id": "DEV-1", "action": "drop"}, {"id": "DEV-2", "action": "split"}], [{"id": "DEV-6", "action": "drop"}], [], [{"id": "DEV-1", "action": "x"}]):
            with self.assertRaises(ValueError):
                tasks.task_action({"action": "backlog", "items": choice})
        self.assertEqual(self.file.read_text(encoding="utf-8"), before)
        self.assertEqual(len(backlog_review.load(tasks.DATA)["items"]), 2)

    def test_the_next_column_does_not_overflow(self):
        self.write([task("DEV-1"), task("DEV-2")] + [task(f"DEV-{i}", next_up=True) for i in range(3, 7)])
        self.assertEqual(self.propose({"id": "DEV-1", "action": "next", "why": "w"}, {"id": "DEV-2", "action": "next", "why": "w"})[0], 1)
        self.assertEqual(self.propose({"id": "DEV-1", "action": "next", "why": "w"}, {"id": "DEV-2", "action": "keep", "why": "w"})[0], 0)
        with self.assertRaises(ValueError):
            tasks.task_action({"action": "backlog", "items": [{"id": "DEV-1", "action": "next"}, {"id": "DEV-2", "action": "next"}]})


if __name__ == "__main__":
    unittest.main()
