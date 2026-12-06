"""Claude Code の実行失敗を、完成した手本として扱わないことを確認する。"""
import json
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock


class ClaudeEvalTest(unittest.TestCase):
    def test_rate_limit_with_text_and_cost_still_marks_run_failed(self):
        run = runpy.run_path(str(Path(__file__).parent / "bridge_ai_eval" / "run.py"))
        records = [
            {"type": "assistant", "isApiErrorMessage": True, "error": "rate_limit"},
            {"type": "result", "subtype": "success", "result": "You've hit your 5-hour limit",
             "total_cost_usd": 0.12},
        ]
        result = subprocess.CompletedProcess([], 0, "\n".join(map(json.dumps, records)), "")
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch("claude_setup.find_bin", return_value="claude"), \
                mock.patch("harness.ChatGuard"), \
                mock.patch("subprocess.run", return_value=result):
            failed = run["run_claude"](Path(directory), ["試験依頼"], "")
            self.assertTrue(failed["failed"])
            self.assertEqual(failed["usage"]["cost_usd"], 0.12)

            records[0] = {"type": "assistant"}
            records[1]["result"] = "完成した回答"
            result.stdout = "\n".join(map(json.dumps, records))
            completed = run["run_claude"](Path(directory), ["試験依頼"], "")
            self.assertFalse(completed.get("failed", False))
            self.assertEqual(completed["text"], "完成した回答")


class FileEvalTest(unittest.TestCase):
    def test_markdown_section_ends_at_the_next_peer_heading(self):
        run = runpy.run_path(str(Path(__file__).parent / "bridge_ai_eval" / "run.py"))
        document = "## 持ち越し\n### 来週の定例\n- シフト\n\n## 決定事項\n- ブースB-12\n"
        self.assertEqual(run["markdown_section"](document, "持ち越し").strip(), "### 来週の定例\n- シフト")
        self.assertEqual(run["markdown_section"](document, "ToDo"), "")

    def test_changed_paths_include_original_when_replaced_with_a_new_file(self):
        run = runpy.run_path(str(Path(__file__).parent / "bridge_ai_eval" / "run.py"))
        with tempfile.TemporaryDirectory() as directory:
            ws = Path(directory)
            original = ws / "原本.md"
            original.write_text("元のメモ", encoding="utf-8")
            subprocess.run(["git", "init", "-q"], cwd=ws, check=True)
            subprocess.run(["git", "add", "."], cwd=ws, check=True)
            subprocess.run(["git", "-c", "user.name=eval", "-c", "user.email=eval@example.invalid",
                            "commit", "-qm", "base"], cwd=ws, check=True)
            original.rename(ws / "手順書.md")
            self.assertCountEqual(run["_changed"](ws, "HEAD"), ["原本.md", "手順書.md"])
