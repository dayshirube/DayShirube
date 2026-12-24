"""Which AI DayShirube AI on this PC uses for each priority and kind of work."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import agents  # noqa: E402
import ai_priority as ap  # noqa: E402
import bridge_ai  # noqa: E402
import bridge_ai_agent as agent  # noqa: E402
import claude_api  # noqa: E402
import decide  # noqa: E402

STRONG = agent.MODEL


def say(text):
    return {"output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}],
            "usage": {"input_tokens": 1000, "output_tokens": 100}}


def tool(name, **args):
    return {"output": [{"type": "function_call", "call_id": "c1", "name": name, "arguments": json.dumps(args)}], "usage": {}}


class ChooseTest(unittest.TestCase):
    def test_table(self):
        rows = {   # priority: {kind: (model with Haiku, model without)}
            ap.SAVE: {"lookup": (ap.LUNA, ap.LUNA), "list_all": (ap.HAIKU, ap.LUNA), "cause": (ap.LUNA, ap.LUNA), "other": (ap.LUNA, ap.LUNA)},
            ap.BALANCE: {"lookup": (ap.LUNA, ap.LUNA), "list_all": ("pair", STRONG), "cause": (STRONG, STRONG), "other": (STRONG, STRONG)},
            ap.ACCURATE: {k: (STRONG, STRONG) for k in ("lookup", "list_all", "cause", "other")},
        }
        for priority, kinds in rows.items():
            for kind, expected in kinds.items():
                for haiku, want in zip((True, False), expected):
                    with self.subTest(priority=priority, kind=kind, haiku=haiku):
                        plan = ap.choose(priority, kind, STRONG, haiku)
                        self.assertEqual("pair" if plan["pair"] else plan["model"], want)

    def test_priorities_are_selectable_but_other_providers_are_not(self):
        argv = agents.AGENTS["bridge-ai"].argv("py", "hi", None, ap.SAVE, "safe", ".", ".", [], "")
        self.assertIn(ap.SAVE, argv)
        self.assertFalse(agents.BridgeAI.supports_model(ap.HAIKU))
        self.assertFalse(agents.BridgeAI.supports_model("priority-unknown"))


class HaikuSwitchTest(unittest.TestCase):
    def test_off_unless_the_workspace_asks_for_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "workspace"
            self.assertFalse(ap.haiku_ready(ws))
            (ws / "data").mkdir(parents=True)
            for text, expected in (("bridge_ai: true\n", False), ("bridge_ai_haiku: false\n", False), ("bridge_ai_haiku: 'yes'\n", False),
                                   ("[broken", False), ("bridge_ai_haiku: true\n", True)):
                (ws / "data" / "profile.yaml").write_text(text)
                with self.subTest(text=text):
                    self.assertIs(ap.haiku_ready(ws), expected)


class KindQuestionTest(unittest.TestCase):
    def test_one_call_judges_route_and_kind(self):
        reply = {"answers": [{"type": "choice", "choice": "agent_work", "confidence": .9},
                             {"type": "choice", "choice": "cause", "confidence": .8}]}
        with mock.patch.object(decide, "_key", return_value="k"), mock.patch.object(decide, "_record", return_value=0), \
             mock.patch.object(decide, "call", return_value=(reply, 1)) as api:
            r = decide.route(Path("."), "why", kinds=ap.KINDS)
            self.assertEqual((r["route"], r["kind"], r["kind_confidence"]), ("agent_work", "cause", .8))
            self.assertEqual(len(api.call_args.args[1]), 2)
            self.assertNotIn("kind", decide.route(Path("."), "why"))
            self.assertEqual(len(api.call_args.args[1]), 1)


class TurnTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve() / "workspace"
        (self.ws / "data").mkdir(parents=True)
        self.events, self.models, self.replies = [], [], {}
        self.routed = {"route": "agent_work", "confidence": 1, "kind": "lookup", "kind_confidence": 1}
        for target, value in (("bridge_ai.codex_api.openai_key", ("fixture", "fixture")), ("bridge_ai.cloud_link.load", None),
                              ("codex_stats.sessions", ([], None))):
            self.enterContext(mock.patch(target, return_value=value))
        self.route = self.enterContext(mock.patch("bridge_ai.decide.route", side_effect=lambda *a, **k: self.routed))
        self.haiku = self.enterContext(mock.patch.object(ap, "haiku_ready", return_value=True))
        self.enterContext(mock.patch.object(bridge_ai, "emit", lambda *e: self.events.extend(e)))
        self.enterContext(mock.patch.object(bridge_ai, "_emit_edits"))
        self.enterContext(mock.patch.object(agent, "call", side_effect=lambda body, key: self.answer(body)))
        self.enterContext(mock.patch.object(claude_api, "call", side_effect=self.answer))

    def answer(self, body):
        self.models.append(body["model"])
        reply = self.replies.get(body["model"])
        reply = reply(body) if callable(reply) else reply
        if isinstance(reply, Exception):
            raise reply
        return reply or say(f"answer from {body['model']}")

    def chat(self, *options):
        argv = ["bridge_ai.py", "--workspace", str(self.ws), "--cwd", str(self.ws), *options, "--", "List them all"]
        with mock.patch.object(sys, "argv", argv):
            return bridge_ai.main()

    def text(self):
        return [e["text"] for e in self.events if e.get("k") == "text"][-1]

    def test_default_is_balance_and_unsure_kind_stays_strong(self):
        self.assertEqual(self.chat(), 0)
        self.assertEqual(self.models, [ap.LUNA])
        self.routed["kind_confidence"] = .5
        self.chat()
        self.assertEqual(self.models[-1], STRONG)

    def test_named_model_skips_the_table(self):
        self.chat("--model", "gpt-6.2-sol")
        self.assertEqual(self.models, ["gpt-6.2-sol"])
        self.assertIsNone(self.route.call_args.kwargs["kinds"])

    def test_budget_wins_over_accuracy(self):
        (self.ws / "data" / "profile.yaml").write_text("bridge_ai_quota:\n  monthly_usd: 1\n")
        bridge_ai.oneshot.record(self.ws / ".bridge", {"job": "agent", "cost": 2})
        self.chat("--model", ap.ACCURATE)
        self.assertEqual(self.models, [ap.LUNA])

    def test_quick_answer_uses_the_light_model_only_when_saving(self):
        self.routed.update(route="quick_answer")
        for priority, model in ((ap.SAVE, ap.LUNA), (ap.BALANCE, bridge_ai.ANSWER_MODEL), (ap.ACCURATE, bridge_ai.ANSWER_MODEL)):
            with mock.patch.object(bridge_ai, "answer", return_value=("ok", {})) as one:
                self.chat("--model", priority)
            self.assertEqual(one.call_args.args[3], model)

    def test_pair_reads_only_then_luna_settles_and_costs_add_up(self):
        self.routed["kind"] = "list_all"
        seen = []

        def luna(body):
            seen.append(json.dumps(body["input"], ensure_ascii=False))
            if len(seen) == 1:
                return tool("write", path="new.md", content="x")
            return say("Luna draft" if len(seen) == 2 else "Settled")

        self.replies = {ap.LUNA: luna, ap.HAIKU: say("Haiku draft")}
        self.assertEqual(self.chat("--mode", "auto"), 0)
        self.assertFalse((self.ws / "new.md").exists())
        self.assertIn("Luna draft", seen[-1])
        self.assertIn("Haiku draft", seen[-1])
        self.assertEqual(self.text(), "Settled")
        rows = [json.loads(x) for x in (self.ws / ".bridge" / "oneshot_usage.jsonl").read_text().splitlines()]
        self.assertEqual(sorted(r["model"] for r in rows), sorted([ap.LUNA, ap.HAIKU, ap.LUNA]))
        done = [e for e in self.events if e.get("k") == "done"]
        self.assertEqual(len(done), 1)
        self.assertAlmostEqual(done[0]["usage"]["cost_usd"], sum(r["cost"] for r in rows), places=5)
        saved = json.loads(next((self.ws / ".bridge" / "bridge_ai").glob("*.json")).read_text())
        self.assertEqual(saved["history"][0]["text"], "List them all")

    def test_pair_falls_back_when_one_is_missing(self):
        self.routed["kind"] = "list_all"
        self.replies = {ap.HAIKU: RuntimeError("no sign-in")}
        self.assertEqual(self.chat(), 0)
        self.assertEqual(self.models[-1], STRONG)
        self.assertEqual(self.text(), f"answer from {STRONG}")

    def test_saver_falls_back_to_luna_unless_a_file_was_changed(self):
        self.routed["kind"] = "list_all"
        self.replies = {ap.HAIKU: RuntimeError("no sign-in")}
        self.assertEqual(self.chat("--model", ap.SAVE), 0)
        self.assertEqual(self.models, [ap.HAIKU, ap.LUNA])
        self.models.clear()
        steps = iter([tool("write", path="new.md", content="x"), RuntimeError("cut off")])
        self.replies = {ap.HAIKU: lambda body: next(steps)}
        self.assertEqual(self.chat("--model", ap.SAVE, "--mode", "auto"), 1)
        self.assertNotIn(ap.LUNA, self.models)


if __name__ == "__main__":
    unittest.main()
