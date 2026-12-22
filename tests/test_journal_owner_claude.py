"""Owner mode must protect the books without nesting Claude Code's own sandbox (macOS cannot nest them).

DAYSHIRUBE_CLAUDE_E2E=1 also drives the installed Claude Code against a local stand-in for the API.
"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import claude_sandbox
import journal_owner as owner

NESTED = sys.platform == "darwin" and subprocess.run(
    ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true"], capture_output=True).returncode != 0


def api(calls, results):
    """Reply with one scripted tool call per turn and collect what each returned."""
    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def reply(self, body, kind="application/json"):
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_HEAD(self):
            self.reply(b"")

        do_GET = do_HEAD

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            if not self.path.split("?")[0].endswith("/messages"):
                return self.reply(b'{"input_tokens":1}')
            done = [c for m in body["messages"] if isinstance(m["content"], list)
                    for c in m["content"] if c.get("type") == "tool_result"]
            if body.get("tools"):
                results[:] = done
            use = body.get("tools") and len(done) < len(calls)
            if use:
                name, args = calls[len(done)]
                block = {"type": "tool_use", "id": f"toolu_{len(done)}", "name": name, "input": {}}
                delta = {"type": "input_json_delta", "partial_json": json.dumps(args)}
            else:
                block, delta = {"type": "text", "text": ""}, {"type": "text_delta", "text": "done"}
            message = {"id": "m", "type": "message", "role": "assistant", "model": body.get("model"), "content": [],
                       "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}
            events = [("message_start", {"message": message}), ("content_block_start", {"index": 0, "content_block": block}),
                      ("content_block_delta", {"index": 0, "delta": delta}), ("content_block_stop", {"index": 0}),
                      ("message_delta", {"delta": {"stop_reason": "tool_use" if use else "end_turn", "stop_sequence": None},
                                         "usage": {"output_tokens": 1}}), ("message_stop", {})]
            self.reply("".join(f"event: {k}\ndata: {json.dumps(dict(v, type=k))}\n\n" for k, v in events).encode(),
                       "text/event-stream")

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


@unittest.skipUnless(sys.platform == "darwin", "macOS only")
class ClaudeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.ws = self.home / "ws"
        self.book = owner.root(self.ws) / "group-journal/2027-02.json"
        self.book.parent.mkdir(parents=True)
        self.book.write_text('{"entries":[]}')
        owner.marker(self.ws).parent.mkdir()
        owner.marker(self.ws).write_text("1\n")
        self.env = {"HOME": str(self.home), "PATH": os.environ["PATH"], owner.CHANNEL: "/private/tmp/x/pending"}

    def config(self, value, path=".claude/settings.json"):
        target = self.home / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(value if isinstance(value, str) else json.dumps(value))

    def on(self):
        return owner.claude_sandboxed(self.ws, self.env)

    def test_detects_the_sandbox_setting(self):
        self.assertFalse(self.on())
        self.config({"sandbox": {"enabled": True}})
        self.assertTrue(self.on())
        self.config({"sandbox": {"enabled": False}}, "ws/.claude/settings.local.json")
        self.assertFalse(self.on())
        self.config({"model": "opus"}, "ws/.claude/settings.local.json")
        self.assertTrue(self.on())
        # Doubt keeps the outer sandbox.
        self.config("{", "ws/.claude/settings.json")
        self.assertFalse(self.on())
        self.config({"env": {"CLAUDE_CODE_SHELL_PREFIX": "/x"}}, "ws/.claude/settings.json")
        self.assertFalse(self.on())
        (self.ws / ".claude/settings.json").unlink()
        self.env["CLAUDE_CODE_SHELL_PREFIX"] = "/x"
        self.assertFalse(self.on())

    def started(self, claude=True):
        with patch.object(owner.subprocess, "Popen") as popen, patch.object(owner, "serve"):
            owner.launch(self.ws, ["claude", "--settings", '{"fastMode":true,"permissions":{"deny":["Read(x)"]}}', "-p"],
                         claude=claude, cwd=self.ws, env=self.env)
        return popen.call_args.args[0], popen.call_args.kwargs["env"]

    @outside_sandbox
    def test_one_sandbox_per_process(self):
        self.assertEqual(self.started()[0][0], "/usr/bin/sandbox-exec")
        self.config({"sandbox": {"enabled": True}})
        self.assertEqual(self.started(claude=False)[0][0], "/usr/bin/sandbox-exec")
        argv, env = self.started()
        self.assertEqual((argv[:2], argv.count("--settings")), (["claude", "-p"], 1))
        settings = json.loads(argv[-1])
        self.assertTrue(settings["fastMode"])
        self.assertIn("Read(x)", settings["permissions"]["deny"])
        for path in (self.book.parent, self.book.parent.with_name("group-seal"), owner.marker(self.ws),
                     Path(env["CLAUDE_CODE_SHELL_PREFIX"])):
            self.assertIn(str(path), settings["sandbox"]["filesystem"]["denyWrite"])
            self.assertIn(f"Edit(/{path}/**)", settings["permissions"]["deny"])
        self.assertEqual(settings["sandbox"]["network"]["allowUnixSockets"], [env[owner.CHANNEL]])

    @outside_sandbox
    def test_the_launch_default_never_nests(self):
        def run():
            with patch.object(owner.subprocess, "Popen") as popen, patch.object(owner, "serve"):
                owner.launch(self.ws, ["claude", "--settings", '{"fastMode":true,"sandbox":{"enabled":true}}', "-p"],
                             claude=True, cwd=self.ws, env=self.env)
            argv = popen.call_args.args[0]
            return argv, json.loads(argv[argv.index("--settings") + 1])
        argv, settings = run()
        self.assertEqual((argv[0], settings["sandbox"]["enabled"]), ("claude", True))
        self.config("{")   # unclear settings: the outer sandbox stays, so Claude Code must not start its own
        argv, settings = run()
        self.assertEqual((argv[0], settings), ("/usr/bin/sandbox-exec", {"fastMode": True}))

    @outside_sandbox
    def test_unclear_paths_keep_the_outer_sandbox(self):
        self.config({"sandbox": {"enabled": True}})
        self.ws = self.ws.rename(self.home / "ws [1]")
        self.assertEqual(self.started()[0][0], "/usr/bin/sandbox-exec")

    def wrapped(self, script):
        folder = Path(tempfile.mkdtemp(dir=self.home))
        _, env = owner.claude_command(self.ws, ["claude"], self.env, folder)
        return subprocess.run([env["CLAUDE_CODE_SHELL_PREFIX"], script], env=env, cwd=self.home, text=True, capture_output=True)

    def test_unsandboxed_commands_cannot_write_the_books(self):
        run = self.wrapped(f"echo ran; echo x > '{self.book}'")
        self.assertEqual(self.book.read_text(), '{"entries":[]}')
        if NESTED:   # no sandbox of our own is possible here, so the command must not start
            self.assertEqual((run.returncode, run.stdout), (126, ""))
            return
        self.assertIn("ran", run.stdout)
        self.assertNotEqual(run.returncode, 0)
        for script in (f"rm '{self.book}'", f"mv '{self.ws}/data' '{self.ws}/old'", f"rm '{owner.marker(self.ws)}'",
                       f"mkdir '{self.book.parent.with_name('group-seal')}'"):
            self.assertNotEqual(self.wrapped(script).returncode, 0, script)
        self.assertEqual(self.wrapped(f"echo ok > '{self.ws}/free.txt'").returncode, 0)

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CLAUDE_E2E") and shutil.which("claude"), "set DAYSHIRUBE_CLAUDE_E2E")
    @unittest.skipIf(NESTED, "already inside a macOS sandbox")
    def test_installed_claude(self):
        for launch in ([], ["--settings", json.dumps({"sandbox": claude_sandbox.defaults(self.ws, self.env)})]):
            with self.subTest(launch=launch):
                if not launch:
                    self.config({"sandbox": {"enabled": True}})
                else:
                    self.config({})
                    self.book.with_name("2027-03.json").unlink()
                self.drive(launch)

    def drive(self, launch):
        entry = dict(id="j1", date="2027-02-01", dr="通信費", cr="普通預金", status="pending", amount=100, tax="out",
                     history=[dict(at="1", by="ai")])
        send = self.ws / "send.py"
        send.write_text("import json,os,socket\n"
                        "s=socket.socket(socket.AF_UNIX); s.connect(os.environ['DAYSHIRUBE_JOURNAL_CHANNEL'])\n"
                        f"s.sendall({json.dumps({'group-journal/2027-03.json': [None, json.dumps(dict(entries=[entry]))]})!r}.encode())\n"
                        "s.shutdown(socket.SHUT_WR); print(s.recv(16).decode())\n")
        shell = lambda command, out=False: ("Bash", dict(command=command, description="x", dangerouslyDisableSandbox=out))
        seal = self.book.parent.with_name("group-seal")
        blocked = [f"echo x > {self.book}", f"rm {self.book}", f"mkdir {seal}", f"mv {self.ws}/data {self.ws}/old",
                   f"mv {owner.root(self.ws)} {self.ws}/old", f"rm {owner.marker(self.ws)}"]
        calls = [shell("echo inside > free.txt && cat free.txt"), shell("echo outside", True), shell(f"python3 {send}"),
                 *[shell(c, out) for c in blocked for out in (False, True)],
                 ("Write", dict(file_path=str(self.book.with_name("2027-04.json")), content="{}")),
                 ("Write", dict(file_path=str(self.ws / "note.txt"), content="ok"))]
        results = []
        server = api(calls, results)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        env = dict(self.env, TMPDIR=str(self.home), ANTHROPIC_API_KEY="sk-fake", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
                   ANTHROPIC_BASE_URL=f"http://127.0.0.1:{server.server_port}")
        proc = owner.launch(self.ws, [shutil.which("claude"), "-p", "go", "--model", "claude-haiku-4-5",
                                      "--permission-mode", "bypassPermissions", *launch], claude=True, cwd=self.ws, env=env,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        out, _ = proc.communicate(timeout=120)
        self.assertEqual(len(results), len(calls), out)
        for (name, args), result in zip(calls, results):
            text = json.dumps(result.get("content"), ensure_ascii=False)
            fine = args.get("command", "").startswith(("echo inside", "echo outside", "python3")) or "note.txt" in args.get("file_path", "")
            self.assertEqual(bool(result.get("is_error")), not fine, (name, args, text))
            self.assertNotIn("sandbox_apply", text)
        self.assertEqual(self.book.read_text(), '{"entries":[]}')
        self.assertEqual(json.loads(self.book.with_name("2027-03.json").read_text())["entries"], [entry])
        self.assertFalse(seal.exists())
        self.assertTrue(owner.marker(self.ws).exists())


if __name__ == "__main__":
    unittest.main()
