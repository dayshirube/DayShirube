import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import agents  # noqa: E402
import claude_api_chat  # noqa: E402


class ClaudeApiChatTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.ws = Path(self.tmp.name) / "workspace"
        self.ws.mkdir()

    def test_offered_only_for_the_dev_workspace(self):
        agent = agents.AGENTS["claude-api"]
        self.assertFalse(agent.available(self.ws))
        self.assertIsNone(agent.workspace_bin(self.ws))
        (self.ws.parent / ".dayshirube-dev").write_text("", encoding="utf-8")
        self.assertTrue(agent.available(self.ws))
        self.assertTrue(agent.workspace_bin(self.ws))

    def test_command_carries_model_effort_and_session(self):
        argv = agents.AGENTS["claude-api"].argv("py", "hello", "s1", "claude-haiku-5-5", "safe", self.ws, self.ws, [], "", effort="low")
        self.assertEqual(argv[-2:], ["--", "hello"])
        for flag, value in (("--model", "claude-haiku-5-5"), ("--effort", "low"), ("--session", "s1")):
            self.assertEqual(argv[argv.index(flag) + 1], value)

    def test_default_model_is_listed(self):
        self.assertIn(claude_api_chat.DEFAULT_MODEL, dict(claude_api_chat.MODELS))

    def test_haiku_judges_the_route_without_an_openai_key(self):
        reply = {"content": [{"type": "text", "text": '{"route": "quick_answer"}'}]}
        with mock.patch("decide.route", side_effect=RuntimeError("no key")), mock.patch("claude_api._post", return_value=reply):
            self.assertEqual(claude_api_chat.route(self.ws, "hi", ""), ("quick_answer", "Haiku"))

    def test_unsure_decision_gets_the_full_agent(self):
        with mock.patch("decide.route", return_value={"route": "quick_answer", "confidence": 0.4}):
            self.assertEqual(claude_api_chat.route(self.ws, "hi", ""), ("agent_work", "Decisions"))

    def test_records_rules_are_shorter(self):
        import bridge_ai_agent
        self.assertLess(len(bridge_ai_agent.bridge_rules("records")), len(bridge_ai_agent.bridge_rules("core")) * 0.7)


if __name__ == "__main__":
    unittest.main()
