"""Permission questions over Claude Code's own input and output: when to answer, and when to close the input."""
import json
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_approve
import chat_approve_stdio as stdio

RESULT = {"type": "result"}
INIT = {"type": "system", "subtype": "init"}


def tasks(*ids):
    return {"type": "system", "subtype": "background_tasks_changed", "tasks": [{"task_id": i} for i in ids]}


def question(rid="r1", name="Bash", **more):
    return {"type": "control_request", "request_id": rid,
            "request": {"subtype": "can_use_tool", "tool_name": name, "input": {"command": "touch x"}, **more}}


class Pipe:
    def __init__(self):
        self.lines, self.closed = [], False

    def write(self, text):
        if self.closed:
            raise ValueError("closed")
        self.lines.append(json.loads(text))

    def flush(self):
        pass

    def close(self):
        self.closed = True


class StdioPrompts(unittest.TestCase):
    def setUp(self):
        self.events, self.pipe = [], Pipe()
        self.approvals = chat_approve.Approvals(self.events.append)
        self.addCleanup(self.approvals.close)
        self.prompts = stdio.Prompts(self.approvals, self.pipe)
        self.addCleanup(self.prompts.close)

    def until(self, check):
        end = time.monotonic() + 5
        while not check():
            self.assertLess(time.monotonic(), end, "timed out")
            time.sleep(.005)

    def card(self, rid="r1"):
        self.until(lambda: any(e["k"] == "approve" and e["id"] == rid for e in self.events))

    def test_each_answer_goes_to_its_own_question(self):
        for rid in ("r1", "r2"):
            self.assertTrue(self.prompts.handle(question(rid)))
            self.card(rid)
        self.approvals.answer("r2", False)
        self.until(lambda: len(self.pipe.lines) == 1)
        self.approvals.answer("r1", True)
        self.until(lambda: len(self.pipe.lines) == 2)
        no, yes = (line["response"] for line in self.pipe.lines)
        self.assertEqual((no["request_id"], no["response"]["behavior"]), ("r2", "deny"))
        self.assertEqual((yes["request_id"], yes["response"]), ("r1", {"behavior": "allow", "updatedInput": {"command": "touch x"}}))

    def test_other_requests_are_refused_and_other_lines_pass(self):
        self.prompts.handle(question(subtype="mcp_message"))
        self.assertEqual(self.pipe.lines[0]["response"]["subtype"], "error")
        self.assertEqual(self.events, [])
        for line in (INIT, RESULT, tasks("b"), {"type": "assistant"}):
            self.assertFalse(self.prompts.handle(line))

    def test_a_failure_never_allows_and_never_leaves_the_cli_waiting(self):
        with patch.object(self.approvals, "request", side_effect=RuntimeError("x")):
            self.prompts.handle(question())
            self.until(lambda: self.pipe.lines)
        self.assertEqual(self.pipe.lines[0]["response"]["subtype"], "error")

    def test_a_withdrawn_question_closes_its_card(self):
        self.prompts.handle(question())
        self.card()
        self.assertTrue(self.prompts.handle({"type": "control_cancel_request", "request_id": "r1"}))
        self.assertIn({"k": "approved", "id": "r1", "allow": None}, self.events)
        with self.assertRaises(ValueError):
            self.approvals.answer("r1", True)
        self.assertEqual(self.pipe.lines, [])

    def test_input_closes_with_the_reply(self):
        self.prompts.result()
        self.assertTrue(self.pipe.closed)
        self.prompts.handle(question())   # the CLI has already refused it, so no card that nobody can answer
        time.sleep(.05)
        self.assertEqual(self.events, [])

    def test_input_stays_open_for_the_turn_a_background_task_starts(self):
        for line in (tasks("b"), INIT):
            self.prompts.handle(line)
        self.prompts.result()
        self.assertFalse(self.pipe.closed)
        with patch.object(stdio, "NEXT_TURN_SECONDS", .05):
            self.prompts.handle(tasks())
            self.prompts.handle(INIT)
            time.sleep(.15)
        self.assertFalse(self.pipe.closed)   # the next turn is running
        self.prompts.result()
        self.assertTrue(self.pipe.closed)

    def test_a_task_that_ended_before_the_reply_can_still_start_a_turn_that_asks(self):
        with patch.object(stdio, "TOLD_LATER_SECONDS", .05):
            for line in (INIT, tasks("b"), tasks()):
                self.prompts.handle(line)
            self.prompts.result()
            self.assertFalse(self.pipe.closed)
            self.prompts.handle(INIT)
            self.prompts.handle(question())
            self.card()
            time.sleep(.15)
            self.approvals.answer("r1", True)
            self.until(lambda: self.pipe.lines)
            self.assertFalse(self.pipe.closed)
            self.prompts.result()
            self.assertTrue(self.pipe.closed)

    def test_input_closes_soon_when_the_ended_task_was_already_told(self):
        with patch.object(stdio, "TOLD_LATER_SECONDS", .05):
            for line in (INIT, tasks("b"), tasks()):
                self.prompts.handle(line)
            self.prompts.result()
            self.until(lambda: self.pipe.closed)

    def test_input_closes_when_no_turn_follows(self):
        self.prompts.handle(tasks("b"))
        self.prompts.result()
        self.prompts.handle({"type": "assistant", "parent_tool_use_id": "a"})   # a background agent is not the next turn
        with patch.object(stdio, "NEXT_TURN_SECONDS", .05):
            self.prompts.handle(tasks())
            self.until(lambda: self.pipe.closed)

    def test_a_task_that_never_ends_holds_the_input_only_so_long_but_not_past_a_card(self):
        with patch.object(stdio, "HOLD_SECONDS", .05):
            self.prompts.handle(tasks("server"))
            self.prompts.handle(question())
            self.card()
            self.prompts.result()
            time.sleep(.15)
            self.assertFalse(self.pipe.closed)
            self.approvals.answer("r1", True)
            self.until(lambda: self.pipe.closed)
        self.assertEqual(self.pipe.lines[0]["response"]["response"]["behavior"], "allow")

    def test_time_up_right_after_the_click_does_not_lose_the_answer(self):
        send = self.prompts._send

        def slow(*args):
            time.sleep(.15)   # the card is gone, and the answer is not written yet
            send(*args)
        with patch.object(stdio, "HOLD_SECONDS", .03), patch.object(self.prompts, "_send", slow):
            self.prompts.handle(tasks("server"))
            self.prompts.handle(question())
            self.card()
            self.prompts.result()
            self.approvals.answer("r1", True)
            self.until(lambda: self.pipe.closed)
        self.assertEqual(self.pipe.lines[0]["response"]["response"]["behavior"], "allow")


if __name__ == "__main__":
    unittest.main()
