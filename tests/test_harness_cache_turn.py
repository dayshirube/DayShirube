"""Exercise the end-of-turn guard with the server's YAML cache under pressure."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import harness
import yaml_cache


class HarnessCacheTurnTest(unittest.TestCase):
    def test_cache_eviction_between_start_and_finish(self):
        ws = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (ws / "data").mkdir()
        config = ws / "data/harness.yaml"
        config.write_text("never: [initial]", encoding="utf-8")
        # Separate the two edits even when the filesystem batches timestamps.
        os.utime(config, (1_700_000_000, 1_700_000_000))
        self.enterContext(patch.object(harness, "_pack_harness", return_value=[]))
        self.enterContext(patch.object(harness.yaml, "safe_load", harness.yaml.safe_load))
        yaml_cache.install()
        self.enterContext(patch.multiple(yaml_cache, _MAX_CHARS=80, _cache={}, _chars=0))
        guard = harness.ChatGuard(ws)
        self.assertFalse(guard.h["error"])
        yaml_cache._cache.clear()
        yaml_cache._chars = 0
        for text in ["# empty settings", "item: 111111111111", "item: 222222222222", "item: 333333333333"]:
            harness.yaml.safe_load(text)
        config.write_text("never: [updated]", encoding="utf-8")
        with patch.object(harness.subprocess, "run") as run:
            run.return_value.returncode = 0
            self.assertEqual(guard.after(), [])
            self.assertEqual(guard.check_state, "success")
            run.assert_called_once()
            config.write_text("never: [", encoding="utf-8")
            self.assertTrue(guard.after())
            self.assertEqual(guard.check_state, "incomplete")
