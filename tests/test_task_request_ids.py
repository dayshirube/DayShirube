"""Resend-safe task writes from the phone (tools/request_ids.py, tools/parts/08_task_edit.py)."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import remote
import request_ids
import tasks
import yaml

PROJECT = """id: PROJ
name: Sample project
prefix: PROJ
tasks:
  - id: PROJ-1
    title: Existing task
    status: todo
    priority: mid
    due: null
    estimate_h: null
    next_action: First step
    waiting_for: ""
    log:
      - {date: 2026-12-01, note: created}
"""
RID = "a1b2c3d4e5f60718"
TRIAGE_TASKS = """
  - id: PROJ-2
    title: Waiting task
    status: waiting
    priority: mid
    due: 2026-12-01
    next_action: Wait
    waiting_for: "Reply"
  - id: PROJ-3
    title: Late task
    status: todo
    priority: mid
    due: 2026-12-02
    next_action: Do it
    waiting_for: ""
"""
TRIAGE = [{"id": "PROJ-2", "action": "nudge", "due": "2026-12-15"}, {"id": "PROJ-3", "action": "dropped"}]


class Workspace(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.projects = Path(self.tmp.name) / "projects"
        self.projects.mkdir()
        self.file = self.projects / "proj.yaml"
        self.file.write_text(PROJECT, encoding="utf-8")
        self.patches = [patch.object(tasks, "PROJECTS", self.projects), patch.object(tasks, "check", return_value=0)]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def tasks_in_file(self):
        return yaml.safe_load(self.file.read_text(encoding="utf-8"))["tasks"]

    def add(self, title="New task", rid=RID):
        req = {"action": "add", "project": "PROJ", "title": title}
        return tasks.task_action({**req, "request_id": rid} if rid else req)


class EditedFields(Workspace):
    def test_the_priority_shown_for_a_task_without_one_is_not_saved(self):
        self.file.write_text(PROJECT.replace("    priority: mid\n", ""), encoding="utf-8")
        self.assertEqual(len(tasks.update_task("PROJ-1", {"title": "Renamed", "priority": "mid"})["changed"]), 1)
        self.assertNotIn("priority", self.tasks_in_file()[0])
        tasks.update_task("PROJ-1", {"priority": "high"})
        tasks.update_task("PROJ-1", {"priority": "mid"})
        self.assertEqual(self.tasks_in_file()[0]["priority"], "mid")


class MeetingHistory(Workspace):
    def test_completed_task_keeps_state_across_meetings_and_resends(self):
        self.file.write_text(PROJECT.replace("status: todo", "status: done"), encoding="utf-8")
        before = self.tasks_in_file()[0]
        req = {"action": "meeting", "id": "PROJ-1", "title": "Existing task", "request_id": RID,
               "meeting": {"date": "2026-12-09", "name": "Sync", "note": "Confirmed"}}
        tasks.task_action(req)
        self.assertTrue(tasks.task_action(req)["replayed"])
        self.assertTrue(tasks.task_action({**req, "request_id": RID + "1"})["duplicate"])
        tasks.task_action({**req, "request_id": RID + "2", "meeting": {**req["meeting"], "date": "2026-12-16"}})
        after = self.tasks_in_file()[0]
        self.assertEqual(len(after["log"]), 3)
        self.assertEqual({**after, "log": after["log"][:1]}, before)

    def test_phone_only_accepts_review_fields(self):
        meeting = {"date": "2026-12-09", "name": "Sync", "note": "Confirmed"}
        for req in ({"action": "meeting", "id": "PROJ-1", "title": "Existing task", "meeting": meeting},
                    {"action": "add", "project": "PROJ", "title": "New", "check_duplicate": True, "due": None, "meeting": meeting}):
            self.assertEqual(remote._post_ok("/api/task", req), req)
            self.assertIsNone(remote._post_ok("/api/task", {**req, "status": "done"}))
            self.assertIsNone(remote._post_ok("/api/task", {**req, "meeting": {**meeting, "other": 1}}))


class ReviewedChanges(Workspace):
    def test_assignee_status_and_replay(self):
        add = dict(action="add", project="PROJ", title="Stock", assignee="A", due=None, check_duplicate=True)
        tid = tasks.task_action(remote._post_ok("/api/task", add))["id"]
        def change(action, old, new):
            return {"action": action, "id": tid, "title": "Stock", "from": old, "to": new}
        move = change("assignee", "A", "B")
        tasks.task_action(remote._post_ok("/api/task", move))
        with self.assertRaises(ValueError):
            tasks.task_action(change("assignee", "A", "C"))
        done = dict(change("status", "todo", "done"), request_id=RID)
        tasks.task_action(remote._post_ok("/api/task", done))
        with self.assertRaises(ValueError):
            tasks.task_action(change("status", "todo", "dropped"))
        with self.assertRaises(ValueError):
            tasks.task_action(change("status", "done", "dropped"))
        tasks.task_action(change("status", "done", "doing"))
        self.assertTrue(tasks.task_action(done)["replayed"])
        tasks.task_action(change("status", "doing", "dropped"))
        tasks.task_action(change("status", "dropped", "doing"))
        task = self.tasks_in_file()[-1]
        self.assertEqual((task["title"],task["assignee"],task["status"]), ("Stock","B","doing"))
        self.assertIn("A → B", task["log"][1]["note"])
        self.assertIsNone(remote._post_ok("/api/task", dict(move, fields={})))
        self.assertIsNone(remote._post_ok("/api/task", change("status","doing","invalid")))


class RequestIds(Workspace):
    def test_resent_add_returns_the_saved_task(self):
        first = self.add()
        second = self.add()
        self.assertEqual(second["id"], first["id"])
        self.assertTrue(second["replayed"])
        self.assertIsNone(second["undo"])
        self.assertEqual(len(self.tasks_in_file()), 2)
        self.assertTrue(self.tasks_in_file()[1]["log"][0]["req"].startswith(f"{RID}:"))

    def test_reused_id_with_other_payload_is_a_conflict(self):
        self.add()
        with self.assertRaises(request_ids.RequestConflict):
            self.add(title="Other task")
        self.assertEqual(len(self.tasks_in_file()), 2)

    def test_lost_response_after_commit_is_recovered(self):
        real = tasks._replace_task_file

        def commit_then_drop(path, content):
            real(path, content)
            raise ConnectionResetError("response lost")

        with patch.object(tasks, "_replace_task_file", commit_then_drop), self.assertRaises(ConnectionResetError):
            self.add()
        again = self.add()
        self.assertTrue(again["replayed"])
        self.assertEqual(len(self.tasks_in_file()), 2)

    def test_crash_before_commit_writes_nothing_and_retry_applies(self):
        with patch.object(tasks, "_replace_task_file", side_effect=OSError("disk")), self.assertRaises(OSError):
            self.add()
        self.assertEqual(len(self.tasks_in_file()), 1)
        self.assertNotIn("replayed", self.add())
        self.assertEqual(len(self.tasks_in_file()), 2)

    def test_resent_update_logs_once(self):
        req = {"action": "update", "id": "PROJ-1", "fields": {"next_action": "Second step"}, "request_id": RID}
        first = tasks.task_action(req)
        self.assertTrue(first["undo"])
        second = tasks.task_action(req)
        self.assertTrue(second["replayed"])
        log = self.tasks_in_file()[0]["log"]
        self.assertEqual(len(log), 2)
        self.assertEqual(sum("req" in e for e in log), 1)
        self.assertEqual(second["changed"], [log[1]["note"]])

    def test_without_id_nothing_changes(self):
        self.add(rid=None)
        self.add(rid=None)
        added = self.tasks_in_file()[1:]
        self.assertEqual(len(added), 2)
        self.assertTrue(all("req" not in e for t in added for e in t["log"]))

    def test_internal_marker_is_ignored_in_task_payloads(self):
        fields = {"next_action": "Second step"}
        tasks.task_action({"action": "update", "id": "PROJ-1", "fields": fields, "_req_marker": RID})
        tasks.task_action({"action": "add", "project": "PROJ", "title": "New task", "_req_marker": RID})
        self.assertTrue(all("req" not in entry for task in self.tasks_in_file() for entry in task["log"]))

    def test_invalid_id_is_rejected(self):
        for bad in ("short", "has space 123456", "x" * 65, 12345678):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.add(rid=bad)
        self.assertEqual(len(self.tasks_in_file()), 1)


class TriageIds(Workspace):
    def setUp(self):
        super().setUp()
        self.file.write_text(PROJECT + TRIAGE_TASKS, encoding="utf-8")

    def triage(self, items=TRIAGE):
        return tasks.task_action({"action": "triage", "items": items, "request_id": RID})

    def marks(self):
        return {t["id"]: sum("req" in e for e in t.get("log") or []) for t in self.tasks_in_file()}

    def test_resent_triage_is_replayed(self):
        first = self.triage()
        self.assertTrue(first["undo"])
        log_after_first = self.file.read_text(encoding="utf-8")
        second = self.triage()
        self.assertTrue(second["replayed"])
        self.assertEqual(second["done"], ["PROJ-2", "PROJ-3"])
        self.assertEqual(self.file.read_text(encoding="utf-8"), log_after_first)
        self.assertEqual(self.marks(), {"PROJ-1": 0, "PROJ-2": 1, "PROJ-3": 1})

    def test_resend_finishes_a_triage_cut_short(self):
        real, calls = tasks._replace_task_file, []

        def die_on_third_write(path, content):   # nudge = due update + nudge log, then the drop
            calls.append(1)
            if len(calls) == 3:
                raise SystemExit("process died")
            real(path, content)

        with patch.object(tasks, "_replace_task_file", die_on_third_write), self.assertRaises(SystemExit):
            self.triage()
        self.assertEqual(self.marks()["PROJ-2"], 1)
        self.assertEqual(self.marks()["PROJ-3"], 0)
        again = self.triage()
        self.assertNotIn("replayed", again)
        by = {t["id"]: t for t in self.tasks_in_file()}
        self.assertEqual(sum("催促" in e["note"] for e in by["PROJ-2"]["log"]), 1)
        self.assertEqual(by["PROJ-3"]["status"], "dropped")
        self.assertEqual(self.marks(), {"PROJ-1": 0, "PROJ-2": 1, "PROJ-3": 1})

    def test_reused_id_with_other_items_is_a_conflict(self):
        self.triage()
        with self.assertRaises(request_ids.RequestConflict):
            self.triage([{"id": "PROJ-3", "action": "done"}])


class MemoIds(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        root = Path(self.tmp.name)
        (root / "data" / "memos").mkdir(parents=True)
        (root / ".bridge").mkdir()
        self.patches = [patch.object(tasks, "MEMO_DIR", root / "data" / "memos"), patch.object(tasks, "GEN", root / ".bridge"),
                        patch.object(tasks, "DATA", root / "data")]
        for p in self.patches:
            p.start()
        self.dir = root / "data" / "memos"

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def save(self, text="Note from the phone", rid=RID):
        return tasks.memo_action({"action": "save", "title": "Phone", "text": text, "request_id": rid})

    def test_resent_memo_is_saved_once(self):
        first = self.save()
        second = self.save()
        self.assertEqual(second["id"], first["id"])
        self.assertTrue(second["replayed"])
        self.assertEqual(len(list(self.dir.glob("*.md"))), 1)
        self.assertNotIn("request", tasks.memo_visible_meta(tasks.read_memo(self.dir / f"{first['id']}.md")["meta"]))

    def test_reused_id_with_other_text_is_a_conflict(self):
        self.save()
        with self.assertRaises(request_ids.RequestConflict):
            self.save(text="Different")
        self.assertEqual(len(list(self.dir.glob("*.md"))), 1)

    def test_id_only_for_new_memos(self):
        with self.assertRaises(ValueError):
            tasks.memo_action({"action": "save", "id": "2026-12-13_1000", "text": "x", "request_id": RID})


class RemoteFilter(unittest.TestCase):
    def test_request_id_passes_only_when_valid(self):
        add = {"action": "add", "project": "PROJ", "title": " New "}
        self.assertEqual(remote._post_ok("/api/task", {**add, "request_id": RID})["request_id"], RID)
        self.assertNotIn("request_id", remote._post_ok("/api/task", add))
        self.assertIsNone(remote._post_ok("/api/task", {**add, "request_id": "bad id"}))
        upd = {"action": "update", "id": "PROJ-1", "fields": {"next_action": "x"}, "request_id": RID}
        self.assertEqual(remote._post_ok("/api/task", upd)["request_id"], RID)
        tri = {"action": "triage", "items": [{"id": "PROJ-3", "action": "done"}], "request_id": RID}
        self.assertEqual(remote._post_ok("/api/task", tri)["request_id"], RID)
        memo = {"action": "save", "title": "t", "text": "x", "request_id": RID}
        self.assertEqual(remote._post_ok("/api/memo", memo)["request_id"], RID)
        self.assertIsNone(remote._post_ok("/api/memo", {**memo, "request_id": "bad id"}))


if __name__ == "__main__":
    unittest.main()
