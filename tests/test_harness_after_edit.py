import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import harness


class ChatGuardAfterEditTests(unittest.TestCase):
    def test_builtin_uses_server_python_without_shell_path(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"PATH": ""}):
            ws = Path(folder)
            with patch.object(harness.subprocess, "run") as run:
                run.return_value.returncode = 0
                rules = [{"when": "data/**", "run": "python3 tools/tasks.py check"}]
                self.assertEqual(harness.check_edits(ws, rules, ["data/demo"], timeout=30), ("success", []))
                self.assertEqual(run.call_args.args[0], [sys.executable, str(harness.APP / "tools/tasks.py"), "check"])
                self.assertFalse(run.call_args.kwargs["shell"])

    @unittest.skipIf(sys.platform == "win32", "POSIX shell")
    def test_invalid_output_bytes_keep_exit_status(self):
        with tempfile.TemporaryDirectory() as folder:
            for code, expected in ((0, "success"), (1, "failed")):
                rules = [{"when": "*", "run": r"printf '\377'; exit " + str(code)}]
                state, _ = harness.check_edits(Path(folder), rules, ["data/demo"], timeout=5)
                self.assertEqual(state, expected)

    def test_no_match_success_failure_and_incomplete(self):
        ws = Path(self.enterContext(tempfile.TemporaryDirectory()))
        folder = ws / "data/subdir"
        folder.mkdir(parents=True)
        rules = {"protect": [], "after_edit": [{"when": "data/**", "run": "check"}]}
        with patch.object(harness, "load", return_value=rules), patch.object(harness.subprocess, "run") as run:
            guard = harness.ChatGuard(ws)
            self.assertEqual(guard.after(), [])
            self.assertIsNone(guard.check_state)
            run.return_value.returncode = 0
            (folder / "good").touch()
            self.assertEqual(guard.after(), [])
            self.assertEqual(guard.check_state, "success")
            run.return_value.returncode = 1
            run.return_value.stdout, run.return_value.stderr = "", "failed check"
            (folder / "bad").touch()
            self.assertIn("failed check", guard.after()[0])
            self.assertEqual(guard.check_state, "failed")
            run.side_effect = OSError("sensitive details")
            (folder / "error").touch()
            notes = guard.after()
            self.assertIn("検査未完了", notes[0])
            self.assertNotIn("sensitive details", str(notes))
            self.assertEqual(guard.check_state, "incomplete")
            rules["error"] = "sensitive configuration"
            self.assertIn("検査未完了", guard.after()[0])
            self.assertEqual(guard.check_state, "incomplete")

    def test_claude_hook_status_and_private_mode(self):
        import ai_history
        ws = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        (ws / 'data').mkdir()
        hook = Path(harness.__file__).parent / 'hooks/check_after_edit.py'
        env = dict(os.environ, BRIDGE_HOME=str(ws))
        ai_history.Turn(ws, {}, env, "hook", "claude", "verify", None, None)
        request = json.dumps({"tool_input": {"file_path": str(ws / "sample.txt")}})
        for rule, status in (("exit 0", "success"), ("exit 1", "failed"), (None, "incomplete")):
            (ws / "data/harness.yaml").write_text(
                json.dumps({"after_edit":[{"when":"sample.txt","run":rule}]}) if rule else "invalid: [")
            result = subprocess.run([sys.executable, str(hook)], text=True, input=request, env=env,
                                    capture_output=True, timeout=10)
            self.assertEqual(result.returncode, 0 if status == "success" else 2, result.stderr)
            event = ai_history.snapshot(ws)["events"][-1]
            self.assertEqual((event["kind"],event["state"],event["request"]), ("harness",status,"hook"))
            self.assertNotIn("sample.txt", str(event))
        env[ai_history.SEGMENT] = "off"
        subprocess.run([sys.executable, str(hook)], text=True, input=request, env=env, capture_output=True, timeout=10)
        self.assertEqual(len(ai_history.snapshot(ws)["events"]), 3)

    def test_uses_current_rules_when_a_pack_moves_its_data(self):
        with tempfile.TemporaryDirectory() as folder:
            ws = Path(folder)
            old = ws / "packs/trend-watch/editions"
            old.mkdir(parents=True)
            (old / "index.js").write_text("TREND.index([]);", encoding="utf-8")
            before = {"protect": [], "after_edit": [{"when": "packs/trend-watch/editions/**", "run": "old-check"}]}
            after = {"protect": [], "after_edit": [{"when": "data/trend-watch/editions/**", "run": "new-check"}]}
            with patch.object(harness, "load", side_effect=[before, after, after]):
                guard = harness.ChatGuard(ws)
                target = ws / "data/trend-watch/editions"
                target.parent.mkdir(parents=True)
                old.rename(target)
                with patch.object(harness.subprocess, "run") as run:
                    run.return_value.returncode = 0
                    self.assertEqual(guard.after(), [])
                    run.assert_called_once()
                    self.assertEqual(run.call_args.args, ("new-check",))
                    self.assertEqual(guard.after(), [])
                    run.assert_called_once()
