"""Plan event isolation, normalization and transcript replay."""
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import agents
import chat_steps
import codex_chat
import tasks


class ChatStepsTests(unittest.TestCase):
    def test_codex_turn(self):
        context = {"threadId": "thread", "turnId": "turn"}
        plan = [{"step": "Check", "status": "inProgress", "extra": "private"}]
        packets = [
            {"id": 1, "result": {}},
            {"id": 2, "result": {"thread": {"id": "thread"}}},
            {"id": 3, "result": {"turn": {"id": "turn"}}},
            {"method": "turn/plan/updated", "params": {**context, "turnId": "other", "plan": plan}},
            {"method": "turn/plan/updated", "params": {**context, "plan": plan, "explanation": "private"}},
            {"method": "turn/completed", "params": {**context, "turn": {"id": "turn", "status": "completed"}}},
        ]
        proc = Mock()
        proc.stdout = io.StringIO("".join(json.dumps(p) + "\n" for p in packets))
        events = codex_chat.events(proc, None, cwd=Path("/example"), session=None, model=None,
                                   effort=None, message="Test", images=[])
        adapter = agents.Codex()
        out = [e for j in events for e in adapter.parse(j, {}) if e["k"] == "steps"]
        self.assertEqual(out, [{"k": "steps", "steps": [{"label": "Check", "state": "in_progress"}]}])
        with tempfile.TemporaryDirectory() as tmp, patch.object(tasks, "CHAT_LOGS", Path(tmp)):
            rec = {"role": "steps", "steps": out[0]["steps"]}
            tasks._chat_log_add("demo", rec)
            self.assertEqual(tasks._chat_log_read("demo"), [rec])

    def test_codex_exec_and_empty_update(self):
        item = {"type": "todo_list", "items": [{"text": name, "completed": name == "A"} for name in "ABC"]}
        for kind in ("item.started", "item.updated", "item.completed"):
            result = agents.Codex().parse({"type": kind, "item": item}, {})
            self.assertEqual([s["state"] for s in result[0]["steps"]], ["completed", "in_progress", "pending"])
        self.assertEqual(chat_steps.snapshot([]), {"k": "steps", "steps": []})

    def test_only_one_step_is_current(self):
        rows = [{"content": name, "status": "in_progress"} for name in "AB"]
        self.assertEqual([s["state"] for s in chat_steps.snapshot(rows)["steps"]], ["in_progress", "pending"])

    def test_claude_history(self):
        block = {"type": "tool_use", "name": "TodoWrite", "input": {"todos": [{"content": "Check", "status": "pending"}]}}
        sid = "a" * 36
        with tempfile.TemporaryDirectory() as tmp, patch.object(tasks, "claude_home_of", return_value=Path(tmp)):
            path = Path(tmp) / "projects" / "fixture" / (sid + ".jsonl")
            path.parent.mkdir(parents=True)
            entry = {"type": "assistant", "message": {"content": [block]}}
            path.write_text(json.dumps(entry) + "\n" + json.dumps(dict(entry, isSidechain=True)))
            self.assertEqual(tasks._chat_native_history(sid, "claude"),
                             [{"role": "steps", "steps": [{"label": "Check", "state": "pending"}]}])
        self.assertIsNone(chat_steps.claude(dict(block, name="Read")))
        for bad in (None, ["one"], [{}], [{"content": "A", "status": "wrong"}]):
            self.assertIsNone(chat_steps.snapshot(bad))
