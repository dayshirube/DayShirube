"""dev_backlog: 未コミットの変更を会話ごとにまとめてコミットする。"""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import dev_backlog


def git(cwd, *args):
    return subprocess.check_output(["git", "-C", str(cwd), *args], text=True).strip()


class DevBacklogTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.repo = self.root / "app"
        self.repo.mkdir()
        git(self.repo, "init", "-q")
        git(self.repo, "config", "user.email", "fixture@example.com")
        git(self.repo, "config", "user.name", "Fixture")
        git(self.repo, "config", "commit.gpgsign", "false")
        for name in ("a.txt", "b.txt", "gone.txt", "staged.txt"):
            (self.repo / name).write_text("base\n")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        (self.repo / "a.txt").write_text("chat one\n")
        (self.repo / "b.txt").write_text("chat two\n")
        (self.repo / "gone.txt").unlink()
        (self.repo / "new.txt").write_text("new\n")
        (self.repo / "staged.txt").write_text("someone else\n")
        git(self.repo, "add", "staged.txt")
        self.chats = [
            {"id": "two", "title": "会話2", "end": "2026-12-02", "files": {str(self.repo / "b.txt")}},
            {"id": "one", "title": "会話1", "end": "2026-12-01", "files": {str(self.repo / n) for n in ("a.txt", "b.txt", "gone.txt")}},
        ]

    def plan(self, running=(), now=None):
        return dev_backlog.plan(self.repo, self.chats, set(running), now=now or 4e9)

    def test_groups_by_latest_chat_and_keeps_unknown_apart(self):
        result = self.plan()
        self.assertEqual([(g["id"], [f["path"] for f in g["files"]]) for g in result["groups"]],
                         [("one", ["a.txt", "gone.txt"]), ("two", ["b.txt"])])
        self.assertEqual(result["groups"][1]["files"][0]["also"], ["会話1"])
        self.assertEqual(sorted(f["path"] for f in result["unknown"]), ["new.txt", "staged.txt"])
        self.assertEqual(result["busy"], [])

    def test_running_chat_and_recent_files_are_kept(self):
        result = self.plan(running={"two"})
        self.assertEqual([f["path"] for f in result["busy"]], ["b.txt"])
        result = dev_backlog.plan(self.repo, self.chats, set())   # 今書き換えたばかり（消したファイルは時刻が無いので対象）
        self.assertEqual([[f["path"] for f in g["files"]] for g in result["groups"]], [["gone.txt"]])
        self.assertEqual(len(result["busy"]), 4)

    def test_commit_takes_only_the_group_files(self):
        group = self.plan()["groups"][0]
        sha = dev_backlog.commit(self.repo, [f["path"] for f in group["files"]], group["id"])
        self.assertEqual(git(self.repo, "rev-parse", "--short", "HEAD"), sha)
        self.assertEqual(git(self.repo, "log", "-1", "--format=%s"), "DayShirube: Save leftover changes from chat one")
        self.assertEqual(git(self.repo, "show", "--name-status", "--format=", "HEAD").splitlines(), ["M\ta.txt", "D\tgone.txt"])
        status = subprocess.check_output(["git", "-C", str(self.repo), "status", "--porcelain"], text=True)
        self.assertIn(" M b.txt", status)
        self.assertIn("M  staged.txt", status)
        self.assertIn("?? new.txt", status)

    def test_cli_commits_each_group_in_order(self):
        def run(*argv):
            return dev_backlog.cli(self.repo, lambda: self.chats, set, list(argv))
        import time as clock
        old = clock.time() - 3600
        for p in self.repo.glob("*.txt"):
            import os
            os.utime(p, (old, old))
        self.assertEqual(run("--commit", "--only", "tw"), 0)
        self.assertEqual(git(self.repo, "log", "-1", "--format=%s"), "DayShirube: Save leftover changes from chat two")
        self.assertEqual(run("--commit", "--include-unknown"), 0)
        self.assertEqual(git(self.repo, "status", "--porcelain"), "")

    def test_sessions_reads_codex_records(self):
        logs = self.root / "logs"
        (logs / "edits").mkdir(parents=True)
        (logs / "edits" / "c1.json").write_text(json.dumps({"id": "c1", "end": "2026-12-03", "edits": [{"path": str(self.repo / "a.txt")}]}))
        claude = lambda: [{"id": "k1", "title": "x" * 60, "end": "2026-12-01", "edits": {str(self.repo / "b.txt"): 1}}]
        got = dev_backlog.sessions(logs, claude, [{"id": "c1", "title": "Codex の会話"}])
        self.assertEqual([(s["id"], s["title"]) for s in got], [("c1", "Codex の会話"), ("k1", "x" * 39 + "…")])


if __name__ == "__main__":
    unittest.main()
