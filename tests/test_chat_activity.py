from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_activity


class ChatActivity(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.recorder = chat_activity.Recorder(self.directory)
        self.titles = {"session-a": "テストの修正"}
        self.job = {"proc": SimpleNamespace(pid=101), "agent": "claude", "session": "session-a", "native": "native-a",
                    "activity_started": 1000, "activity_exe": "/bin/claude", "activity_model": "sonnet",
                    "cwd": "/work", "events": [{"k": "init"}], "user_request": "会話の本文"}

    def read(self, at=None, now=1005):
        return chat_activity.query(self.directory, at=at, now=now, own="here")

    def publish(self, now):
        self.recorder.publish([chat_activity.entry("here", self.job)], self.titles, now=now)

    def test_one_write_per_snapshot_and_no_write_until_heartbeat(self):
        create = chat_activity.NamedTemporaryFile
        writes = []

        def track(**kwargs):
            file = create(**kwargs)
            write = file.write
            file.write = lambda text: writes.append(len(text)) or write(text)
            return file

        with patch.object(chat_activity, "NamedTemporaryFile", track):
            self.publish(1001)
            self.publish(1002)
            self.assertEqual(len(writes), 1)
            self.publish(1001 + chat_activity.HEARTBEAT)
            self.assertEqual(len(writes), 2)
        self.assertEqual(self.read()["active"][0]["title"], self.titles["session-a"])

    def test_current_activity_and_privacy_of_tool_inputs(self):
        self.job["events"] += [{"k": "tool", "name": "Edit", "text": "秘密の引数"},
                               {"k": "tool", "name": "Read", "sub": "child"}]
        self.job["approvals"] = SimpleNamespace(pending={"edit": True})
        self.publish(1002)
        result = self.read()
        self.assertEqual(result["status"], "live")
        current, = result["active"]
        self.assertEqual((current["title"], current["agent"], current["model"], current["phase"], current["tool"]),
                         ("テストの修正", "claude", "sonnet", "approval", "Edit"))
        self.assertEqual((current["pid"], current["self"]), (101, True))
        snapshot = (self.directory / chat_activity.FILENAME).read_text()
        self.assertNotIn("会話の本文", snapshot)
        self.assertNotIn("秘密の引数", snapshot)

    def test_query_by_time_across_a_claude_to_codex_handoff(self):
        self.publish(1001)
        exhausted = chat_activity.entry("here", self.job, ended=1004)
        self.job.update(proc=SimpleNamespace(pid=102), agent="codex", native="native-b", activity_started=1004,
                        activity_exe="/bin/codex", activity_model=None, events=[{"k": "tool", "name": "Bash"}])
        self.recorder.publish([exhausted, chat_activity.entry("here", self.job)], self.titles, now=1005)
        during, = self.read(at=1003)["active"]
        self.assertEqual((during["agent"], during["phase"]), ("claude", "think"))
        self.assertEqual([r["agent"] for r in self.read(at=1004)["active"]], ["codex"])
        during, = self.read(at=1005)["active"]
        self.assertEqual((during["agent"], during["phase"], during["pid"]), ("codex", "tool", 102))
        self.assertEqual(self.read()["recent"][0]["agent"], "claude")

    def test_stale_snapshot_and_server_restart(self):
        self.assertEqual(self.read()["status"], "unavailable")
        self.publish(1002)
        stale = self.read(now=1030)
        self.assertEqual((stale["status"], stale["active"]), ("stale", []))
        self.recorder = chat_activity.Recorder(self.directory)
        self.recorder.publish([], {}, now=1031)
        recovered = self.read(now=1031)
        self.assertEqual((recovered["status"], recovered["active"]), ("live", []))
        self.assertTrue(recovered["recent"][0]["interrupted"])
        self.assertEqual(self.read(at=1001, now=1031)["active"][0]["agent"], "claude")
        self.assertEqual(self.read(at=1003, now=1031)["active"], [])
