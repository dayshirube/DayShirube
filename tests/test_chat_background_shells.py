from pathlib import Path
import sys
import unittest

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
        self.assertEqual(self.shells.waiting(END, None), {"k": "phase", "s": "bg", "n": 1, "text": "job vm"})

    def test_ignores_tool_turns_subagents_and_finished_commands(self):
        self.start("sub", parent="agent-1")
        self.assertIsNone(self.shells.waiting(END, None))
        self.start("vm")
        self.assertIsNone(self.shells.waiting({"type": "message_delta", "delta": {"stop_reason": "tool_use"}}, None))
        self.shells.finished({"subtype": "task_notification", "tool_use_id": "vm"})
        self.assertIsNone(self.shells.waiting(END, None))

    def test_failed_launch_is_not_waited_for(self):
        self.start("vm")
        self.shells.result({"tool_use_id": "vm", "is_error": True})
        self.assertIsNone(self.shells.waiting(END, None))


if __name__ == "__main__":
    unittest.main()
