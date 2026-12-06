"""追加した Claude Code 接続（tools/claude_accounts.py）: 追加・重複・名前の変更・外す・起動時の環境。"""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import claude_accounts as ca  # noqa: E402


class ClaudeAccountsTest(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.gen = Path(tempfile.mkdtemp())
        patcher = mock.patch.object(Path, "home", return_value=self.home)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_add_rename_remove(self):
        row = ca.add(self.gen, " 仕事用 ")
        self.assertEqual(row["name"], "仕事用")
        self.assertTrue(ca.is_account(row["id"]))
        acc = ca.find(self.gen, row["id"])
        self.assertTrue(acc.home.is_dir())
        self.assertTrue(str(acc.home).startswith(str(self.home)))
        with self.assertRaises(ValueError):
            ca.add(self.gen, "仕事用")
        other = ca.add(self.gen, "個人")
        with self.assertRaises(ValueError):
            ca.rename(self.gen, other["id"], "仕事用")
        self.assertEqual(ca.rename(self.gen, row["id"], "会社")["name"], "会社")
        ca.remove(self.gen, row["id"])
        self.assertFalse(acc.home.exists())
        self.assertEqual([r["id"] for r in ca.list_accounts(self.gen)], [other["id"]])
        with self.assertRaises(ValueError):
            ca.remove(self.gen, row["id"])

    def test_env_and_ids(self):
        acc = ca.find(self.gen, ca.add(self.gen, "仕事用")["id"])
        env = acc.process_env({"ANTHROPIC_API_KEY": "x", "CLAUDE_CODE_OAUTH_TOKEN": "y", "PATH": "/bin"})
        self.assertEqual(env, {"PATH": "/bin", "CLAUDE_CONFIG_DIR": str(acc.home)})
        self.assertIn(f"CLAUDE_CONFIG_DIR={acc.home}", acc.login_command("claude"))
        self.assertFalse(acc.logged_in_hint())
        (acc.home / ".claude.json").write_text('{"oauthAccount": {"emailAddress": "a@example.com"}}', encoding="utf-8")
        self.assertTrue(acc.logged_in_hint())
        self.assertTrue(ca.is_claude("claude"))
        self.assertFalse(ca.is_claude("claude-api"))
        self.assertIsNone(ca.find(self.gen, "claude"))
        self.assertIsNone(ca.find(self.gen, "claude-" + "0" * 32))


class AccountRecordsTest(unittest.TestCase):
    """追加した接続の会話の記録を、差分（ai_edits）と実績の帯（activity）が読む。"""

    def setUp(self):
        import datetime as dt
        import json
        self.home = Path(tempfile.mkdtemp())
        patcher = mock.patch.object(Path, "home", return_value=self.home)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.acct = self.home / ".local" / "share" / "bridge" / "claude-accounts" / ("claude-" + "c" * 32)
        proj = self.acct / "projects" / "-tmp-x"
        proj.mkdir(parents=True)
        self.sid = "11111111-2222-3333-4444-555555555555"
        now = dt.datetime.now(dt.timezone.utc)
        recs = [("user", {"message": {"role": "user", "content": "直して"}}),
                ("assistant", {"message": {"role": "assistant", "content": [
                    {"type": "tool_use", "id": "t1", "name": "Write", "input": {"file_path": "/tmp/x/a.txt", "content": "new"}}]}}),
                ("user", {"message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}]},
                          "toolUseResult": {"type": "create", "filePath": "/tmp/x/a.txt", "content": "new"}})]
        lines = [json.dumps({"type": t, "timestamp": (now - dt.timedelta(minutes=3 - i)).isoformat().replace("+00:00", "Z"),
                             "cwd": "/tmp/x", "sessionId": self.sid, "uuid": f"u{i}", **x}, separators=(",", ":"), ensure_ascii=False)
                 for i, (t, x) in enumerate(recs)]
        (proj / f"{self.sid}.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")

    def test_edits_find_account_home(self):
        import ai_edits
        with mock.patch.object(ai_edits, "CLAUDE_HOME", self.home / ".claude"):
            self.assertEqual(ai_edits._home(self.sid), self.acct)
            self.assertEqual([f["path"] for f in ai_edits.session(self.sid)["files"]], ["/tmp/x/a.txt"])

    def test_activity_reads_accounts(self):
        import datetime as dt
        import activity
        day = dt.datetime.now().date()
        empty = self.home / "none"
        bands = activity.day_activity(day, empty, empty, accounts=[("claude", self.acct, "claude-" + "c" * 32)])
        self.assertEqual([(b["session"], b["agent"]) for b in bands], [(self.sid, "claude-" + "c" * 32)])
        self.assertEqual(activity.day_activity(day, empty, empty), [])


if __name__ == "__main__":
    unittest.main()
