"""tools/bridge_ai_agent.py の中継の部分（入口へ送る形・大きさの調整・古い入口への切り替え）。"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import bridge_ai  # noqa: E402
import bridge_ai_agent as agent  # noqa: E402
import cloud_link  # noqa: E402


def msg(text):
    return {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}


class RelayTest(unittest.TestCase):
    def setUp(self):
        self.ws = Path(tempfile.mkdtemp())
        (self.ws / "data").mkdir()

    def test_worklog_needs_a_note_before_requesting_approval(self):
        approve = mock.Mock(return_value={"behavior": "deny"})
        box = agent.Box(self.ws, approve=approve)
        with mock.patch.object(agent.subprocess, "run") as execute:
            for args in ("worklog DEMO-1", "worklog DEMO-1 --next later",
                         "worklog DEMO-1 --log", "worklog DEMO-1 --log '  '"):
                with self.subTest(args=args):
                    self.assertIn("data/projects/", box.run("tasks", {"args": args}))
            approve.assert_not_called()
            for note in ("progress", "--help"):
                with self.subTest(note=note):
                    result = box.run("tasks", {"args": f"worklog DEMO-1 --log {note}"})
                    self.assertIn("許可しませんでした", result)
                    approve.assert_called_once()
                    approve.reset_mock()
            execute.assert_not_called()

    def test_children_counts_and_sorts_direct_active_children_without_approval(self):
        projects = self.ws / "data" / "projects"
        projects.mkdir()
        source = projects / "demo.yaml"
        data = """id: demo
tasks:
  - {id: DEMO-1, title: Parent, status: doing}
  - {id: DEMO-2, title: Low, parent: DEMO-1, status: todo, priority: low}
  - {id: DEMO-3, title: High, parent: DEMO-1, status: waiting, priority: high}
  - {id: DEMO-4, title: Dated, parent: DEMO-1, status: doing, due: 2026-12-12}
  - {id: DEMO-5, title: Done, parent: DEMO-1, status: done}
  - {id: DEMO-6, title: Dropped, parent: DEMO-1, status: dropped}
  - {id: DEMO-7, title: Grandchild, parent: DEMO-2, status: todo}
"""
        source.write_text(data, encoding="utf-8")
        box = agent.Box(self.ws, approve=lambda *_: self.fail("A read-only query requested approval"))
        report = json.loads(box.run("tasks", {"args": "children DEMO-1"}))
        self.assertEqual((report["total"], report["remaining_count"]), (4, 3))
        self.assertEqual(report["counts"], {"todo": 1, "doing": 1, "waiting": 1, "done": 1})
        self.assertEqual([task["id"] for task in report["remaining"]], ["DEMO-4", "DEMO-3", "DEMO-2"])
        self.assertEqual(json.loads(box.run("tasks", {"args": "children DEMO-5"}))["total"], 0)
        self.assertIn("Unknown parent task", box.run("tasks", {"args": "children DEMO-999"}))
        self.assertEqual(source.read_text(encoding="utf-8"), data)

    def test_relay_sends_items_without_core_and_counts_cost(self):
        sent = []

        def ask(conf, op, items, **f):
            sent.append((op, json.loads(json.dumps(items)), f))
            if len(sent) == 1:
                return {"output": [{"type": "function_call", "call_id": "c1", "name": "list", "arguments": "{}"}],
                        "usage": {"input_tokens": 100, "output_tokens": 5, "cost_microusd": 1200}}
            return {"output": [msg("答え")], "usage": {"input_tokens": 120, "output_tokens": 9, "cost_microusd": 300}}
        with mock.patch.object(cloud_link, "ask_ai", ask):
            r = agent.run_turn(self.ws, self.ws, {"items": []}, "質問", key="", relay={"url": "x", "token": "t"}, on_event=lambda e: None)
        self.assertEqual(r["text"], "答え")
        self.assertAlmostEqual(r["usage"]["cost_usd"], 0.0015)
        op, items, f = sent[1]
        self.assertEqual(op, "agent_step")
        self.assertEqual((f["step"], f["turn"]), (2, sent[0][2]["turn"]))
        self.assertNotIn(agent.CORE[:40], f["context"])
        self.assertLessEqual(len(f["context"]), agent.MAX_CONTEXT)
        self.assertEqual(items[-1]["type"], "function_call_output")

    def test_temporary_failure_is_retried_once(self):
        calls = []

        def ask(conf, op, items, **f):
            calls.append(f["step"])
            if len(calls) == 1:
                raise cloud_link.Unavailable("一時的")
            return {"output": [msg("答え")], "usage": {"input_tokens": 1, "output_tokens": 1, "cost_microusd": 1}}
        with mock.patch.object(cloud_link, "ask_ai", ask), mock.patch.object(agent.time, "sleep", lambda s: None):
            r = agent.run_turn(self.ws, self.ws, {"items": []}, "質問", key="", relay={"url": "x"}, on_event=lambda e: None)
        self.assertEqual((r["text"], calls), ("答え", [1, 1]))

    def test_fit_shortens_old_tool_results(self):
        items = [{"role": "user", "content": "x"}] + [
            {"type": "function_call_output", "call_id": str(i), "output": "あ" * 30000} for i in range(10)]
        out = agent._fit(items, 70000)
        self.assertLessEqual(len(json.dumps(out, ensure_ascii=False).encode()) + 70000, agent.RELAY_BYTES)
        self.assertEqual(out[-1]["output"], items[-1]["output"])   # 直近の結果はそのまま
        small = items[:2]
        self.assertIs(agent._fit(small, 0), small)   # 小さいときはそのまま

    def test_old_gateway_falls_back_to_one_call(self):
        def ask(conf, op, prompt, **f):
            if op == "agent_step":
                raise cloud_link.Unsupported("old")
            return {"text": "1回の答え"}
        s = {"id": "s1", "history": [], "codex": None}
        out = []
        with mock.patch.object(cloud_link, "ask_ai", ask), mock.patch.object(bridge_ai, "emit", lambda *e: out.extend(e)):
            try:
                bridge_ai.cloud_agent(self.ws, self.ws, {"url": "x"}, s, "質問", "")
            except cloud_link.Unsupported:
                bridge_ai.cloud_chat(self.ws, {"url": "x"}, s, "質問")
        self.assertEqual(out[0]["text"], "1回の答え")
        self.assertFalse(s.get("agent_items"))

    def test_failure_keeps_conversation_before_the_turn(self):
        def ask(conf, op, items, **f):
            raise RuntimeError("今日の DayShirube AI の回数の上限に達しました。")
        s = {"id": "s2", "history": [], "codex": None, "agent_items": [{"role": "user", "content": "前"}, msg("前の答え")]}
        out = []
        with mock.patch.object(cloud_link, "ask_ai", ask), mock.patch.object(bridge_ai, "emit", lambda *e: out.extend(e)):
            self.assertEqual(bridge_ai.cloud_agent(self.ws, self.ws, {"url": "x"}, s, "次", ""), 1)
        self.assertEqual(len(s["agent_items"]), 2)
        self.assertIn("上限", out[-1]["text"])

    def test_rejected_key_replies_through_cloud_with_current_skill_hint(self):
        prior = [{"role": "user", "content": "前"}, msg("前の答え")]
        session = {"id": "s3", "history": [], "codex": None, "agent_items": prior}
        out = []
        args = ["bridge_ai.py", "--workspace", str(self.ws), "--cwd", str(self.ws),
                "--session", "s3", "--system", "/sparring を読んでください", "--", "一緒に考えたい"]
        with mock.patch.object(sys, "argv", args), mock.patch.object(bridge_ai, "_load", return_value=session), \
             mock.patch.object(bridge_ai.codex_api, "openai_key", return_value=("fixture", "fixture")), \
             mock.patch.object(bridge_ai.decide, "route", side_effect=bridge_ai.decide.AuthenticationError("401")), \
             mock.patch.object(cloud_link, "load", return_value={"url": "x"}), \
             mock.patch.object(cloud_link, "ask_ai", return_value={"output": [msg("案を検討しました")]}) as ask, \
             mock.patch.object(bridge_ai, "emit", lambda *e: out.extend(e)):
            self.assertEqual(bridge_ai.main(), 0)
        self.assertEqual(ask.call_args.args[1], "agent_step")
        self.assertEqual(ask.call_args.args[2][:2], prior)
        self.assertIn("/sparring を読んでください", ask.call_args.kwargs["context"])
        self.assertTrue(out[-1]["ok"])


class ApproveTest(unittest.TestCase):
    """確認モード: データを変える前に、チャットの承認カード（chat_approve）で本人に聞く。"""

    def setUp(self):
        import chat_approve
        self.ca = chat_approve
        self.ws = Path(tempfile.mkdtemp())
        (self.ws / "data").mkdir()
        (self.ws / "data" / "a.md").write_text("old\n", encoding="utf-8")
        self.events = []
        self.ap = chat_approve.Approvals(self.events.append)
        self.addCleanup(self.ap.close)
        try:
            env = self.ap.agent_env()   # ここでローカルのポートを開く
        except PermissionError:   # サンドボックスなど、ポートを開けない環境
            self.skipTest("ローカルのポートを開けないため、承認カードの試験は省く")
        self.box = agent.Box(self.ws, approve=lambda n, i: chat_approve.ask_via_env(n, i, env))

    def answer_when_asked(self, allow):
        import threading
        import time

        def run():
            for _ in range(200):
                asks = [e for e in self.events if e.get("k") == "approve"]
                if asks:
                    return self.ap.answer(asks[0]["id"], allow)
                time.sleep(0.02)
        t = threading.Thread(target=run)
        t.start()
        return t

    def test_allow_then_edit(self):
        self.box.read("data/a.md")
        t = self.answer_when_asked(True)
        out = self.box.run("edit", {"path": "data/a.md", "old": "old", "new": "new"})
        t.join()
        self.assertIn("書き換えました", out)
        ask = next(e for e in self.events if e.get("k") == "approve")
        self.assertEqual((ask["name"], ask["text"]), ("ファイルの書き換え", "data/a.md"))

    def test_deny_keeps_file(self):
        t = self.answer_when_asked(False)
        out = self.box.run("write", {"path": "data/b.md", "content": "x"})
        t.join()
        self.assertIn("変更していません", out)
        self.assertFalse((self.ws / "data" / "b.md").exists())

    def test_read_only_tasks_not_asked_and_no_channel_refuses(self):
        with mock.patch.object(agent.subprocess, "run", return_value=mock.Mock(stdout="ok", stderr="", returncode=0)):
            self.box.run("tasks", {"args": "summary"})
            self.assertEqual(self.events, [])
            box = agent.Box(self.ws, approve=lambda n, i: self.ca.ask_via_env(n, i, {}))
            self.assertIn("承認カードを出せない", box.run("tasks", {"args": "worklog PROJ-1 --log x"}))

    def test_doc_difference_uses_decimal_and_does_not_request_approval(self):
        cases = [
            ("9,800 10,500", "比較値 10,500 − 基準値 9,800 = +700"),
            ("72,160 71,720", "比較値 71,720 − 基準値 72,160 = -440"),
            ("-1,000.20 -1,000.10", "比較値 -1,000.10 − 基準値 -1,000.20 = +0.10"),
            ("0.1 0.10", "比較値 0.10 − 基準値 0.1 = 0"),
        ]
        for args, expected in cases:
            with self.subTest(args=args):
                self.assertEqual(self.box.run("tasks", {"args": f"doc difference {args}"}), expected)
        self.assertIn("終了コード 2", self.box.run("tasks", {"args": "doc difference 10,00 3"}))
        self.assertEqual(self.events, [])


class LocalToolsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.ws = root / "workspace"
        self.cwd = root / "project"
        self.cwd.mkdir()
        (self.ws / "data").mkdir(parents=True)
        self.events = []
        for target, value in (
            ("bridge_ai.codex_api.openai_key", ("fixture", "fixture")),
            ("bridge_ai.cloud_link.load", None),
            ("bridge_ai.decide.route", {"route": "agent_work", "confidence": 1}),
            ("codex_stats.sessions", ([], None)),
        ):
            self.enterContext(mock.patch(target, return_value=value))
        self.enterContext(mock.patch.object(bridge_ai, "emit", lambda *events: self.events.extend(events)))
        self.edits = self.enterContext(mock.patch.object(bridge_ai, "_emit_edits"))

    def chat(self, *options):
        argv = ["bridge_ai.py", "--workspace", str(self.ws), "--cwd", str(self.cwd), *options, "--", "Current request"]
        with mock.patch.object(sys, "argv", argv):
            return bridge_ai.main()

    def tool(self, name, **args):
        return {"output": [{"type": "function_call", "call_id": "call1", "name": name,
                            "arguments": json.dumps(args)}],
                "usage": {"input_tokens": 120, "input_tokens_details": {"cached_tokens": 20}, "output_tokens": 8}}

    def test_local_safe_allow_deny_missing_card_and_auto(self):
        for mode, approval, led_to_write in (("safe", {"behavior": "allow"}, True),
                                              ("safe", {"behavior": "deny"}, False),
                                              ("safe", None, False), ("auto", None, True)):
            with self.subTest(mode=mode, approval=approval):
                path = self.ws / "target.md"
                path.unlink(missing_ok=True)
                with mock.patch.object(bridge_ai.chat_approve, "ask_via_env", return_value=approval) as ask, \
                     mock.patch.object(agent, "call", side_effect=[self.tool("write", path=path.name, content="fixture"),
                                                                  {"output": [msg("Finished")]}]):
                    self.assertEqual(self.chat("--mode", mode), 0)
                self.assertEqual(path.exists(), led_to_write)
                self.assertEqual(ask.call_count, int(mode == "safe"))
        self.assertEqual(self.edits.call_args_list, [mock.call([str(path)])] * 2)

    def test_default_selected_and_budget_models(self):
        for options, expected in [((), agent.MODEL), (("--model", "gpt-6.2-sol"), "gpt-6.2-sol")]:
            with mock.patch.object(agent, "call", return_value={"output": [msg("Done")]}) as api:
                self.assertEqual(self.chat(*options), 0)
            self.assertEqual(api.call_args.args[0]["model"], expected)
            self.assertTrue(any(e.get("model") == expected for e in self.events))
        (self.ws / "data" / "profile.yaml").write_text("bridge_ai_quota:\n  monthly_usd: 1\n")
        bridge_ai.oneshot.record(self.ws / ".bridge", {"job": "agent", "cost": 2})
        with mock.patch.object(agent, "call", return_value={"output": [msg("Done")]}) as api:
            self.assertEqual(self.chat("--model", "gpt-6.2-sol"), 0)
        self.assertEqual(api.call_args.args[0]["model"], bridge_ai.bridge_ai_quota.LIGHT_MODEL)

    def test_model_choices_exclude_cli_only_and_other_providers(self):
        from agents import BridgeAI
        for model in ("gpt-6.3-astra", "gpt-6-luna", "gpt-6.1-terra", "gpt-5.1-mini"):
            self.assertTrue(BridgeAI.supports_model(model))
        for model in ("gpt-5.1-codex", "gpt-realtime", "claude-opus-5-5", "auto", None):
            self.assertFalse(BridgeAI.supports_model(model))

    def test_usage_survives_success_and_partial_failure_and_marks_unknown_price(self):
        responses = [({"output": [msg("Done")], "usage": {"input_tokens": 100}}, agent.MODEL, 0),
                     (RuntimeError("Temporary failure"), agent.MODEL, 1),
                     ({"output": [msg("Done")]}, "gpt-6.3-astra", 0)]
        for response, model, status in responses:
            with mock.patch.object(agent, "call", side_effect=[self.tool("list"), response]):
                self.assertEqual(self.chat("--model", model), status)
        recorded = bridge_ai.oneshot.records(self.ws / ".bridge")
        self.assertEqual([r["job"] for r in recorded], ["agent"] * 3)
        self.assertEqual([r["model"] for r in recorded], [model for _, model, _ in responses])
        self.assertEqual([r["ok"] for r in recorded], [True, False, True])
        self.assertEqual(recorded[1]["u"], [100, 8, 20, 0])
        self.assertGreater(recorded[1]["cost"], 0)
        self.assertIsNone(recorded[2]["cost"])
        usage = bridge_ai.bridge_ai_quota.monthly_usage(self.ws)
        self.assertEqual(usage["groups"][0]["purpose"], "agent")
        self.assertEqual(usage["groups"][0]["unknown_price_count"], 1)
        self.assertEqual(usage["total"], round(sum(r["cost"] for r in recorded[:2]), 4))

    def test_local_failure_shows_cause_without_api_body(self):
        cases = [('OpenAI の API がエラーを返しました（401）: {"message": "Incorrect API key: fixture-key"}', "OpenAI API 401"),
                 ("AI に届きませんでした: timed out", "OpenAI API connection error")]
        for message, detail in cases:
            with mock.patch.object(agent, "call", side_effect=RuntimeError(message)):
                self.assertEqual(self.chat(), 1)
            self.assertEqual(self.events[-1]["detail"], detail)
            self.assertNotIn("fixture-key", json.dumps(self.events))

    def test_legacy_codex_conversation_resumes_once(self):
        prior = [{"role": "user", "text": "Earlier request"}, {"role": "assistant", "text": "Earlier result"}]
        bridge_ai._save(self.ws, {"id": "legacy", "history": prior, "codex": "old-thread"})
        with mock.patch.object(agent, "call", return_value={"output": [msg("Continued")]}) as api:
            self.assertEqual(self.chat("--session", "legacy"), 0)
            self.assertEqual(self.chat("--session", "legacy"), 0)
        first = api.call_args_list[0].args[0]
        second = api.call_args_list[1].args[0]
        self.assertIn("Earlier result", first["input"][0]["content"])
        self.assertEqual(second["input"][-1]["content"], "Current request")
        self.assertEqual(bridge_ai._load(self.ws, "legacy")["history"][:2], prior)

    def test_missing_or_unreadable_key_uses_cloud_or_stops(self):
        for key_error in (None, bridge_ai.vault_crypt.Unavailable("Locked")):
            with mock.patch.object(bridge_ai.codex_api, "openai_key", return_value=(None, ""), side_effect=key_error), \
                 mock.patch.object(agent, "call") as api:
                self.assertEqual(self.chat(), 1)
                self.assertIn("OpenAI", self.events[-1]["text"])
                with mock.patch.object(cloud_link, "load", return_value={"url": "fixture"}), \
                     mock.patch.object(cloud_link, "ask_ai", return_value={"output": [msg("Cloud reply")]}) as cloud:
                    self.assertEqual(self.chat("--model", "gpt-6.2-sol"), 0)
                    self.assertEqual(cloud.call_args.args[1], "agent_step")
                    self.assertNotIn("model", cloud.call_args.kwargs)
                api.assert_not_called()

    def test_failed_one_shot_continues_with_tools(self):
        with mock.patch.object(bridge_ai.decide, "route", return_value={"route": "quick_answer", "confidence": 1}), \
             mock.patch.object(bridge_ai, "answer", side_effect=RuntimeError("Unavailable")), \
             mock.patch.object(agent, "call", return_value={"output": [msg("Continued")]}) as api:
            self.assertEqual(self.chat(), 0)
        self.assertEqual(api.call_args.args[0]["model"], agent.MODEL)

    def test_relative_paths_prefer_workspace_and_preserve_boundaries(self):
        (self.cwd / "fixture.md").write_text("project copy")
        box = agent.Box(self.ws, self.cwd)
        self.assertIn("project copy", box.read("fixture.md"))
        (self.ws / "fixture.md").write_text("workspace copy")
        self.assertIn("Using the workspace copy", box.read("fixture.md"))
        self.assertIn("workspace copy", box.read("fixture.md"))
        self.assertIn("workspace copy", box.grep("workspace copy", "fixture.md"))
        box.write("new.md", "new content")
        self.assertTrue((self.ws / "new.md").exists())
        outside = self.ws.parent / "outside.md"
        outside.write_text("outside scope")
        (self.cwd / "link.md").symlink_to(outside)
        (self.cwd / ".env").write_text("fixture")
        for path in (str(outside), "link.md", ".env"):
            with self.assertRaises(PermissionError):
                box.read(path)
        self.assertNotIn("outside scope", box.grep("outside scope", str(self.cwd)))
        self.assertIn(str(self.cwd), agent.instructions(self.ws, cwd=self.cwd))


@unittest.skipUnless(sys.platform == "darwin", "requires macOS")
class JournalSandboxTest(unittest.TestCase):
    def setUp(self):
        import journal_owner
        import subprocess
        import packs
        if subprocess.run(["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true"],
                          capture_output=True).returncode:
            self.skipTest("macOS sandbox cannot start inside the current sandbox")
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.ws = root / "workspace"
        self.cwd = root / "project"
        self.ws.mkdir()
        self.cwd.mkdir()
        packs.initialize_workspace(self.ws)
        packs.set_enabled(self.ws, "bookkeeping", True)
        (self.cwd / "fixture.md").write_text("# Fixture\n\n## Slide\n\nFixture content\n")
        with mock.patch.object(journal_owner, "authenticate"):
            journal_owner.mode(self.ws, True, {"enable": True})
        self.book = journal_owner.root(self.ws) / "group-journal" / "2027-01.json"
        self.book.parent.mkdir(exist_ok=True)
        self.book.write_text('{"entries":[]}')

    def run_protected(self, script):
        import journal_owner
        import os
        import subprocess
        argv = [sys.executable, "-B", "-c", script, str(self.ws), str(self.cwd), str(self.book), str(agent.HERE)]
        with journal_owner.launch(self.ws, argv, env={**os.environ, "BRIDGE_HOME": str(self.ws)},
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as proc:
            out, _ = proc.communicate(timeout=30)
            self.assertEqual(proc.returncode, 0, out)

    def test_protected_turn_can_read_work_folder_file(self):
        self.run_protected("""
import json, sys
from pathlib import Path
from unittest.mock import patch
ws, cwd, book, tools = map(Path, sys.argv[1:])
sys.path.insert(0, str(tools))
import bridge_ai_agent as agent
def call(body, key):
    if any(i.get("type") == "function_call_output" for i in body["input"]):
        assert "Fixture content" in body["input"][-1]["output"], body["input"][-1]
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": "Read"}]}]}
    return {"output": [{"type": "function_call", "call_id": "c1", "name": "read",
                        "arguments": json.dumps({"path": "fixture.md"})}]}
with patch.object(agent, "call", call):
    assert agent.run_turn(ws, cwd, {}, "Read fixture.md", key="fixture")["text"] == "Read"
""")

    def test_protected_book_rejects_tool_and_tasks_child_writes(self):
        self.run_protected("""
import shlex, sys
from pathlib import Path
ws, cwd, book, tools = map(Path, sys.argv[1:])
sys.path.insert(0, str(tools))
import bridge_ai_agent as agent
box = agent.Box(ws, cwd)
direct = box.run("write", {"path": str(book), "content": "changed", "overwrite": True})
assert "Operation not permitted" in direct or "Permission denied" in direct, direct
command = ["doc", "slides", str(cwd / "fixture.md"), "--out"]
control = box.tasks(shlex.join(command + [str(ws / "slides")]))
assert (ws / "slides" / "slides.json").exists(), control
output = ws / "protected-slides"
output.mkdir()
(output / "slides.json").symlink_to(book)
protected = box.tasks(shlex.join(command + [str(output)]))
assert "Operation not permitted" in protected or "Permission denied" in protected, protected
assert (output / "media").is_dir(), protected
""")
        self.assertEqual(self.book.read_text(), '{"entries":[]}')


class DocReadTest(unittest.TestCase):
    """read が PDF・Office の文字を取り出して読む（tools/doc_text.py）。"""

    def setUp(self):
        import shutil
        import zipfile
        self.ws = Path(tempfile.mkdtemp())
        (self.ws / "data").mkdir()
        shutil.copy(Path(__file__).resolve().parent / "bridge_ai_eval" / "fixtures" / "docs" / "見積書.pdf", self.ws / "q.pdf")
        with zipfile.ZipFile(self.ws / "a.docx", "w") as z:
            z.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                                            "<w:body><w:p><w:r><w:t>会議室Bで月1回</w:t></w:r></w:p></w:body></w:document>")
        # 文字の入っていない1ページの PDF（スキャンした画像だけの PDF の代わり）
        objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"]
        out, offs = b"%PDF-1.4\n", []
        for i, o in enumerate(objs, 1):
            offs.append(len(out))
            out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
        x = len(out)
        out += b"xref\n0 4\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % o for o in offs)
        out += b"trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % x
        (self.ws / "blank.pdf").write_bytes(out)
        self.box = agent.Box(self.ws)

    @unittest.skipUnless(sys.platform == "darwin" or __import__("shutil").which("pdftotext"), "PDF の文字を取り出す手段が無い")
    def test_pdf_text_with_pages(self):
        out = self.box.run("read", {"path": "q.pdf"})
        self.assertIn("1 ページ", out)
        self.assertIn("Total: 71,720 JPY", out)
        self.assertIn("2026-12-25", out)

    @unittest.skipUnless(sys.platform == "darwin" or __import__("shutil").which("pdftotext"), "PDF の文字を取り出す手段が無い")
    def test_pdf_without_text_says_why(self):
        out = self.box.run("read", {"path": "blank.pdf"})
        self.assertTrue(out.startswith("エラー:"), out)
        self.assertIn("文字が入っていない", out)

    def test_docx_text_and_not_editable(self):
        self.assertIn("会議室Bで月1回", self.box.run("read", {"path": "a.docx"}))
        out = self.box.run("edit", {"path": "a.docx", "old": "会議室B", "new": "会議室C"})
        self.assertTrue(out.startswith("エラー:"), out)

    def test_broken_office_file_is_tool_error(self):
        (self.ws / "b.xlsx").write_bytes(b"not a zip")
        self.assertTrue(self.box.run("read", {"path": "b.xlsx"}).startswith("エラー:"))


def _png(w, h, noise=False):
    """テスト用の PNG（noise=True は圧縮が効かない大きいもの）。"""
    import os
    import struct
    import zlib
    raw = b"".join(b"\x00" + (os.urandom(w * 3) if noise else b"\xff" * (w * 3)) for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


class ImageReadTest(unittest.TestCase):
    """read で開いた画像を、AI に画像として渡す（tools/agent_images.py）。"""

    def setUp(self):
        self.ws = Path(tempfile.mkdtemp())
        (self.ws / "data").mkdir()
        (self.ws / "a.png").write_bytes(_png(40, 30))

    def test_read_png_returns_note_and_keeps_image(self):
        box = agent.Box(self.ws)
        out = box.run("read", {"path": "a.png"})
        self.assertIn("40x30", out)
        self.assertEqual(len(box.images), 1)
        self.assertTrue(box.images[0][1].startswith("data:image/png;base64,"))

    def test_large_image_is_shrunk(self):
        import agent_images
        import image_convert
        if not image_convert.available():
            self.skipTest("画像変換の部品が要る")
        (self.ws / "big.png").write_bytes(_png(2400, 300))
        try:
            url, desc = agent_images.load(self.ws / "big.png")
        except ValueError:
            if sys.platform == "darwin":   # サンドボックスで sips が一時ファイルに書けないことがある
                self.skipTest("sips が書き込めない環境")
            raise
        self.assertLessEqual(len(url), agent_images.MAX_B64 + 40)
        self.assertTrue(desc.startswith("1600x"), desc)

    def test_image_sent_after_tool_result_and_old_ones_dropped(self):
        import agent_images
        sent = []

        def call(body, key):
            sent.append(json.loads(json.dumps(body["input"])))
            if len(sent) <= 3:
                return {"output": [{"type": "function_call", "call_id": f"c{len(sent)}", "name": "read", "arguments": '{"path": "a.png"}'}], "usage": {}}
            return {"output": [msg("見ました")], "usage": {}}
        with mock.patch.object(agent, "call", call):
            r = agent.run_turn(self.ws, self.ws, {"items": []}, "図を見て", key="k", on_event=lambda e: None)
        self.assertEqual(r["text"], "見ました")
        second = sent[1]
        self.assertEqual(second[-2]["type"], "function_call_output")
        self.assertEqual(second[-1]["content"][1]["type"], "input_image")
        images = [c for it in sent[-1] if isinstance(it.get("content"), list) for c in it["content"] if c.get("type") == "input_image"]
        self.assertEqual(len(images), agent_images.KEEP)   # 3回開いても、残すのは直近の2枚
        self.assertIn(agent_images.DROPPED, json.dumps(sent[-1], ensure_ascii=False))

    def test_rendered_png_folder_is_readable_but_not_its_parent(self):
        import os
        tmp = Path(tempfile.mkdtemp())
        (tmp / "dayshirube-drawio").mkdir()
        (tmp / "dayshirube-drawio" / "図.png").write_bytes(_png(20, 10))
        (tmp / "other.png").write_bytes(_png(20, 10))
        with mock.patch.dict(os.environ, {"TMPDIR": str(tmp)}):
            box = agent.Box(self.ws)
        self.assertIn("20x10", box.run("read", {"path": str(tmp / "dayshirube-drawio" / "図.png")}))
        self.assertIn("読めません", box.run("read", {"path": str(tmp / "other.png")}))

    def test_fit_returns_items_even_when_still_too_big(self):
        big = [{"role": "user", "content": "x" * (agent.RELAY_BYTES + 1000)}]
        self.assertEqual(agent._fit(big, 0), big)   # 縮めきれなくても中身を返す（入口が大きさで断る）


if __name__ == "__main__":
    unittest.main()
