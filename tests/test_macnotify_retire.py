"""Dev notification helpers share one bundle id; only the current copy may stay registered."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import macnotify_app


class RetireOlder(unittest.TestCase):
    def test_removes_and_unregisters_only_older_copies(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp)
            for name in ("old1", "keep", "tmpbuilding"):
                (cache / name / macnotify_app.APP_NAME).mkdir(parents=True)
            with patch.object(macnotify_app.subprocess, "run") as run:
                macnotify_app.retire_older(cache, cache / "keep")
            self.assertEqual(sorted(p.name for p in cache.iterdir()), ["keep", "tmpbuilding"])
            self.assertEqual(run.call_args.args[0][1:], ["-u", str(cache / "old1" / macnotify_app.APP_NAME)])


if __name__ == "__main__":
    unittest.main()
