from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_subagents

END = {"type": "message_delta", "delta": {"stop_reason": "end_turn"}}


class BackgroundShellsTest(unittest.TestCase):
    def setUp(self):
        self.shells = chat_subagents.BackgroundShells()

    def start(self, tool_id, parent=None, background=True):
        self.shells.started({"name": "Bash", "id": tool_id,
                             "input": {"run_in_background": background, "description": f"job {tool_id}"}}, parent)

    def test_reports_wait_when_reply_ends_with_background_command(self):
        self.start("vm")
        self.start("ls", background=False)
        self.assertIsNone(self.shells.waiting(END, None))
        self.assertIsNone(self.shells.result({"tool_use_id": "ls"}))
        with patch.object(chat_subagents, "_now", return_value=1234):
            self.assertEqual(self.shells.result({"tool_use_id": "vm"}),
                             {"k": "shell", "id": "vm", "s": "run", "desc": "job vm", "at": 1234})
        self.assertEqual(self.shells.waiting(END, None), {"k": "phase", "s": "bg", "n": 1, "text": "job vm"})

    def test_ignores_tool_turns_subagents_and_finished_commands(self):
        self.start("sub", parent="agent-1")
        self.assertIsNone(self.shells.result({"tool_use_id": "sub"}))
        self.assertIsNone(self.shells.waiting(END, None))
        self.start("vm")
        self.shells.result({"tool_use_id": "vm"})
        self.assertIsNone(self.shells.waiting({"type": "message_delta", "delta": {"stop_reason": "tool_use"}}, None))
        self.assertEqual(self.shells.system({"subtype": "task_notification", "tool_use_id": "vm"}),
                         {"k": "shell", "id": "vm", "s": "done"})
        self.assertIsNone(self.shells.waiting(END, None))

    def test_start_confirmation_is_idempotent_and_completion_is_per_task(self):
        for key in ("first", "second"):
            self.start(key)
            event = self.shells.system({"subtype": "task_started", "tool_use_id": key, "task_id": "task-" + key})
            self.assertEqual(event["desc"], "job " + key)
            self.assertIsNone(self.shells.result({"tool_use_id": key}))
        self.assertEqual(self.shells.waiting(END, None)["n"], 2)
        done = {"subtype": "task_notification", "task_id": "task-second"}
        self.assertEqual(self.shells.system(done)["id"], "second")
        self.assertIsNone(self.shells.system(done))
        self.assertEqual(self.shells.waiting(END, None)["text"], "job first")

    def test_missing_description_does_not_expose_command(self):
        self.shells.started({"id": "job", "name": "Bash", "input": {
            "run_in_background": True, "command": "private command", "description": "  "}}, None)
        self.assertEqual(self.shells.result({"tool_use_id": "job"})["desc"], "Bash")
        self.assertEqual(self.shells.waiting(END, None)["text"], "Bash")

    def test_failed_launch_is_not_waited_for(self):
        self.start("vm")
        self.shells.result({"tool_use_id": "vm", "is_error": True})
        self.assertIsNone(self.shells.waiting(END, None))


if __name__ == "__main__":
    unittest.main()
