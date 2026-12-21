"""The list behind the right edge panel: running work and conversations that ended today (tools/work_now.py)."""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_activity
import spare_queue
import work_now


def row(job, session, started, ended=None, phase="tool"):
    return {"job": job, "session": session, "native_session": session, "agent": "claude", "model": None, "cwd": "/work",
            "pid": 1, "executable": "claude", "started": started, "ended": ended, "phase": phase, "tool": "Read"}


class WorkNowTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.gen = Path(folder.name)
        self.noon = dt.datetime.now().replace(hour=12, minute=0, second=0, microsecond=0).timestamp()

    def publish(self, *rows):
        chat_activity.Recorder(self.gen).publish(rows, {"a": "Plan", "b": "Notes"}, now=self.noon)

    def test_one_row_per_conversation_and_only_today(self):
        n = self.noon
        self.publish(row("j1", "a", n - 60), row("j0", "a", n - 900, n - 600), row("j2", "b", n - 500, n - 400),
                     row("j3", "b", n - 300, n - 200), row("j4", "c", n - 15 * 3600, n - 13 * 3600))
        data = work_now.snapshot(self.gen, n)
        self.assertEqual([(r["id"], r["title"], r["phase"], r["tool"]) for r in data["active"]], [("j1", "Plan", "tool", "Read")])
        self.assertEqual(data["active"][0]["started"], n - 60)
        self.assertEqual([r["id"] for r in data["recent"]], ["j3"])

    def test_many_runs_of_one_conversation_do_not_push_out_the_others(self):
        n = self.noon
        self.publish(*[row(f"j{i}", "a", n - 100 - i, n - 50 - i) for i in range(30)], row("old", "b", n - 3000, n - 2000))
        self.assertEqual([r["id"] for r in work_now.snapshot(self.gen, n)["recent"]], ["j0", "old"])

    def test_scheduled_ai_and_spare_work(self):
        at = dt.datetime.fromtimestamp(self.noon)
        manager = SimpleNamespace(running={"morning": None, "chat:morning": None}, list=lambda: [{"id": "morning", "name": "Morning"}],
                                  inbox=lambda: [{"bot": "morning", "state": "running", "at": at.isoformat()}])
        queue = SimpleNamespace(running=lambda: True, running_items=lambda: [
            {"id": 3, "message": "Check\nthe docs", "ran_by": "codex", "started": self.noon}])
        active = work_now.snapshot(self.gen, self.noon, manager=manager, queue=queue)["active"]
        self.assertEqual([(r["kind"], r["id"], r["title"], r["started"]) for r in active],
                         [("bot", "morning", "Morning", self.noon), ("spare", "3", "Check the docs", self.noon)])

    def test_spare_queue_lists_what_it_runs(self):
        queue = spare_queue.Spare(self.gen, binaries=None, quotas=None, folders=lambda: [], chats_running=lambda: False)
        with queue._db() as db, db:
            db.execute("INSERT INTO items(message, kind, folder, agent, created, state, ran_by, started) "
                       "VALUES ('Look', 'web', '', 'auto', 1, 'running', 'codex', 2)")
        self.assertEqual(queue.running_items(), [{"id": 1, "message": "Look", "ran_by": "codex", "started": 2.0}])


if __name__ == "__main__":
    unittest.main()
