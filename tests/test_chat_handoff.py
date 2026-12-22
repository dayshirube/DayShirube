"""利用上限で切り替えたチャットと、古い画面からの送信を実際のジョブ処理で確かめる。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import json
import os
import secrets
from contextlib import ExitStack
from io import StringIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Event
import time
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import agents
import chat_quota
import notification_history
import settings
import tasks

CLAUDE = "10000000-1000-4000-8000-000000000001"
CODEX = "20000000-2000-4000-8000-000000000002"
ANTIGRAVITY = "30000000-3000-4000-8000-000000000003"
LIMIT = "You've hit your 5-hour limit · resets 4:50am (Asia/Tokyo)"
ATTACHMENT = {"media_type": "image/png", "data": "aW1hZ2U="}


def event(kind, **fields):
    return {"type": kind, **fields}


class ChatHandoff(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        self.root = Path(stack.enter_context(TemporaryDirectory()))
        data = self.root / "data"
        data.mkdir()
        (data / "profile.yaml").touch()
        self.profile = {"preferences": {chat_quota.PREFERENCE: True}}
        self.claude = [
            event("system", subtype="init", session_id=CLAUDE),
            event("assistant", isApiErrorMessage=True, apiError="usage_limit_reached",
                  message={"id": "quota", "content": [{"type": "text", "text": LIMIT}]}),
            event("result", is_error=False, result=LIMIT),
        ]
        self.codex = [
            event("thread.started", thread_id=CODEX),
            event("item.completed", item={"id": "answer", "type": "agent_message", "text": "続き完了"}),
            event("turn.completed"),
        ]
        self.antigravity = [
            {"event": "init", "conversation_id": ANTIGRAVITY},
            {"event": "step_update", "step_update": {"step_type": "agent_response", "state": "DONE", "text_delta": "引き継ぎ完了"}},
            {"event": "result", "result": {"status": "SUCCESS"}},
        ]
        self.claude_stderr = ""
        self.calls = []
        self.codex_inputs = []
        for name, val in {
            "ROOT": self.root, "DATA": data, "GEN": self.root / ".bridge", "CHAT_SESSIONS": data / "sessions.json",
            "CHAT_LOGS": data / "logs", "CLAUDE_HOME": self.root / ".claude", "CLAUDE_LIMITS": data / "limits.json",
            "CHAT_JOBS": {}, "HARNESS_PENDING": {}, "_chat_cwd": lambda *_: self.root, "_claude_bin": lambda: "claude",
            "load_profile": lambda: self.profile, "load_ui": lambda: {"language": "ja"},
        }.items():
            stack.enter_context(patch.object(tasks, name, val))
        stack.enter_context(patch.object(agents.Codex, "bin", return_value="codex"))
        stack.enter_context(patch.object(agents.Codex, "watch_edits", False))
        stack.enter_context(patch.object(agents.Antigravity, "bin", return_value="agy"))
        stack.enter_context(patch.object(agents.Antigravity, "watch_edits", False))
        stack.enter_context(patch("harness.ChatGuard", return_value=None))
        stack.enter_context(patch.object(tasks, "pack_hooks", return_value=[]))
        stack.enter_context(patch.object(tasks, "_chat_save_after"))
        self.name = stack.enter_context(patch.object(tasks, "_chat_title_candidate", return_value="課金プランを決める"))
        stack.enter_context(patch("subprocess.Popen", side_effect=self.popen))

    def tearDown(self):
        # done はチャットの完了。名前の保存が終わってから一時ワークスペースを片付ける。
        end = time.monotonic() + 3
        while time.monotonic() < end:
            with tasks._CHAT_LOCK:
                if not any(job.get("naming") for job in tasks.CHAT_JOBS.values()):
                    return
            time.sleep(.01)
        self.fail("会話名の保存が終わりませんでした")

    def popen(self, argv, **options):
        self.calls.append((argv, options["cwd"]))
        kind = argv[0]
        events = {"claude": self.claude, "codex": self.codex, "agy": self.antigravity}[kind]
        process = MagicMock()
        if argv[1] == "app-server":
            self.codex_inputs.append(process.stdin)
            context = {"threadId": CODEX, "turnId": "turn-1"}
            packets = [{"id": 1, "result": {}}]
            for e in events:
                if e["type"] == "thread.started":
                    packets += [{"id": 2, "result": {"thread": {"id": e["thread_id"]}}},
                                {"id": 3, "result": {"turn": {"id": "turn-1"}}}]
                elif e["type"] in ("item.started", "item.completed"):
                    item = e["item"]
                    packets.append({"method": e["type"].replace(".", "/"), "params": {
                        **context, "item": {**item, "type": "agentMessage" if item["type"] == "agent_message" else item["type"]},
                    }})
                elif e["type"] == "turn.completed":
                    packets.append({"method": "turn/completed", "params": {
                        **context, "turn": {"id": "turn-1", "status": "completed"},
                    }})
                elif e["type"] == "turn.failed":
                    if len(packets) == 1:
                        packets.append({"id": 2, "error": e["error"]})
                    else:
                        packets.append({"method": "turn/completed", "params": {
                            **context, "turn": {"id": "turn-1", "status": "failed", "error": e["error"]},
                        }})
            events = packets
        process.stdout = StringIO("".join(json.dumps(e) + "\n" for e in events))
        process.stderr = StringIO(self.claude_stderr if kind == "claude" else "")
        process.returncode = 1
        process.poll.return_value = process.returncode
        return process

    def codex_request(self, method):
        messages = [json.loads(call.args[0]) for call in self.codex_inputs[-1].write.call_args_list]
        return next(m["params"] for m in messages if m["method"] == method)

    def record_claude(self, *records):
        path = tasks.CLAUDE_HOME / "projects" / "test" / f"{CLAUDE}.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text("".join(json.dumps(r) + "\n" for r in records))

    def send(self, message="今の依頼", **options):
        job = tasks.chat_start(message, options.pop("session", None), None, "safe", **options)
        return self.finished(job)

    def finished(self, job):
        end = time.monotonic() + 4
        while time.monotonic() < end:
            reply = tasks.chat_poll(job, 0)
            if reply["done"]:
                self.assertEqual(sum(e["k"] == "done" for e in reply["events"]), 1)
                return reply
            time.sleep(.01)
        self.fail("ジョブが終わりませんでした")

    def test_codex_auto_promotes_an_underestimated_workflow_and_remembers_it(self):
        import chat_plan
        self.profile["preferences"]["skill_pick"] = True
        result = {"skills": [{"name": "trend", "probability": 0.94}], "sec": 0,
                  "extra": [{"type": "choice", "choice": v} for v in ("standard", "off", "light")]}
        with patch("skill_pick.available", return_value=[{"name": "trend", "description": "Create an issue"}]), \
                patch("cloud_link.load", return_value=None), patch("skill_pick.pick", return_value=result):
            self.finished(tasks.chat_start("今日の分をお願い", None, "auto", "safe", agent="codex"))
        self.assertEqual(self.codex_request("thread/start")["model"], "gpt-6.2-sol")
        self.assertEqual(chat_plan.saved(self.root, CODEX)["depth"], "standard")
        log = self.root / ".bridge" / "chat_plan_log.jsonl"
        self.assertEqual(json.loads(log.read_text())["how"], "workflow")
        with patch("skill_pick.for_claude", return_value=("", None, None)):
            self.finished(tasks.chat_start("続けて", CODEX, "auto", "safe", agent="codex"))
        self.assertEqual(self.codex_request("thread/resume")["model"], "gpt-6.2-sol")

    def test_manual_codex_model_survives_a_multi_step_request(self):
        self.finished(tasks.chat_start("Research the options, then write and verify the report", None,
                                       "gpt-6.1-terra", "safe", agent="codex"))
        self.assertEqual(self.codex_request("thread/start")["model"], "gpt-6.1-terra")

    @outside_sandbox
    def test_payment_credentials_stay_out_of_agent_requests(self):
        key = "sk_test_" + secrets.token_hex(16)
        self.claude[1:] = [event("result", is_error=False, result="OK")]
        launched = []

        def capture(argv, **options):
            proc = self.popen(argv, **options)
            launched.append((argv, proc, options["env"]))
            return proc

        with patch.dict(os.environ, STRIPE_SECRET_KEY=key), patch("subprocess.Popen", side_effect=capture):
            for agent in ("claude", "codex"):
                with self.subTest(agent=agent):
                    self.send("po_123 " + key, agent=agent)
                    argv, proc, env = launched[-1]
                    self.assertNotIn("STRIPE_SECRET_KEY", env)
                    payload = str(argv) + str(proc.stdin.write.call_args_list)
                    self.assertTrue("po_123 [REDACTED]" in payload)
                    self.assertFalse(key in payload)
        # Claude maintains its own history. The local JSONL is written for Codex.
        self.assertTrue(tasks._chat_log_read(CODEX)[0]["text"] == "po_123 [REDACTED]")
        self.record_claude(event("user", message={"content": "po_123 " + key}))
        self.assertTrue(tasks._chat_native_history(CLAUDE, "claude")[0]["text"] == "po_123 [REDACTED]")

    def test_codex_compaction_is_shown_once_and_saved_at_completion(self):
        item = {"id": "compact", "type": "contextCompaction"}
        self.codex[1:1] = [event("item.started", item=item), event("item.completed", item=item)]
        result = self.send(agent="codex")
        self.assertEqual([e for e in result["events"] if e["k"] == "compaction"], [{"k": "compaction"}])
        self.assertEqual([m["role"] for m in tasks.chat_history(CODEX)], ["user", "compaction", "assistant"])
        self.assertEqual([m["role"] for m in tasks._chat_native_history(CODEX, "codex")], ["user", "assistant"])

    @outside_sandbox
    def test_claude_compaction_preserves_saved_handoff_offsets(self):
        compact = event("system", subtype="compact_boundary")
        sidechain = {**compact, "isSidechain": True, "parent_tool_use_id": "child"}
        self.claude[1:] = [compact, sidechain, event("result", is_error=False)]
        result = self.send(agent="claude")
        self.assertEqual([e for e in result["events"] if e["k"] == "compaction"], [{"k": "compaction"}])
        self.record_claude(event("user", message={"content": "First turn"}), compact,
                           event("user", message={"content": "Second turn"}), sidechain)
        rows = [{"id": CLAUDE, "segments": [
            {"native": CLAUDE, "agent": "claude", "start": 0},
            {"native": CODEX, "agent": "codex", "start": 0},
            {"native": CLAUDE, "agent": "claude", "start": 2, "message": "Resumed turn"},
        ]}]
        with (tasks.CLAUDE_HOME / "projects" / "test" / f"{CLAUDE}.jsonl").open("a") as log:
            log.write(json.dumps(event("user", message={"content": "Resume prompt"})) + "\n")
        with patch.object(tasks, "_chat_session_rows", return_value=rows):
            self.assertEqual([m["role"] for m in tasks.chat_history(CLAUDE)],
                             ["user", "compaction", "user", "handoff", "handoff", "user"])
            self.assertEqual(tasks.chat_history(CLAUDE)[-1]["text"], "Resumed turn")

    def test_title_uses_the_first_completed_reply_once(self):
        self.send("リリースしたいけど、課金プランとかどうしよう", agent="codex")
        end = time.monotonic() + 2
        while tasks.chat_all_sessions()[0].get("title_pending") and time.monotonic() < end:
            time.sleep(.01)
        self.assertEqual(tasks.chat_all_sessions()[0]["title"], "課金プランを決める")
        self.name.assert_called_once_with("リリースしたいけど、課金プランとかどうしよう", "続き完了", "codex")
        self.send("続き", session=CODEX)
        self.name.assert_called_once()

    @outside_sandbox
    def test_chat_default_model_and_effort_reach_cli_and_allow_override(self):
        self.profile["chat_defaults"] = {"claude": {"model": "opus", "effort": "high", "speed": "fast"},
                                         "codex": {"model": "gpt-test", "effort": "medium", "speed": "fast"}}
        self.profile["preferences"][chat_quota.PREFERENCE] = "off"
        self.send(title="Claude default")
        argv = self.calls[-1][0]
        self.assertEqual(argv[argv.index("--model") + 1], "opus")
        self.assertTrue(json.loads(argv[argv.index("--settings") + 1])["fastMode"])
        self.finished(tasks.chat_start("Sonnet を使う", None, "sonnet", "safe", title="Sonnet"))
        argv = self.calls[-1][0]
        self.assertEqual(argv[argv.index("--model") + 1], "sonnet")
        self.assertFalse(json.loads(argv[argv.index("--settings") + 1])["fastMode"])
        self.assertEqual(argv[argv.index("--effort") + 1], "high")
        self.send(agent="codex", title="Codex default")
        self.assertEqual(self.codex_request("thread/start")["model"], "gpt-test")
        self.assertEqual(self.codex_request("turn/start")["effort"], "medium")
        self.assertEqual(self.codex_request("turn/start")["serviceTierForTurn"], "priority")
        self.finished(tasks.chat_start("明示した設定", None, "gpt-override", "safe", agent="codex", effort="low", service_tier="default", title="Override"))
        self.assertEqual(self.codex_request("turn/start")["serviceTierForTurn"], "default")
        self.assertEqual(self.codex_request("thread/start")["model"], "gpt-override")
        self.assertEqual(self.codex_request("turn/start")["effort"], "low")

    @outside_sandbox
    def test_configured_claude_model_is_listed_and_used_as_default(self):
        model = "claude-opus-5-5"
        self.profile["agents"] = {"claude": {"models": ["opus", model]}}
        self.profile["chat_defaults"] = {"claude": {"model": model, "hidden_models": [model]}}
        self.profile["preferences"][chat_quota.PREFERENCE] = "off"
        claude, = tasks.chat_agents(["claude"])
        self.assertEqual(dict(claude["models"])["opus"], "Opus")
        self.assertEqual(dict(claude["models"])[model], model)
        self.assertEqual(claude["chat_defaults"]["hidden_models"], [model])
        self.send(title="Pinned Claude model")
        argv = self.calls[-1][0]
        self.assertEqual(argv[argv.index("--model") + 1], model)

    def test_lowering_chat_limit_keeps_running_jobs_and_reports_configured_limit(self):
        self.profile["chat_defaults"] = {"claude": {"max_running": 1}, "codex": {"max_running": 6}}
        tasks.CHAT_JOBS.update(cl1={"agent": "claude", "done": False}, cl2={"agent": "claude", "done": False})
        for index in range(5):
            tasks.CHAT_JOBS[f"cx{index}"] = {"agent": "codex", "done": False}
        with self.assertRaisesRegex(ValueError, "Claude.*同時に1件まで"):
            self.send()
        self.assertFalse(tasks.CHAT_JOBS["cl2"]["done"])
        self.assertTrue(tasks._chat_has_slot("codex"))

    def test_each_setting_saves_without_overwriting_other_values(self):
        profile = tasks.DATA / "profile.yaml"
        profile.write_text("chat_defaults:\n  claude: {model: sonnet}\n\n  codex: {effort: high}\n\nweek_end: thu\n")
        load = lambda: tasks.yaml.safe_load(profile.read_text())
        settings.save_chat_default(tasks.DATA, load(), {"agent": "claude", "field": "max_running", "value": 1})
        settings.save_chat_default(tasks.DATA, load(), {"agent": "claude", "field": "model", "value": ""})
        settings.save_chat_default(tasks.DATA, load(), {"agent": "claude", "field": "hidden_models", "value": ["sonnet", "fable"]})
        settings.save_chat_default(tasks.DATA, load(), {"agent": "claude", "field": "speed", "value": "fast"})
        settings.save_chat_default(tasks.DATA, load(), {"agent": "codex", "field": "mode", "value": "auto"})
        self.assertEqual(load()["week_end"], "thu")
        self.assertEqual(settings.chat_defaults(load(), "claude"), {"model": "", "effort": "", "max_running": 1,
            "speed": "fast", "hidden_models": ["sonnet", "fable"], "mode": ""})
        self.assertEqual(settings.chat_defaults(load(), "codex"), {"model": "", "effort": "high", "max_running": 4,
            "speed": "default", "hidden_models": [], "mode": "auto"})
        for agent, invalid in (("claude", "no-confirm"), ("codex", "auto-deny"), ("codex", "no-confirm"), ("antigravity", True)):
            with self.assertRaises(ValueError):
                settings.save_chat_default(tasks.DATA, load(), {"agent": agent, "field": "mode", "value": invalid})
        settings.save_chat_default(tasks.DATA, load(), {"agent": "codex", "field": "mode", "value": ""})
        self.assertEqual(settings.chat_defaults(load(), "codex")["mode"], "")
        legacy = {"chat_defaults": {"codex": {"mode": "no-confirm"}}}   # the merged mode reads as "auto"
        self.assertEqual(settings.chat_defaults(legacy, "codex")["mode"], "auto")
        for invalid in (0, 9, True, "4"):
            with self.assertRaises(ValueError):
                settings.save_chat_default(tasks.DATA, load(), {"agent": "codex", "field": "max_running", "value": invalid})

    def test_manual_title_wins_while_auto_naming(self):
        waiting, release = Event(), Event()

        def delayed_name(*_):
            waiting.set()
            release.wait(3)
            return "生成した名前"

        self.name.side_effect = delayed_name
        self.send(agent="codex")
        try:
            self.assertTrue(waiting.wait(2))
            self.assertTrue(tasks.chat_all_sessions()[0]["title_pending"])
            tasks.chat_rename(CODEX, "自分で付けた名前")
        finally:
            release.set()
        end = time.monotonic() + 3
        while tasks.chat_all_sessions()[0].get("title_pending") and time.monotonic() < end:
            time.sleep(.01)
        self.assertEqual(tasks.chat_all_sessions()[0]["title"], "自分で付けた名前")

    def test_suggestion_is_a_preview_for_an_existing_named_chat(self):
        self.send("依頼文", agent="codex", title="タスクの題")
        self.name.assert_not_called()
        self.assertEqual(tasks.chat_suggest_title(CODEX), "課金プランを決める")
        self.name.assert_called_once_with("依頼文", "続き完了", "codex")
        self.assertEqual(tasks.chat_all_sessions()[0]["title"], "タスクの題")

    @outside_sandbox
    def test_claude_follows_only_successful_file_edits(self):
        saved = str(self.root / "saved.md")
        rejected = str(self.root / "rejected.md")
        self.claude = [
            event("system", subtype="init", session_id=CLAUDE),
            event("assistant", message={"id": "edits", "content": [
                {"type": "tool_use", "id": "saved", "name": "Edit",
                 "input": {"file_path": saved, "old_string": "before", "new_string": "after"}},
                {"type": "tool_use", "id": "rejected", "name": "Write",
                 "input": {"file_path": rejected, "content": "denied"}},
            ]}),
            event("user", message={"content": [
                {"type": "tool_result", "tool_use_id": "rejected", "is_error": True, "content": "denied"},
                {"type": "tool_result", "tool_use_id": "saved", "content": "saved"},
            ]}),
            event("result", is_error=False),
        ]
        events = self.send()["events"]
        self.assertEqual([e["path"] for e in events if e["k"] == "tool" and e.get("pending")], [saved, rejected])
        self.assertEqual([(e["path"], e["hunks"]) for e in events if e["k"] == "edit"],
                         [(saved, [{"old": "before", "new": "after"}])])

    @outside_sandbox
    def test_quota_continues_once_with_same_thread_folder_and_attachment(self):
        self.record_claude(
            event("user", message={"content": "今の依頼"}),
            event("assistant", message={"content": [
                {"type": "tool_use", "name": "Write", "input": {"file_path": str(self.root / "draft.py")}}
            ]}),
        )
        self.profile["preferences"]["notify_chat"] = True
        notifier = MagicMock()
        with patch.object(tasks, "_notifier", return_value=("mac", notifier)):
            reply = self.send(images=[ATTACHMENT])
        notifier.show.assert_called_once()
        self.assertEqual([item["kind"] for item in notification_history.status(tasks.GEN)["items"]], ["chat"])
        self.assertEqual(reply["session"], CLAUDE)
        self.assertEqual([call[0][0] for call in self.calls], ["claude", "codex"])
        cmd, cwd = self.calls[1]
        self.assertEqual(cwd, self.root)
        self.assertEqual(cmd[1], "app-server")
        text, image = self.codex_request("turn/start")["input"]
        self.assertEqual(image["type"], "localImage")
        self.assertIn("draft.py", text["text"])
        self.assertIn("今の依頼", text["text"])
        self.assertIn("繰り返さず", text["text"])
        self.assertEqual(tasks._chat_active_native(CLAUDE), CODEX)
        history = tasks.chat_history(CLAUDE)
        self.assertEqual([m["text"] for m in history if m["role"] == "user"], ["今の依頼"])
        self.assertEqual([m["reason"] for m in history if m["role"] == "handoff"], [chat_quota.REASON])
        self.assertTrue(reply["events"][-1]["ok"])

        self.profile["preferences"]["notify_chat"] = False
        stale = self.send("続き", session=CLAUDE, agent="codex", active_session=CLAUDE, handoff_from=CLAUDE,
                          images=[ATTACHMENT])
        self.assertEqual(self.codex_request("thread/resume")["threadId"], CODEX)
        self.assertEqual(self.codex_request("turn/start")["input"][1]["type"], "localImage")
        self.assertFalse(any(e["k"] == "handoff" for e in stale["events"]))
        self.assertEqual(len(tasks._chat_segments(CLAUDE)), 2)
        with self.assertRaisesRegex(ValueError, "引き継ぎ元"):
            self.send(session=CLAUDE, agent="antigravity", active_session=CLAUDE, handoff_from=CLAUDE)
        self.assertEqual(len(self.calls), 3)

    @outside_sandbox
    def test_quota_before_claude_session_has_one_saved_request(self):
        self.claude = []
        self.claude_stderr = LIMIT
        reply = self.send()
        self.assertEqual(reply["session"], CODEX)
        history = tasks.chat_history(CODEX)
        self.assertEqual([(m["role"], m.get("reason")) for m in history],
                         [("handoff", chat_quota.REASON), ("user", None), ("assistant", None)])
        self.assertEqual(history[1]["text"], "今の依頼")

    @outside_sandbox
    def test_codex_quota_hands_off_to_claude_only_once_with_attachment(self):
        self.profile["preferences"]["codex_auto_handoff"] = "claude"
        self.codex = [
            event("thread.started", thread_id=CODEX),
            event("turn.failed", error={"message": "Quota", "codexErrorInfo": "usageLimitExceeded"}),
        ]
        # Claude も上限に達した場合、Codex に戻らず終了する。
        reply = self.send(agent="codex", images=[ATTACHMENT])
        self.assertEqual([argv[0] for argv, _ in self.calls], ["codex", "claude"])
        self.assertEqual(reply["session"], CODEX)
        self.assertFalse(reply["events"][-1]["ok"])
        self.assertIn("--input-format", self.calls[1][0])
        self.assertEqual(tasks._chat_active_native(CODEX), CLAUDE)
        handoff, = [e for e in reply["events"] if e["k"] == "handoff"]
        self.assertEqual((handoff["agent"], handoff["reason"]), ("claude", "codex_usage_limit"))
        self.assertEqual([m["text"] for m in tasks.chat_history(CODEX) if m["role"] == "user"], ["今の依頼"])

    def test_codex_quota_before_session_uses_selected_agent(self):
        self.profile["preferences"]["codex_auto_handoff"] = "antigravity"
        self.codex = [event("turn.failed", error={"message": "You've hit your usage limit. Try again later."})]
        reply = self.send(agent="codex", ask=False)
        self.assertEqual([argv[0] for argv, _ in self.calls], ["codex", "agy"])
        self.assertEqual(reply["session"], ANTIGRAVITY)
        self.assertTrue(reply["events"][-1]["ok"])
        self.assertEqual([m["text"] for m in tasks.chat_history(ANTIGRAVITY) if m["role"] == "user"], ["今の依頼"])

    def test_antigravity_command_interruption_is_readable(self):
        self.antigravity.insert(1, {"event": "step_update", "step_update": {
            "step_type": "tool", "tool_name": "run_command", "state": "ERROR",
            "tool_info": {"error": {"message": "Command exited with code 143"}},
        }})
        reply = self.send(agent="antigravity")
        error = next(e for e in reply["events"] if e["k"] == "toolerr")
        self.assertEqual(error["text"], "コマンドが中断されました")

    def test_codex_other_failure_does_not_start_claude(self):
        self.profile["preferences"]["codex_auto_handoff"] = "claude"
        self.codex = [event("turn.failed", error={"message": "login required"})]
        self.assertFalse(self.send(agent="codex")["events"][-1]["ok"])
        self.assertEqual(len(self.calls), 1)

    @outside_sandbox
    def test_opt_out_does_not_start_codex(self):
        self.profile["preferences"][chat_quota.PREFERENCE] = "off"
        reply = self.send()
        self.assertEqual(reply["session"], CLAUDE)
        self.assertFalse(reply["events"][-1]["ok"])
        self.assertIn("利用上限", reply["events"][-1]["text"])
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(tasks._chat_active_native(CLAUDE), CLAUDE)

    @outside_sandbox
    def test_can_choose_antigravity_as_the_handoff_target(self):
        self.profile["preferences"][chat_quota.PREFERENCE] = "antigravity"
        self.profile["chat_defaults"] = {"antigravity": {"model": "gemini-test"}}
        reply = self.send()
        self.assertEqual(reply["session"], CLAUDE)
        self.assertTrue(reply["events"][-1]["ok"])
        self.assertEqual([argv[0] for argv, _ in self.calls], ["claude", "agy"])
        argv = self.calls[1][0]
        self.assertIn("今の依頼", argv[-1])
        self.assertEqual(argv[argv.index("--model") + 1], "gemini-test")
        self.assertEqual(tasks._chat_active_native(CLAUDE), ANTIGRAVITY)
        handoff, = [e for e in reply["events"] if e["k"] == "handoff"]
        self.assertEqual((handoff["agent"], handoff["reason"]), ("antigravity", chat_quota.REASON))

    @outside_sandbox
    def test_images_cannot_be_handed_off_to_antigravity(self):
        self.profile["preferences"][chat_quota.PREFERENCE] = "antigravity"
        reply = self.send(images=[ATTACHMENT])
        self.assertFalse(reply["events"][-1]["ok"])
        self.assertIn("Antigravity には画像を渡せません", reply["events"][-1]["text"])
        self.assertEqual([argv[0] for argv, _ in self.calls], ["claude"])
        self.assertEqual(tasks._chat_active_native(CLAUDE), CLAUDE)

    def test_handoff_setting_defaults_migrates_and_saves(self):
        key = chat_quota.PREFERENCE
        profile_path = tasks.DATA / "profile.yaml"

        def choice():
            profile = tasks.yaml.safe_load(profile_path.read_text())
            return settings.prefs_overview(profile or {}, {}, [])["values"][key]

        self.assertEqual(choice(), "off")
        profile_path.write_text(f"preferences:\n  {key}: true\n")
        self.assertEqual(choice(), "codex")
        for value in ("antigravity", "codex", "off"):
            settings.save_pref(tasks.DATA, key, value)
            self.assertEqual(choice(), value)
        with self.assertRaises(ValueError):
            settings.save_pref(tasks.DATA, key, "bridge-ai")
        self.assertEqual(choice(), "off")

    def test_codex_setting_is_independent_of_claude_setting(self):
        key = chat_quota.CODEX_PREFERENCE
        settings.save_pref(tasks.DATA, chat_quota.PREFERENCE, "codex")
        for value in ("claude", "antigravity", "off"):
            settings.save_pref(tasks.DATA, key, value)
            profile = tasks.yaml.safe_load((tasks.DATA / "profile.yaml").read_text())
            values = settings.prefs_overview(profile, {}, [])["values"]
            self.assertEqual(values[key], value)
            self.assertEqual(values[chat_quota.PREFERENCE], "codex")
        with self.assertRaises(ValueError):
            settings.save_pref(tasks.DATA, key, "codex")

    def test_four_running_conversations_per_agent(self):
        for agent in ("claude", "codex"):
            for i in range(4):
                tasks.CHAT_JOBS[f"{agent}-{i}"] = {"agent": agent, "session": None, "done": False}
        for agent, label in (("claude", "Claude Code"), ("codex", "Codex")):
            with self.assertRaisesRegex(ValueError, f"{label}.*4"):
                self.send(agent=agent)
        tasks.CHAT_JOBS["codex-0"]["done"] = True
        self.send(agent="codex", effort="xhigh")
        self.assertEqual(self.codex_request("turn/start")["effort"], "xhigh")
        with self.assertRaisesRegex(ValueError, "Claude Code.*4"):
            self.send()

    @outside_sandbox
    def test_quota_handoff_respects_codex_capacity(self):
        for i in range(4):
            tasks.CHAT_JOBS[str(i)] = {"agent": "codex", "session": None, "done": False}
        reply = self.send()
        self.assertEqual([argv[0] for argv, _ in self.calls], ["claude"])
        self.assertEqual(tasks._chat_active_native(CLAUDE), CLAUDE)
        self.assertFalse(reply["events"][-1]["ok"])
        self.assertRegex(reply["events"][-1]["text"], "Codex.*4")

    @outside_sandbox
    def test_other_failure_and_usage_warning_do_not_trigger_handoff(self):
        self.claude = [
            event("system", subtype="init", session_id=CLAUDE),
            event("rate_limit_event", rate_limit_info={"status": "allowed_warning"}),
            event("result", is_error=True, result="not logged in"),
        ]
        self.assertFalse(self.send()["events"][-1]["ok"])
        self.assertEqual(len(self.calls), 1)

    @outside_sandbox
    def test_claude_quota_reports_the_rejected_window_and_reset(self):
        self.profile["preferences"][chat_quota.PREFERENCE] = "off"
        reset_at = 1_800_000_000
        self.claude.insert(1, event("rate_limit_event", rate_limit_info={
            "status": "rejected", "rateLimitType": "five_hour", "resetsAt": reset_at,
        }))
        reply = self.send()
        self.assertEqual(reply["events"][-1]["claude_quota"], {"window": "five_hour", "resets_at": reset_at})

    @outside_sandbox
    def test_failed_codex_start_does_not_retry_or_move_conversation(self):
        self.codex = [event("turn.failed", error={"message": "login required"})]
        reply = self.send()
        self.assertEqual(len(self.calls), 2)
        self.assertIn("login required", reply["events"][-1]["text"])
        self.assertEqual(tasks._chat_active_native(CLAUDE), CLAUDE)

    @outside_sandbox
    def test_explicit_stop_does_not_switch_even_when_quota_already_reported(self):
        at_exit, release = Event(), Event()

        def wait():
            at_exit.set()
            return release.wait(4)

        def pause_claude(*args, **kwargs):
            proc = self.popen(*args, **kwargs)
            proc.wait.side_effect = wait
            return proc

        with patch("subprocess.Popen", side_effect=pause_claude):
            job = tasks.chat_start("停止する依頼", None, None, "safe")
            try:
                self.assertTrue(at_exit.wait(2))
                tasks.chat_stop(job)
            finally:
                release.set()
            self.finished(job)
        self.assertEqual(len(self.calls), 1)

    @outside_sandbox
    def test_reconnect_replays_only_codex_events_after_the_switch(self):
        at_exit, release = Event(), Event()

        def wait(timeout=None):
            at_exit.set()
            return release.wait(4)

        def pause_codex(argv, **kwargs):
            proc = self.popen(argv, **kwargs)
            if argv[0] == "codex":
                proc.wait.side_effect = wait
            return proc

        with patch("subprocess.Popen", side_effect=pause_codex):
            job = tasks.chat_start("再表示する依頼", None, None, "safe")
            try:
                self.assertTrue(at_exit.wait(2))
                run, = tasks.chat_running()
                self.assertEqual((run["job"], run["session"], run["agent"], run["through"]), (job, CLAUDE, "codex", 1))
                self.assertNotIn("handoff", [m["role"] for m in tasks.chat_history(CLAUDE, run["through"])])
                replay = tasks.chat_poll(job, run["replay_since"])["events"]
                self.assertTrue(any(e.get("reason") == chat_quota.REASON for e in replay))
                self.assertFalse(any(e.get("agent") == "claude" for e in replay))
            finally:
                release.set()
            self.finished(job)

    @outside_sandbox
    def test_streamed_and_finished_claude_text_share_an_id_after_thinking(self):
        stream = lambda **ev: event("stream_event", event=ev)
        block = lambda c: event("assistant", message={"id": "m", "content": [c]})
        self.claude = [
            event("system", subtype="init", session_id=CLAUDE),
            stream(type="message_start", message={"id": "m"}),
            stream(type="content_block_start", index=0, content_block={"type": "thinking"}),
            block({"type": "thinking", "thinking": ""}),
        ]
        for index, text in ((1, "一つ目。"), (2, "二つ目。")):
            self.claude += [
                stream(type="content_block_start", index=index, content_block={"type": "text"}),
                stream(type="content_block_delta", index=index, delta={"type": "text_delta", "text": text}),
                block({"type": "text", "text": text}),
                stream(type="content_block_stop", index=index),
            ]
        self.claude.append(event("result", is_error=False, result="二つ目。"))
        events = self.send()["events"]
        ids = lambda kind: [(e["id"], e["text"]) for e in events if e["k"] == kind]
        self.assertEqual(ids("text"), [("m:1", "一つ目。"), ("m:2", "二つ目。")])
        self.assertEqual(ids("delta"), ids("text"))


if __name__ == "__main__":
    unittest.main()
