"""Linking an old workspace to a newer app must not switch on packs that were bundled later."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import packs


class LegacyPackChoice(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.ws = self.home / "workspace"
        (self.ws / "data").mkdir(parents=True)
        (self.ws / "data/profile.yaml").write_text("name: sample\n", encoding="utf-8")
        self.state = self.ws / "data/packs.yaml"

    def chosen(self):
        return set(yaml.safe_load(self.state.read_text(encoding="utf-8"))["installed_official"])

    def test_only_the_old_packs_and_those_with_records_stay(self):
        store = self.ws / "data/pack-store"
        store.mkdir()
        (store / "wardrobe.json").write_text("{}", encoding="utf-8")
        (store / "attendance").mkdir()
        (store / "unknown.json").write_text("{}", encoding="utf-8")
        self.assertTrue(packs.record_legacy_choice(self.ws))
        self.assertEqual(self.chosen(), packs.LEGACY_DEFAULTS | {"wardrobe", "attendance"})
        self.assertFalse(next(p for p in packs.list_packs(self.ws) if p["id"] == "english")["enabled"])
        self.assertFalse(packs.record_legacy_choice(self.ws))

    def test_packs_the_user_removed_stay_removed(self):
        self.state.write_text("disabled: [learning, basics]\nenabled: [mine]\n", encoding="utf-8")
        self.assertTrue(packs.record_legacy_choice(self.ws))
        self.assertEqual(self.chosen(), packs.LEGACY_DEFAULTS - {"learning", "basics", "calendar"})
        saved = yaml.safe_load(self.state.read_text(encoding="utf-8"))
        self.assertEqual(saved["enabled"], ["mine"])
        self.assertNotIn("disabled", saved)

    def test_recorded_or_damaged_choices_are_left_alone(self):
        for body in ("installed_official: [english]\n", "installed_official: []\n"):
            with self.subTest(body=body):
                self.state.write_text(body, encoding="utf-8")
                self.assertFalse(packs.record_legacy_choice(self.ws))
                self.assertEqual(self.state.read_text(encoding="utf-8"), body)
        damaged = "installed_official: broken\n"
        self.state.write_text(damaged, encoding="utf-8")
        with self.assertRaises(ValueError):
            packs.record_legacy_choice(self.ws)
        if sys.platform != "win32":
            self.assertEqual(self.link().returncode, 0)
        self.assertEqual(self.state.read_text(encoding="utf-8"), damaged)

    def link(self):
        paths = [str(Path(yaml.__file__).parents[1]), os.environ.get("PYTHONPATH", "")]   # HOME hides the user's packages
        env = {**os.environ, "HOME": str(self.home), "BRIDGE_HOME": str(self.ws),
               "PYTHONPATH": os.pathsep.join(filter(None, paths))}
        return subprocess.run([sys.executable, str(CORE / "tools/setup.py"), str(self.ws), "--link", "--workspace-only"],
                              env=env, capture_output=True, text=True)

    @unittest.skipIf(sys.platform == "win32", "--link is not used on Windows")
    def test_link_records_the_choice(self):
        r = self.link()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.chosen(), set(packs.LEGACY_DEFAULTS))
        self.assertFalse((self.ws / ".claude/rules/pack-english.md").exists())


if __name__ == "__main__":
    unittest.main()
