"""The libraries the screen uses are checked and updated in a git checkout only, never in a released copy."""
import datetime as dt
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import deps  # noqa: E402
import tasks  # noqa: E402


class ReleasedCopyTest(unittest.TestCase):
    def test_saved_scan_reflects_review_changes_without_another_scan(self):
        advisory = {"id": "test-advisory", "severity": "MEDIUM"}
        review = {"id": advisory["id"], "in": "Example", "package": "Example", "version": "1.0"}
        saved = {"checked_at": dt.datetime.now().isoformat(), "counts": {"vuln": 1},
                 "items": [{"name": "Example", "version": "1.0", "vulns": [advisory]}]}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".git").mkdir()
            cache = root / "deps.json"
            cache.write_text(json.dumps(saved), encoding="utf-8")
            policy = root / "reviewed.json"
            today = dt.date.today()
            policy.write_text(json.dumps([{**review, "until": today.isoformat()}]), encoding="utf-8")
            with patch.object(tasks, "APP", root), patch.object(tasks, "DEPS_FILE", cache), \
                    patch.object(deps.deps_watch, "REVIEWED", policy), \
                    patch.object(deps, "check", side_effect=OSError("offline")) as check:
                reviewed = tasks.deps_status()
                check.assert_not_called()
                self.assertEqual(reviewed["checked_at"], saved["checked_at"])
                self.assertEqual(reviewed["counts"]["vuln"], 0)
                self.assertEqual(reviewed["items"][0]["reviewed"][0]["id"], advisory["id"])
                cache.write_text(json.dumps(reviewed), encoding="utf-8")
                yesterday = today - dt.timedelta(days=1)
                policy.write_text(json.dumps([{**review, "until": yesterday.isoformat()}]), encoding="utf-8")
                for force in (False, True):
                    with self.subTest(force=force):
                        expired = tasks.deps_status(force=force)
                        self.assertEqual(expired["counts"]["vuln"], 1)
                        self.assertEqual(expired["items"][0]["vulns"], [advisory])
                check.assert_called_once()

    def test_check_runs_in_a_checkout_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.object(tasks, "APP", root), patch.object(tasks, "GEN", root), \
                    patch.object(tasks, "DEPS_FILE", root / "deps.json"), \
                    patch.object(deps, "check", return_value={"items": ["x"]}) as check:
                self.assertEqual(tasks.deps_status(force=True), {"items": [], "counts": {}})
                check.assert_not_called()
                (root / ".git").mkdir()
                self.assertEqual(tasks.deps_status(force=True), {"items": ["x"]})

    def test_update_command_stops_in_a_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            tool = Path(tmp) / "tools" / "deps.py"
            tool.parent.mkdir()
            for name in ("deps.py", "deps_watch.py"):
                (tool.parent / name).write_bytes((CORE / "tools" / name).read_bytes())
            done = subprocess.run([sys.executable, tool, "update"], capture_output=True, text=True, timeout=30)
        self.assertEqual(done.returncode, 1)
        self.assertIn("git checkout", done.stderr)


if __name__ == "__main__":
    unittest.main()
