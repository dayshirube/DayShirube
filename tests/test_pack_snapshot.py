"""Check temporary summaries without enabling a real pack."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import packs


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.ws = Path(root.name)
        self.path = self.ws / ".bridge/pack-snapshots/example.json"
        self.path.parent.mkdir(parents=True)
        self.data = {"captured": 1000, "value": [3, 4]}
        self.path.write_text(json.dumps(self.data))
        enabled = patch.object(packs, "enabled_packs", return_value=[{"id": "example"}, {"id": "other"}])
        enabled.start()
        self.addCleanup(enabled.stop)

    def test_expiry(self):
        with patch("time.time", return_value=1000+26*3600-1):
            self.assertEqual(packs.store(self.ws, "example", key="@snapshot"), self.data)
            self.assertIsNone(packs.store(self.ws, "other", key="@snapshot"))
        with patch("time.time", return_value=1000+26*3600):
            self.assertIsNone(packs.store(self.ws, "example", key="@snapshot"))
            self.assertFalse(self.path.exists())

    def test_access(self):
        with self.assertRaises(PermissionError):
            packs.store(self.ws, "example", {}, True, key="@snapshot")
        with self.assertRaises(PermissionError):
            packs.store(self.ws, "disabled", key="@snapshot")
        self.assertFalse((self.ws / "data").exists())

    def test_link(self):
        target = self.path.rename(self.ws / "target")
        try:
            self.path.symlink_to(target)
        except OSError:
            self.skipTest("Symlinks unavailable")
        with self.assertRaises(ValueError):
            packs.store(self.ws, "example", key="@snapshot")
        self.assertTrue(target.exists())
