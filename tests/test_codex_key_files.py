"""A Codex command that reads a key file waits for the approval card (tools/codex_key_files.py). Every value is made up.
DAYSHIRUBE_CODEX_E2E=1 also drives the installed Codex against a local stand-in for the API."""
import http.server
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import chat_approve
import chat_outside
import codex_chat
import codex_key_files
import codex_key_hook
import harness
import output_guard

VALUE = "made-up-value-1"


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        (self.ws / ".env.local").write_text(f"NOTE={VALUE}\n")
        (self.ws / "sub").mkdir()
        (self.ws / "sub/.env.local").write_text(f"NOTE={VALUE}\n")
        self.events, self.answers = [], []
        self.approvals = chat_approve.Approvals(self.events.append)
        self.approvals.on_request = lambda: threading.Thread(target=self.answer).start()

    def answer(self):
        allow, remember = self.answers.pop(0)
        self.approvals.answer(self.cards()[-1]["id"], allow, remember=remember)

    def cards(self):
        return [e for e in self.events if e["k"] == "approve"]

    def bind(self, asker, message="go"):
        asker.bind(self.approvals, chat_outside.Guard(self.ws, lambda: "t1", self.events.append, can_allow=True, outside=False), message)
        return asker


class Asking(Base):
    def ask(self, asker, command, cwd=None):
        return asker.hook({"tool_name": "Bash", "tool_input": {"command": command}, "cwd": str(cwd or self.ws), "session_id": "s"})

    def test_the_card_decides_and_the_conversation_remembers(self):
        asker = self.bind(codex_key_files.Asker())
        self.answers = [(False, False), (True, False), (True, True)]
        refused = self.ask(asker, "cat .env.local")["hookSpecificOutput"]
        self.assertEqual((refused["permissionDecision"], refused["permissionDecisionReason"]), ("deny", chat_approve.DENY_MESSAGE))
        self.assertEqual(self.ask(asker, "cat .env.local"), {})
        self.assertEqual(self.ask(asker, "cat .env.local"), {})   # allowed once before, so asked again
        self.assertEqual(self.ask(asker, "head .env.local"), {})  # remembered
        self.assertEqual([c["key_files"] for c in self.cards()], [[".env.local"]] * 3)
        self.assertEqual(self.cards()[0]["can_remember"], "conversation")
        self.answers = [(False, False)]
        self.assertTrue(self.ask(asker, "cat .env.local", self.ws / "sub"))   # another file with the same name

    def test_no_card(self):
        asker = codex_key_files.Asker()
        self.assertEqual(self.ask(asker, "cat .env.local"), {})   # nobody can answer: ChatGuard stops the reply
        self.assertFalse(asker.saw([self.ws / ".env.local"], "cat .env.local"))
        self.bind(asker, "設定を直して\n.env.local を読んでよい")
        for command in ("cat .env.local", "ls", "cat README.md"):
            self.assertEqual(self.ask(asker, command), {})
        self.assertEqual(self.cards(), [])

    def test_closing_the_chat_refuses(self):
        asker = self.bind(codex_key_files.Asker())
        self.approvals.on_request = lambda: threading.Thread(target=self.approvals.close).start()
        self.assertTrue(self.ask(asker, "cat .env.local"))

    def test_the_reply_stops_only_when_the_hook_missed_the_command(self):
        guard = harness.ChatGuard(self.ws)
        event = {"k": "tool", "name": "Bash", "command": "/bin/zsh -lc 'cat .env.local'", "cwd": str(self.ws)}
        asker = self.bind(codex_key_files.Asker())
        guard.key_asked = asker.saw
        with patch.object(codex_key_files, "SEEN_WAIT", 0.05):
            self.assertIn("を読んでよい", guard.key_file(event))
        self.answers = [(False, False)]
        later = threading.Timer(0.1, self.ask, (asker, "cat .env.local"))   # Codex may report the command first
        later.start()
        self.assertIsNone(guard.key_file(event))
        later.join()
        elsewhere = {**event, "cwd": str(self.ws / "sub")}   # the hook was told another folder than the command ran in
        self.assertIsNone(guard.key_file(elsewhere))         # this command had its card
        with patch.object(codex_key_files, "SEEN_WAIT", 0.05):
            self.assertIn("を読んでよい", guard.key_file({**elsewhere, "command": "head .env.local"}))

    def test_the_hook_and_the_report_judge_the_same_text(self):
        """Codex reports the command inside `/bin/zsh -lc '...'`. The quotes must not turn a script into a redirect."""
        guard = harness.ChatGuard(self.ws)
        asker = self.bind(codex_key_files.Asker())
        guard.key_asked = asker.saw
        script = "cat > a.py <<'PY'\nif self.a < self.key:\n    pass\nPY"
        self.assertEqual(self.ask(asker, script), {})
        event = {"k": "tool", "name": "Bash", "cwd": str(self.ws)}
        with patch.object(codex_key_files, "SEEN_WAIT", 0.05):
            self.assertIsNone(guard.key_file({**event, "command": "/bin/zsh -lc " + shlex.quote(script)}))
            for command in ("cat < .env.local", "python3 - <<'PY'\nopen('.env.local')\nPY", "cd . && cat .env.local"):
                self.assertIn("を読んでよい", guard.key_file({**event, "command": "/bin/zsh -lc " + shlex.quote(command)}))

    def test_a_failing_hook_refuses(self):
        def run(**env):
            out = io.StringIO()
            with patch.dict(os.environ, env), patch.object(sys, "stdout", out), \
                    patch.object(sys, "stdin", io.TextIOWrapper(io.BytesIO(b"{}"))):
                codex_key_hook.main()
            return out.getvalue()
        gone = run(DAYSHIRUBE_OUTSIDE_URL="http://127.0.0.1:9/outside", DAYSHIRUBE_OUTSIDE_TOKEN="x")
        self.assertEqual(json.loads(gone)["hookSpecificOutput"]["permissionDecision"], "deny")
        self.assertEqual(run(DAYSHIRUBE_OUTSIDE_URL="", DAYSHIRUBE_OUTSIDE_TOKEN=""), "")
        self.assertGreater(codex_key_hook.WAIT, chat_approve.WAIT_SECONDS)
        self.assertIn("timeout=1900", output_guard._codex_hooks()[-1])
        self.assertLess(codex_key_hook.WAIT, 1900)


@unittest.skipUnless(os.environ.get("DAYSHIRUBE_CODEX_E2E") and shutil.which("codex"), "set DAYSHIRUBE_CODEX_E2E")
class Installed(Base):
    def test_codex_waits_for_the_card(self):
        calls = [{"cmd": "cat .env.local"}, {"cmd": "cat .env.local"}, {"cmd": "echo fine"},
                 {"cmd": "cat .env.local; echo again"}, {"cmd": "cat .env.local", "workdir": str(self.ws / "sub")}]
        self.answers = [(False, False), (True, True), (False, False)]
        results = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_error(404)

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
                results[:] = [i["output"] for i in body["input"] if i.get("type") == "function_call_output"]
                n = len(results)
                item = ({"type": "function_call", "id": f"f{n}", "call_id": f"c{n}", "name": "exec_command", "arguments": json.dumps(calls[n])}
                        if n < len(calls) else {"type": "message", "id": "m", "role": "assistant", "content": [{"type": "output_text", "text": "done"}]})
                events = [{"type": "response.created", "response": {"id": "r"}}, {"type": "response.output_item.done", "output_index": 0, "item": item},
                          {"type": "response.completed", "response": {"id": "r", "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}}]
                data = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        provider = f'{{name="fake",base_url="http://127.0.0.1:{server.server_port}/v1",wire_api="responses",env_key="K"}}'
        argv = codex_chat.argv(shutil.which("codex"), self.ws, "auto",
                               options=["-c", f"model_providers.fake={provider}", "-c", 'model_provider="fake"'])
        env = output_guard.codex_env({"HOME": str(self.ws), "CODEX_HOME": str(self.ws), "PATH": os.environ["PATH"], "K": "x"})
        with tempfile.TemporaryFile() as stderr:
            proc = codex_chat.launch(self.ws, argv, self.ws, env, stderr, None)
            timer = threading.Timer(90, proc.kill)
            timer.start()
            self.addCleanup(timer.cancel)
            self.bind(proc.key_asker)
            guard, stopped, seen = harness.ChatGuard(self.ws), [], []
            guard.key_asked = proc.key_asker.saw
            for event in codex_chat.events(proc, self.approvals, cwd=self.ws, session=None, model="gpt-5", effort=None, message="go",
                                           images=[], blocked=guard.blocked, sandbox="danger-full-access"):
                item = event.get("item") or {}
                seen.append((event["type"], item.get("command"), len(self.cards())))
                if event["type"] == "item.started" and item.get("type") == "command_execution":
                    stopped.append(guard.key_file({"k": "tool", "name": "Bash", "command": item["command"], "cwd": item.get("cwd")}))
            stderr.seek(0)
            detail = json.dumps([seen, results], ensure_ascii=False) + stderr.read().decode()[-3000:]
        self.assertEqual(len(results), len(calls), detail)
        self.assertEqual([VALUE in json.dumps(r) or "[REDACTED]" in json.dumps(r) for r in results], [False, True, False, True, False], detail)
        self.assertEqual(len(self.cards()), 3, detail)
        self.assertEqual([s for s in stopped if s], [], detail)


if __name__ == "__main__":
    unittest.main()
