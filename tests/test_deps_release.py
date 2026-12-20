"""The libraries the screen uses are checked and updated in a git checkout only, never in a released copy."""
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
