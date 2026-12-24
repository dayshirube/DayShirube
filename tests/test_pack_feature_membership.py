"""同じ標準機能を単独でもパック経由でも使えることを確かめる。"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import tempfile
import unittest

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import packs


class PackFeatureMembership(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        self.feature = "travel-split"
        self.parent = "travel-planner"
        packs.initialize_workspace(self.ws)

    def item(self, pid):
        return next(p for p in packs.list_packs(self.ws) if p["id"] == pid)

    def test_feature_in_a_pack_can_be_paused_alone_and_resumed(self):
        packs.set_enabled(self.ws, self.parent, True)
        packs.set_paused(self.ws, self.feature, True)
        self.assertFalse(self.item(self.feature)["enabled"])
        self.assertTrue(self.item(self.parent)["enabled"])
        self.assertNotIn("/* pack travel-split: split-feature.js */", packs.bundle(self.ws, "scripts"))
        packs.set_paused(self.ws, self.feature, False)
        self.assertTrue(self.item(self.feature)["enabled"])
        packs.set_paused(self.ws, self.feature, True)
        packs.uninstall(self.ws, self.parent)   # パックを外すと、そのパックだけで持っていた機能の停止の印も消える
        self.assertNotIn(self.feature, packs._state(self.ws).get("paused") or [])

    def test_direct_then_parent_share_one_registration_and_the_same_records(self):
        packs.set_enabled(self.ws, self.feature, True)
        self.assertFalse(self.item(self.parent)["enabled"])
        slot = {"group": "groups", "key": "trip"}
        record = {"index": {"name": "昼食"}, "amount": 2400}
        packs.store(self.ws, self.feature, record, write=True, **slot)
        packs.set_enabled(self.ws, self.parent, True)
        feature = self.item(self.feature)
        self.assertTrue(feature["direct"])
        self.assertEqual(feature["included_by"], [self.parent])
        self.assertIn(self.feature, self.item(self.parent)["features"])
        self.assertEqual(packs.bundle(self.ws, "scripts").count("/* pack travel-split: split-feature.js */"), 1)
        self.assertEqual(packs.store(self.ws, self.feature, **slot), record)
        packs.set_enabled(self.ws, self.parent, False)
        self.assertTrue(self.item(self.feature)["enabled"])
        self.assertEqual(self.item(self.feature)["included_by"], [])
        self.assertEqual(packs.store(self.ws, self.feature, **slot), record)
        packs.set_enabled(self.ws, self.feature, False)
        self.assertFalse(self.item(self.feature)["enabled"])
        with self.assertRaises(PermissionError):
            packs.store(self.ws, self.feature, **slot)
        packs.set_enabled(self.ws, self.parent, True)
        self.assertEqual(packs.store(self.ws, self.feature, **slot), record)

    def test_parent_first_and_optional_direct_reference(self):
        packs.set_enabled(self.ws, self.parent, True)
        self.assertTrue(self.item(self.feature)["enabled"])
        self.assertFalse(self.item(self.feature)["direct"])
        packs.set_enabled(self.ws, self.feature, True)
        packs.set_enabled(self.ws, self.feature, False)
        self.assertTrue(self.item(self.feature)["enabled"])
        packs.set_enabled(self.ws, self.parent, False)
        self.assertFalse(self.item(self.feature)["enabled"])

    def test_legacy_parent_selection_is_inherited_without_an_unrequested_direct_reference(self):
        state = self.ws / "data/packs.yaml"
        for prior, active in [
            ({}, True), ({"disabled": [self.parent]}, False),
            ({"installed_official": [self.parent]}, True), ({"installed_official": []}, False),
        ]:
            with self.subTest(prior=prior):
                # These workspaces predate the explicit-selection marker.
                (self.ws / ".bridge/packs-initialized").unlink(missing_ok=True)
                state.write_text(yaml.safe_dump(prior), encoding="utf-8")
                self.assertEqual(self.item(self.feature)["enabled"], active)
                self.assertFalse(self.item(self.feature)["direct"])
                packs.set_enabled(self.ws, "calendar", True)
                self.assertNotIn(self.feature, yaml.safe_load(state.read_text())["installed_official"])
                packs.set_enabled(self.ws, self.parent, False)
                self.assertIn(self.feature, packs.disabled(self.ws))

    def test_untrusted_pack_cannot_activate_a_standard_feature(self):
        folder = self.ws / "packs" / "sample"
        folder.mkdir(parents=True)
        (folder / "pack.yaml").write_text("id: sample\nfeatures: [travel-split]\n", encoding="utf-8")
        packs.set_enabled(self.ws, "sample", True, confirm=True)
        self.assertFalse(self.item(self.feature)["enabled"])

    def test_concurrent_additions_keep_both_reasons(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda pid: packs.set_enabled(self.ws, pid, True), [self.parent, self.feature]))
        feature = self.item(self.feature)
        self.assertEqual(feature["included_by"], [self.parent])
        self.assertTrue(feature["direct"])

    def test_local_copy_with_reserved_id_cannot_shadow_builtin(self):
        folder = self.ws / "packs" / self.feature
        folder.mkdir(parents=True)
        (folder / "pack.yaml").write_text(f"id: {self.feature}\n", encoding="utf-8")
        packs.set_enabled(self.ws, self.feature, True)
        items = [p for p in packs.list_packs(self.ws, with_welcome=True) if p["id"] == self.feature]
        builtin, local_copy = items
        self.assertTrue(builtin["enabled"])
        self.assertFalse(local_copy["enabled"])
        self.assertTrue(local_copy["error"])
        self.assertNotIn("welcome", local_copy)
        generation = builtin["welcome"]["installation"]
        packs.remove(self.ws, self.feature)
        self.assertEqual(packs.welcome_info(self.ws, self.feature, generation)["state"], "pending")
        packs.set_enabled(self.ws, self.feature, False)
        self.assertFalse(self.item(self.feature)["enabled"])
