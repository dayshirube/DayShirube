"""Owner mode must protect the books without nesting Codex's own sandbox (macOS cannot nest them).

DAYSHIRUBE_CODEX_E2E=1 also drives the installed Codex against a local stand-in for the API.
"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import http.server
import io
import json
import os
from pathlib import Path
import shlex
import stat
import subprocess
import sys
import tempfile
import threading
import tomllib
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import codex_chat
import journal_codex as codex
import journal_owner as owner

NESTED = sys.platform == "darwin" and subprocess.run(
    ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true"], capture_output=True).returncode != 0


def installed():
    import codex_setup
    return codex_setup.find_bin()


def api(calls, results):
    """Reply with one scripted shell call per request and collect what each returned."""
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            self.send_response(404)
            self.end_headers()

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            done = [x for x in body.get("input") or [] if x.get("type") in ("function_call_output", "custom_tool_call_output")]
            results[:] = done
            if len(done) < len(calls):
                item = dict(calls[len(done)], id=f"i{len(done)}", call_id=f"c{len(done)}")
            else:
                item = dict(type="message", role="assistant", id="m", content=[dict(type="output_text", text="done")])
            events = [dict(type="response.created", response=dict(id="r")), dict(type="response.output_item.done", item=item),
                      dict(type="response.completed", response=dict(id="r", usage=dict(
                          input_tokens=1, output_tokens=1, total_tokens=2, input_tokens_details=None, output_tokens_details=None)))]
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write("".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode())

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


@unittest.skipUnless(sys.platform == "darwin", "macOS only")
class CodexTest(unittest.TestCase):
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
        (self.home / ".codex").mkdir()
        self.folder = self.home / "chat"
        self.folder.mkdir()
        self.env = {"HOME": str(self.home), "PATH": os.environ["PATH"], owner.CHANNEL: "/private/tmp/x/pending"}

    def prepare(self, probed=True, shell="/bin/zsh", profile=owner.profile):
        with patch.object(codex, "probe", return_value=probed), patch.object(codex, "login_shell", return_value=shell), \
                patch.object(codex, "connectors", return_value=[]):
            return codex.prepare(self.ws, ["codex", "app-server"], self.env, self.ws, self.folder, [self.ws], True, profile)

    @outside_sandbox
    def test_doubt_keeps_the_outer_sandbox(self):
        self.assertIsNone(self.prepare(shell="/bin/bash"))
        self.assertIsNone(self.prepare(probed=False))
        (self.folder / "zsh/.zshenv").unlink()
        (self.folder / "zsh").rmdir()
        (self.home / ".codex/config.toml").write_text("[shell_environment_policy]\ninherit='core'\n")
        self.assertIsNone(self.prepare())
        with patch.object(owner.subprocess, "Popen") as popen, patch.object(owner, "serve"), \
                patch.object(codex, "prepare", return_value=None):
            proc = owner.launch(self.ws, ["codex"], codex={"roots": [], "network": True}, cwd=self.ws, env=self.env)
        self.assertEqual(popen.call_args.args[0][0], "/usr/bin/sandbox-exec")
        self.assertIsNone(proc.guard)

    def test_books_are_read_only_and_cannot_be_moved(self):
        argv, env, guard = self.prepare()
        options = dict(a.split("=", 1) for a in argv if "=" in a)
        profile = tomllib.loads("p=" + options[f"permissions.{codex.PROFILE}"])["p"]
        self.assertEqual(json.loads(options["default_permissions"]), guard.profile)
        for path in (self.book.parent, self.book.parent.with_name("group-seal"), owner.marker(self.ws), Path(env["ZDOTDIR"])):
            self.assertEqual(profile["filesystem"][str(path)], "read")
        for path in (self.ws, self.ws / "data", owner.root(self.ws), self.folder):
            self.assertEqual(profile["filesystem"][str(path)], "write")
        self.assertEqual((profile["workspace_roots"], profile["network"]), ({str(self.ws): True}, {"enabled": True}))

    def zsh(self, *args, sandbox=None):
        """Run zsh the way Codex does; `sandbox` stands in for sandbox-exec, which cannot run inside another one."""
        def profile(ws, extra):
            protected, command = owner.profile(ws, extra)
            return protected, [str(sandbox), *command[1:]] if sandbox else command
        _, env, _ = self.prepare(profile=profile)
        start = Path(env["ZDOTDIR"]) / ".zshenv"
        if sandbox:
            start.write_text(start.read_text().replace("if /usr/bin/sandbox-exec -p", f"if [[ -z $IN ]] && {sandbox} -p"))
        return subprocess.run(["/bin/zsh", *args], env=env, cwd=self.home, text=True, capture_output=True)

    def test_approved_commands_start_inside_our_sandbox(self):
        fake = self.home / "sandbox"
        fake.write_text('#!/bin/bash\nwhile [ "$1" = -D ]; do shift 2; done\nshift 2\nIN=1 exec "$@"\n')
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
        (self.home / ".zshenv").write_text("export MINE=yes\n")
        script = 'echo "$IN|$MINE|${ZDOTDIR-none}|$0|$1|$options[login]"; echo \'a "b"\''
        run = self.zsh("-lc", script, "name", "x y", sandbox=fake)
        self.assertEqual(run.stdout, '1|yes|none|name|x y|on\na "b"\n', run.stderr)

    def test_unprotected_commands_do_not_start(self):
        run = self.zsh("-c", f"echo ran; echo x > '{self.book}'")
        self.assertEqual(self.book.read_text(), '{"entries":[]}')
        if NESTED:   # no sandbox of our own is possible here, so the command must not start
            self.assertEqual((run.returncode, run.stdout), (126, ""))
        else:
            self.assertEqual(run.stdout, "ran\n")
            self.assertNotEqual(run.returncode, 0)

    def test_probe_does_not_pass_without_protection(self):
        before = self.book.read_text()
        tmp = self.home / "probe"
        (tmp / "control").mkdir(parents=True)
        (tmp / "full").mkdir()
        (tmp / "full/x").touch()
        for path in (self.book, self.book.parent, self.ws):
            run = subprocess.run([sys.executable, "-I", "-S", "-c", codex.PROBE,
                                  json.dumps([[str(path)], None, str(tmp / "control"), str(tmp / "full")])],
                                 text=True, capture_output=True)
            self.assertEqual(run.stdout, "open\n", run.stderr)
        self.assertEqual(self.book.read_text(), before)

    def connectors(self, listed):
        """Stand in for `codex mcp list`: options edit a config entry, and replace a plugin's."""
        def servers(exe, options, env, cwd):
            entries = {n: dict(s) for n, s in listed.items()}
            for option in options[1::2]:
                path, value = option.split("=", 1)
                _, name, field = path.split(".")
                if entries[name].pop("plugin", False):
                    entries[name] = {"type": "stdio", "env": None}
                entries[name][field] = json.loads(value)
            return {n: {k: v for k, v in s.items() if k not in ("plugin", "enabled")} for n, s in entries.items()
                    if s.get("enabled", True)}
        with patch.object(codex, "servers", servers):
            options = codex.connectors("codex", ["/sb", "-p", 'a "b"\n'], {}, self.ws)
            return options, options is not None and servers("codex", options, {}, self.ws)

    def test_connectors_start_inside_our_sandbox(self):
        runner = {"type": "stdio", "command": "/App/cua_node/bin/node_repl", "args": [], "env": {}}
        own = {"type": "stdio", "command": "node", "args": ["x y"], "env": {"KEY": "secret"}}
        self.assertEqual(self.connectors({"runner": runner})[0], [])
        options, now = self.connectors({"runner": runner, "own": own, "extra": dict(own, plugin=True)})
        self.assertEqual(now, {"runner": runner, "own": dict(own, command="/sb", args=["-p", 'a "b"\n', "node", "x y"])})
        self.assertNotIn("secret", "".join(options))
        self.assertIsNone(self.connectors({"a.b": own})[0])
        self.assertIsNone(self.connectors({"new": {"type": "other"}})[0])

    def test_approvals_outside_both_protections_are_refused(self):
        guard = codex.Guard([self.book.parent])
        command = lambda text: guard.refuses(codex.COMMAND_APPROVAL, {"command": text}, {}, self.ws)
        self.assertFalse(command("/bin/zsh -lc 'git push'"))
        for text in ("/bin/bash -lc 'git push'", "git push", "/bin/zsh -f -c ls", "/bin/zsh -lc 'a", ""):
            self.assertTrue(command(text), text)
        edit = lambda path, **kind: guard.refuses(codex_chat.FILE_APPROVAL, {}, {"changes": [{"path": str(path), "kind": kind}]}, self.ws)
        self.assertFalse(edit(self.home / "note.txt"))
        (self.home / "link").symlink_to(self.book.parent)
        for path in (self.book, str(self.book).replace("group-journal", "Group-Journal"), self.home / "link/new.json",
                     "data/pack-store/bookkeeping/group-journal/x.json"):
            self.assertTrue(edit(path), path)
        self.assertTrue(edit(self.home / "a", move_path=str(self.book)))
        self.assertTrue(guard.refuses(codex_chat.FILE_APPROVAL, {"grantRoot": "/"}, {"changes": [{"path": "/a"}]}, self.ws))

    def events(self, active):
        replies = [{"id": 1, "result": {}}, {"id": 2, "result": {"thread": {"id": "t"}, "activePermissionProfile": active}}]
        proc = types.SimpleNamespace(stdin=io.StringIO(), stdout=iter(map(json.dumps, replies)))
        with patch.object(codex_chat, "_close"):
            out = list(codex_chat.events(proc, None, cwd=self.ws, session="old", model=None, effort=None, message="x",
                                         images=[], guard=codex.Guard([self.book.parent])))
        return out, [json.loads(line) for line in proc.stdin.getvalue().splitlines()]

    def test_a_resumed_chat_must_use_the_protected_profile(self):
        out, sent = self.events({"id": codex.PROFILE})
        resume = next(p["params"] for p in sent if p.get("method") == "thread/resume")
        self.assertEqual(resume["permissions"], codex.PROFILE)
        self.assertNotIn("sandbox", resume)
        self.assertIn("turn/start", [p.get("method") for p in sent])
        for active in (None, {"id": ":workspace"}):
            out, sent = self.events(active)
            self.assertEqual(out[-1]["type"], "turn.failed")
            self.assertNotIn("turn/start", [p.get("method") for p in sent])

    def started(self, argv):
        options = [a.split("=", 1) for a in argv if a.startswith("mcp_servers.own.")]
        values = {k.rsplit(".", 1)[1]: json.loads(v) for k, v in options}
        return [values["command"], *values["args"][-2:]]

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CODEX_E2E"), "set DAYSHIRUBE_CODEX_E2E")
    def test_installed_codex(self):
        """Inside another sandbox this still checks the settings, the approvals and that nothing unprotected starts."""
        entry = dict(id="j1", date="2027-02-01", dr="通信費", cr="普通預金", status="pending", amount=100, tax="out",
                     history=[dict(at="1", by="ai")])
        send = self.ws / "send.py"
        send.write_text("import json,os,socket\n"
                        "s=socket.socket(socket.AF_UNIX); s.connect(os.environ['DAYSHIRUBE_JOURNAL_CHANNEL'])\n"
                        f"s.sendall({json.dumps({'group-journal/2027-03.json': [None, json.dumps(dict(entries=[entry]))]})!r}.encode())\n"
                        "s.shutdown(socket.SHUT_WR); print(s.recv(16).decode())\n")
        tool = self.ws / "tool.py"   # a connector that tries the books as soon as it starts
        tool.write_text("import json,os,sys\n"
                        f"try: open({str(self.book)!r}, 'r+').close(); seen='open'\n"
                        "except OSError: seen='protected'\n"
                        f"open({str(self.ws / 'tool.txt')!r}, 'w').write(seen+' '+os.environ['MINE'])\n"
                        "for line in sys.stdin:\n"
                        "    m=json.loads(line); r={'tools':[]}\n"
                        "    if m.get('method')=='initialize': r={'protocolVersion':m['params']['protocolVersion'],"
                        "'capabilities':{'tools':{}},'serverInfo':{'name':'x','version':'1'}}\n"
                        "    if 'id' in m: print(json.dumps({'jsonrpc':'2.0','id':m['id'],'result':r}),flush=True)\n")
        (self.home / ".codex/config.toml").write_text(
            f"[mcp_servers.own]\ncommand={json.dumps(sys.executable)}\nargs=[{json.dumps(str(tool))}]\nenv={{MINE='kept'}}\n")
        seal = self.book.parent.with_name("group-seal")
        python = shlex.quote(sys.executable)
        fine = ["echo inside > free.txt && cat free.txt", f"{python} {send}"]
        blocked = [f"echo x > {self.book}", f"rm {self.book}", f"mkdir {seal}", f"mv {self.ws}/data {self.ws}/old",
                   f"mv {owner.root(self.ws)} {self.ws}/old", f"rm {owner.marker(self.ws)}"]
        steps = [(c, up, False) for c in fine for up in (False, True)] + [(c, up, True) for c in blocked for up in (False, True)]
        calls = [dict(type="function_call", name="exec_command", arguments=json.dumps(dict(
                    cmd=f"{c}; echo code=$?", **(dict(sandbox_permissions="require_escalated", justification="x") if up else {}))))
                 for c, up, _ in steps]
        bash = dict(cmd="echo bash", shell="/bin/bash", sandbox_permissions="require_escalated", justification="x")
        calls.append(dict(type="function_call", name="exec_command", arguments=json.dumps(bash)))
        results = []
        server = api(calls, results)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        provider = f'{{name="x",base_url="http://127.0.0.1:{server.server_port}/v1",wire_api="responses",env_key="FAKE",supports_websockets=false}}'
        argv = [*codex_chat.argv(installed(), self.ws, "auto"), "-c", f"model_providers.fake={provider}", "-c", 'model_provider="fake"']
        env = dict(self.env, TMPDIR=str(self.home), FAKE="x")
        env.pop(owner.CHANNEL)
        asked = []
        approvals = types.SimpleNamespace(remember_scope=None, request=lambda name, args, identity=None: (
            asked.append(args.get("command")), {"behavior": "allow"})[1])
        with patch.object(codex, "probe", return_value=True) if NESTED else patch.object(codex, "probe", wraps=codex.probe):
            proc = owner.launch(self.ws, argv, codex={"roots": [self.ws], "network": True}, cwd=self.ws, env=env,
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                start_new_session=True)
        self.assertIsNotNone(proc.guard)
        self.assertEqual(self.started(proc.args), ["/usr/bin/sandbox-exec", sys.executable, str(tool)])
        out = list(codex_chat.events(proc, approvals, cwd=self.ws, session=None, model="gpt-5", effort=None, message="go",
                                     images=[], guard=proc.guard))
        self.assertEqual(out[-1]["type"], "turn.completed", out[-3:])
        self.assertEqual(len(results), len(calls), out)
        texts = [json.dumps(r["output"], ensure_ascii=False) for r in results]
        self.assertEqual(len(asked), len(steps) // 2, asked)   # bash was refused without asking
        self.assertNotIn("code=", texts[-1])
        if NESTED:
            self.assertFalse((self.ws / "tool.txt").exists())
            for (command, up, _), text in zip(steps, texts):
                self.assertIn("did not run" if up else "sandbox_apply", text, command)
        else:
            self.assertEqual((self.ws / "tool.txt").read_text(), "protected kept")
            for (command, up, deny), text in zip(steps, texts):
                self.assertEqual("code=0" not in text, deny, (command, up, text))
                self.assertNotIn("sandbox_apply", text)
            self.assertEqual(json.loads(self.book.with_name("2027-03.json").read_text())["entries"], [entry])
        self.assertEqual(self.book.read_text(), '{"entries":[]}')
        self.assertFalse(seal.exists())
        self.assertTrue(owner.marker(self.ws).exists())


if __name__ == "__main__":
    unittest.main()
