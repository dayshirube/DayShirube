"""Operation history uses the ledger for long-lived records and never replays actions."""
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import ai_history as history
import chat_approve
import decision_ledger as ledger


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.data = self.root / "data"
        self.data.mkdir()
        self.enterContext(patch.dict(os.environ))
        self.job = {}
        self.turn = history.Turn(self.root, self.job, os.environ, "job1", "claude", "private input", None, None)
        self.turn.bind("thread", "native")

    def read(self):
        return history.snapshot(self.root)

    def test_handoff_and_simultaneous_requests(self):
        with patch("time.time", return_value=time.time()):
            ledger.add(self.data, "first", project="test")
            history.Turn(self.root, self.job, os.environ, "job1", "codex", "handoff", "native2", "thread", self.turn)
            ledger.add(self.data, "second", project="test")
            history.Turn(self.root, {}, os.environ, "job2", "codex", "private input", "native3", "other")
            ledger.add(self.data, "third", project="test")
            a, b, c = self.read()["decisions"]
        self.assertEqual([r["history"]["request"] for r in (a,b,c)], ["job1","job1","job2"])
        self.assertNotEqual(a["history"]["segment"], b["history"]["segment"])
        self.assertEqual(b["history"]["agent"], "codex")
        parts = [({"native":"native"}, "", [{"role":"user", "text":"private input"}])]
        self.assertEqual(history.source(self.data, b["id"], lambda _: parts)["text"], "private input")
        self.assertIsNone(history.source(self.data, b["id"], lambda _: [])["text"])
        self.assertIsNone(history.source(self.data, b["id"], lambda _: parts * 2)["text"])

    def test_replace_conflict_withdraw_and_legacy(self):
        ledger.save(self.data, [{"id":"D-001","project":"test","date":"2025-01-01","text":"legacy"}])
        old = self.read()["decisions"][0]
        self.assertNotIn("history", old)
        history.change(self.root, dict(old, action="history-replace", text="new"))
        with self.assertRaises(ValueError):
            history.change(self.root, dict(old, action="history-drop"))
        current = self.read()["decisions"][1]
        self.assertEqual(current["history"]["agent"], "PC")
        history.change(self.root, dict(current, action="history-drop"))
        self.assertFalse(ledger.active(ledger.load(self.data)))
        self.assertNotIn("new", ledger.brief(self.data, "test", "decision"))

    def test_retention_and_permissions(self):
        ledger.add(self.data, "private decision", project="test")
        db = self.root / ".bridge/ai_history.sqlite3"
        if os.name == "posix":
            self.assertEqual(db.stat().st_mode & 0o777, 0o600)
        for text in (b"private input", b"private decision"):
            self.assertNotIn(text, db.read_bytes())
        last = self.read()["events"][-1]["at"]
        with patch("time.time", return_value=last + history.RETENTION):
            history.purge(self.root)
            self.assertEqual(self.read()["events"], [])
        self.assertEqual(self.read()["events"], [])
        self.assertEqual(self.read()["decisions"][0]["history"]["thread"], "thread")

    def test_interruption_and_duplicate_notifications(self):
        for _ in range(2):
            self.turn.approval("a", "pending")
            self.turn.approval("a", "allowed", via="pc")
        self.turn.approval("b", "pending")
        self.assertEqual([e["state"] for e in self.read()["events"]], ["started","allowed","unknown"])
        self.assertEqual(history.snapshot(self.root, {"job1"})["events"][-1]["state"], "pending")

    def test_provenance_survives_interrupted_event_and_storage_failure(self):
        row, _ = ledger.add(self.data, "go", project="test")
        with history._db(self.root) as db:
            db.execute("DELETE FROM events WHERE id=?", (row["history"]["op"]+":end",))
        self.assertEqual(self.read()["events"][0]["state"], "success")
        self.assertNotIn("ref", self.read()["decisions"][0]["history"])
        with patch("ai_history._db", side_effect=OSError):
            self.turn.approval("blocked", "denied")
            self.assertTrue(self.read()["warning"])
            self.assertEqual(len(self.read()["decisions"]), 1)

    def test_approval_sources_without_payload(self):
        queue = chat_approve.Approvals(lambda _: ready.set(), remember_scope=("temp",))
        queue.history = self.turn.approval
        self.addCleanup(chat_approve.forget_approvals)
        for name, allow, via in (("a",False,"phone"), ("b",True,"pc")):
            ready = threading.Event()
            args = ("Bash",{"command":"git push private-argument"})
            worker = threading.Thread(target=queue.request, args=args, kwargs={"identity":(name,)},daemon=True)
            worker.start()
            self.assertTrue(ready.wait(2))
            queue.answer(queue.latest_waiting(), allow, via=via, remember=allow)
            worker.join(2)
        queue.request(*args, identity=("b",))
        with patch.object(chat_approve,"WAIT_SECONDS",0):
            queue.request(*args)
        events = self.read()["events"]
        self.assertEqual([e["state"] for e in events], ["started","denied","started","allowed","reused","started","expired"])
        self.assertEqual(events[1]["via"], "phone")
        self.assertEqual(events[3]["via"], "pc")
        self.assertEqual(events[4]["prior"], events[3]["op"])
        self.assertIn("send", events[0]["effects"])
        self.assertNotIn("private-argument", json.dumps(events))

    def test_opt_out_and_partial_failure(self):
        with history.operation(self.root, "worklog", "DEV-1"):
            pass
        with self.assertRaises(ValueError):
            ledger.add(self.data, "x"*500, project="test")
        off = history.Turn(self.root, {}, os.environ, "off", "codex", "記録しないで", None, None)
        off.approval("private", "pending")
        with self.assertRaises(ValueError):
            ledger.add(self.data, "private", project="test")
        self.assertEqual([e["state"] for e in self.read()["events"]], ["started","success","started","failed"])
        self.assertFalse(self.read()["decisions"])
