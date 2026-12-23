"""The chat AI's screen tool: asked once per conversation, carried out by the screen, answered back to the AI."""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import json
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_approve
import chat_screen


class FakeApprovals:
    def __init__(self, allow=True):
        self.lock = threading.Lock()
        self.closed = False
        self.events = []
        self.asked = []
        self.allow = allow

    def emit(self, event):
        self.events.append(event)

    def request(self, name, inp):
        self.asked.append(name)
        return {"behavior": "allow" if self.allow else "deny"}


def answer_soon(approvals, result, kind="screen"):
    before = len([e for e in approvals.events if e.get("k") == kind])

    def run():
        for _ in range(300):
            screen = [e for e in approvals.events if e.get("k") == kind]
            if len(screen) > before:
                chat_screen.answer(approvals, screen[-1]["id"], result)
                return
            time.sleep(0.01)
    threading.Thread(target=run, daemon=True).start()


class ChatScreenTest(unittest.TestCase):
    @outside_sandbox
    def test_codex_token_only_works_for_its_live_screen(self):
        import tomllib
        import urllib.error
        import urllib.request

        options, env = chat_approve.codex_screen_options()
        server = tomllib.loads(options[1])["mcp_servers"][chat_approve.SCREEN_SERVER]
        token = env[server["bearer_token_env_var"]]
        self.assertNotIn(token, options[1])
        approvals = chat_approve.Approvals(lambda e: None)
        self.addCleanup(approvals.close)

        def listing(path):
            request = urllib.request.Request(server["url"].removesuffix("/screen") + path,
                headers={"Authorization": "Bearer " + token},
                data=b'{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
            try:
                with urllib.request.urlopen(request, timeout=3) as response:
                    return [tool["name"] for tool in json.load(response)["result"]["tools"]]
            except urllib.error.HTTPError as exc:
                exc.close()
                return exc.code

        self.assertEqual(listing("/screen"), 403)
        approvals.bind_codex_screen(token)
        self.assertEqual(listing("/screen"), ["screen"])
        self.assertEqual(listing("/mcp"), 403)
        approvals.close()
        self.assertEqual(listing("/screen"), 403)

    @outside_sandbox
    def test_the_tool_is_listed_next_to_the_approval_tool(self):
        # Claude Code hides the permission prompt's server from the model, so the screen tool is a server of its own
        self.assertEqual([t["name"] for t in chat_approve._McpHandler._call(None, {"method": "tools/list"})["tools"]], ["ask"])
        tools = chat_approve._McpHandler._call(None, {"method": "tools/list"}, screen=True)["tools"]
        self.assertEqual([t["name"] for t in tools], ["screen"])
        self.assertIn("op", tools[0]["inputSchema"]["properties"])
        approvals = chat_approve.Approvals(lambda e: None)
        self.addCleanup(approvals.close)
        config = json.loads(approvals.launch_options()[0][3])["mcpServers"]
        self.assertEqual(sorted(config), ["dayshirube_approval", "dayshirube_screen"])
        self.assertTrue(config["dayshirube_screen"]["url"].endswith("/screen"))

    def test_asks_once_then_returns_what_the_screen_answered(self):
        approvals = FakeApprovals()
        answer_soon(approvals, {"screen": "[1] タブ 仕訳帳"})
        self.assertEqual(chat_screen.call(approvals, {"op": "look"}), "[1] タブ 仕訳帳")
        answer_soon(approvals, {"error": "見つかりません", "screen": "[1] ボタン 保存"})
        text = chat_screen.call(approvals, {"op": "click", "target": {"ref": 3}})
        self.assertIn("見つかりません", text)
        self.assertIn("[1] ボタン 保存", text)
        self.assertEqual(approvals.asked, [chat_screen.CONSENT_NAME])
        sent = [e for e in approvals.events if e["k"] == "screen"]
        self.assertEqual(sent[1]["target"], {"ref": 3})
        self.assertFalse(chat_screen.answer(approvals, sent[1]["id"], {"screen": "late"}), "an answer counts once")

    def test_inspection_uses_consent_and_a_separate_event(self):
        args = {"op": "inspect", "screen": "bookkeeping", "tabs": ["決算・申告", "申告"]}
        denied = FakeApprovals(allow=False)
        self.assertEqual(chat_screen.call(denied, args), chat_screen.REFUSED)
        self.assertEqual(denied.events, [])
        allowed = FakeApprovals()
        answer_soon(allowed, {"screen": "report"}, "screen-inspect")
        self.assertEqual(chat_screen.call(allowed, args), "report")
        self.assertEqual(allowed.asked, [chat_screen.CONSENT_NAME])
        self.assertEqual(allowed.events[0]["tabs"], args["tabs"])
        self.assertIn("バックグラウンド", chat_screen.say(args))

    def test_inspection_rejects_writes_and_bad_tab_paths(self):
        approvals = FakeApprovals()
        for extra in [{"screen": ""}, {"target": {"selector": "button"}}, {"value": "1"},
                      {"tabs": "tab"}, {"tabs": [" "]}, {"tabs": ["a"] * 6}, {"tabs": [1]},
                      {"op": "open", "tabs": ["tab"]}]:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                chat_screen.call(approvals, {"op": "inspect", "screen": "bookkeeping", **extra})
        self.assertEqual(approvals.asked, [])

    def test_review_hands_the_button_and_the_words_to_the_screen(self):
        approvals = FakeApprovals()
        answer_soon(approvals, {"screen": "shown"})
        args = {"op": "review", "target": {"text": "訂正を記録"}, "say": "x" * 300}
        self.assertEqual(chat_screen.call(approvals, args), "shown")
        sent = [e for e in approvals.events if e["k"] == "screen"][-1]
        self.assertEqual((sent["target"], len(sent["say"])), ({"text": "訂正を記録"}, 200))
        self.assertEqual(chat_screen.say(args), "入れた内容を見せて［訂正を記録］を本人に任せる")

    def test_refused_consent_sends_nothing_to_the_screen(self):
        approvals = FakeApprovals(allow=False)
        self.assertEqual(chat_screen.call(approvals, {"op": "look"}), chat_screen.REFUSED)
        self.assertEqual(approvals.events, [])

    def test_no_screen_answers(self):
        approvals = FakeApprovals()
        old = chat_screen.WAIT_SECONDS
        chat_screen.WAIT_SECONDS = 0.05
        try:
            self.assertEqual(chat_screen.call(approvals, {"op": "look"}), chat_screen.NO_SCREEN)
        finally:
            chat_screen.WAIT_SECONDS = old

    def _held_call(self, approvals):
        out = []
        worker = threading.Thread(target=lambda: out.append(chat_screen.call(approvals, {"op": "look"})), daemon=True)
        worker.start()
        for _ in range(300):
            if approvals.events:
                break
            time.sleep(0.01)
        return worker, out, approvals.events[-1]["id"]

    def test_a_held_call_waits_for_the_person_and_runs_once(self):
        approvals = FakeApprovals()
        with patch.object(chat_screen, "WAIT_SECONDS", 0.3):
            worker, out, cid = self._held_call(approvals)
            self.assertFalse(chat_screen.phase(approvals, cid, "held"), "nobody holds it yet")
            self.assertTrue(chat_screen.phase(approvals, cid, "hold"))
            time.sleep(0.6)
            self.assertEqual(out, [], "a held call outlives the usual wait")
            self.assertTrue(chat_screen.job_phase({"done": False, "approvals": approvals}, cid, "held"))
            self.assertFalse(chat_screen.job_phase({"done": True, "approvals": approvals}, cid, "held"))
            self.assertFalse(chat_screen.job_phase(None, cid, "held"))
            self.assertTrue(chat_screen.phase(approvals, cid, "start"))
            self.assertFalse(chat_screen.phase(approvals, cid, "start"), "a second window must not run it too")
            self.assertFalse(chat_screen.phase(approvals, cid, "held"))
            chat_screen.answer(approvals, cid, {"screen": "done"})
            worker.join(3)
        self.assertEqual(out, ["done"])

    def test_a_held_call_gives_up_when_the_person_does_not_come(self):
        approvals = FakeApprovals()
        with patch.object(chat_screen, "WAIT_SECONDS", 0.3), patch.object(chat_screen, "HOLD_SECONDS", 0.5):
            worker, out, cid = self._held_call(approvals)
            chat_screen.phase(approvals, cid, "hold")
            worker.join(3)
        self.assertEqual(out, [chat_screen.AWAY])
        self.assertFalse(chat_screen.phase(approvals, cid, "start"))

    def test_a_held_call_ends_with_the_conversation(self):
        approvals = FakeApprovals()
        worker, out, cid = self._held_call(approvals)
        chat_screen.phase(approvals, cid, "hold")
        approvals.closed = True
        worker.join(3)
        self.assertFalse(worker.is_alive())

    def test_bad_input_is_refused_before_asking(self):
        approvals = FakeApprovals()
        for args in ({"op": "delete"}, {"op": "click"}, {"op": "open"}, {"op": "review"}):
            with self.assertRaises(ValueError):
                chat_screen.call(approvals, args)
        self.assertEqual(approvals.asked, [])

    def test_the_permission_prompt_lets_the_tool_through_and_the_row_says_what_it_does(self):
        approvals = chat_approve.Approvals(lambda e: None)
        inp = {"op": "fill", "target": {"label": "金額（税込）"}, "value": "208270"}
        self.assertEqual(approvals.request(chat_approve.SCREEN_TOOL, inp), {"behavior": "allow", "updatedInput": inp})
        self.assertEqual(chat_approve.tool_say(chat_approve.SCREEN_TOOL, inp), {"say": "右の画面の「金額（税込）」に入力する"})
        self.assertEqual(chat_screen.say({"op": "open", "screen": "bookkeeping"}), "右の画面で「bookkeeping」を開く")


if __name__ == "__main__":
    unittest.main()
