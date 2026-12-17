from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import harness


class ChatGuardAfterEditTests(unittest.TestCase):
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
