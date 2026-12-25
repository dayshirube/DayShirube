"""チャットの承認カード: CLI の許可の問い合わせを画面に出し、［許可］［拒否］の答えを CLI に返す（偽の claude で通しに確かめる）。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from contextlib import ExitStack
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks
import chat_approve

# 発言を読み、MCP に Bash の許可を問い合わせ、答えを result に書く。
FAKE = r'''#!/usr/bin/env python3
import json, os, sys
from urllib.request import Request, urlopen
open(sys.argv[0] + ".argv", "w").write(json.dumps(sys.argv[1:]))
def out(o): print(json.dumps(o), flush=True)
first = json.loads(sys.stdin.readline())
out({"type": "system", "subtype": "init", "session_id": "10000000-1000-4000-8000-000000000001"})
config = json.loads(sys.argv[sys.argv.index("--mcp-config") + 1])["mcpServers"]["dayshirube_approval"]
def rpc(method, params):
    data = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = Request(config["url"], data, {name: os.path.expandvars(value) for name, value in config["headers"].items()})
    with urlopen(req, timeout=8) as reply:
        return json.load(reply)["result"]
rpc("initialize", {"protocolVersion": "2025-03-26"})
name = rpc("tools/list", {})["tools"][0]["name"]
inp = {"command": "env PREVIEW_VALUE=fictional-value cat fictional-credential", "description": "メモを読みます"}
call = rpc("tools/call", {"name": name, "arguments": {"tool_name": "Bash", "input": inp}})
r = json.loads(call["content"][0]["text"])
if r["behavior"] == "allow":
    assert r["updatedInput"] == inp
out({"type": "result", "is_error": r["behavior"] == "deny", "result": r["behavior"] + ":" + json.dumps(r.get("updatedInput") or r.get("message"), ensure_ascii=False)
     + ":" + first["message"]["content"][0]["text"]})
sys.stdin.read()
'''


class CardDetails(unittest.TestCase):
    def test_codex_changes_show_deletions_first_without_diffs(self):
        import codex_chat
        changes = [{"kind": {"type": "update", "move_path": "b.md"}, "path": "a.md"},
                   {"kind": {"type": "add"}, "path": "c.md", "diff": "private draft"},
                   {"kind": {"type": "delete"}, "path": "old.md"}]
        name, inp = codex_chat._tool_request(codex_chat.FILE_APPROVAL, {"reason": "Update docs"}, {"changes": changes})
        rows = chat_approve.operation_facts(name, inp)["facts"]
        self.assertEqual([r["k"] for r in rows], ["delete", "move", "write"])
        self.assertTrue(rows[0]["strong"])
        self.assertEqual(rows[1]["items"][0]["t"], "a.md → b.md")
        self.assertNotIn("private draft", str(inp))
        self.assertEqual(inp["description"], "Update docs")

    def test_web_fetch_omits_queries_and_private_paths(self):
        self.assertEqual(chat_approve._preview("WebFetch", {"url": "https://example.org/private?q=data"}), "example.org")
        self.assertEqual(chat_approve._preview("WebFetch", {"url": "https://me:pw@example.org/"}), "")

    def test_builtin_and_api_edits_show_paths(self):
        for name in ("ファイルの書き換え", "ファイルの書き込み"):
            row, = chat_approve.operation_facts(name, {"path": "docs/a.md"})["facts"]
            self.assertEqual(row, {"k": "write", "items": [{"t": "docs/a.md"}]})


class ChatApprove(unittest.TestCase):
    def test_preview_only_formats_the_program(self):
        self.assertEqual(chat_approve._program("git\tstatus"), "git …")
        self.assertEqual(chat_approve._program("pwd"), "pwd")
        self.assertEqual(chat_approve._program("a" * 16000 + "!"), "…")
        self.assertEqual(chat_approve._program("  "), "")


    def setUp(self):
        stack = self.enterContext(ExitStack())
        self.root = Path(stack.enter_context(TemporaryDirectory()))
        data = self.root / "data"
        data.mkdir()
        (data / "profile.yaml").touch()
        (self.root / ".bridge").mkdir(exist_ok=True)
        self.fake = self.root / "claude"
        self.fake.write_text(FAKE)
        self.fake.chmod(0o755)
        for name, val in {
            "ROOT": self.root, "DATA": data, "GEN": self.root / ".bridge", "CHAT_SESSIONS": data / "sessions.json",
            "CHAT_LOGS": data / "logs", "CLAUDE_HOME": self.root / ".claude", "CLAUDE_LIMITS": data / "limits.json",
            "CHAT_JOBS": {}, "HARNESS_PENDING": {}, "_chat_cwd": lambda *_: self.root, "_claude_bin": lambda: str(self.fake),
            "load_profile": lambda: {}, "load_projects": lambda: [], "load_ui": lambda: {"language": "ja", "skin": ""}, "pack_hooks": lambda *_: [],
            # As in the Codex approval fixture, leave output regeneration and backup to their own tests.
            "_chat_save_after": lambda *_: None,
            "CLAUDE_USER_SETTINGS": self.root / "user-settings.json",
        }.items():
            stack.enter_context(patch.object(tasks, name, val))
        stack.enter_context(patch("harness.ChatGuard", return_value=None))
        self.sandbox = stack.enter_context(patch("claude_sandbox.defaults", return_value={"enabled": True}))

    def wait(self, job, pred):
        end = time.monotonic() + 10
        while time.monotonic() < end:
            reply = tasks.chat_poll(job, 0)
            if pred(reply):
                return reply
            time.sleep(.02)
        self.fail("待ちきれませんでした")

    def run_with(self, allow):
        job = tasks.chat_start("やって", None, None, "safe")
        ask = next(e for e in self.wait(job, lambda r: any(e["k"] == "approve" for e in r["events"]))["events"] if e["k"] == "approve")
        self.assertEqual((ask["name"], ask["text"]), ("Bash", "env …"))
        self.assertEqual(ask["summary"], "ファイルの中身を読み取ろうとしています。")
        self.assertTrue(ask["has_command"])
        self.assertEqual(ask["note"], "メモを読みます")   # the AI's explanation is shown; arguments are not
        self.assertNotIn("fictional-credential", json.dumps(ask))
        self.assertNotIn("fictional-value", json.dumps(ask))
        self.assertEqual(tasks.chat_approve_command(job, ask["id"]),
                         {"command": "env PREVIEW_VALUE=fictional-value cat fictional-credential", "cwd": ""})
        notice = tasks.notify_history_status()["items"][0]
        self.assertEqual((notice["kind"], notice["link"]), ("chat-approval", tasks.chat_poll(job, 0)["session"]))
        self.assertNotIn("fictional-credential", json.dumps(notice))
        self.assertNotIn("fictional-value", json.dumps(notice))
        self.assertNotIn("メモを読みます", json.dumps(notice, ensure_ascii=False))
        tasks.chat_approve_answer(job, ask["id"], allow, via="pc")
        import ai_history
        event = ai_history.snapshot(self.root)["events"][-1]
        self.assertEqual((event["request"], event["op"], event["via"]), (job, ask["id"], "pc"))
        self.assertEqual(event["thread"], tasks.chat_poll(job, 0)["session"])
        with self.assertRaises(ValueError):
            tasks.chat_approve_command(job, ask["id"])
        self.assertNotIn("chat-approval", [item["kind"] for item in tasks.notify_history_status()["items"]])
        with self.assertRaises(ValueError):   # 2回目は答えられない
            tasks.chat_approve_answer(job, ask["id"], allow)
        events = self.wait(job, lambda r: r["done"])["events"]
        self.assertIn({"k": "approved", "id": ask["id"], "allow": allow}, events)
        return next(e for e in events if e["k"] == "done")

    @outside_sandbox
    def test_screen_tool_round_trip(self):
        """The AI asks to read the screen: one consent card, then the PC screen's answer reaches the AI."""
        self.fake.write_text(FAKE.split("name = rpc(")[0].replace('["dayshirube_approval"]', '["dayshirube_screen"]') + r'''
texts = []
for args in [{"op": "inspect", "screen": "bookkeeping"}, {"op": "look"}]:
    call = rpc("tools/call", {"name": "screen", "arguments": args})
    texts.append(call["content"][0]["text"])
open(sys.argv[0] + ".out", "w").write(" / ".join(texts))
out({"type": "result", "is_error": False, "result": "ok"})
sys.stdin.read()
''')
        job = tasks.chat_start("画面を見て", None, None, "safe")
        ask = next(e for e in self.wait(job, lambda r: any(e["k"] == "approve" for e in r["events"]))["events"] if e["k"] == "approve")
        self.assertEqual(ask["name"], "画面の操作")
        self.assertIn("右の画面", ask["summary"])
        tasks.chat_approve_answer(job, ask["id"], True, via="pc")
        for n, (kind, op) in enumerate([("screen-inspect", "inspect"), ("screen", "look")], 1):
            reply = self.wait(job, lambda r: any(e["k"] == kind for e in r["events"]))
            screen = next(e for e in reply["events"] if e["k"] == kind)
            self.assertEqual(screen["op"], op)
            self.assertTrue(tasks.chat_screen_result(job, screen["id"], {"screen": f"[1] タブ 仕訳帳 {n}"}))
        events = self.wait(job, lambda r: r["done"])["events"]
        self.assertEqual(len([e for e in events if e["k"] == "approve"]), 1, "asked once per conversation")
        self.assertEqual(Path(str(self.fake) + ".out").read_text(), "[1] タブ 仕訳帳 1 / [1] タブ 仕訳帳 2")

    def test_claude_live_steps(self):
        self.fake.write_text(r"""#!/usr/bin/env python3
import json
print(json.dumps({"type": "system", "subtype": "init", "session_id": "a" * 36}))
for state in ("in_progress", "completed"):
    block = {"type": "tool_use", "id": state, "name": "TodoWrite",
             "input": {"todos": [{"content": "Review", "status": state}]}}
    print(json.dumps({"type": "assistant", "message": {"id": state, "content": [block]}}))
print(json.dumps({"type": "result", "is_error": False}))
""")
        job = tasks.chat_start("Review", None, None, "safe", ask=False)
        events = self.wait(job, lambda r: r["done"])["events"]
        self.assertEqual([e["steps"][0]["state"] for e in events if e["k"] == "steps"],
                         ["in_progress", "completed"])
        self.assertFalse(any(e.get("name") == "TodoWrite" for e in events))

    def test_claude_command_interruption_preserves_output(self):
        self.fake.write_text(r'''#!/usr/bin/env python3
import json
print(json.dumps({"type": "user", "message": {"content": [
    {"type": "tool_result", "is_error": True, "content": "Exit code 143\npartial output"},
]}}))
print(json.dumps({"type": "result", "is_error": False}))
''')
        job = tasks.chat_start("確認して", None, None, "safe", ask=False)
        events = self.wait(job, lambda r: r["done"])["events"]
        error = next(e for e in events if e["k"] == "toolerr")
        self.assertEqual(error["text"], "コマンドが中断されました")
        self.assertEqual(error["detail"], "partial output")

    def test_ai_exit_without_diagnostics_has_readable_status(self):
        for code, expected in ((-15, "返事が途中で止まりました"), (1, "失敗しました")):
            with self.subTest(code=code):
                job = {"events": []}
                tasks._chat_emit_done(job, {"k": "done", "ok": False, "exit_code": code, "text": ""})
                self.assertEqual(job["events"][0]["text"], expected)

    @outside_sandbox
    def test_allow_passes_original_input(self):
        done = self.run_with(True)
        self.assertTrue(done["ok"])
        argv = json.loads(Path(str(self.fake) + ".argv").read_text())
        self.assertIn("mcp__dayshirube_approval__ask", argv)
        self.assertIn("--mcp-config", argv)
        self.assertNotIn("やって", argv)   # 発言は標準入力から

    @outside_sandbox
    def test_timeout_denies_and_rejects_late_approval(self):
        with patch.object(chat_approve, "WAIT_SECONDS", 0.15):
            job = tasks.chat_start("やって", None, None, "safe")
            events = self.wait(job, lambda r: r["done"])["events"]
        ask = next(e for e in events if e["k"] == "approve")
        self.assertIn({"k": "approved", "id": ask["id"], "allow": False, "expired": True}, events)
        self.assertIn(chat_approve.TIMEOUT_MESSAGE, next(e["text"] for e in events if e["k"] == "done"))
        with self.assertRaises(ValueError):
            tasks.chat_approve_answer(job, ask["id"], True)

    def test_tasks_command_shows_subcommand_and_task_id_only(self):
        preview = chat_approve._preview("Bash", {"command": 'python3 tools/tasks.py worklog PROJ-123 --log "token=abc"'})
        self.assertEqual(preview, "tasks.py worklog PROJ-123 …")
        self.assertEqual(chat_approve._preview("Bash", {"command": "python3 tasks.py new-task 秘密の題"}), "tasks.py new-task …")

    def test_shell_summary_checks_the_full_command_without_exposing_arguments(self):
        cases = {
            "git status --short": "Git で変更されたファイルや未登録のファイルを確認しようとしています。",
            "env git status --short": "Git で変更されたファイルや未登録のファイルを確認しようとしています。",
            """env MODE=quiet LABEL='private value' cat report.md""": "ファイルの中身を読み取ろうとしています。",
            '/usr/bin/env LABEL="private value" pwd': "今作業しているフォルダを確認しようとしています。",
            "cat confidential.md": "ファイルの中身を読み取ろうとしています。",
            "umask 077": "新しいファイルを作るときのアクセス権を設定しようとしています。",
            "umask 077 && other-tool private-argument": "新しいファイルを作るときのアクセス権を設定してから、次のコマンドを実行します。",
            "python3 tools/tasks.py pack": "パックの一覧を表示します。",
            """BRIDGE_HOME="/work space" python3 "/core repo/tools/tasks.py" pack check private-pack""": "パックの設定とアイコンを点検します。",
            """/bin/zsh -lc 'env BRIDGE_HOME="/work space" python3 tools/tasks.py pack on private-pack --yes'""": "指定したパックや拡張を有効にします。",
            "python3 tools/tasks.py pack add private.zip": "パックをワークスペースに取り込みます。",
            "python3 tools/tasks.py pack check": None,
            "python3 tools/tasks.py pack check private-pack && other-tool": None,
            """python3 tools/tasks.py pack check "$(other-tool)" """: None,
            "python3 tools/tasks.py pack publish private-pack --submit private-candidate": None,
            "cat public.md > report.md": None,
            "git status; other-tool": None,
            'ls "$(other-tool)"': None,
            'env LABEL="$(other-tool)" pwd': None,
            "env LABEL=value cat public.md > report.md": None,
            "env -S 'git status'": None,
            "env MODE=quiet other-tool": None,
            "env umask 077": None,
            "unknown-tool": None,
        }
        for command, expected in cases.items():
            with self.subTest(command=command):
                self.assertEqual(chat_approve._shell_summary("Bash", {"command": command}), expected)
        self.assertIsNone(chat_approve._shell_summary("Bash", {"commands": ["git status"]}))

    def test_sandbox_questions_say_what_is_asked(self):
        def card(name, inp):
            return {"text": chat_approve._preview(name, inp), **chat_approve.shell_words(name, inp)}
        S = chat_approve.command_words
        self.assertEqual(card("SandboxNetworkAccess", {"host": "registry.example.com"}),
                         {"text": "registry.example.com", "summary": S.NEW_HOST})
        self.assertEqual(card("SandboxNetworkAccess", {"host": "x <b>\n"})["text"], "")
        out = {"dangerouslyDisableSandbox": True}
        self.assertEqual(card("Bash", {"command": "rm note.txt", **out})["effects"], [S.UNSANDBOXED, S.SENTENCES["delete"]])
        self.assertEqual(card("Bash", {"command": "other-tool", **out})["effects"], [S.UNSANDBOXED, S.RUN])
        self.assertNotIn("effects", card("Bash", {"command": "other-tool"}))

    @outside_sandbox
    def test_deny_tells_the_reason(self):
        done = self.run_with(False)
        self.assertFalse(done["ok"])   # 偽の claude は、拒否を失敗として返す（理由の文を確かめるため）
        self.assertIn("本人が画面で拒否しました", done["text"])
        self.assertIn(":やって", done["text"])

    def test_unattended_request_does_not_ask(self):
        self.fake.write_text("#!/usr/bin/env python3\nimport json, sys\nopen(sys.argv[0] + '.argv', 'w').write(json.dumps(sys.argv[1:]))\n"
                             "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'ok'}))\n")
        job = tasks.chat_start("やって", None, None, "safe", ask=False)
        self.wait(job, lambda r: r["done"])
        argv = json.loads(Path(str(self.fake) + ".argv").read_text())
        self.assertNotIn("--permission-prompt-tool", argv)
        self.assertNotIn("--mcp-config", argv)
        self.assertIn("やって", argv)

    def test_shell_defaults_reach_every_chat_that_can_run_commands(self):
        # Linux sandbox write rules only cover paths that already exist.
        protected = self.root / "data" / "harness.yaml"
        protected.touch()
        self.fake.write_text("#!/usr/bin/env python3\nimport json, sys\nopen(sys.argv[0] + '.argv', 'w').write(json.dumps(sys.argv[1:]))\n"
                             "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'ok'}))\n")
        for mode, default, expected in (("safe", {"enabled": True}, {"enabled": True}), ("auto", {"enabled": True}, {"enabled": True}),
                                        ("auto", {}, None), ("reply", {"enabled": True}, None)):
            with self.subTest(mode=mode, default=default):
                self.sandbox.return_value = default
                self.wait(tasks.chat_start("やって", None, None, mode, ask=False), lambda r: r["done"])
                argv = json.loads(Path(str(self.fake) + ".argv").read_text())
                settings = json.loads(argv[argv.index("--settings") + 1]) if "--settings" in argv else {}
                sandbox = settings.get("sandbox") or {}
                files = sandbox.pop("filesystem", {})   # files the app manages (tools/protected_files.py)
                self.assertEqual(bool(files.get("denyWrite")), mode != "reply")
                if mode != "reply":
                    self.assertIn(str(protected.resolve()), files["denyWrite"])
                self.assertEqual(sandbox or None, expected)
                self.assertEqual(settings.get("bashOutputMaxChars"), None if mode == "reply" else 10_000)

    def test_local_skill_feedback_is_bound_to_the_job(self):
        import skill_effects
        self.fake.write_text(r"""#!/usr/bin/env python3
import json, sys
sys.stdin.readline()
print(json.dumps({"type":"system","subtype":"init","session_id":"10000000-1000-4000-8000-000000000001"}))
print(json.dumps({"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"example"}}]}}))
print(json.dumps({"type":"result","result":"done"}))
""")
        doc = self.root / ".claude/skills/example/SKILL.md"
        doc.parent.mkdir(parents=True, exist_ok=True)
        doc.write_text("---\nname: example\ndescription: test\n---\n")
        with patch.object(tasks,"load_profile",return_value={"preferences":{"skill_pick":True}}), \
             patch("skill_pick.pick",return_value={"skills":[{"name":"example","probability":0.9}]}):
            job = tasks.chat_start("check examples", None, None, "safe", local_controls=True, ask=False)
            remote = self.wait(job, lambda r:r["done"])
        self.assertNotIn("skill_feedback", [e["k"] for e in remote["events"]])
        events = tasks.chat_poll(job,0,local_controls=True)["events"]
        item = next(e for e in events if e["k"] == "skill_feedback")["items"][0]
        skill_effects.rate(self.root,job,item["key"],"used")
        row = skill_effects.report(self.root)["rows"][0]
        self.assertEqual((row["auto"]["used"],row["auto"]["refs"]), (1,1))

    @outside_sandbox
    def test_outside_text_marks_the_conversation(self):
        self.fake.write_text(r"""#!/usr/bin/env python3
import json, subprocess, sys
def out(o): print(json.dumps(o), flush=True)
sid = "10000000-1000-4000-8000-000000000001"
sys.stdin.readline()
out({"type": "system", "subtype": "init", "session_id": sid})
settings = json.loads(sys.argv[sys.argv.index("--settings") + 1]) if "--settings" in sys.argv else {}
said = []
if "hooks" in settings:
    hook = settings["hooks"]["PreToolUse"][0]["hooks"][0]
    for name, inp in (("WebFetch", {"url": "https://example.com"}), ("Bash", {"command": "git push"})):
        run = subprocess.run([hook["command"], *hook["args"]], input=json.dumps({"session_id": sid, "tool_name": name, "tool_input": inp}),
                             text=True, capture_output=True)
        said.append("ask" if '"ask"' in run.stdout else run.returncode)
out({"type": "result", "is_error": True, "result": json.dumps(said)})
""")
        import chat_outside
        job = tasks.chat_start("調べて", None, None, "auto")
        reply = self.wait(job, lambda r: r["done"])
        self.assertIn('[0, "ask"]', reply["events"][-1]["text"])
        self.assertIn({"k": "outside", "sources": ["example.com"]}, reply["events"])
        self.assertEqual(chat_outside.status(self.root, reply["session"]), ["example.com"])
        self.assertEqual(chat_approve._outside, {})
        with patch.object(tasks, "load_profile", lambda: {"preferences": {"outside_guard": False}}):
            reply = self.wait(tasks.chat_start("調べて", None, None, "auto"), lambda r: r["done"])
        self.assertIn("[0, 0]", reply["events"][-1]["text"])   # the hook stays for key files, and lets a push through

    @outside_sandbox
    def test_checks_stay_open_when_claude_continues_after_a_result(self):
        """A finished background task starts another turn in the same process, after the first `result`."""
        self.fake.write_text(r"""#!/usr/bin/env python3
import json, os, subprocess, sys
from urllib.request import Request, urlopen
open(sys.argv[0] + ".argv", "w").write(json.dumps(sys.argv[1:]))
def out(o): print(json.dumps(o), flush=True)
sid = "10000000-1000-4000-8000-000000000001"
sys.stdin.readline()
out({"type": "system", "subtype": "init", "session_id": sid})
out({"type": "result", "is_error": False, "result": "first"})
sys.stdin.read()   # DayShirube sends nothing more
hook = json.loads(sys.argv[sys.argv.index("--settings") + 1])["hooks"]["PreToolUse"][0]["hooks"][0]
run = subprocess.run([hook["command"], *hook["args"]], text=True, capture_output=True,
                     input=json.dumps({"session_id": sid, "tool_name": "Bash", "tool_input": {"command": "echo ok"}}))
config = json.loads(sys.argv[sys.argv.index("--mcp-config") + 1])["mcpServers"]["dayshirube_approval"]
name = sys.argv[sys.argv.index("--permission-prompt-tool") + 1].split("__")[-1]
body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": name, "arguments": {"tool_name": "Bash", "input": {"command": "echo ok"}}}}
try:
    with urlopen(Request(config["url"], json.dumps(body).encode(),
                         {k: os.path.expandvars(v) for k, v in config["headers"].items()}), timeout=8) as reply:
        answer = json.loads(json.load(reply)["result"]["content"][0]["text"])["behavior"]
except OSError as ex:
    answer = str(ex)
out({"type": "result", "is_error": True, "result": json.dumps([run.returncode, answer])})
""")
        job = tasks.chat_start("調べて", None, None, "auto")
        reply = self.wait(job, lambda r: r["done"] or any(e["k"] == "approve" for e in r["events"]))
        for ask in (e for e in reply["events"] if e["k"] == "approve"):
            tasks.chat_approve_answer(job, ask["id"], True)
        events = self.wait(job, lambda r: r["done"])["events"]
        self.assertIn('[0, "allow"]', events[-1]["text"])
        argv = json.loads(Path(str(self.fake) + ".argv").read_text())
        server = json.loads(argv[argv.index("--mcp-config") + 1])["mcpServers"]["dayshirube_approval"]
        self.assertGreater(server["timeout"], chat_approve.WAIT_SECONDS * 1000)   # Claude waits longer than the card
        self.assertEqual([e["k"] for e in events].count("done"), 1)
        self.assertEqual((chat_approve._outside, chat_approve._sessions), ({}, {}))   # closed with the process

    @outside_sandbox
    def test_a_waiting_call_keeps_its_connection_alive(self):
        from urllib.request import Request, urlopen
        emitted = []
        approvals = chat_approve.Approvals(emitted.append)
        self.addCleanup(approvals.close)
        args, env = approvals.launch_options()
        server = json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]["dayshirube_approval"]
        self.assertGreater(int(env["CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT"]), chat_approve.WAIT_SECONDS * 1000)
        body = {"jsonrpc": "2.0", "id": 7, "method": "tools/call",
                "params": {"name": "ask", "arguments": {"tool_name": "Bash", "input": {"command": "echo ok"}}}}
        with patch.object(chat_approve, "KEEPALIVE_SECONDS", 0.05):
            request = Request(server["url"], json.dumps(body).encode(), {
                "Authorization": f"Bearer {env[chat_approve.TOKEN_ENV]}",
                "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
            with urlopen(request, timeout=5) as reply:
                self.assertEqual(reply.headers["Content-Type"], "text/event-stream")
                self.assertEqual(reply.readline(), b": waiting\n")   # before anybody answered
                approvals.answer(emitted[0]["id"], True)
                data = next(line for line in reply if line.startswith(b"data: "))
        answer = json.loads(data[6:])
        self.assertEqual(answer["id"], 7)
        self.assertEqual(json.loads(answer["result"]["content"][0]["text"])["behavior"], "allow")

    @outside_sandbox
    def test_how_the_ai_was_chosen_is_handed_to_the_record(self):
        import turn_work

        def start(message, model=None):   # one at a time: this test starts more chats than may run at once
            job = tasks.chat_start(message, None, model, "auto", ask=False)
            self.wait(job, lambda reply: reply["done"])
            return job
        with patch.object(turn_work, "begin") as begin:
            for model, chosen, chance in ((None, "default", None), ("opus", "person", None), ("auto", "auto", 1.0)):
                with self.subTest(model=model):
                    job = start("調べて", model)
                    self.assertEqual(begin.call_args.args, (tasks.ROOT, job))
                    got = begin.call_args.kwargs
                    self.assertEqual((got["by"], got["chance"], got["history"], got["may_ask"]), (chosen, chance, None, False))
            self.assertEqual(got["effort"], "medium")
            begin.reset_mock()
            start("これは記録しないで")
            begin.assert_not_called()
        with patch.object(turn_work, "begin", side_effect=RuntimeError), patch("sys.stderr"):
            self.assertIn(start("調べて"), tasks.CHAT_JOBS)   # the chat never depends on it

    def test_auto_deny_chat_ends_after_the_reply(self):
        self.fake.write_text("#!/usr/bin/env python3\nimport json, sys\n"
                             "sys.stdin.readline()\n"
                             "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'ok'}), flush=True)\n"
                             "sys.stdin.read()\n")   # like Claude Code, stay until the input closes
        job = tasks.chat_start("やって", None, None, "auto-deny", local_controls=True)
        self.addCleanup(tasks.chat_stop, job)
        self.assertTrue(self.wait(job, lambda r: r["done"])["events"][-1]["ok"])

    @outside_sandbox
    def test_allow_all_skips_confirmations_only_in_a_local_claude_chat(self):
        self.fake.write_text("#!/usr/bin/env python3\nimport json, sys\n"
                             "open(sys.argv[0] + '.argv', 'w').write(json.dumps(sys.argv[1:]))\n"
                             "json.loads(sys.stdin.readline())\n"
                             "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'ok'}))\n")
        req = {"message": "やって", "agent": "claude", "model": "opus", "mode": "allow-all"}
        with self.assertRaises(ValueError):
            tasks.chat_start_request(req, local_controls=False)
        with self.assertRaises(ValueError):
            tasks.chat_start("やって", None, None, "allow-all", local_controls=True, ask=False)
        job = tasks.chat_start_request(req, local_controls=True)
        self.assertTrue(self.wait(job, lambda r: r["done"])["events"][-1]["ok"])
        argv = json.loads(Path(str(self.fake) + ".argv").read_text())
        self.assertEqual(argv[argv.index("--permission-mode") + 1], "bypassPermissions")
        settings = json.loads(argv[argv.index("--settings") + 1])
        self.assertNotIn("enabled", settings.get("sandbox") or {})
        self.assertIn("PreToolUse", settings["hooks"])          # key files are still asked about
        self.assertIn("--permission-prompt-tool", argv)

    def test_allow_all_is_never_a_default(self):
        import settings
        self.assertFalse(settings._chat_default_valid("claude", "mode", "allow-all"))
        self.assertEqual(settings.chat_defaults({"chat_defaults": {"claude": {"mode": "allow-all"}}}, "claude")["mode"], "")
        self.assertNotIn("allow-all", settings.CHAT_MODES)

    @outside_sandbox
    def test_auto_deny_keeps_auto_mode_without_opening_approval_cards(self):
        self.fake.write_text("#!/usr/bin/env python3\nimport json, sys\n"
                             "open(sys.argv[0] + '.argv', 'w').write(json.dumps(sys.argv[1:]))\n"
                             "json.loads(sys.stdin.readline())\n"
                             "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'ok'}))\n")
        req = {"message": "やって", "agent": "claude", "model": "opus", "mode": "auto-deny", "service_tier": "fast"}
        with self.assertRaises(ValueError):
            tasks.chat_start_request(req, local_controls=False)
        job = tasks.chat_start_request(req, local_controls=True)
        events = self.wait(job, lambda r: r["done"])["events"]
        self.assertTrue(next(event for event in events if event["k"] == "done")["ok"])
        self.assertIsNone(tasks.CHAT_JOBS[job]["approvals"])
        argv = json.loads(Path(str(self.fake) + ".argv").read_text())
        self.assertEqual(argv[argv.index("--permission-mode") + 1], "auto")
        settings = json.loads(argv[argv.index("--settings") + 1])
        self.assertTrue(settings["permissions"]["denyInsteadOfPrompting"])
        self.assertEqual((settings["fastMode"], settings["sandbox"]["enabled"]), (True, True))
        self.assertIn("PreToolUse", settings["hooks"])   # sending after outside text is denied here, not asked
        self.assertNotIn("--permission-prompt-tool", argv)
        self.assertNotIn("--mcp-config", argv)
        self.assertIn("おまかせ（自動判定）", argv[argv.index("--append-system-prompt") + 1])

    def test_each_turn_says_approval_cards_work_again(self):
        # CLI の「no approval surface」は会話の残り全部と言うが、往復ごとに窓口を作り直すので持ち越させない
        hint = tasks._claude_approval_hint("auto", True)
        self.assertIn("承認カード", hint)
        self.assertIn("前の往復", hint)
        self.assertEqual(tasks._claude_approval_hint("reply", True), "")
        self.assertEqual(tasks._claude_approval_hint("safe", False), "")

    @outside_sandbox
    def test_user_setting_that_denies_prompts_is_shown(self):
        # ユーザー設定の denyInsteadOfPrompting は起動引数で打ち消せず、承認カードが出なくなる（2026-12-05 に実際に起きた）
        (self.root / "user-settings.json").write_text('{"permissions": {"denyInsteadOfPrompting": true}}')
        self.fake.write_text("#!/usr/bin/env python3\nimport json, sys\n"
                             "open(sys.argv[0] + '.argv', 'w').write(json.dumps(sys.argv[1:]))\n"
                             "json.loads(sys.stdin.readline())\n"
                             "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'ok'}))\n")
        job = tasks.chat_start("やって", None, None, "safe")
        events = self.wait(job, lambda r: r["done"])["events"]
        self.assertIn({"k": "toolerr", "text": tasks.CLAUDE_DENY_NOTICE}, events)
        argv = json.loads(Path(str(self.fake) + ".argv").read_text())
        self.assertIn("denyInsteadOfPrompting", argv[argv.index("--append-system-prompt") + 1])


if __name__ == "__main__":
    unittest.main()
