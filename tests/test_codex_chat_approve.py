"""Codex App Server の承認を DayShirube のチャットジョブから往復する。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from contextlib import ExitStack
import json
import os
from pathlib import Path
import shlex
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import agents
import chat_approve
import codex_accounts
import codex_connection
import tasks

SESSION = "10000000-1000-4000-8000-000000000001"
FAKE = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

def send(**data):
    print(json.dumps(data), flush=True)

def receive(method=None):
    data = json.loads(sys.stdin.readline())
    if method:
        assert data["method"] == method, data
    return data

if sys.argv[1] == "exec":
    send(type="thread.started", thread_id=%r)
    if "--ephemeral" in sys.argv:
        send(type="item.completed", item={"type": "agent_message", "text": "BRIDGE_CODEX_OK"})
    send(type="turn.completed")
    sys.exit()
assert sys.argv[1] == "app-server"
Path("codex-runtime.json").write_text(json.dumps({
    "home": os.environ.get("CODEX_HOME"), "args": sys.argv[2:],
    "api_key": bool(os.environ.get("CODEX_API_KEY")),
}))
send(id=receive("initialize")["id"], result={})
receive("initialized")
thread = receive()
assert thread["method"] in ("thread/start", "thread/resume")
policy = thread["params"]["approvalPolicy"]
assert policy in ("on-request", "never")
Path("policy.txt").write_text(policy)
assert thread["params"]["approvalsReviewer"] == "user"
assert thread["params"]["sandbox"] == ("danger-full-access" if policy == "never" else "workspace-write")
if thread["method"] == "thread/resume":
    assert thread["params"]["threadId"] == %r
if thread["params"].get("ephemeral"):
    if os.environ.get("DAYSHIRUBE_TEST_BAD_PREFERENCES"):
        send(id=thread["id"], error={"message": "failed to load configuration: Failed to synchronize managed preferences"})
    else:
        send(id=thread["id"], result={"thread": {"id": "temporary"}})
    sys.stdin.read()
    sys.exit()
send(id=thread["id"], result={"thread": {"id": %r}})
turn = receive("turn/start")
Path("turn.json").write_text(json.dumps(turn["params"]))
send(id=turn["id"], result={"turn": {"id": "test-turn"}})
context = {"threadId": %r, "turnId": "test-turn"}
message = turn["params"]["input"][0]["text"].split("---")[-1]
if "test-screen" in message:
    import tomllib, urllib.request
    config = next(arg for arg in sys.argv if arg.startswith("mcp_servers.dayshirube_screen="))
    server = tomllib.loads(config)["mcp_servers"]["dayshirube_screen"]
    token = os.environ[server["bearer_token_env_var"]]
    assert token not in " ".join(sys.argv) and server["url"].endswith("/screen")
    assert "dayshirube_screen" in turn["params"]["input"][0]["text"]
    results = []
    calls = [{"op": "inspect", "screen": "bookkeeping", "tabs": ["仕訳帳"]},
             {"op": "open", "screen": "today"}, {"op": "look"}]
    if "test-screen-web" in message:
        calls = [{"op": "web-look", "url": "https://example.org"}]
    for n, args in enumerate(calls):
        item = {"type": "mcpToolCall", "server": "dayshirube_screen", "id": str(n), "tool": "screen", "arguments": args}
        send(method="item/started", params={**context, "item": item})
        if policy == "on-request":
            send(id=10+n, method="mcpServer/elicitation/request", params={
                **context, "serverName": item["server"], "mode": "form",
                "requestedSchema": {"type": "object", "properties": {}},
                "_meta": {"codex_approval_kind": "mcp_tool_call", "tool_name": "screen", "tool_params": args},
            })
            if receive()["result"]["action"] != "accept":
                results.append("declined")
                break
        request = urllib.request.Request(server["url"], headers={"Authorization": "Bearer " + token},
            data=json.dumps({"jsonrpc": "2.0", "id": n, "method": "tools/call",
                             "params": {"name": "screen", "arguments": args}}).encode())
        with urllib.request.urlopen(request, timeout=5) as response:
            results.append(json.load(response)["result"]["content"][0]["text"])
        send(method="item/completed", params={**context, "item": {**item, "status": "completed"}})
    send(method="item/completed", params={**context, "item": {
        "type": "agentMessage", "id": "answer", "text": " / ".join(results)}})
    send(method="turn/completed", params={**context, "turn": {"id": "test-turn", "status": "completed"}})
    sys.stdin.read()
    sys.exit()
if "作業行" in message:
    for command_id, command, action in (
        ("search", "/bin/zsh -lc 'rg price docs/spec.md'", "search"),
        ("unknown", "/bin/zsh -lc 'example-tool " + "x" * 180 + " end'", "unknown"),
    ):
        item = {"type": "commandExecution", "id": command_id, "command": command,
                "commandActions": [{"type": action, "command": command}], "status": "inProgress"}
        send(method="item/started", params={**context, "item": item})
        send(method="item/completed", params={**context, "item": {**item, "status": "completed", "exitCode": 0}})
if "コマンド" in message:
    command = "echo changed-argument" if "別の引数" in message else "echo private-argument"
    send(id=16, method="item/commandExecution/requestApproval", params={
        **context, "itemId": "command", "command": command, "cwd": "/example/business",
        "commandActions": [{"type": "unknown", "command": command}],
    })
    assert receive() == {"id": 16, "result": {"decision": "accept"}}
item = {"type": "fileChange", "id": "test-item",
        "changes": [{"path": "/example/business/terms.md", "kind": {"type": "update"}, "diff": "private draft"}]}
send(method="item/started", params={**context, "item": item})
send(id=17, method="item/fileChange/requestApproval", params={**context, "itemId": item["id"]})
decision = receive()
assert decision["id"] == 17
assert decision["result"]["decision"] in ("accept", "decline")
if decision["result"]["decision"] == "accept":
    Path("terms.md").write_text("approved")
send(method="item/completed", params={**context, "item": {
    "type": "agentMessage", "id": "answer", "text": decision["result"]["decision"],
}})
send(method="turn/completed", params={**context, "turn": {"id": "test-turn", "status": "completed"}})
sys.stdin.read()
''' % (SESSION, SESSION, SESSION, SESSION)


class CodexChatApprove(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        self.root = Path(stack.enter_context(TemporaryDirectory()))
        data = self.root / "data"
        data.mkdir()
        (data / "profile.yaml").touch()
        (self.root / ".bridge").mkdir(exist_ok=True)
        fake = self.root / "codex"
        fake.write_text(FAKE)
        fake.chmod(0o755)
        for name, value in {
            "ROOT": self.root, "DATA": data, "GEN": self.root / ".bridge", "CHAT_SESSIONS": data / "sessions.json",
            "CHAT_LOGS": data / "logs", "CHAT_JOBS": {}, "HARNESS_PENDING": {},
            "_chat_cwd": lambda *_: self.root, "load_profile": lambda: {}, "load_ui": lambda: {"language": "ja", "skin": ""},
            "pack_hooks": lambda *_: [], "_chat_save_after": lambda *_: None, "notify_chat_completed": lambda *_: None,
        }.items():
            stack.enter_context(patch.object(tasks, name, value))
        stack.enter_context(patch("harness.ChatGuard", return_value=None))
        stack.enter_context(patch("agents.Codex.bin", return_value=str(fake)))
        stack.callback(lambda: [tasks.chat_stop(job) for job in list(tasks.CHAT_JOBS)])

    def prepared(self):
        import voice_connect
        self.assertEqual(tasks.chat_voice_connect({"agent": "claude", "mode": "safe"}), {})
        ticket = tasks.chat_voice_connect({"action": "voice-connect", "agent": "codex", "mode": "safe"})["ticket"]
        self.addCleanup(voice_connect.cancel, ticket)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            item = voice_connect._pending
            if item and item.ready:
                self.assertFalse((self.root / "policy.txt").exists())
                self.assertFalse((self.root / "turn.json").exists())
                self.assertFalse(tasks.CHAT_JOBS)
                return item
            time.sleep(0.01)
        self.fail("Codex did not initialize")

    @outside_sandbox
    def test_voice_connect_is_one_use_with_real_approval_flow(self):
        import voice_connect
        item = self.prepared()
        proc = item.proc
        job = tasks.chat_start_request(dict(message="first question", agent="codex", voice_fast=True,
                                            voice_ticket=item.ticket), local_controls=True)
        self.assertEqual(job, item.job)
        self.assertIs(tasks.CHAT_JOBS[job]["proc"], proc)
        self.assertEqual(tasks.CHAT_JOBS[job]["history_turn"].token, item.segment)
        with voice_connect.claim(item.ticket) as again:
            self.assertIsNone(again)
        tasks.chat_approve_answer(job, self.approve(job)["id"], False)
        self.wait(job, lambda result: result["done"])
        self.assertTrue(proc.voice_stderr.closed)

    @outside_sandbox
    def test_prepared_connection_never_crosses_settings_or_recording_policy(self):
        for params in ({"mode": "auto"}, {"message": "do not log this"}):
            item = self.prepared()
            proc = item.proc
            job = tasks.chat_start_request({**dict(message="hello", agent="codex", voice_fast=True,
                                                   voice_ticket=item.ticket), **params}, local_controls=True)
            self.assertIsNot(tasks.CHAT_JOBS[job]["proc"], proc)
            self.assertIsNotNone(proc.poll())
            tasks.chat_approve_answer(job, self.approve(job)["id"], False)
            self.wait(job, lambda result: result["done"])
            tasks.CHAT_JOBS.clear()
            for path in ("policy.txt", "turn.json"):
                (self.root / path).unlink()

    @outside_sandbox
    def test_voice_setup_rechecks_workspace_protection(self):
        import voice_connect
        item = self.prepared()
        proc = item.proc
        with patch("journal_owner.enabled", return_value=True), voice_connect.claim(item.ticket) as connection:
            self.assertIsNone(connection.use(item.root, item.cwd, item.argv, item.env, item.sandbox))
        self.assertIsNotNone(proc.poll())

    @outside_sandbox
    def test_cancel_while_waiting_for_initialize_reply(self):
        import voice_connect
        fake = self.root / "codex"
        fake.write_text("#!/usr/bin/env python3\nimport time\ntime.sleep(60)\n")
        req = {"action": "voice-connect", "agent": "codex", "mode": "safe"}
        ticket = tasks.chat_voice_connect(req)["ticket"]
        self.addCleanup(voice_connect.cancel, ticket)
        item = voice_connect._pending
        deadline = time.monotonic() + 5
        while item.proc is None and time.monotonic() < deadline:
            time.sleep(0.01)
        proc = item.proc
        self.assertIsNotNone(proc)
        self.assertIsNone(tasks.chat_voice_connect(req)["ticket"])
        voice_connect.cancel(ticket)
        proc.wait(timeout=3)
        self.assertIsNone(voice_connect._pending)
        self.assertFalse(tasks.CHAT_JOBS)

    @outside_sandbox
    def test_cancel_or_expire_voice_setup(self):
        import voice_connect
        item = self.prepared()
        proc = item.proc
        tasks.chat_voice_connect({"action": "voice-disconnect", "ticket": item.ticket})
        self.assertIsNotNone(proc.poll())
        item = self.prepared()
        proc = item.proc
        item.deadline = 0
        with voice_connect.claim(item.ticket) as connection:
            self.assertIsNone(connection.use(item.root, item.cwd, item.argv, item.env, item.sandbox))
        self.assertIsNotNone(proc.poll())

    def test_connection_checks_chat_start_before_exec(self):
        exe = str(self.root / "codex")
        codex_connection.test_connection(exe, self.root, workspace=self.root)
        with patch.dict(os.environ, {"DAYSHIRUBE_TEST_BAD_PREFERENCES": "1"}), \
             patch.object(codex_connection.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "Failed to synchronize managed preferences"):
                codex_connection.test_connection(exe, self.root, workspace=self.root)
            run.assert_not_called()

    def test_terminal_resume_uses_the_active_session_and_account(self):
        root = "20000000-2000-4000-8000-000000000002"
        folder = self.root / "A folder's $(name)"
        with patch.object(Path, "home", return_value=self.root), patch.object(tasks, "_chat_cwd", return_value=folder):
            account = codex_accounts.ManagedCodex(codex_accounts.add(tasks.GEN, "Work"))
            tasks._chat_touch(root, "Previous conversation", None, str(folder), "claude")
            tasks._chat_touch(SESSION, "Signing", None, str(folder), account.id, root, segment={"agent": account.id})
            command = tasks.chat_codex_resume_command(root)

            cd, cwd, separator, *argv = shlex.split(command)
            self.assertEqual((cd, cwd, separator), ("cd", str(folder), "&&"))
            self.assertEqual(argv[:5], ["env", "-u", "CODEX_API_KEY", "-u", "OPENAI_API_KEY"])
            self.assertIn(f"CODEX_HOME={account.home}", argv)
            self.assertIn(f"BRIDGE_HOME={self.root}", argv)
            self.assertIn(f"sqlite_home={json.dumps(str(account.state_dir()))}", argv)
            self.assertEqual(argv[-2:], ["resume", SESSION])
            with patch.dict(tasks.CHAT_JOBS, {"running": {"done": False, "session": root, "native": SESSION}}):
                with self.assertRaisesRegex(ValueError, "返事が終わってから"):
                    tasks.chat_codex_resume_command(root)

    def wait(self, job, predicate):
        end = time.monotonic() + 5
        while time.monotonic() < end:
            reply = tasks.chat_poll(job, 0)
            if predicate(reply):
                return reply["events"]
            if reply["done"]:
                self.fail(f"承認を待たずに終了しました: {reply['events']}")
            time.sleep(.02)
        self.fail("チャットの返事が届きませんでした")

    def approve(self, job, tool="Edit"):
        events = self.wait(job, lambda r: any(e["k"] == "approve" for e in r["events"]))
        card = next(e for e in events if e["k"] == "approve")
        self.assertEqual(card["name"], tool)
        if tool == "Edit":
            self.assertIn("/example/business/terms.md", card["text"])
            self.assertNotIn("private draft", card["text"])
        return card

    @outside_sandbox
    def test_local_screen_consent_on_start_resume_and_unrestricted(self):
        for session, mode, allow in [(None, "safe", True), (SESSION, "auto", False), (SESSION, "unrestricted", True)]:
            with self.subTest(mode=mode):
                job = tasks.chat_start_request({"message": "test-screen", "agent": "codex", "mode": mode,
                                                "session": session}, local_controls=True)
                card = self.approve(job, "画面の操作")
                self.assertFalse(card.get("can_remember"))
                kinds = ("screen", "screen-inspect")
                self.assertFalse(any(e["k"] in kinds for e in tasks.chat_poll(job, 0)["events"]))
                self.assertEqual((self.root / "policy.txt").read_text(),
                                 "never" if mode == "unrestricted" else "on-request")
                tasks.chat_approve_answer(job, card["id"], allow, via="pc")
                if allow:
                    for n, op in enumerate(["inspect", "open", "look"], 1):
                        events = self.wait(job, lambda r: sum(e["k"] in kinds for e in r["events"]) == n)
                        call = next(e for e in reversed(events) if e["k"] in kinds)
                        self.assertEqual(call["k"], "screen-inspect" if op == "inspect" else "screen")
                        self.assertEqual(call["op"], op)
                        self.assertTrue(tasks.chat_screen_result(job, call["id"], {"screen": op}))
                events = self.wait(job, lambda r: r["done"])
                self.assertEqual(sum(e["k"] == "approve" for e in events), 1)
                self.assertEqual(sum(e["k"] in kinds for e in events), 3 if allow else 0)
                self.assertEqual(next(e["text"] for e in events if e["k"] == "text"),
                                 "inspect / open / look" if allow else "declined")
                self.assertTrue(events[-1]["ok"])
                self.assertFalse(chat_approve._codex_screens)

    @outside_sandbox
    def test_web_approval_on_start_and_resume_in_unrestricted_mode(self):
        for session, allow in [(None, True), (SESSION, False)]:
            with self.subTest(session=session):
                job = tasks.chat_start_request({"message": "test-screen-web", "agent": "codex", "mode": "unrestricted",
                                                "session": session}, local_controls=True)
                card = self.approve(job, "Web")
                self.assertEqual(card["text"], "https://example.org")
                self.assertFalse(card.get("can_remember"))
                self.assertFalse(any(e["k"] == "screen-web" for e in tasks.chat_poll(job, 0)["events"]))
                tasks.chat_approve_answer(job, card["id"], allow, via="pc")
                if allow:
                    events = self.wait(job, lambda r: any(e["k"] == "screen-web" for e in r["events"]))
                    call = next(e for e in events if e["k"] == "screen-web")
                    self.assertEqual(call["op"], "web-look")
                    self.assertTrue(tasks.chat_screen_result(job, call["id"], {"screen": "example page"}))
                events = self.wait(job, lambda r: r["done"])
                self.assertEqual(sum(e["k"] == "screen-web" for e in events), int(allow))
                reply = next(e["text"] for e in events if e["k"] == "text")
                self.assertIn("example page" if allow else chat_approve.chat_screen.REFUSED, reply)
                self.assertTrue(events[-1]["ok"])

    def test_remote_chat_has_no_screen_tool(self):
        job = tasks.chat_start_request({"message": "hello", "agent": "codex"}, local_controls=False)
        tasks.chat_approve_answer(job, self.approve(job)["id"], False)
        self.wait(job, lambda r: r["done"])
        self.assertNotIn("dayshirube_screen", (self.root / "codex-runtime.json").read_text())

    def test_codex_receives_local_skill_path_on_first_and_resumed_turn(self):
        import skill_pick
        doc = self.root / ".agents/skills/example/SKILL.md"
        doc.parent.mkdir(parents=True)
        doc.write_text("---\nname: example\ndescription: sample\n---\nprivate procedure")
        picked = {"skills":[{"name":"example", "probability":.9}], "sec":.1}
        with patch.object(tasks, "load_profile", return_value={"preferences":{"skill_pick":True}}), \
             patch.object(skill_pick, "pick", return_value=picked):
            for session in (None, SESSION):
                job = tasks.chat_start("choose a skill", session, None, "safe", title="check", agent="codex")
                tasks.chat_approve_answer(job, self.approve(job)["id"], False)
                events = self.wait(job, lambda r: r["done"])
                prompt = json.loads((self.root / "turn.json").read_text())["input"][0]["text"]
                self.assertIn(str(doc), prompt)
                self.assertNotIn("private procedure", prompt)
                self.assertNotIn(str(doc), str([e for e in events if e["k"] == "skill_pick"]))

    def test_fast_voice_overlaps_initialize_but_waits_for_brief_before_turn(self):
        import codex_chat
        send = codex_chat._send
        order = []

        def capture(proc, **packet):
            order.append(packet.get("method"))
            return send(proc, **packet)

        def brief(**kwargs):
            order.append("brief")
            return "sample schedule"

        with patch("harness.ChatGuard") as constructor, patch.object(codex_chat, "_send", capture):
            guard = constructor.return_value
            guard.brief.side_effect = brief
            guard.blocked.return_value = None
            guard.after.return_value = []
            guard.check_state = None
            job = tasks.chat_start_request(dict(message="first question", agent="codex", voice_fast=True))
            tasks.chat_approve_answer(job, self.approve(job)["id"], False)
            self.wait(job, lambda r: r["done"])
            guard.brief.assert_called_once_with(chat_job=job)
            guard.after.assert_called_once()
        prompt = json.loads((self.root / "turn.json").read_text())["input"][0]["text"]
        self.assertEqual(prompt.count("sample schedule"), 1)
        self.assertTrue(prompt.endswith("first question"))
        self.assertLess(order.index("initialize"), order.index("brief"))
        self.assertLess(order.index("brief"), order.index("turn/start"))

    def test_fast_voice_never_sends_an_incomplete_prompt(self):
        with patch("harness.ChatGuard") as constructor:
            guard = constructor.return_value
            guard.brief.side_effect = RuntimeError("private failure")
            guard.after.return_value = []
            guard.check_state = None
            job = tasks.chat_start_request(dict(message="first question", agent="codex", voice_fast=True))
            events = self.wait(job, lambda r: r["done"])
            guard.after.assert_called_once()
        self.assertFalse((self.root / "turn.json").exists())
        self.assertNotIn("private failure", str(events))
        self.assertTrue(any(e["k"] == "done" and not e["ok"] for e in events))

    def test_check_exception_blocks_commit_and_records_incomplete(self):
        import ai_history
        with patch("harness.ChatGuard") as constructor:
            guard = constructor.return_value
            guard.brief.return_value = ""
            guard.blocked.return_value = None
            guard.after.side_effect = RuntimeError("sensitive diagnostic")
            job = tasks.chat_start("check edits", None, None, "safe", title="check", agent="codex")
            tasks.chat_approve_answer(job, self.approve(job)["id"], True)
            events = self.wait(job, lambda r: r["done"])
        self.assertTrue(tasks.CHAT_JOBS[job]["development_blocked"])
        self.assertIn("検査未完了", tasks.HARNESS_PENDING[SESSION])
        self.assertTrue(any(e["k"] == "toolerr" and "検査未完了" in e["text"] for e in events))
        self.assertNotIn("sensitive diagnostic", str(events))
        last = ai_history.snapshot(self.root)["events"][-1]
        self.assertEqual((last["kind"],last["state"]), ("harness","incomplete"))
        self.assertNotIn("sensitive diagnostic", str(last))

    def test_allow_then_decline_in_resumed_chat(self):
        for session, allow, mode, speed in ((None, True, "safe", "fast"), (SESSION, False, "auto", "default"),
                                            (SESSION, False, "safe", None), (SESSION, False, "safe", "invalid")):
            job = tasks.chat_start_request({"message": "事業フォルダに反映して", "session": session,
                                            "model": "test-model", "mode": mode, "title": "反映",
                                            "agent": "codex", "effort": "low", "service_tier": speed})
            card = self.approve(job)
            tasks.chat_approve_answer(job, card["id"], allow)
            with self.assertRaises(ValueError):
                tasks.chat_approve_answer(job, card["id"], allow)
            events = self.wait(job, lambda r: r["done"])
            self.assertIn({"k": "approved", "id": card["id"], "allow": allow}, events)
            import ai_history
            action = ai_history.snapshot(self.root)["events"][-1]
            self.assertEqual((action["agent"], action["request"], action["thread"]), ("codex", job, SESSION))
            self.assertEqual(action["state"], "allowed" if allow else "denied")
            self.assertEqual(next(e["text"] for e in events if e["k"] == "text"), "accept" if allow else "decline")
            self.assertTrue(events[-1]["ok"])
            turn = json.loads((self.root / "turn.json").read_text())
            prompt = turn["input"][0]["text"]
            self.assertIn("https://platform.openai.com/api-keys", prompt)
            self.assertIn("sandbox_permissions を require_escalated", prompt)
            self.assertIn("本人にターミナルでの実行は頼まないでください", prompt)
            self.assertNotIn("このターンでは DayShirube の承認カードで追加の実行許可を受け取れません", prompt)
            self.assertEqual(turn["effort"], "low")
            self.assertEqual(turn["threadId"], SESSION)
            if speed == "fast":
                self.assertEqual(turn["serviceTierForTurn"], "priority")
            else:
                self.assertEqual(turn["serviceTierForTurn"], "default")

    def test_managed_account_is_reused_when_resuming(self):
        with patch.dict(os.environ, {"HOME": str(self.root), "CODEX_API_KEY": "test-key"}):
            first = codex_accounts.add(tasks.GEN, "仕事用")
            second = codex_accounts.add(tasks.GEN, "個人用")
            work = codex_accounts.ManagedCodex(first)
            personal = codex_accounts.ManagedCodex(second)
            self.assertNotEqual(work.home, personal.home)
            with self.assertRaisesRegex(ValueError, "ログイン"):
                tasks.chat_start("未ログイン", None, None, "safe", agent=personal.id)
            (work.home / "auth.json").write_text("{}")
            (personal.home / "auth.json").write_text("{}")
            for sid, requested in ((None, work.id), (SESSION, personal.id)):
                job = tasks.chat_start("編集して", sid, None, "safe", title="編集", agent=requested)
                card = self.approve(job)
                tasks.chat_approve_answer(job, card["id"], False)
                self.assertTrue(self.wait(job, lambda r: r["done"])[-1]["ok"])
                runtime = json.loads((self.root / "codex-runtime.json").read_text())
                self.assertEqual(runtime["home"], str(work.home))
                self.assertIn(f"sqlite_home={json.dumps(str(work.state_dir()))}", runtime["args"])
                self.assertFalse(runtime["api_key"])
                self.assertEqual(tasks._chat_agent_of(SESSION), work.id)

    def test_timeout_declines(self):
        with patch.object(chat_approve, "WAIT_SECONDS", .15):
            job = tasks.chat_start("編集して", None, None, "safe", title="反映", agent="codex")
            events = self.wait(job, lambda r: r["done"])
        self.assertTrue(any(e["k"] == "approved" and e["expired"] and not e["allow"] for e in events))
        self.assertEqual(next(e["text"] for e in events if e["k"] == "text"), "decline")
        self.assertFalse((self.root / "terms.md").exists())

    def test_command_then_file_ask_separately(self):
        job = tasks.chat_start("コマンドで確認して編集して", None, None, "safe", title="反映", agent="codex")
        events = self.wait(job, lambda r: any(e["k"] == "approve" for e in r["events"]))
        first = next(e for e in events if e["k"] == "approve")
        self.assertEqual(first["name"], "Bash")
        self.assertEqual(first["text"], "echo … （/example/business）")
        tasks.chat_approve_answer(job, first["id"], True)
        events = self.wait(job, lambda r: sum(e["k"] == "approve" for e in r["events"]) == 2)
        second = next(e for e in events if e["k"] == "approve" and e["id"] != first["id"])
        self.assertFalse((self.root / "terms.md").exists())
        tasks.chat_approve_answer(job, second["id"], True)
        self.wait(job, lambda r: r["done"])
        self.assertEqual((self.root / "terms.md").read_text(), "approved")

    def test_stopping_closes_pending_approval(self):
        job = tasks.chat_start("編集して", None, None, "safe", title="反映", agent="codex")
        card = self.approve(job)
        tasks.chat_stop(job)
        events = self.wait(job, lambda r: r["done"])
        self.assertTrue(next(e for e in events if e["k"] == "done")["stopped"])
        with self.assertRaises(ValueError):
            tasks.chat_approve_answer(job, card["id"], True)
        self.assertFalse((self.root / "terms.md").exists())

    def test_command_activity_rows_keep_summaries_and_expandable_commands_in_history(self):
        job = tasks.chat_start("作業行を確認して", None, None, "safe", title="表示", agent="codex")
        tasks.chat_approve_answer(job, self.approve(job)["id"], False)
        events = self.wait(job, lambda r: r["done"])
        search, unknown = [e for e in events if e["k"] == "tool" and e["name"] == "Bash"]
        self.assertEqual(search["say"], "ファイルやその中の記述を検索します。")
        self.assertEqual(unknown["say"], "コマンドを実行します。")
        self.assertTrue(unknown["cmd"].endswith(" end'"))
        saved = [r for r in tasks._chat_native_history(SESSION, "codex") if r.get("name") == "Bash"]
        self.assertEqual([r["say"] for r in saved], [search["say"], unknown["say"]])
        self.assertEqual(saved[1]["cmd"], unknown["cmd"])

    def test_old_codex_command_history_gets_an_expandable_row(self):
        tasks._chat_log_add(SESSION, {"role": "tool", "name": "Bash", "text": "example-tool"})
        entry, = tasks._chat_native_history(SESSION, "codex")
        self.assertEqual(entry["say"], "コマンドを実行します。")
        self.assertEqual(entry["text"], "example-tool")

    def test_browser_activity_starts_immediately_and_counts_once(self):
        agent = agents.Codex()
        state = {}
        call = {"type": "mcp_tool_call", "id": "call", "server": "cua_repl", "tool": "js"}
        row = {"k": "tool", "name": "cua_repl.js", "text": ""}
        blocks = [{"type": "image"}]
        completed = {**call, "status": "completed", "result": {"content": blocks}}

        self.assertEqual(agent.parse({"type": "item.started", "item": call}, state), [row])
        self.assertEqual(agent.parse({"type": "item.completed", "item": completed}, state),
                         [{"k": "image", "id": "call", "blocks": blocks}])
        self.assertEqual(agent.parse({"type": "item.completed", "item": completed}, {}),
                         [row, {"k": "image", "id": "call", "blocks": blocks}])

    def test_command_exit_reports_interruption_or_failure(self):
        agent = agents.Codex()
        for code, output, expected in (
            (143, "", "コマンドが中断されました"),
            (1, "", "コマンドの実行に失敗しました"),
            (1, "file not found", "file not found"),
        ):
            with self.subTest(code=code, output=output):
                events = agent.parse({"type": "item.completed", "item": {
                    "type": "command_execution", "exit_code": code, "aggregated_output": output,
                }}, {})
                self.assertEqual(events[0]["text"], expected)

    def test_unattended_does_not_wait_for_approval(self):
        job = tasks.chat_start("編集して", None, None, "safe", title="反映", agent="codex", ask=False)
        events = self.wait(job, lambda r: r["done"])
        self.assertFalse(any(e["k"] == "approve" for e in events))
        self.assertTrue(events[-1]["ok"])

    def test_former_no_confirmation_mode_asks_with_a_card(self):
        job = tasks.chat_start_request({"message": "編集して", "agent": "codex", "mode": "no-confirm"})
        card = self.approve(job)
        self.assertEqual((self.root / "policy.txt").read_text(), "on-request")
        args = json.loads((self.root / "codex-runtime.json").read_text())["args"]
        self.assertIn("sandbox_workspace_write.network_access=true", args)
        tasks.chat_approve_answer(job, card["id"], False)
        self.wait(job, lambda r: r["done"])

    def test_same_project_folders_are_writable_like_claude(self):
        with TemporaryDirectory() as other:
            folders = [{"project": "p", "path": str(self.root)}, {"project": "p", "path": other}]
            with patch.object(tasks, "load_folders", return_value=folders):
                job = tasks.chat_start_request({"message": "編集して", "agent": "codex", "mode": "auto"})
                tasks.chat_approve_answer(job, self.approve(job)["id"], False)
                self.wait(job, lambda r: r["done"])
            args = json.loads((self.root / "codex-runtime.json").read_text())["args"]
            roots = next(json.loads(a.split("=", 1)[1]) for a in args if a.startswith("sandbox_workspace_write.writable_roots="))
            self.assertEqual(roots, [str(self.root.resolve()), str(Path(other).resolve())])

    @outside_sandbox
    def test_remembered_approvals_match_the_full_request_and_can_be_cleared(self):
        self.addCleanup(chat_approve.forget_approvals)
        req = {"message": "コマンドで確認して編集して", "agent": "codex", "mode": "safe", "title": "反映"}
        job = tasks.chat_start_request(req, local_controls=True)
        first = self.approve(job, "Bash")
        self.assertTrue(first["can_remember"])
        tasks.chat_approve_answer(job, first["id"], True, remember=True)
        events = self.wait(job, lambda r: sum(e["k"] == "approve" for e in r["events"]) == 2)
        second = next(e for e in events if e["k"] == "approve" and e["id"] != first["id"])
        self.assertTrue(second["can_remember"])
        tasks.chat_approve_answer(job, second["id"], True, remember=True)
        events = self.wait(job, lambda r: r["done"])
        self.assertEqual(sum(e.get("remembered", False) for e in events), 2)

        same_job = tasks.chat_start_request(req, local_controls=True)
        events = self.wait(same_job, lambda r: r["done"])
        self.assertFalse(any(e["k"] == "approve" for e in events))
        self.assertTrue(events[-1]["ok"])

        other = tasks.chat_start_request({**req, "message": "コマンドを別の引数で実行して"}, local_controls=True)
        changed = self.approve(other, "Bash")
        self.assertEqual(changed["text"], first["text"])  # 表示が同じでも引数を照合する。
        tasks.chat_approve_answer(other, changed["id"], True)
        self.wait(other, lambda r: r["done"])

        another_mode = tasks.chat_start_request({**req, "mode": "auto"}, local_controls=True)
        self.assertTrue(self.approve(another_mode, "Bash")["can_remember"])
        tasks.chat_stop(another_mode)
        self.wait(another_mode, lambda r: r["done"])

        remote = tasks.chat_start_request(req)
        self.assertNotIn("can_remember", self.approve(remote, "Bash"))
        tasks.chat_stop(remote)
        self.wait(remote, lambda r: r["done"])

        chat_approve.forget_approvals()
        reset = tasks.chat_start_request(req, local_controls=True)
        self.assertTrue(self.approve(reset, "Bash")["can_remember"])
        tasks.chat_stop(reset)
        self.wait(reset, lambda r: r["done"])


if __name__ == "__main__":
    unittest.main()
