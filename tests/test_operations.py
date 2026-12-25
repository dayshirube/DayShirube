"""History of screen operations: taking one back leaves everything that changed later (tools/operations.py)."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import operations
import tasks
import yaml

PROJECT = """id: PROJ
name: Sample
prefix: PROJ
tasks:
  # first group
  - id: PROJ-1
    title: One
    status: todo
    priority: mid
    due: 2026-12-10
    estimate_h: null
    next_action: Start
    waiting_for: ""
    last_touched: 2026-12-01
    log:
      - {date: 2026-12-01, note: created}

  - id: PROJ-2
    title: Two
    status: todo
    priority: mid
    due: null
    next_action: Start
    waiting_for: ""
    last_touched: 2026-12-01
"""


class OperationsTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.projects = root / "data" / "projects"
        self.projects.mkdir(parents=True)
        self.file = self.projects / "proj.yaml"
        self.file.write_text(PROJECT, encoding="utf-8")
        for p in (patch.object(tasks, "ROOT", root), patch.object(tasks, "GEN", root / ".bridge"), patch.object(tasks, "PROJECTS", self.projects),
                  patch.object(tasks, "check", return_value=0), patch.object(tasks, "_OPERATIONS", None), patch.object(tasks, "_UNDO", {})):
            p.start()
            self.addCleanup(p.stop)

    def do(self, path, req, call):
        res = call()
        tasks.operation_record(path, req, res)
        return res["undo"]

    def status(self, tid, to, **kw):
        return self.do("/api/status", {}, lambda: tasks.set_status(tid, to, **kw))

    def edit(self, tid, **fields):
        return self.do("/api/task", {"action": "update"}, lambda: tasks.update_task(tid, fields))

    def ops(self):
        return tasks.operations_store().recent()

    def task(self, tid):
        return next((t for t in yaml.safe_load(self.file.read_text(encoding="utf-8"))["tasks"] if t["id"] == tid), None)

    def test_pick_for_the_next_column(self):
        undo = self.edit("PROJ-1", next_up=True)
        self.assertIs(self.task("PROJ-1")["next_up"], True)
        self.assertEqual(tasks.update_task("PROJ-1", {"next_up": True})["changed"], [])
        tasks.operation_undo_token(undo, None)
        self.assertNotIn("next_up", self.task("PROJ-1"))
        # The pick goes away once the task is no longer todo, and comes back only when asked for
        self.edit("PROJ-1", next_up=True)
        self.status("PROJ-1", "doing")
        self.assertNotIn("next_up", self.task("PROJ-1"))
        self.status("PROJ-1", "todo")
        self.assertNotIn("next_up", self.task("PROJ-1"))
        self.status("PROJ-1", "doing")
        self.status("PROJ-1", "todo", next_up=True)
        self.assertIs(self.task("PROJ-1")["next_up"], True)
        self.edit("PROJ-1", next_up=False)
        self.assertNotIn("next_up", self.task("PROJ-1"))

    def test_changes_pressed_by_the_ai_are_marked(self):
        with patch.dict(tasks.CHAT_JOBS, {"job1": {"session": "s1", "title": "Weekly plan"}}):
            for job in (None, "job1", "gone"):
                res = tasks.update_task("PROJ-1", {"title": f"By {job}"})
                tasks.operation_record("/api/task", {"action": "update"}, res, job)
        gone, ai, own = self.ops()
        self.assertNotIn("by", own)
        self.assertEqual((ai["by"], ai["session"], ai["chat"]), ("ai", "s1", "Weekly plan"))
        self.assertEqual((gone["by"], gone["session"]), ("ai", ""))   # the server restarted meanwhile
        tasks.operation_switch(gone["op"], undone=True)
        self.assertEqual(self.ops()[0]["by"], "ai")

    def test_undo_and_redo_are_exact_when_nothing_else_changed(self):
        self.status("PROJ-1", "waiting", waiting_for="Reply")
        after = self.file.read_text(encoding="utf-8")
        op, = self.ops()
        self.assertEqual((op["kind"], op["id"], op["title"], op["changes"][0]), ("status", "PROJ-1", "One", {"key": "status", "from": "todo", "to": "waiting"}))
        tasks.operation_switch(op["op"], undone=True)
        self.assertEqual(self.file.read_text(encoding="utf-8"), PROJECT)
        self.assertTrue(self.ops()[0]["undone"])
        tasks.operation_switch(op["op"], undone=True)   # a second press changes nothing
        self.assertEqual(self.file.read_text(encoding="utf-8"), PROJECT)
        tasks.operation_switch(op["op"], undone=False)
        self.assertEqual(self.file.read_text(encoding="utf-8"), after)

    def test_later_changes_to_the_same_and_other_tasks_stay(self):
        self.status("PROJ-1", "doing")
        self.edit("PROJ-1", due="2026-12-24")
        self.status("PROJ-2", "done")
        first = self.ops()[-1]
        tasks.operation_switch(first["op"], undone=True)
        one, two = self.task("PROJ-1"), self.task("PROJ-2")
        self.assertEqual((one["status"], str(one["due"]), two["status"]), ("todo", "2026-12-24", "done"))
        self.assertEqual(len(one["log"]), 2)   # created, and the due date: the entry of the undone change is gone
        tasks.operation_switch(first["op"], undone=False)
        self.assertEqual((self.task("PROJ-1")["status"], str(self.task("PROJ-1")["due"])), ("doing", "2026-12-24"))

    def test_the_same_field_changed_later_is_not_overwritten(self):
        self.edit("PROJ-1", due="2026-12-20", priority="high")
        self.edit("PROJ-1", due="2026-12-24")
        now = self.file.read_text(encoding="utf-8")
        old = self.ops()[-1]
        with self.assertRaises(RuntimeError):
            tasks.operation_switch(old["op"], undone=True)
        self.assertEqual(self.file.read_text(encoding="utf-8"), now)
        self.assertFalse(self.ops()[-1]["undone"])

    def test_toast_undo_works_after_another_writer_and_after_a_restart(self):
        token = self.edit("PROJ-1", priority="high")
        self.file.write_text(self.file.read_text(encoding="utf-8").replace("title: Two", "title: Second"), encoding="utf-8")
        tasks.operation_undo_token(token)
        self.assertEqual((self.task("PROJ-1")["priority"], self.task("PROJ-2")["title"]), ("mid", "Second"))
        self.assertTrue(self.ops()[0]["undone"])
        token = self.edit("PROJ-1", priority="high")
        tasks._UNDO.clear()
        tasks.operation_undo_token(token)
        self.assertEqual(self.task("PROJ-1")["priority"], "mid")

    def test_added_task_goes_only_while_untouched(self):
        self.do("/api/task", {"action": "add"}, lambda: tasks.add_task({"project": "PROJ", "title": "Three"}))
        op, = self.ops()
        self.assertEqual((op["kind"], op["title"]), ("add", "Three"))
        self.status("PROJ-1", "done")
        tasks.operation_switch(op["op"], undone=True)
        self.assertIsNone(self.task(op["id"]))
        self.assertEqual(self.task("PROJ-1")["status"], "done")
        tasks.operation_switch(op["op"], undone=False)
        self.assertEqual(self.task(op["id"])["title"], "Three")
        self.status(op["id"], "doing")
        with self.assertRaises(RuntimeError):
            tasks.operation_switch(op["op"], undone=True)

    def test_first_log_entry_keeps_what_others_logged_after_it(self):
        self.status("PROJ-2", "doing")   # writes `log:` and its first entry
        lines = self.file.read_text(encoding="utf-8").split("\n")
        start, end, indent = tasks._find_task_block(lines, "PROJ-2")
        tasks._log_append(lines, start, end, indent, "2026-12-22", "logged by the AI")
        self.file.write_text("\n".join(lines), encoding="utf-8")
        op = self.ops()[0]["op"]
        tasks.operation_switch(op, undone=True)
        self.assertEqual((self.task("PROJ-2")["status"], [e["note"] for e in self.task("PROJ-2")["log"]]), ("todo", ["logged by the AI"]))
        tasks.operation_switch(op, undone=False)
        self.assertEqual((self.task("PROJ-2")["status"], len(self.task("PROJ-2")["log"])), ("doing", 2))

    def test_last_touched_moved_by_a_later_writer_does_not_block(self):
        self.status("PROJ-2", "doing")
        op = self.ops()[0]["op"]
        text = self.file.read_text(encoding="utf-8")
        today = str(self.task("PROJ-2")["last_touched"])
        self.file.write_text(text.replace(f"last_touched: {today}", "last_touched: 2030-01-01"), encoding="utf-8")
        for undone, status, entries in ((True, "todo", 0), (False, "doing", 1)):
            tasks.operation_switch(op, undone=undone)
            task = self.task("PROJ-2")
            self.assertEqual((task["status"], len(task.get("log") or []), str(task["last_touched"])), (status, entries, "2030-01-01"))

    def test_first_task_of_an_empty_project(self):
        empty = "id: PROJ\nname: Sample\nprefix: PROJ\ntasks: []\n"
        self.file.write_text(empty, encoding="utf-8")
        self.do("/api/task", {"action": "add"}, lambda: tasks.add_task({"project": "PROJ", "title": "First"}))
        op, = self.ops()
        self.assertEqual((op["kind"], op["title"], bool(op["id"])), ("add", "First", True))
        tasks.operation_switch(op["op"], undone=True)
        self.assertEqual(self.file.read_text(encoding="utf-8"), empty)

    def test_a_result_that_fails_the_check_is_rolled_back(self):
        self.status("PROJ-1", "doing")
        now = self.file.read_text(encoding="utf-8")
        with patch.object(tasks, "check", return_value=1), self.assertRaises(RuntimeError):
            tasks.operation_switch(self.ops()[0]["op"], undone=True)
        self.assertEqual(self.file.read_text(encoding="utf-8"), now)
        self.assertFalse(self.ops()[0]["undone"])

    def test_only_touched_blocks_are_kept_and_old_rows_go(self):
        self.status("PROJ-1", "doing")
        store = tasks.operations_store()
        saved = store.get(oid=self.ops()[0]["op"])
        self.assertEqual([t["id"] for t in saved["files"][0]["tasks"]], ["PROJ-1"])
        self.assertEqual(store.file.stat().st_mode & 0o777, 0o600)
        store.add("t", {"kind": "status"}, [], now=saved["at"] + operations.KEEP_SECONDS + 60)
        self.assertIsNone(store.get(oid=saved["id"]))

    def test_daily_plan_text(self):
        before = "# Day\n\n| 09:00-10:00 | A |\n| 10:00-11:00 | B |\n| 11:00-12:00 | C |\n"
        after = before.replace("| B |", "| B2 |")
        change = operations.capture("data/daily/2026-12-22.md", before, after)
        later = after.replace("| C |", "| C2 |")
        self.assertEqual(operations.apply(change, later, undo=True), later.replace("| B2 |", "| B |"))
        with self.assertRaises(operations.Conflict):
            operations.apply(change, after.replace("| B2 |", "| B3 |"), undo=True)
        made = operations.capture("data/daily/2026-12-23.md", None, before)
        self.assertIsNone(operations.apply(made, before, undo=True))
        with self.assertRaises(operations.Conflict):
            operations.apply(made, after, undo=True)


if __name__ == "__main__":
    unittest.main()
