"""The model, effort and speed picked for a conversation are kept with it, so any window or device can show them again."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks


class ChatChoice(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        for name, value in {"DATA": self.root, "GEN": self.root / ".bridge", "CHAT_SESSIONS": self.root / "sessions.json",
                            "CHAT_JOBS": {}, "claude_sessions": lambda: []}.items():
            self.enterContext(patch.object(tasks, name, value))

    def send(self, session=None, **fields):
        def launch(message, session, *_args, **_kwargs):
            tasks.CHAT_JOBS["job"] = {"done": False, "session": session, "native": session, "title": "Question",
                                      "cwd": str(self.root), "agent": "codex"}
            return "job"
        with patch.object(tasks, "chat_start", side_effect=launch):
            tasks.chat_start_request({"message": "Question", "agent": "codex", "session": session, **fields})
        return tasks.CHAT_JOBS["job"]

    def choice(self, sid):
        row = next(row for row in tasks.chat_all_sessions() if row["id"] == sid)
        return {k: v for k, v in row.get("choice", {}).items() if k != "at"}

    def test_new_conversation_keeps_the_pick_once_it_has_an_id(self):
        sid = str(uuid.uuid4())
        tasks._chat_bind_session(self.send(effort="high", service_tier="fast"), sid, "resolved-model")
        expected = {"model": "", "effort": "high", "speed": "fast", "agent": "codex"}
        self.assertEqual(self.choice(sid), expected)
        tasks._chat_touch(sid, None, "resolved-model", str(self.root))
        self.assertEqual(self.choice(sid), expected)

    def test_next_message_replaces_the_pick_including_back_to_default(self):
        sid = str(uuid.uuid4())
        tasks._chat_bind_session(self.send(effort="high"), sid, None)
        self.send(session=sid, effort="low")
        self.assertEqual(self.choice(sid)["effort"], "low")
        self.send(session=sid)
        self.assertEqual(self.choice(sid)["effort"], "")

    def test_conversation_started_elsewhere_gets_the_pick_after_its_first_reply(self):
        sid = str(uuid.uuid4())
        job = self.send(session=sid, effort="max")
        self.assertFalse(tasks.CHAT_SESSIONS.exists())   # no half-filled row before the reply
        tasks._chat_touch(sid, None, None, str(self.root), "codex")
        tasks._chat_keep_choice(job)
        self.assertEqual(self.choice(sid)["effort"], "max")


if __name__ == "__main__":
    unittest.main()
