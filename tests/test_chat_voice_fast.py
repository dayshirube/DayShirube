"""Check turn-scoped voice latency options without starting an AI process."""
from contextlib import ExitStack
from io import StringIO
from pathlib import Path
from threading import Event
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks
import codex_chat
import harness


class FirstVoiceTurnTest(unittest.TestCase):
    def test_handshake_proceeds_while_brief_is_pending(self):
        started = Event()
        packets = []

        def send(proc, **packet):
            packets.append(packet)
            if packet["method"] == "thread/start":
                started.set()

        def prepare():
            if not started.wait(timeout=3):
                raise RuntimeError("Handshake blocked")
            return "complete prompt"

        proc = Mock(stdout=StringIO('{"id":1,"result":{}}\n{"id":2,"result":{"thread":{"id":"t"}}}\n'))
        with patch.object(codex_chat, "_send", send):
            list(codex_chat.events(proc, None, cwd=Path.cwd(), session=None, model=None,
                                   effort="low", message=prepare, images=[]))
        self.assertEqual([p["method"] for p in packets], ["initialize", "initialized", "thread/start", "turn/start"])
        self.assertEqual(packets[-1]["params"]["input"][0]["text"], "complete prompt")

    def test_local_brief_reads_fresh_data_and_respects_disabled_hook(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        reader = Mock(side_effect=["## ⏸ 待ち\n- first", "## ⏸ 待ち\n- second"])
        guard = harness.ChatGuard(root, summary_fn=reader)
        guard.h["on_start"] = ["brief"]
        with patch("subprocess.run") as run:
            self.assertIn("- first", guard.brief(chat_job="a"))
            self.assertIn("- second", guard.brief(chat_job="b"))
            guard.h["on_start"] = []
            self.assertEqual(guard.brief(chat_job="c"), "")
            run.assert_not_called()
        self.assertEqual(reader.call_count, 2)

    def test_failed_local_summary_never_becomes_prompt_text(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        guard = harness.ChatGuard(root, summary_fn=Mock(side_effect=RuntimeError("private")))
        guard.h["on_start"] = ["brief"]
        with self.assertRaises(RuntimeError):
            guard.brief(chat_job="job")

    def test_remote_workspace_uses_sync_hook(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        reader = Mock()
        guard = harness.ChatGuard(root, summary_fn=reader)
        guard.h["on_start"] = ["brief"]
        with patch("pcsync.has_remote", return_value=True), patch("subprocess.run") as run:
            run.return_value.stdout = '{"hookSpecificOutput":{"additionalContext":"synced"}}'
            self.assertEqual(guard.brief(chat_job="demo"), "synced")
            self.assertEqual(run.call_args.kwargs["env"]["DAYSHIRUBE_CHAT_JOB"], "demo")
            reader.assert_not_called()


class VoiceFastTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(TemporaryDirectory()))
        for key, value in {
            "ROOT": root, "DATA": root / "data", "CHAT_JOBS": {}, "CHAT_SESSIONS": root / "sessions.json",
            "_chat_cwd": lambda *_: root, "work_folders": lambda: [], "load_ui": lambda: {"language": "en"},
        }.items():
            stack.enter_context(patch.object(tasks, key, value))
        stack.enter_context(patch("skill_pick.for_chat", return_value=("", None)))
        stack.enter_context(patch("skill_pick.for_claude", return_value=("", None, None)))
        self.agent = stack.enter_context(patch.object(tasks, "_chat_start_agent", return_value="test"))
        self.claude = stack.enter_context(patch.object(tasks, "_chat_start_claude", return_value="test"))

    def test_voice_only_overrides_reasoning(self):
        for agent, start, tier in (("codex", self.agent, "service_tier"), ("claude", self.claude, "speed")):
            req = dict(message="What time is it?", agent=agent, model="chosen", effort="high",
                       mode="safe", service_tier="default")
            for flag, expected in (({}, "high"), ({"voice_fast": True}, "low"),
                                   ({"voice_fast": "false"}, "high"), ({}, "high")):
                with self.subTest(agent=agent, flag=flag):
                    tasks.chat_start_request({**req, **flag})
                    args, options = start.call_args
                    self.assertEqual(args[-7:-3], (req["message"], None, "chosen", "safe"))
                    self.assertEqual(options["effort"], expected)
                    self.assertEqual("voice turn only" in options["extra_system"], expected == "low")
                    self.assertTrue(options["ask"])
                    self.assertEqual(options[tier], "default")

    def test_voice_preserves_priority_and_auto_model(self):
        tasks.chat_start_request(dict(message="Hello", agent="codex", model="auto",
                                      voice_fast=True, service_tier="fast"))
        args, options = self.agent.call_args
        self.assertNotEqual(args[3], "auto")
        self.assertEqual(options["effort"], "low")
        self.assertEqual(options["service_tier"], "priority")

    def test_voice_without_effort_support(self):
        tasks.chat_start_request(dict(message="Hello", agent="antigravity", voice_fast=True))
        options = self.agent.call_args.kwargs
        self.assertIsNone(options["effort"])
        self.assertIn("voice turn only", options["extra_system"])


if __name__ == "__main__":
    unittest.main()
