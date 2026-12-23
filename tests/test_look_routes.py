"""Commands that only look pass without a card in Codex chats and bots too (tools/look_only.py)."""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bots
import chat_approve
import codex_chat

PLAIN = {"itemId": "i", "threadId": "t", "turnId": "u", "startedAtMs": 1, "reason": "to look", "proposedExecpolicyAmendment": ["ls"],
         "commandActions": [], "command": "/bin/zsh -lc 'ls -la'", "cwd": "/w", "networkApprovalContext": None}

# Reports two commands through the hook it was given, like Claude Code does, and then asks about each.
FAKE = r"""#!/usr/bin/env python3
import json, os, subprocess, sys
from urllib.request import Request, urlopen
sys.stdin.readline()
entry = next(e for e in json.loads(sys.argv[sys.argv.index("--settings") + 1])["hooks"]["PreToolUse"] if "PowerShell" in e["matcher"])
hook = entry["hooks"][0]
config = json.loads(sys.argv[sys.argv.index("--mcp-config") + 1])["mcpServers"]["dayshirube_approval"]
said = []
for folder in ("src", "."):
    given = {"command": "cat only-in-src.txt ; ls"}
    event = {"hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": given, "cwd": os.path.abspath(folder)}
    done = subprocess.run([hook["command"], *hook["args"]], input=json.dumps(event), text=True, capture_output=True)
    assert (done.returncode, done.stdout) == (0, "{}"), done
    data = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "ask", "arguments": {
        "tool_name": "Bash", "input": given if folder == "src" else {"command": "touch x"}}}}).encode()
    with urlopen(Request(config["url"], data, {k: os.path.expandvars(v) for k, v in config["headers"].items()}), timeout=8) as r:
        said.append(json.loads(json.load(r)["result"]["content"][0]["text"])["behavior"])
print(json.dumps({"type": "result", "is_error": False, "session_id": "s1", "result": " ".join(said)}), flush=True)
sys.stdin.read()
"""


@unittest.skipIf(os.name == "nt", "shell commands are always asked about on Windows")
class LookRoutes(unittest.TestCase):
    def setUp(self):
        # A home of its own, since temporary folders are not among those shown.
        self.home = os.path.realpath(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {"HOME": self.home}))
        self.work = Path(self.home, "work")
        (self.work / "src").mkdir(parents=True)
        (self.work / "src/only-in-src.txt").touch()

    def test_the_script_inside_a_codex_command(self):
        for command, expected in {
            "/bin/zsh -lc 'ls -la'": ("Bash", "ls -la"), "/bin/bash -lc ls": ("Bash", "ls"), "/bin/zsh -lc \"rg 'a b' src\"": ("Bash", "rg 'a b' src"),
            "/bin/zsh -lc 'sed -n \"\\$p\" a'": ("Bash", 'sed -n "\\$p" a'),
            "'C:\\Program Files\\PowerShell\\7\\pwsh.exe' -NoProfile -Command 'gci src'": ("PowerShell", "gci src"),
        }.items():
            self.assertEqual(codex_chat._script(command), expected, command)
        for command in ("ls -la", "/bin/ls -la", "zsh -lc ls", "/bin/zsh -lc", "/bin/zsh -lc ls extra", "/bin/zsh -ic ls", "/bin/zsh -o x -lc ls", "/tmp/evil -lc ls", "/tmp/x/zsh -lc ls", "./bin/zsh -lc ls", "/bin/../tmp/zsh -lc ls", "'C:\\Users\\me\\pwsh.exe' -Command gci",
                        "/bin/zsh -lc \"echo \\$HOME\"", "/bin/zsh -lc \"echo \\`x\\`\"", "/bin/zsh -lc 'ls", "pwsh.exe -Command ls", "'C:\\x\\pwsh.exe' -File x.ps1"):
            self.assertIsNone(codex_chat._script(command), command)

    def test_only_a_plain_codex_request_counts(self):
        look = lambda **changes: codex_chat._look(codex_chat.COMMAND_APPROVAL, {**PLAIN, **changes})
        self.assertEqual(look(), ("Bash", {"command": "ls -la"}, "/w"))
        self.assertEqual(look(kind="command", environmentId="local")[0], "Bash")
        for changes in ({"kind": "stdin"}, {"approvalId": "a"}, {"networkApprovalContext": {"host": "example.com"}}, {"environmentId": "remote"},
                        {"additionalPermissions": {"network": {"enabled": True}}}, {"proposedNetworkPolicyAmendments": []}, {"somethingNew": 1}, {"command": None}):
            self.assertIsNone(look(**changes), changes)
        self.assertIsNone(codex_chat._look(codex_chat.FILE_APPROVAL, PLAIN))

    def codex(self, **changes):
        """Run one Codex turn that asks about one command. Returns (its decision, events for the screen)."""
        context = {"threadId": "t", "turnId": "u"}
        lines = [{"id": 1, "result": {}}, {"id": 2, "result": {"thread": {"id": "t"}}}, {"id": 3, "result": {"turn": {"id": "u"}}},
                 {"id": 9, "method": codex_chat.COMMAND_APPROVAL, "params": {**PLAIN, "cwd": str(self.work), **changes}},
                 {"method": "turn/completed", "params": {**context, "turn": {"id": "u", "status": "completed"}}}]

        class Proc:
            pid, stdin, stdout = 0, io.StringIO(), io.StringIO("".join(json.dumps(line) + "\n" for line in lines))
            wait = staticmethod(lambda timeout=None: 0)
        sent, screen = [], []
        with patch.object(codex_chat, "_send", lambda proc, **packet: sent.append(packet)), patch.object(chat_approve, "WAIT_SECONDS", 0.05):
            list(codex_chat.events(Proc, chat_approve.Approvals(screen.append), cwd=self.work, session=None, model=None, effort=None, message="x", images=[]))
        return next(p["result"]["decision"] for p in sent if p.get("id") == 9), screen

    def test_codex_turn(self):
        self.assertEqual(self.codex(), ("accept", []))
        for changes in ({"command": "/bin/zsh -lc 'touch x'"}, {"command": "/bin/zsh -lc 'ls; touch x'"}, {"cwd": self.home}, {"cwd": None}, {"approvalId": "a"}):
            decision, screen = self.codex(**changes)
            self.assertEqual((decision, screen[0]["k"]), ("decline", "approve"), changes)

    def test_bot_reports_its_folder(self):
        """The same without a local port: what the hook and the question of the CLI would do."""
        (self.work / "data/bots").mkdir(parents=True)
        (self.work / "data/bots/watcher.yaml").write_text("name: Watcher\nenabled: false\nrole: |\n  Watch\n", encoding="utf-8")
        fake = self.work / "claude"
        fake.touch(mode=0o755)
        bot, seen, given = bots.Bots(self.work, claude=str(fake)), [], {"command": "cat only-in-src.txt ; ls"}

        def run(argv, cwd, env, stdin, approvals):
            hooks = json.loads(argv[argv.index("--settings") + 1])["hooks"]["PreToolUse"]
            seen.append([h["matcher"] for h in hooks])
            guard = chat_approve._outside[env[chat_approve.OUTSIDE_TOKEN_ENV]]
            for folder in (self.work / "src", self.home):
                seen.append(guard.hook({"tool_name": "Bash", "tool_input": given, "cwd": str(folder)}))
                seen.append(approvals.request("Bash", given)["behavior"])
            return bots.subprocess.CompletedProcess(argv, 0, json.dumps({"type": "result", "session_id": "s", "result": "ok"}), "")
        with patch.object(chat_approve, "_listen", lambda: 1), patch.object(chat_approve, "WAIT_SECONDS", 0.05), patch.object(bots, "_run_until_result", run):
            bot.say("watcher", "look", system="", tools=[])
            for _ in range(200):
                if "chat:watcher" not in bot.running:
                    break
                time.sleep(0.05)
        self.assertEqual([m["role"] for m in bot.chat_log("watcher")["msgs"]], ["user", "approve", "bot"])
        self.assertEqual(seen, [["Edit|Write", "Bash|PowerShell"], {}, "allow", {}, "deny"])
        self.assertEqual(chat_approve._outside, {})

    @outside_sandbox
    def test_bot_turn_follows_the_folder(self):
        (self.work / "data/bots").mkdir(parents=True)
        (self.work / "data/bots/watcher.yaml").write_text("name: Watcher\nenabled: false\nrole: |\n  Watch\n", encoding="utf-8")
        fake = self.work / "claude"
        fake.write_text(FAKE)
        fake.chmod(0o755)
        bot = bots.Bots(self.work, claude=str(fake))
        folders = []
        real = chat_approve.only_looks
        with patch.object(chat_approve, "only_looks", lambda name, inp, cwd: folders.append(os.path.relpath(cwd, self.work)) or real(name, inp, cwd)):
            bot.say("watcher", "look", system="", tools=[])
            cards = []
            for _ in range(200):
                cards = [x for x in bot.thread("watcher") if x.get("role") == "approve" and x.get("open")]
                if cards or "chat:watcher" not in bot.running:
                    break
                time.sleep(0.05)
            self.assertEqual([c["text"] for c in cards], ["touch …"], bot.chat_log("watcher")["msgs"])
            bot.answer_ask("watcher", cards[0]["id"], False)
            for _ in range(200):
                if "chat:watcher" not in bot.running:
                    break
                time.sleep(0.05)
        self.assertEqual(bot.chat_log("watcher")["msgs"][-1]["text"], "allow deny")
        self.assertEqual(folders, ["src", "."])


if __name__ == "__main__":
    unittest.main()
