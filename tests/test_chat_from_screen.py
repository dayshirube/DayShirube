"""A conversation started in the small chat of a screen keeps that screen, so the screen can list it again."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks


class ChatFromScreen(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        for name, value in {"DATA": self.root, "GEN": self.root / ".bridge", "CHAT_SESSIONS": self.root / "sessions.json",
                            "CHAT_JOBS": {}, "claude_sessions": lambda: []}.items():
            self.enterContext(patch.object(tasks, name, value))

    def start(self, **fields):
        def launch(message, session, *_args, **_kwargs):
            tasks.CHAT_JOBS["job"] = {"done": False, "session": session, "native": session, "title": "Question",
                                      "cwd": str(self.root), "agent": "codex"}
            return "job"
        with patch.object(tasks, "chat_start", side_effect=launch):
            tasks.chat_start_request({"message": "Question", "agent": "codex", **fields})
        return tasks.CHAT_JOBS["job"]

    def listed(self, sid):
        return next(row for row in tasks.chat_all_sessions() if row["id"] == sid)

    def test_screen_is_listed_and_survives_later_updates(self):
        sid = str(uuid.uuid4())
        tasks._chat_bind_session(self.start(from_screen="pack-publish"), sid, None)
        self.assertEqual(self.listed(sid)["from_screen"], "pack-publish")
        tasks._chat_touch(sid, None, None, str(self.root))
        self.assertEqual(self.listed(sid)["from_screen"], "pack-publish")

    def test_other_conversations_and_bad_values_have_no_screen(self):
        for fields in ({}, {"from_screen": "<b>x</b>"}, {"from_screen": ["today"]}, {"from_screen": "x" * 81}):
            sid = str(uuid.uuid4())
            tasks._chat_bind_session(self.start(**fields), sid, None)
            self.assertNotIn("from_screen", self.listed(sid))


if __name__ == "__main__":
    unittest.main()
