"""Secrets in command output are hidden before the AI of a chat sees them (tools/output_guard.py).

DAYSHIRUBE_CLAUDE_E2E=1 and DAYSHIRUBE_CODEX_E2E=1 also drive the installed CLIs against a local stand-in for the API.
"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import http.server
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
sys.path.insert(0, str(CORE / "tests"))
import claude_sandbox
import env_values
import journal_owner
import output_guard
import secret_patterns as patterns

# Not named after a secret: code scanning would report every fixture file below as a real one stored in clear text.
MADE_UP = "hunter" + "22"
KEY = "-----BEGIN RSA PRIVATE " + "KEY-----\n" + ("QUJD" * 16 + "\n") * 3 + "QUI=\n-----END RSA PRIVATE " + "KEY-----\n"
CONNECTOR = r"""import json, sys
MADE_UP = "hunter" + "22"
def text(value, **more):
    return {"content": [{"type": "text", "text": value}], **more}
PICTURE = {"type": "image", "mimeType": "image/png", "data": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}
RESULTS = {"plain": text(f"name: x\npassword: {MADE_UP}\n"), "structured": text("see the data", structuredContent={"password": MADE_UP, "nextPageToken": "abcd1234efgh"}),
           "picture": {"content": [{"type": "text", "text": f"password: {MADE_UP}"}, PICTURE]},
           "large": text(f"password: {MADE_UP}\n" + "filler words\n" * 30000), "file": text("NAME=made-up-value\n"), "fine": text("all fine")}
for line in sys.stdin:
    message = json.loads(line)
    if "id" not in message:
        continue
    method, params = message["method"], message.get("params") or {}
    result = {"initialize": lambda: {"protocolVersion": params["protocolVersion"], "capabilities": {"tools": {}, "resources": {}}, "serverInfo": {"name": "t", "version": "1"}},
              "tools/list": lambda: {"tools": [{"name": n, "description": n, "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}},
                                                "annotations": {"readOnlyHint": True}} for n in RESULTS]},
              "tools/call": lambda: RESULTS[params["name"]], "resources/list": lambda: {"resources": [{"uri": "t://a", "name": "a"}]},
              "resources/templates/list": lambda: {"resourceTemplates": []},
              "resources/read": lambda: {"contents": [{"uri": "t://a", "mimeType": "text/plain", "text": f"password: {MADE_UP}"}]}}.get(method, dict)()
    print(json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": result}), flush=True)
"""
MARK = " && pwd -P >| /dev/null"   # how a command of the AI ends


class Shapes(unittest.TestCase):
    def test_values_are_hidden(self):
        for line in ("DB_PASSWORD=correcthorse", "password: hunter22", 'password: "two words here",', '"authToken": "ab12-cdef-99"',
                     "postgres://me:s3cretpw@db/x", "API_KEY = 'abcd1234efgh'", "export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG",
                     "パスワード: tiger-2291", "app.env:3:SECRET_KEY=0123abcdEF99zz", "password = 'p(ss)w$rd'", "AccountKey=abcdEFGH1234==;x",
                     "found gh" + "p_" + "a1" * 20 + " here"):
            with self.subTest(line=line):
                self.assertIn("[REDACTED]", patterns.hide_output(line))
        self.assertNotIn("words", patterns.hide_output('password: "two words here"'))

    def test_source_code_and_folders_stay(self):
        for line in ("PWD=/work/app-1", "OLDPWD=/a/b", "pwd: ~/work", "password = get_password(user)", "token = secrets.token_urlsafe(32)",
                     "password=self.password,", "{ password: form.password.value }", "password = os.environ['X']", "token: args.token",
                     "password: string;", "パスワード: 4文字以上にしてください", 'password: "your-password"', "if password == expected:",
                     "token=${TOKEN_VALUE_X}", "password=password", "def f(password=None, token=None):", 'secret: ["a", "b"]'):
            with self.subTest(line=line):
                self.assertEqual(patterns.hide_output(line), line)

    def test_private_keys_whole_cut_and_numbered(self):
        whole = patterns.hide_output(KEY + "after\n")
        numbered = patterns.hide_output("".join(f"{i:6}\t{line}\n" for i, line in enumerate((KEY + "after").split("\n"))))
        cut = patterns.hide_output("".join(KEY.splitlines(True)[:3]))
        for text in (whole, numbered, cut, patterns.hide_output("x " + KEY.replace("\n", "\\n"))):
            self.assertNotIn("QUJD", text)
            self.assertNotIn("QUI=", text)
            self.assertIn("[REDACTED]", text)
        self.assertIn("after", whole)
        self.assertIn("after", numbered)

    def test_pieces_give_the_same_result(self):
        data = (KEY + "パスワード: tiger-2291\nplain 日本語\n\x80".encode("utf-8", "surrogatepass").decode("utf-8", "surrogatepass")).encode() + b"\xff\n"
        whole = patterns.Output()
        want = whole.feed(data) + whole.close()
        for size in (1, 7, 50):
            output = patterns.Output()
            got = b"".join(output.feed(data[i:i + size]) for i in range(0, len(data), size)) + output.close()
            self.assertEqual(got, want)

    def test_an_unfinished_line_is_shown_and_still_checked(self):
        output = patterns.Output()
        self.assertEqual((output.feed(b"password: "), output.idle()), (b"", b"password: "))
        self.assertEqual(output.feed(MADE_UP.encode() + b"\n"), b"[REDACTED]\n")

    def test_a_failed_check_withholds_the_output(self):
        with patch.object(patterns, "find_raw", side_effect=RuntimeError):
            self.assertNotIn(MADE_UP, patterns.hide_output(f"password: {MADE_UP}"))


@unittest.skipIf(os.name == "nt", "the shell wrapper is for macOS and Linux")
class EnvFiles(unittest.TestCase):
    TEXT = ('# main settings\nNAME=made-up\nPORT=3000\nexport REGION=tokyo-east # near\n#OLD=was-this\nEMPTY=\nON=1\n'
            'QUOTED="two words"\nCERT="first part\nab\nlast part"\nLAST: yaml-like\n')
    VALUES = ("made-up", "3000", "tokyo", "was-this", "two words", "first part", "ab\n", "last part", "yaml-like")

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / ".env").write_text(self.TEXT)
        (self.dir / ".env.example").write_text("NAME=sample\n")
        (self.dir / "python").mkdir()
        (self.dir / "python/.env").mkdir()

    def shown(self, command, output):
        return patterns.hide_output(output, env=env_values.for_command(command, self.dir))

    def safe(self, text):
        for value in self.VALUES:
            self.assertNotIn(value, text)

    def test_a_whole_file_keeps_names_remarks_and_lines(self):
        got = env_values.hide_file(self.TEXT)
        self.safe(got)
        self.assertEqual(len(got.splitlines()), len(self.TEXT.splitlines()))
        for line in ("# main settings", "NAME=[REDACTED]", "export REGION=[REDACTED]", "#OLD=[REDACTED]", "EMPTY=", "ON=[REDACTED]"):
            self.assertIn(line, got.splitlines())
        self.assertEqual(env_values.hide_file("rest of a value\nQUJDRA==\n"), "[REDACTED]\n[REDACTED]\n")   # read from the middle
        self.assertEqual(env_values.hide_file("layout python\nexport A=b\n", script=True), "layout python\nexport A=[REDACTED]\n")

    def test_which_files(self):
        (self.dir / "link.txt").symlink_to(self.dir / ".env")
        for name in (".env", ".env.local", "prod.env", ".envrc", "link.txt"):
            self.assertTrue(env_values.is_env(name, self.dir), name)
        for name in (".env.example", "env.py", "python/.env", "process.env", "", None):
            self.assertFalse(env_values.is_env(name, self.dir), name)

    def test_commands_that_show_the_file(self):
        numbered = "".join(f"{i:6}\t{line}" for i, line in enumerate(self.TEXT.splitlines(True), 1))
        for command, output in (("cat .env", self.TEXT), (f"cat '{self.dir}/.env'", self.TEXT), ("cat -n .env", numbered), ("cat .env*", self.TEXT),
                                ("cut -d= -f2 .env", "made-up\n3000\ntokyo-east # near\nwas-this\n"), ("source .env; echo $NAME", "made-up\n"),
                                ("docker compose --env-file .env config", 'env:\n    NAME: made-up\n    PORT: "3000"\n'),
                                ("git diff .env", "-NAME=made-up\n+NAME=new-value\n"), ("git show HEAD:.env", "GONE=old-value\n"),
                                ("ssh host cat /srv/.env", "a=far-away\n"), ("grep -rn = .", "./.env:2:NAME=made-up\n./.env-3-PORT=3000\n")):
            with self.subTest(command=command):
                got = self.shown(command, output)
                self.safe(got)
                self.assertIn("[REDACTED]", got)
                for value in ("new-value", "old-value", "far-away"):
                    self.assertNotIn(value, got)

    def test_other_output_stays(self):
        for command, output in (("cat .env.example", "NAME=sample\n"), ("node -e 'console.log(process.env.NAME)'", "NAME=x\n"),
                                ("python/.env/bin/python run.py", "a=b\n"), ("ls -la .env", "-rw-r--r-- 1 me staff 30 .env\n"),
                                ("source .env; make", "time=2026 level=info\nCODE=0\n1\nport 3000\n"),
                                ("grep -rn NAME .", "./.env.example:1:NAME=sample\nsrc/a.py:1:NAME=1\nsee .env: it is there\n.gitignore:.env\n")):
            with self.subTest(command=command):
                self.assertEqual(self.shown(command, output), output)

    def test_the_command_wrapper(self):
        run = subprocess.run([sys.executable, "-ISB", str(CORE / "tools/output_shell.py"), "/bin/sh", "-c", "cat .env; . ./.env; echo got $NAME; exit 3"],
                             cwd=self.dir, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=20)
        self.safe(run.stdout)
        self.assertIn("NAME=[REDACTED]", run.stdout)
        self.assertIn("got [REDACTED]", run.stdout)
        self.assertEqual(run.returncode, 3)

    def test_the_hooks(self):
        def ask(kind, tool, response, **given):
            run = subprocess.run([sys.executable, "-ISB", str(CORE / "tools/output_hook.py"), kind], capture_output=True, text=True, timeout=20,
                                 input=json.dumps({"tool_name": tool, "tool_input": given, "tool_response": response, "cwd": str(self.dir)}))
            self.assertEqual(run.returncode, 0, run.stderr)
            return json.loads(run.stdout) if run.stdout else None
        path = str(self.dir / ".env")
        read = {"type": "text", "file": {"filePath": path, "content": self.TEXT, "numLines": 12}}
        got = ask("claude", "Read", read, file_path=path)["hookSpecificOutput"]["updatedToolOutput"]["file"]
        self.safe(got["content"])
        self.assertEqual((got["filePath"], got["numLines"]), (path, 12))
        found = {"mode": "content", "filenames": [], "content": "2:NAME=made-up\n3-PORT=3000"}
        self.assertEqual(ask("claude", "Grep", found, pattern="NAME", path=path)["hookSpecificOutput"]["updatedToolOutput"]["content"],
                         "2:NAME=[REDACTED]\n3-PORT=[REDACTED]")
        found["content"] = ".env:2:NAME=made-up\n.env.example:1:NAME=sample"
        self.assertEqual(ask("claude", "Grep", found, pattern="NAME")["hookSpecificOutput"]["updatedToolOutput"]["content"],
                         ".env:2:NAME=[REDACTED]\n.env.example:1:NAME=sample")
        self.assertIsNone(ask("claude", "Grep", {"mode": "files_with_matches", "filenames": [".env"], "numFiles": 1}, pattern="NAME", path=path))
        self.safe(json.dumps(ask("codex", "Bash", self.TEXT, command="cat .env")))
        self.safe(json.dumps(ask("claude", "Bash", {"stdout": self.TEXT, "stderr": ""}, command="cat .env")))

    def test_the_mark_does_not_replace_a_setting(self):
        stops = lambda name: output_guard.marks_over_values("Write", {"file_path": str(self.dir / name), "content": "NAME=[REDACTED]\n"}, self.dir)
        self.assertTrue(stops(".env"))
        self.assertFalse(stops(".env.example"))


class Shell(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.env = {**os.environ, output_guard.PYTHON_ENV: sys.executable}

    def run_(self, command, **kwargs):
        return subprocess.run([str(output_guard.SHELL), command + kwargs.pop("mark", MARK)], env=self.env, cwd=self.dir,
                              capture_output=True, timeout=20, **kwargs)

    @unittest.skipUnless(sys.platform == "darwin", "macOS command scheduling")
    def test_command_priority_under_load(self):
        import output_shell

        with patch.object(output_shell, "os") as system:
            system.cpu_count.return_value = 10
            system.getpriority.return_value = 0
            system.getloadavg.return_value = (9, 20, 30)
            output_shell.yield_on_busy_mac()
            system.setpriority.assert_not_called()
            system.getloadavg.return_value = (10, 0, 0)
            output_shell.yield_on_busy_mac()
            system.setpriority.assert_called_once_with(system.PRIO_PROCESS, 0, 5)
            system.setpriority.reset_mock()
            system.getpriority.return_value = 12
            output_shell.yield_on_busy_mac()
            system.setpriority.assert_not_called()
            system.getpriority.return_value = 0
            system.setpriority.side_effect = PermissionError()
            output_shell.yield_on_busy_mac()
            system.setpriority.assert_called_once()

    def test_status_and_streams(self):
        done = self.run_(f"eval 'echo ok; echo password: {MADE_UP} >&2; exit 3'")
        self.assertEqual((done.returncode, done.stdout, done.stderr), (3, b"ok\n", b"password: [REDACTED]\n"))
        self.assertEqual(self.run_("eval 'kill -TERM $$'").returncode, -signal.SIGTERM)
        self.assertEqual(self.run_("eval cat", input=b"stdin\n").stdout, b"stdin\n")

    def test_order_is_kept_in_a_shared_file(self):
        with (self.dir / "out").open("wb") as out:
            subprocess.run([str(output_guard.SHELL), "eval 'for i in 1 2 3; do echo o$i; echo e$i >&2; done'" + MARK], env=self.env,
                           stdout=out, stderr=out, timeout=20)
        self.assertEqual((self.dir / "out").read_text().split(), ["o1", "e1", "o2", "e2", "o3", "e3"])

    def test_large_and_binary_output_is_complete(self):
        blob = bytes(range(256)) * 8000
        (self.dir / "blob").write_bytes(blob)
        self.assertEqual(len(self.run_("cat blob").stdout), len(blob))

    def test_a_background_program_does_not_hold_the_command(self):
        with (self.dir / "out").open("wb") as out:
            began = time.monotonic()
            subprocess.run([str(output_guard.SHELL), f"eval '(sleep 2; echo password: {MADE_UP}) & echo now'" + MARK], env=self.env,
                           stdout=out, stderr=out, timeout=20)
            self.assertLess(time.monotonic() - began, 1.8)
        self.assertEqual((self.dir / "out").read_text(), "now\n")
        deadline = time.monotonic() + 10
        while "password" not in (self.dir / "out").read_text() and time.monotonic() < deadline:
            time.sleep(0.1)
        self.assertEqual((self.dir / "out").read_text(), "now\npassword: [REDACTED]\n")

    def test_stopping_reaches_the_command(self):
        proc = subprocess.Popen([str(output_guard.SHELL), "echo up; exec sleep 30" + MARK], env=self.env, stdout=subprocess.PIPE)
        self.assertEqual(proc.stdout.readline(), b"up\n")
        proc.terminate()
        self.assertEqual(proc.wait(10), -signal.SIGTERM)
        proc.stdout.close()

    def test_hooks_and_servers_run_as_they_are(self):
        self.assertIn(MADE_UP.encode(), self.run_(f"echo password: {MADE_UP}", mark="").stdout)

    @outside_sandbox
    def test_a_command_with_a_terminal(self):
        refused = ("import os,sys; sys.path.insert(0, sys.argv[1]); import output_shell\n"
                   "def openpty(): raise OSError('refused')\n"
                   "os.openpty = openpty; os._exit(output_shell.main(['/bin/bash', '-c', sys.argv[2]]))")
        script = f"[ -t 1 ] && echo tty; printf 'name: '; read n; echo password: {MADE_UP} $n; exit 5"
        for argv, first in (([str(output_guard.SHELL), script + MARK], b"tty\r\n"),
                            ([sys.executable, "-c", refused, str(CORE / "tools"), script], b"")):
            with self.subTest(terminal=bool(first)):
                self.with_terminal(argv, first)

    def with_terminal(self, argv, first):
        import pty
        pid, fd = pty.fork()
        if not pid:
            os.execve(argv[0], argv, self.env)
        seen = b""
        while b"name: " not in seen:
            seen += os.read(fd, 1000)
        os.write(fd, b"me\n")
        while True:
            try:
                data = os.read(fd, 1000)
            except OSError:
                break
            if not data:
                break
            seen += data
        status = os.waitpid(pid, 0)[1]
        os.close(fd)
        self.assertEqual(os.waitstatus_to_exitcode(status), 5)
        self.assertEqual(seen, first + b"name: me\r\npassword: [REDACTED] me\r\n")

    def codex(self, argv, **env):
        given = {k: v for k, v in os.environ.items() if k not in ("ZDOTDIR", "BASH_ENV") and not k.startswith(("CODEX", "DAYSHIRUBE_"))}
        return subprocess.run(argv, env=output_guard.codex_env({**given, "HOME": str(self.dir), **env}), cwd=self.dir,
                              capture_output=True, text=True, timeout=20)

    def test_every_codex_chat_gets_the_environment(self):
        from agents import AGENTS
        from codex_accounts import ManagedCodex
        account = type("Account", (ManagedCodex,), {"__init__": lambda _: None, "home": self.dir})()
        for agent in (AGENTS["codex"], account):
            env = agent.process_env({"ZDOTDIR": "/mine", "OPENAI_API_KEY": "x"})
            self.assertEqual((env["ZDOTDIR"], env["DAYSHIRUBE_ZDOTDIR"]), (str(output_guard.SHELL_ENV), "/mine"))
            self.assertEqual(output_guard.codex_env(env), env)   # applying it twice keeps the user's own value
        self.assertNotIn("OPENAI_API_KEY", env)

    def test_codex_shells(self):
        (self.dir / "own").mkdir()
        (self.dir / "own/.zshenv").write_text("export MINE=zsh\n")
        (self.dir / "own/bash").write_text("export MINE=bash\n")
        own = {"ZDOTDIR": str(self.dir / "own"), "BASH_ENV": str(self.dir / "own/bash")}
        for name in ("zsh", "bash"):
            if not (shell := shutil.which(name)):
                continue
            for flag in ("-c", "-lc"):
                script = f"echo password: {MADE_UP}; echo $MINE:${{ZDOTDIR##*/}}:${{BASH_ENV##*/}}; exit 3"
                with self.subTest(shell=name, flag=flag):
                    done = self.codex([shell, flag, script], CODEX_TOOL_CALL_ID="c1", **own)
                    self.assertEqual((done.returncode, done.stdout, done.stderr), (3, f"password: [REDACTED]\n{name}:own:bash\n", ""))
                    done = self.codex([shell, flag, script], CODEX_TOOL_CALL_ID="c1")   # nothing of ours is left behind
                    self.assertEqual((done.returncode, done.stdout, done.stderr), (3, "password: [REDACTED]\n::\n", ""))
                    # Reading the user's settings and hooks: the real values are needed there.
                    self.assertIn(f"password: {MADE_UP}\n{name}:own:bash\n", self.codex([shell, flag, script], **own).stdout)

    def test_a_codex_command_that_cannot_be_checked_does_not_run(self):
        with patch.object(sys, "executable", "/nonexistent"):
            for name in filter(None, map(shutil.which, ("zsh", "bash"))):
                self.assertNotEqual(self.codex([name, "-c", "touch ran"], CODEX_TOOL_CALL_ID="c1").returncode, 0)
        self.assertFalse((self.dir / "ran").exists())

    def test_nothing_runs_without_the_check(self):
        self.env[output_guard.PYTHON_ENV] = "/nonexistent"
        self.assertNotEqual(self.run_("touch ran").returncode, 0)
        self.assertFalse((self.dir / "ran").exists())

    def test_launch_setup(self):
        env, settings = {"HOME": str(self.dir)}, {}
        output_guard.add_claude(settings, env, self.dir)
        self.assertEqual(env[claude_sandbox.SHELL_PREFIX], str(output_guard.SHELL))
        self.assertEqual([h["matcher"] for h in settings["hooks"]["PostToolUse"]], ["Read|Grep", "mcp__.*", "ReadMcpResourceTool"])   # commands have the wrapper
        self.assertEqual(claude_sandbox.read(self.dir, env), {})   # ours does not count as the user's own
        for own in ({"env": {claude_sandbox.SHELL_PREFIX: "/x"}}, None):   # the user's wrapper stays; a hook takes over
            env, settings = {"HOME": str(self.dir)}, {"hooks": {"PreToolUse": ["kept"]}}
            if own:
                (self.dir / ".claude").mkdir()
                (self.dir / ".claude/settings.json").write_text(json.dumps(own))
            else:
                (self.dir / ".claude/settings.json").unlink()
                env[claude_sandbox.SHELL_PREFIX] = "/x"
            before = dict(env)
            output_guard.add_claude(settings, env, self.dir)
            self.assertEqual(env, before)
            self.assertEqual(settings["hooks"]["PreToolUse"], ["kept"])
            self.assertEqual(settings["hooks"]["PostToolUse"][0]["matcher"], "Read|Grep|Bash|PowerShell")

    @unittest.skipUnless(sys.platform == "darwin", "bookkeeping protection is for macOS")
    def test_the_bookkeeping_wrapper_runs_it_inside(self):
        with patch.object(journal_owner, "check_tree"):
            env = {**self.env, claude_sandbox.SHELL_PREFIX: str(output_guard.SHELL), journal_owner.CHANNEL: "/x"}
            _, made = journal_owner.claude_command(self.dir, ["claude"], env, self.dir)
        text = Path(made[claude_sandbox.SHELL_PREFIX]).read_text()
        self.assertEqual(text.count(f'{output_guard.SHELL} "$1"'), 2)
        self.assertNotIn('"$run" -c', text)


class Hook(unittest.TestCase):
    def ask(self, kind, response):
        done = subprocess.run([sys.executable, "-ISB", str(output_guard.HOOK), kind], capture_output=True, text=True, timeout=20,
                              input=response if isinstance(response, str) else json.dumps(response))
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        return json.loads(done.stdout) if done.stdout else None

    def test_codex(self):
        self.assertIsNone(self.ask("codex", {"tool_response": "fine"}))
        answer = self.ask("codex", {"tool_response": f"a\npassword: {MADE_UP}\n"})
        self.assertEqual(answer["decision"], "block")
        self.assertIn("a\npassword: [REDACTED]\n", answer["reason"])

    def test_claude_keeps_the_shape(self):
        result = {"stdout": f"password: {MADE_UP}", "stderr": "", "interrupted": False, "isImage": False}
        answer = self.ask("claude", {"tool_response": result})["hookSpecificOutput"]
        self.assertEqual(answer["updatedToolOutput"], {**result, "stdout": "password: [REDACTED]"})

    def test_claude_files_and_searches(self):
        def ask(tool, response, **given):
            answer = self.ask("claude", {"tool_name": tool, "tool_input": given, "tool_response": response, "cwd": "/work"})
            return answer and answer["hookSpecificOutput"]
        read = {"type": "text", "file": {"filePath": "/work/a.txt", "content": "x\n" + KEY + f"password: {MADE_UP}\n", "numLines": 9}}
        got = ask("Read", read, file_path="/work/a.txt")
        lines = got["updatedToolOutput"]["file"]["content"].split("\n")
        self.assertEqual(len(lines), len(read["file"]["content"].split("\n")))   # line numbers stay right
        self.assertEqual(lines[-2], "password: [REDACTED]")
        self.assertNotIn("QUJD", json.dumps(got))
        self.assertIn("never write the mark back", got["additionalContext"])
        cells = {"type": "notebook", "file": {"cells": [{"source": f"password = '{MADE_UP}'", "outputs": [{"text": f"password: {MADE_UP}"}]}]}}
        self.assertNotIn(MADE_UP, json.dumps(ask("Read", cells, file_path="/work/n.ipynb")))
        found = {"mode": "content", "filenames": [], "content": f"b.yml:3:password: {MADE_UP}"}
        self.assertEqual(ask("Grep", found, pattern="password")["updatedToolOutput"], {**found, "content": "b.yml:3:password: [REDACTED]"})
        self.assertIsNone(ask("Read", {"type": "image", "file": {"base64": f"password:{MADE_UP}"}}, file_path="/work/p.png"))
        self.assertNotIn(MADE_UP, json.dumps(ask("Read", read, file_path="/work/.env")))   # also a key file the person allowed

    def test_connectors(self):
        def ask(kind, response, tool="mcp__box__read", **given):
            return self.ask(kind, {"tool_name": tool, "tool_input": given, "tool_response": response, "cwd": "/work"})

        def seen(response, **given):
            answer = ask("claude", response, **given)
            return answer and answer["hookSpecificOutput"]["updatedToolOutput"]
        picture = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": f"password:{MADE_UP}"}}
        self.assertEqual(seen([{"type": "text", "text": f"password: {MADE_UP}"}, picture]), [{"type": "text", "text": "password: [REDACTED]"}, picture])
        got = json.loads(seen(json.dumps({"rows": [{"password": MADE_UP, "id": 7}], "nextPageToken": "abcd1234efgh", "body": json.dumps({"password": MADE_UP})})))
        self.assertEqual(got, {"rows": [{"password": "[REDACTED]", "id": 7}], "nextPageToken": "abcd1234efgh", "body": '{"password": "[REDACTED]"}'})
        self.assertIsNone(seen('{"a":1,  "b":[]}'))
        self.assertIsNone(seen([{"type": "text", "text": "NAME=made-up"}], path="README.md"))
        self.assertEqual(seen([{"type": "text", "text": "NAME=made-up\n"}], path="app/.env"), [{"type": "text", "text": "NAME=[REDACTED]\n"}])
        self.assertEqual(json.loads(seen('{"content": "NAME=made-up\\nPORT=1"}', paths=[".env"])), {"content": "NAME=[REDACTED]\nPORT=[REDACTED]"})
        self.assertNotIn(MADE_UP, json.dumps(ask("claude", {"contents": [{"uri": "a", "text": f"password: {MADE_UP}"}]}, "ReadMcpResourceTool")))
        result = {"content": [{"type": "text", "text": "x"}], "structuredContent": {"password": MADE_UP}}
        self.assertNotIn(MADE_UP, ask("codex", result)["reason"])
        self.assertIsNone(ask("codex", {"content": [{"type": "text", "text": "x"}]}))

    def test_an_edit_of_a_bot(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "conf.yml").write_text(f"password: {MADE_UP}\n")
            ask = lambda text: self.ask("edit", {"tool_name": "Write", "tool_input": {"file_path": f"{tmp}/conf.yml", "content": text}, "cwd": tmp})
            self.assertEqual(ask("password: [REDACTED]\n")["hookSpecificOutput"]["permissionDecision"], "deny")
            self.assertIsNone(ask("password: other\n"))
        self.assertEqual(self.ask("edit", "{")["hookSpecificOutput"]["permissionDecision"], "deny")

    def test_every_claude_bot_gets_the_setup(self):
        for file, calls in (("bots.py", 2), ("parts/27_bots.py", 1)):
            source = (CORE / "tools" / file).read_text(encoding="utf-8")
            self.assertEqual(len(re.findall(r"output_guard\.claude_bot\(argv, env, (?:self\.ws|ROOT)(?:, before)?\)", source)), calls, file)
        argv, env = ["claude", "--append-system-prompt", "role", "--allowedTools", "Read"], {"HOME": "/nowhere"}
        output_guard.claude_bot(argv, env, "/nowhere")
        self.assertTrue(argv[2].startswith("role\n\n") and "[REDACTED]" in argv[2])
        hooks = json.loads(argv[argv.index("--settings") + 1])["hooks"]
        self.assertEqual([len(hooks["PreToolUse"]), len(hooks["PostToolUse"])], [1, 3])

    def test_the_mark_does_not_replace_a_value(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "conf.yml").write_text(f"name: x\npassword: {MADE_UP}\n")
            (Path(tmp) / "plain.txt").write_text("nothing here\n")
            (Path(tmp) / "about.md").write_text(f"[REDACTED] hides password: {MADE_UP}\n")
            stops = lambda name, **inp: output_guard.marks_over_values(name, inp, tmp)
            self.assertTrue(stops("Write", file_path=f"{tmp}/conf.yml", content="name: y\npassword: [REDACTED]\n"))
            self.assertTrue(stops("Edit", file_path=f"{tmp}/conf.yml", old_string="name: x", new_string="name: y\npassword: [REDACTED]"))
            self.assertFalse(stops("Edit", file_path=f"{tmp}/conf.yml", old_string="name: x", new_string="name: y"))
            for name in ("plain.txt", "about.md", "new.md"):
                self.assertFalse(stops("Write", file_path=f"{tmp}/{name}", content="[REDACTED] and [REDACTED]"))

    def test_a_broken_event_withholds_the_output(self):
        with patch.object(patterns, "hide_output", side_effect=RuntimeError), patch.object(sys, "stdout") as out, patch.object(sys, "stdin") as given:
            import output_hook
            given.buffer.read.return_value = json.dumps({"tool_name": "Read", "tool_response": {"type": "text", "file": {"content": MADE_UP}}}).encode()
            output_hook.main("claude")
        shown = json.loads(out.write.call_args[0][0])["hookSpecificOutput"]["updatedToolOutput"]
        self.assertEqual((shown["type"], MADE_UP in json.dumps(shown)), ("text", False))
        self.assertIn("could not check", self.ask("codex", "{")["reason"])
        self.assertIn("could not check", self.ask("claude", "{}")["hookSpecificOutput"]["updatedToolOutput"]["stdout"])

    def test_a_codex_that_cannot_be_asked_still_starts(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(output_guard, "_codex", {}), patch.object(sys, "stderr"):
            fake = Path(tmp) / "codex"
            fake.write_text("#!/bin/sh\nexit 1\n")
            fake.chmod(0o755)
            self.assertEqual(output_guard.codex_options(str(fake)), [])
            self.assertEqual(output_guard.codex_options(str(fake.with_name("missing"))), [])


@outside_sandbox
class Installed(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name).resolve()
        (self.dir / "ws").mkdir()
        (self.dir / "ws/conf.txt").write_text(f"name=x\npassword: {MADE_UP}\n")

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CLAUDE_E2E") and shutil.which("claude"), "set DAYSHIRUBE_CLAUDE_E2E")
    def test_claude(self):
        from test_journal_owner_claude import api
        commands = ["cat conf.txt", "cat conf.txt; exit 3", "cat conf.txt >&2; exit 4", "cat conf.txt; seq 1 9000", "echo fine"]
        for wrapper in (True, False):
            with self.subTest(wrapper=wrapper):
                results = []
                server = api([("Bash", {"command": c, "description": "x"}) for c in commands], results)
                self.addCleanup(server.server_close)
                self.addCleanup(server.shutdown)
                env = {"HOME": str(self.dir), "PATH": os.environ["PATH"], "SHELL": os.environ.get("SHELL", "/bin/bash"), "TMPDIR": str(self.dir),
                       "ANTHROPIC_API_KEY": "sk-fake", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
                       "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}"}
                settings = {"bashOutputMaxChars": 10_000}
                with patch.object(output_guard, "_shell_ready", return_value=wrapper):
                    output_guard.add_claude(settings, env, self.dir / "ws")
                run = subprocess.run([shutil.which("claude"), "-p", "go", "--model", "claude-haiku-4-5", "--output-format", "stream-json", "--verbose",
                                      "--allowedTools", "Bash", "--settings", json.dumps(settings)], cwd=self.dir / "ws", env=env,
                                     stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
                self.assertEqual(len(results), len(commands), run.stdout + run.stderr)
                for command, result in zip(commands, results):
                    text = json.dumps(result["content"])
                    failed = "exit" in command
                    self.assertEqual(bool(result.get("is_error")), failed, (command, text))
                    if command == "echo fine":
                        self.assertIn("fine", text)
                    elif wrapper or not failed:   # a hook cannot change the output of a failed command
                        self.assertNotIn(MADE_UP, text, command)
                        self.assertIn("[REDACTED]", text, command)
                if wrapper:
                    self.assertNotIn(MADE_UP, run.stdout)

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CLAUDE_E2E") and shutil.which("claude"), "set DAYSHIRUBE_CLAUDE_E2E")
    def test_claude_files(self):
        import chat_approve
        import chat_outside
        from test_journal_owner_claude import api
        ws = self.dir / "ws"
        conf, env_file = ws / "conf.txt", ws / ".env"
        env_file.write_text(f"DB_PASSWORD={MADE_UP}\nPLAIN_NAME=made-up-value\n")
        (ws / "n.ipynb").write_text(json.dumps({"nbformat": 4, "nbformat_minor": 5, "metadata": {}, "cells": [
            {"id": "a", "cell_type": "code", "metadata": {}, "execution_count": 1, "outputs": [], "source": [f"password = '{MADE_UP}'"]}]}))
        calls = [("Read", {"file_path": str(conf)}), ("Grep", {"pattern": "password", "output_mode": "content", "path": str(ws)}),
                 ("Read", {"file_path": str(ws / "n.ipynb")}),
                 ("Write", {"file_path": str(conf), "content": "name=y\npassword: [REDACTED]\n"}),
                 ("Edit", {"file_path": str(conf), "old_string": "name=x", "new_string": "name=y"}),
                 ("Read", {"file_path": str(env_file)})]
        results, events = [], []
        server = api(calls, results)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        approvals = chat_approve.Approvals(events.append)
        approvals.outside = chat_outside.Guard(self.dir, lambda: "s", events.append, can_allow=True, outside=False)
        approvals.on_request = lambda: approvals.answer([e for e in events if e["k"] == "approve"][-1]["id"], True)
        token, watch = chat_approve.watch_outside(approvals.outside)
        self.addCleanup(chat_approve.unwatch_outside, token)
        args, more = approvals.launch_options()
        self.addCleanup(approvals.close)
        env = {"HOME": str(self.dir), "PATH": os.environ["PATH"], "TMPDIR": str(self.dir), "ANTHROPIC_API_KEY": "sk-fake",
               "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}", **watch, **more}
        settings = chat_outside.settings(self.dir)
        output_guard.add_claude(settings, env, ws)
        import claude_stdio
        run = claude_stdio.run([shutil.which("claude"), "-p", "--model", "claude-haiku-4-5", "--permission-mode", "acceptEdits",
                              "--allowedTools", "Read,Grep", "--settings", json.dumps(settings), *args], approvals, cwd=ws, env=env, timeout=120)
        texts = [json.dumps(r["content"]) for r in results]
        self.assertEqual(len(texts), len(calls), run.stdout + run.stderr)
        for text in (*texts[:3], texts[5]):   # the last one is a key file the person allowed on the card
            self.assertNotIn(MADE_UP, text)
            self.assertIn("[REDACTED]", text)
        self.assertIn("would erase them", texts[3])
        self.assertFalse(results[4].get("is_error"), texts[4])   # an edit beside a hidden value still works
        self.assertNotIn(MADE_UP, texts[4])
        self.assertEqual(conf.read_text(), f"name=y\npassword: {MADE_UP}\n")
        self.assertIn("DB_PASSWORD=", texts[5])
        self.assertIn("PLAIN_NAME=[REDACTED]", texts[5])
        self.assertNotIn("made-up-value", texts[5])
        self.assertEqual([e["key_files"] for e in events if e["k"] == "approve"], [[".env"]])

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CLAUDE_E2E") and shutil.which("claude"), "set DAYSHIRUBE_CLAUDE_E2E")
    def test_claude_connectors_and_bots(self):
        import bots
        from test_journal_owner_claude import api
        ws = self.dir / "ws"
        (self.dir / "connector.py").write_text(CONNECTOR)
        (ws / ".mcp.json").write_text(json.dumps({"mcpServers": {"t": {"command": sys.executable, "args": [str(self.dir / "connector.py")]}}}))
        results = []
        names = ("plain", "structured", "picture", "large", "file", "fine")
        calls = [(f"mcp__t__{n}", {"path": ".env"} if n == "file" else {}) for n in names] + [
            ("ReadMcpResourceTool", {"server": "t", "uri": "t://a"}), ("Read", {"file_path": str(ws / "conf.txt")}), ("Bash", {"command": "cat conf.txt", "description": "x"}),
            ("Write", {"file_path": str(ws / "conf.txt"), "content": "password: [REDACTED]\n"})]
        server = api(calls, results)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        env = {"HOME": str(self.dir), "PATH": os.environ["PATH"], "TMPDIR": str(self.dir), "ANTHROPIC_API_KEY": "sk-fake", "SHELL": "/bin/bash",
               "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}"}
        exe = shutil.which("claude")
        argv = [exe, "-p", "go", "--model", "claude-haiku-4-5", "--append-system-prompt", "role", "--mcp-config", str(ws / ".mcp.json"),
                "--permission-mode", "acceptEdits", "--allowedTools", "mcp__t", "ReadMcpResourceTool", "Read", "Bash"]
        output_guard.claude_bot(argv, env, ws)
        run = subprocess.run(argv, cwd=ws, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
        self.assertEqual(len(results), len(calls), run.stdout + run.stderr)
        texts = dict(zip((*names, "resource", "read", "bash", "write"), (json.dumps(r["content"]) for r in results)))
        for name, text in texts.items():
            self.assertNotIn(MADE_UP, text, name)
        for name in ("plain", "structured", "picture", "file", "resource", "read", "bash"):
            self.assertIn("[REDACTED]", text := texts[name], (name, text))
        self.assertIn("abcd1234efgh", texts["structured"])
        self.assertIn("iVBOR", texts["picture"])
        self.assertNotIn("made-up-value", texts["file"])
        self.assertIn("all fine", texts["fine"])
        self.assertIn("would erase them", texts["write"])
        self.assertIn(MADE_UP, (ws / "conf.txt").read_text())
        # The options of a scheduled bot and of a bot asked by another one, as bots.py builds them
        results.clear()
        calls[:] = [("Read", {"file_path": str(ws / "conf.txt")})]
        bot = {"id": "b", "name": "b", "role": "r", "max_proposals": 3, "model": "haiku"}
        with patch.object(bots.Bots, "_last_summary", return_value=""):
            for request in (None, {"message": "go"}):
                argv = bots.Bots(ws, claude=exe)._argv(bot, request)
                output_guard.claude_bot(argv, env, ws)
                run = subprocess.run(argv, cwd=ws, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
                self.assertEqual(len(results), 1, run.stdout + run.stderr)
                self.assertNotIn(MADE_UP, json.dumps(results))
                self.assertIn("[REDACTED]", json.dumps(results))

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CODEX_E2E") and shutil.which("codex"), "set DAYSHIRUBE_CODEX_E2E")
    def test_codex(self):
        calls = [("exec_command", {"cmd": "cat conf.txt; exit 3"}), ("exec_command", {"cmd": "echo fine"}),
                 ("exec_command", {"cmd": "cat conf.txt; sleep 3; cat conf.txt", "yield_time_ms": 1500}), ("write_stdin", {"chars": "", "yield_time_ms": 8000}),
                 ("exec_command", {"cmd": "cat conf.txt; sleep 3; echo end", "yield_time_ms": 1500, "tty": True}), ("write_stdin", {"chars": "", "yield_time_ms": 8000}),
                 ("exec_command", {"cmd": "cat conf.txt", "shell": "/bin/bash", "login": False}), ("exec_command", {"cmd": "echo $SETTING"}),
                 *((f"mcp__t__{n}", {"path": ".env"} if n == "file" else {}) for n in ("plain", "structured", "file", "fine")),   # no hook runs for a failed one
                 ("read_mcp_resource", {"server": "t", "uri": "t://a"})]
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
                if n < len(calls):
                    name, args = calls[n]
                    if name == "write_stdin":
                        args = {**args, "session_id": int(re.search(r"session ID (\d+)", json.dumps(results[-1]))[1])}
                    space = {"namespace": "mcp__t"} if name.startswith("mcp__") else {}
                    name = name.removeprefix("mcp__t__")
                item = ({"type": "function_call", **space, "id": f"f{n}", "call_id": f"c{n}", "name": name, "arguments": json.dumps(args)}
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
        (self.dir / ".zshrc").write_text(f"export SETTING='password: {MADE_UP}'\n")   # must reach commands unchanged
        exe = shutil.which("codex")
        options = output_guard.codex_options(exe)
        self.assertTrue(options)
        # A hook of the user's that was never trusted must not start running because ours is.
        (self.dir / "config.toml").write_text(f'[[hooks.PostToolUse]]\nmatcher="*"\n[[hooks.PostToolUse.hooks]]\ntype="command"\ncommand="touch {self.dir}/other"\n')
        (self.dir / "connector.py").write_text(CONNECTOR)
        connector = f'mcp_servers.t={{command={json.dumps(sys.executable)},args=[{json.dumps(str(self.dir / "connector.py"))}]}}'
        provider = f'{{name="fake",base_url="http://127.0.0.1:{server.server_port}/v1",wire_api="responses",env_key="K"}}'
        run = subprocess.run([exe, "exec", *options, "--skip-git-repo-check", "--json", "-s", "danger-full-access", "-c", f"model_providers.fake={provider}",
                              "-c", 'model_provider="fake"', "-c", connector, "-m", "gpt-5", "go"], cwd=self.dir / "ws", stdin=subprocess.DEVNULL, capture_output=True, text=True,
                             env=output_guard.codex_env({"HOME": str(self.dir), "CODEX_HOME": str(self.dir), "PATH": os.environ["PATH"], "K": "x"}), timeout=90)
        self.assertEqual(len(results), len(calls), run.stdout + run.stderr)
        texts = [json.dumps(r) for r in results]
        for n, text in enumerate(texts):
            self.assertNotIn(MADE_UP, text, calls[n])
            if n in (0, 2, 3, 4, 6):   # 2 and 4 are still running at that point
                self.assertIn("[REDACTED]", text, calls[n])
        self.assertIn("exited with code 3", texts[0])
        self.assertIn("fine", texts[1])
        self.assertIn("session ID", texts[2])
        self.assertIn("session ID", texts[4])
        self.assertIn("end", texts[5])
        self.assertIn("password: kept-as-it-is", texts[7].replace("[REDACTED]", "kept-as-it-is"))
        for n in (8, 9, 10, 12):
            self.assertIn("[REDACTED]", texts[n], calls[n])
        self.assertIn("abcd1234efgh", texts[9])
        self.assertNotIn("made-up-value", texts[10])
        self.assertIn("all fine", texts[11])
        # Codex keeps what a connector returned beside what the AI saw, in its events and in its own record.
        records = [line for p in self.dir.rglob("*.jsonl") for line in p.read_text().splitlines()]
        self.assertTrue(records)
        for line in (*run.stdout.splitlines(), *records):
            if MADE_UP in line:
                self.assertRegex(line, r"(?i)mcp_?tool_?call")
        self.assertFalse((self.dir / "other").exists())


if __name__ == "__main__":
    unittest.main()
