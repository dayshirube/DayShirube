"""Work sets persist only after validation and a matching revision."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import launcher_work


class LauncherWorkTest(unittest.TestCase):
    def test_stale_update(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = launcher_work.read(root)
            changed = launcher_work.save(root, {**first, "sets": [{"id": "a", "name": "Test", "items": ["item:mail"]}]})
            with self.assertRaises(ValueError):
                launcher_work.save(root, first)
            self.assertEqual(changed, launcher_work.read(root))

    def test_invalid_reference(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            empty = launcher_work.read(root)
            task = dict(set="gone", items=[], note="", time="", chat="")
            with self.assertRaises(ValueError):
                launcher_work.save(root, {**empty, "tasks": {"TEST-1": task}})
            self.assertEqual(empty, launcher_work.read(root))
