"""The checklist a chat AI reports, and the setup that lets Claude Code report it."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import chat_steps  # noqa: E402


class ChatStepsTest(unittest.TestCase):
    def test_todo_write_becomes_a_snapshot(self):
        event = chat_steps.claude({"name": "TodoWrite", "input": {"todos": [
            {"content": "Find the notes", "status": "completed", "activeForm": "Finding"},
            {"content": "Check the dates", "status": "in_progress", "activeForm": "Checking"},
            {"content": "Save", "status": "in_progress", "activeForm": "Saving"}]}})
        self.assertEqual([s["state"] for s in event["steps"]], ["completed", "in_progress", "pending"])
        self.assertIsNone(chat_steps.claude({"name": "Read", "input": {}}))

    def test_claude_is_offered_the_checklist_tool(self):
        self.assertEqual(chat_steps.CLAUDE_ARGS, ("--allowedTools", "TodoWrite"))
        self.assertEqual(chat_steps.CLAUDE_ENV, {"CLAUDE_CODE_ENABLE_TASKS": "0"})
        source = (ROOT / "tools" / "parts" / "16_chat.py").read_text(encoding="utf-8")
        self.assertIn('*(chat_steps.CLAUDE_ARGS if mode != "reply" else ())', source)
        self.assertIn("**chat_steps.CLAUDE_ENV", source)


if __name__ == "__main__":
    unittest.main()
