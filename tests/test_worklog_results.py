"""作業ログの保存と、その後の各処理の結果を個別に表示する。"""
from contextlib import redirect_stderr, redirect_stdout
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks


class WorklogResults(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.data = self.root / "data"
        self.gen = self.root / ".bridge"
        projects = self.data / "projects"
        projects.mkdir(parents=True)
        self.project = projects / "dev.yaml"
        self.project.write_text(
            "id: dev\nprefix: DEV\nname: 開発\ntasks:\n  - id: DEV-1\n    title: 作業\n    status: todo\n",
            encoding="utf-8",
        )
        (self.data / "profile.yaml").write_text("{}\n", encoding="utf-8")
        self.blocked = self.root / "blocked" / "TASKS.md"
        self.writable = self.root / "writable" / "TASKS.md"
        for target in (self.blocked, self.writable):
            target.parent.mkdir()
        (self.data / "folders.yaml").write_text(
            f"folders:\n  - path: {self.blocked.parent}\n    project: dev\n"
            f"  - path: {self.writable.parent}\n    project: dev\n",
            encoding="utf-8",
        )
        for name, value in (("ROOT", self.root), ("DATA", self.data), ("GEN", self.gen), ("PROJECTS", projects),
                            ("REC_FILE", self.data / "recurring.yaml"), ("pack_hooks", lambda *args: [])):
            self.enterContext(patch.object(tasks, name, value))
        self.enterContext(patch.object(tasks, "CLAUDE_HOME", self.root / "claude"))
        self.enterContext(patch("codex_stats.codex_home", return_value=self.root / "codex"))

    def run_worklog(self):
        out = io.StringIO()
        with redirect_stdout(out):
            code = tasks.main(["tasks.py", "worklog", "DEV-1", "--log", "動作確認"])
        self.assertEqual(code, 0)
        self.assertIn("[作業] 動作確認", self.project.read_text(encoding="utf-8"))
        return out.getvalue()

    def test_sync_and_git_permission_errors_after_successful_save_and_build(self):
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        write_text = Path.write_text
        run = subprocess.run

        def write(path, *args, **kwargs):
            if path == self.blocked:
                self.assertTrue((self.gen / "data.js").is_file())
                raise PermissionError("Operation not permitted")
            return write_text(path, *args, **kwargs)

        def git(args, *rest, **kwargs):
            if Path(args[0]).name == "git" and "add" in args:
                return subprocess.CompletedProcess(
                    args, 128, "", "fatal: Unable to create '.git/index.lock': Operation not permitted",
                )
            if Path(args[0]).name == "git":
                self.assertNotIn("commit", args)
            return run(args, *rest, **kwargs)

        with patch.object(Path, "write_text", write), patch.object(subprocess, "run", git):
            out = self.run_worklog()

        self.assertIn("ログ保存: DEV-1 に記録しました", out)
        self.assertIn("画面用データ: 更新済み", out)
        self.assertIn("フォルダ同期: 1件更新・1件保留", out)
        self.assertIn(str(self.blocked), out)
        self.assertIn("Git バックアップ: 保留", out)
        self.assertIn(".git/index.lock", out)
        self.assertTrue(self.writable.is_file())
        self.assertFalse(self.blocked.exists())

    def test_folder_with_handwritten_tasks_is_reported_as_skipped(self):
        self.blocked.write_text("手書きの一覧\n", encoding="utf-8")
        out = self.run_worklog()
        self.assertIn("フォルダ同期: 1件更新・1件対象外", out)
        self.assertIn("手書きの TASKS.md", out)
        self.assertIn("Git バックアップ: 対象外", out)
        self.assertEqual(self.blocked.read_text(encoding="utf-8"), "手書きの一覧\n")

    def test_worklog_publishes_complete_yaml_in_one_replace(self):
        before = self.project.read_text(encoding="utf-8")
        replace = Path.replace
        observed = []

        def inspect(path, target):
            if target == self.project:
                observed.append(path)
                self.assertEqual(path.parent, self.project.parent)
                self.assertEqual(self.project.read_text(encoding="utf-8"), before)
                self.assertIn("[作業] 動作確認", path.read_text(encoding="utf-8"))
            return replace(path, target)

        with patch.object(Path, "replace", inspect):
            self.run_worklog()

        self.assertEqual(len(observed), 1)
        self.assertFalse(observed[0].exists())

    def test_backup_reports_commit_then_clean_workspace(self):
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        status, _ = tasks.git_backup_result("作業を記録")
        self.assertEqual(status, "committed")
        self.assertEqual(tasks.git_backup_result("作業を記録")[0], "unchanged")

    def test_existing_workspace_saves_when_macos_developer_tools_are_missing(self):
        (self.root / ".git").mkdir()
        unavailable = subprocess.CompletedProcess([], 1, stdout="")
        with patch("git_runtime.sys.platform", "darwin"), patch(
            "git_runtime.shutil.which", return_value="/usr/bin/git"
        ), patch("git_runtime.subprocess.run", return_value=unavailable) as run:
            output = self.run_worklog()
        self.assertIn("Git バックアップ: 対象外（Git が利用できません）", output)
        run.assert_called_once_with(["/usr/bin/xcode-select", "-p"], capture_output=True, text=True, timeout=5)

    def test_chat_backup_commits_even_when_screen_update_fails(self):
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        errors = io.StringIO()
        with patch.object(tasks, "build_app", side_effect=PermissionError("data.js")), redirect_stderr(errors):
            tasks._chat_save_after({"title": "資料を保存"})

        self.assertIn("data.js", errors.getvalue())
        commit = subprocess.run(
            ["git", "-C", str(self.root), "show", "HEAD:data/projects/dev.yaml"],
            check=True, capture_output=True, text=True,
        )
        self.assertEqual(commit.stdout, self.project.read_text(encoding="utf-8"))

    def test_screen_update_failure_does_not_stop_folder_sync(self):
        with patch.object(tasks, "build_app", side_effect=PermissionError("data.js")):
            out = self.run_worklog()
        self.assertIn("画面用データ: 更新失敗（data.js）", out)
        self.assertIn("フォルダ同期: 2件更新", out)
        self.assertIn("Git バックアップ: 対象外", out)
        self.assertTrue(self.writable.is_file())


if __name__ == "__main__":
    unittest.main()
