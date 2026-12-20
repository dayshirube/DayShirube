import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import chat_plan as cp  # noqa: E402
import skill_pick as sp  # noqa: E402

LEAN = {"tools": "standard", "connectors": "off", "depth": "standard"}


class ChatPlanTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_lean_plan_drops_heavy_tools_and_connectors(self):
        self.assertEqual(cp.claude_setup(LEAN), (["Agent", "Workflow"], {"ENABLE_CLAUDEAI_MCP_SERVERS": "false"}))
        self.assertEqual(cp.claude_setup(cp.FULL), ([], {}))
        self.assertIn("Agent", cp.hint(LEAN))
        self.assertIn("このコンピューターに登録した MCP は使えます", cp.hint(LEAN))
        self.assertIn("set up on this computer still work", cp.hint(LEAN, "en"))
        self.assertEqual(cp.hint(cp.FULL), "")

    def test_running_conversation_is_never_trimmed(self):
        self.assertEqual(cp.merge(None, LEAN, resumed=False), LEAN)          # new conversation: use the pick
        self.assertEqual(cp.merge(None, None, resumed=False), cp.FULL)       # no pick: keep everything
        self.assertEqual(cp.merge(None, LEAN, resumed=True), cp.FULL)        # older conversation without a plan
        self.assertEqual(cp.merge(cp.FULL, LEAN, resumed=True), cp.FULL)     # never trim mid-conversation
        self.assertEqual(cp.merge(LEAN, {**LEAN, "connectors": "on"}, resumed=True),
                         {**LEAN, "connectors": "on"})                       # turning on later is allowed
        self.assertEqual(cp.merge({**LEAN, "depth": "deep"}, {**LEAN, "depth": "light"}, resumed=True)["depth"], "deep")
        self.assertEqual(cp.merge(LEAN, None, resumed=True), LEAN)

    def test_auto_model_follows_depth(self):
        self.assertEqual(cp.model_for({"depth": "light"}), ("sonnet", "medium"))

    def test_codex_model_for(self):
        self.assertEqual(cp.codex_model_for({"depth": "light"}), ("gpt-6.1-terra", "medium"))
        self.assertEqual(cp.codex_model_for(None), ("gpt-6.2-sol", "medium"))
        prof = {"agents": {"codex": {"auto": {"deep": {"model": "gpt-x", "effort": "high"}, "light": "gpt-y"}}}}
        self.assertEqual(cp.codex_model_for({"depth": "deep"}, prof), ("gpt-x", "high"))
        self.assertEqual(cp.codex_model_for({"depth": "light"}, prof), ("gpt-y", "medium"))
        self.assertEqual(cp.model_for({"depth": "deep"}), ("opus", "high"))
        self.assertEqual(cp.model_for(None), ("sonnet", "medium"))

    def test_codex_workflow_floor_with_and_without_skill_selection(self):
        light = {**LEAN, "depth": "light"}
        for message, skills in [
            ("今日の分をお願い", ["trend"]),
            ("/trend", []),
            ("今日の「毎日のトレンド」を作ってください。", []),
            ("続けて今日の号を作って", []),
            ("続けて", []),
            ("両方やって", []),
            ("原因を調べて修正してテストして", []),
            ("資料を調べて、タスクに追加して", ["task"]),
            ("Compare the options and write a report", []),
            ("1. Collect sources\n2. Create a table", []),
        ]:
            with self.subTest(message=message):
                self.assertEqual(cp.codex_plan(light, message, skills), LEAN)
        parallel = {**light, "tools": "parallel"}
        self.assertEqual(cp.codex_plan(parallel, "Proceed", []), {**parallel, "depth": "standard"})
        deep = {**LEAN, "depth": "deep"}
        self.assertEqual(cp.codex_plan(deep, "続けて", []), deep)

    def test_codex_single_requests_remain_light(self):
        light = {**LEAN, "depth": "light"}
        for message, skills in [("今何時？", []), ("What is the status?", []),
                                ("タスクを追加してください", ["task"]), ("タイトルを修正して", [])]:
            self.assertEqual(cp.codex_plan(light, message, skills)["depth"], "light")

    def test_remember_and_saved(self):
        cp.remember(self.ws, "s1", LEAN)
        self.assertEqual(cp.saved(self.ws, "s1"), LEAN)
        self.assertIsNone(cp.saved(self.ws, "other"))
        self.assertIsNone(cp.saved(self.ws, None))

    def test_read_answers_rejects_unknown_values(self):
        ok = [{"type": "choice", "choice": "standard"}, {"type": "choice", "choice": "off"}]
        self.assertEqual(cp.read_answers(ok), LEAN)   # an entrance without the depth question
        self.assertEqual(cp.read_answers([*ok, {"type": "choice", "choice": "deep"}])["depth"], "deep")
        self.assertIsNone(cp.read_answers([{"type": "choice", "choice": "standard"}, {"type": "choice", "choice": None}]))
        self.assertIsNone(cp.read_answers([]))

    def test_cloud_chat_plan_and_fallback(self):
        import cloud_link
        skills = [{"name": "morning", "description": "朝の計画"}]
        on = {"preferences": {"skill_pick": True}}

        def ask(conf, op, inp, **kw):
            if op == "chat_plan":
                return {"choice": "morning", "probabilities": [{"value": "morning", "probability": 0.9}],
                        "tools": "standard", "connectors": "off"}
            return {"choice": "morning", "probabilities": [{"value": "morning", "probability": 0.9}]}

        with mock.patch.object(cloud_link, "load", return_value={"url": "x", "token": "t"}), \
                mock.patch.object(sp, "available", return_value=skills), \
                mock.patch.object(cloud_link, "ask_ai", side_effect=ask):
            _, ev, plan = sp.for_claude(self.ws, on, self.ws, "朝の計画を立てて", "claude")
        self.assertEqual(plan, LEAN)
        self.assertIn("morning", ev["text"])

        def old_entrance(conf, op, inp, **kw):
            if op == "chat_plan":
                raise cloud_link.Unsupported("no")
            return ask(conf, op, inp, **kw)

        with mock.patch.object(cloud_link, "load", return_value={"url": "x", "token": "t"}), \
                mock.patch.object(sp, "available", return_value=skills), \
                mock.patch.object(cloud_link, "ask_ai", side_effect=old_entrance):
            _, ev, plan = sp.for_claude(self.ws, on, self.ws, "朝の計画を立てて", "claude")
        self.assertIsNone(plan)   # keeps the full setup
        self.assertIn("morning", ev["text"])


if __name__ == "__main__":
    unittest.main()
