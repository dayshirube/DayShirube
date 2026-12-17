"""The sandbox is on by default for chats, and the user's own Claude Code settings always win."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import claude_sandbox

ON = {"enabled": True, "autoAllowBashIfSandboxed": False}


class ClaudeSandbox(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.repo = self.home / "repo"
        self.cwd = self.repo / "sub"
        self.cwd.mkdir(parents=True)
        self.env = {"HOME": str(self.home)}
        for target in (patch.object(claude_sandbox.sys, "platform", "darwin"),
                       patch.object(claude_sandbox, "MANAGED", {"darwin": self.home / "managed.json"})):
            target.start()
            self.addCleanup(target.stop)

    def write(self, path, value):
        target = self.home / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(value if isinstance(value, str) else json.dumps(value))
        self.addCleanup(target.unlink, missing_ok=True)
        return target

    def defaults(self, cwd=None):
        return claude_sandbox.defaults(cwd or self.cwd, self.env)

    def test_on_when_the_user_has_not_chosen(self):
        self.assertEqual(self.defaults(), ON)
        self.write(".claude/settings.json", {"model": "opus", "sandbox": {"excludedCommands": ["docker *"]}})
        self.assertEqual(self.defaults(), ON)
        self.write(".claude/settings.json", {"sandbox": {"autoAllowBashIfSandboxed": True}})
        self.assertEqual(self.defaults(), {"enabled": True})

    def test_the_users_choice_wins(self):
        (self.repo / ".git/worktrees/x").mkdir(parents=True)
        for path in (".claude/settings.json", "repo/sub/.claude/settings.json", "repo/sub/.claude/settings.local.json",
                     "repo/.claude/settings.local.json", "managed.json"):
            for value in (True, False):
                with self.subTest(path=path, value=value):
                    target = self.write(path, {"sandbox": {"enabled": value}})
                    self.assertEqual(self.defaults(), {})
                    target.unlink()

    def test_worktrees_use_the_main_checkouts_local_settings(self):
        (self.repo / ".git/worktrees/x").mkdir(parents=True)
        tree = self.home / "tree"
        tree.mkdir()
        (tree / ".git").write_text(f"gitdir: {self.repo}/.git/worktrees/x\n")
        self.assertEqual(self.defaults(tree), ON)
        self.write("repo/.claude/settings.local.json", {"sandbox": {"enabled": False}})
        self.assertEqual(self.defaults(tree), {})

    def test_another_account_uses_its_own_settings(self):
        self.write(".claude/settings.json", {"sandbox": {"enabled": False}})
        self.env["CLAUDE_CONFIG_DIR"] = str(self.home / "other")
        self.assertEqual(self.defaults(), ON)

    def test_left_alone_when_unclear_or_unsupported(self):
        self.write(".claude/settings.json", "{")
        self.assertEqual(self.defaults(), {})
        self.write(".claude/settings.json", {"env": {claude_sandbox.SHELL_PREFIX: "/x"}})
        self.assertEqual(self.defaults(), {})
        self.write(".claude/settings.json", {})
        with patch.object(claude_sandbox.sys, "platform", "win32"):
            self.assertEqual(self.defaults(), {})


if __name__ == "__main__":
    unittest.main()
