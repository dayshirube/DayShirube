"""A catalog pack can bring along features from the same catalog, shared with using the feature on its own."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_catalog
import packs


class ExternalPackFeatures(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name) / "ws"
        self.shop = Path(temp.name) / "shop"
        packs.initialize_workspace(self.ws)
        self.publish("split-bill", permissions=["records"])
        self.publish("trip-book", features=["split-bill"])
        pack_catalog.set_catalogs(self.ws, [str(self.shop / "catalog.json")])

    def publish(self, pid, version="1", **extra):
        folder = self.shop / pid
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "index.html").write_text("<p>x</p>")
        manifest = {"id": pid, "name": pid, "version": version, "screens": [{"route": pid, "file": "index.html", "label": pid}], **extra}
        (folder / "pack.yaml").write_text(yaml.safe_dump(manifest))
        entries = [{"id": d.name, "name": d.name, "source": d.name, "sha256": packs.tree_hash(d),
                    "version": str(yaml.safe_load((d / "pack.yaml").read_text())["version"])}
                   for d in sorted(self.shop.iterdir()) if d.is_dir()]
        (self.shop / "catalog.json").write_text(json.dumps({"name": "shop", "packs": entries}))

    def item(self, pid):
        return next(p for p in packs.list_packs(self.ws) if p["id"] == pid)

    def add(self):
        pack_catalog.add_from_catalog(self.ws, "trip-book")

    def test_adding_the_parent_brings_the_feature_and_enabling_needs_one_confirmation(self):
        self.add()
        self.assertFalse(self.item("split-bill")["enabled"])
        self.assertEqual([f["permissions"] for f in self.item("trip-book")["linked_features"]], [["records"]])
        with self.assertRaisesRegex(PermissionError, "split-bill"):
            packs.set_enabled(self.ws, "trip-book", True)
        packs.set_enabled(self.ws, "trip-book", True, confirm=True)
        feature = self.item("split-bill")
        self.assertEqual((feature["enabled"], feature["direct"], feature["included_by"]), (True, False, ["trip-book"]))
        self.assertNotIn("split-bill", packs.disabled(self.ws))
        packs.set_enabled(self.ws, "trip-book", False)
        self.assertFalse(self.item("split-bill")["enabled"])

    def test_a_feature_chosen_on_its_own_stays_when_the_parent_is_removed(self):
        self.add()
        packs.set_enabled(self.ws, "split-bill", True, confirm=True)
        packs.store(self.ws, "split-bill", {"total": 3600}, write=True, group="groups", key="trip")
        packs.set_enabled(self.ws, "trip-book", True, confirm=True)
        self.assertTrue(self.item("split-bill")["direct"])
        packs.set_enabled(self.ws, "trip-book", False)
        self.assertTrue(self.item("split-bill")["enabled"])
        self.assertEqual(packs.store(self.ws, "split-bill", group="groups", key="trip"), {"total": 3600})

    def test_turning_the_feature_off_ends_the_link(self):
        self.add()
        packs.set_enabled(self.ws, "trip-book", True, confirm=True)
        packs.set_enabled(self.ws, "split-bill", False)
        self.assertFalse(self.item("split-bill")["enabled"])
        self.assertTrue(self.item("trip-book")["enabled"])

    def test_a_same_named_pack_from_elsewhere_is_never_linked(self):
        other = packs.new_pack(self.ws, "split-bill")
        with self.assertRaises(FileExistsError):
            self.add()
        self.assertFalse((self.ws / "packs/trip-book").exists())
        shutil.rmtree(other)
        self.add()
        manifest = self.ws / "packs/split-bill/pack.yaml"
        data = yaml.safe_load(manifest.read_text())
        manifest.write_text(yaml.safe_dump({**data, "source_catalog": "https://elsewhere.example.com/catalog.json"}))
        self.assertEqual(packs.linkable_features(self.ws, "trip-book"), [])

    def test_a_feature_added_by_an_update_waits_for_a_new_confirmation(self):
        self.add()
        packs.set_enabled(self.ws, "trip-book", True, confirm=True)
        self.publish("packing-list")
        self.publish("trip-book", version="2", features=["split-bill", "packing-list"])
        change = pack_catalog.check_update(self.ws, "trip-book")
        self.assertEqual((change["more_features"], change["needs_confirm"]), (["packing-list"], True))
        pack_catalog.apply_update(self.ws, "trip-book", expected=change["token"])
        self.assertFalse(self.item("trip-book")["enabled"])
        self.assertFalse(self.item("split-bill")["enabled"])
        packs.set_enabled(self.ws, "trip-book", True, confirm=True)
        self.assertTrue(self.item("packing-list")["enabled"])

    def test_a_feature_update_that_asks_for_more_ends_the_link(self):
        self.add()
        packs.set_enabled(self.ws, "trip-book", True, confirm=True)
        self.publish("split-bill", version="2", permissions=["records", "tasks"])
        change = pack_catalog.check_update(self.ws, "split-bill")
        pack_catalog.apply_update(self.ws, "split-bill", expected=change["token"])
        self.assertFalse(self.item("split-bill")["enabled"])
        self.assertTrue(self.item("trip-book")["enabled"])


if __name__ == "__main__":
    unittest.main()
