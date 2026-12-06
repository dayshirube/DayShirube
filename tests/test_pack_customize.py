"""値の派生を作成し、公式の更新・切り替え・配布を別ワークスペースで確かめる。"""
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_catalog
import pack_customize
import pack_publish
import packs
import tasks


class PackCustomize(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.ws = self.root / "workspace"
        self.parent = self.root / "app/packs/reading-log"
        shutil.copytree(CORE / "packs/reading-log", self.parent)
        for target, field, value in ((packs, "APP", self.parent.parent.parent), (tasks, "ROOT", self.ws),
                                     (packs, "_redeploy", lambda ws: None)):
            replace = patch.object(target, field, value)
            replace.start()
            self.addCleanup(replace.stop)
        packs._save_state(self.ws, {"installed_official": ["reading-log"]})

    def save(self, parent="reading-log", pid="my-reading", overrides=None):
        sheet = pack_customize.editor(self.ws, parent, derive=True)
        pack_customize.save(self.ws, {"parent": parent, "id": pid, "name": "自分用読書記録",
                                      "token": sheet["token"], "overrides": overrides or {}})
        return self.ws / "packs" / pid

    def test_values_follow_new_defaults_and_keep_the_same_records(self):
        original = tasks.pack_hook("post", "/api/reading-log")
        book = original({"action": "add", "revision": 0, "title": "試験の本"})["books"][0]
        overrides = {"desk-tab": "読む場所", "opening-tab": "shelf", "desk-side": {"order": ["recall", "week"], "hidden": ["week"]}}
        folder = self.save(overrides=overrides)
        self.assertEqual(yaml.safe_load((folder / "overrides.yaml").read_text()), overrides)
        self.assertFalse(packs.packs_by_id(self.ws)["my-reading"]["enabled"])
        packs.set_enabled(self.ws, "my-reading", True, confirm=True)
        current = packs.packs_by_id(self.ws)["reading-log"]
        self.assertEqual(current["customized_by"], "my-reading")
        self.assertIn("/* pack reading-log:", packs.bundle(self.ws, "scripts"))
        self.assertEqual(tasks.pack_hook("get", "/api/reading-log")()["books"][0]["id"], book["id"])

        manifest = self.parent / "pack.yaml"
        updated = yaml.safe_load(manifest.read_text())
        updated["description"] = "新版の説明"
        updated["customize"]["desk-side"]["items"] = {"week": "今週", "summary": "新しい欄", "recall": "振り返り"}
        updated["customize"]["opening-tab"]["items"].pop("shelf")
        manifest.write_text(yaml.safe_dump(updated, allow_unicode=True, sort_keys=False))
        values = packs.packs_by_id(self.ws)["reading-log"]["custom_values"]
        self.assertEqual(values["description"], "新版の説明")
        self.assertEqual(values["desk-tab"], "読む場所")
        self.assertEqual(values["desk-side"], {"order": ["recall", "summary", "week"], "hidden": ["week"]})
        self.assertEqual(values["opening-tab"], "desk")
        self.assertIn("opening-tab", pack_customize.editor(self.ws, "my-reading")["skipped"])
        packs.set_enabled(self.ws, "my-reading", False)
        self.assertNotIn("custom_values", packs.packs_by_id(self.ws)["reading-log"])

    def test_edit_validates_choices_and_rejects_old_versions(self):
        self.save(overrides={"desk-tab": "前の名前"})
        first = pack_customize.editor(self.ws, "my-reading")
        request = {"id": "my-reading", "edit": True, "token": first["token"]}
        with self.assertRaisesRegex(ValueError, "変更できる値"):
            pack_customize.save(self.ws, {**request, "overrides": {"permissions": ["network"]}})
        pack_customize.save(self.ws, {**request, "overrides": {"desk-tab": "新しい名前"}})
        with self.assertRaisesRegex(ValueError, "開き直して"):
            pack_customize.save(self.ws, {**request, "overrides": {}})

    def test_distributed_values_can_be_received_and_extended(self):
        self.save(overrides={"desk-tab": "配布した名前"})
        candidate = pack_publish.preview(self.ws, "my-reading")
        self.assertEqual(set(candidate["files"]), {"pack.yaml", "overrides.yaml"})
        catalog = self.root / "catalog.json"
        item = {"id": "my-reading", "version": "0.1.0", "source": str(candidate["path"]), "sha256": candidate["sha256"]}
        catalog.write_text(json.dumps({"packs": [item]}))
        receiver = self.root / "receiver"
        packs._save_state(receiver, {"installed_official": []})
        pack_catalog.set_catalogs(receiver, [str(catalog)])
        received = pack_catalog.add_from_catalog(receiver, "my-reading", str(catalog))
        self.assertFalse(received["enabled"])
        self.assertEqual(received["customization"]["root"], "reading-log")
        pack_customize.create(receiver, "my-reading", "my-layout", "自分の並び", {"opening-tab": "activity"})
        packs.set_enabled(receiver, "my-layout", True, confirm=True)
        root = packs.packs_by_id(receiver)["reading-log"]
        self.assertTrue(root["enabled"])
        self.assertEqual(root["custom_values"]["opening-tab"], "activity")
        self.assertEqual(root["custom_values"]["desk-tab"], "配布した名前")
        with self.assertRaisesRegex(ValueError, "このパックを使っています"):
            packs.remove(receiver, "my-reading")

        old = candidate["path"]
        folder = self.ws / "packs/my-reading"
        manifest = folder / "pack.yaml"
        manifest.write_text(manifest.read_text().replace("0.1.0", "0.2.0"))
        (folder / "overrides.yaml").write_text("desk-tab: 新しい配布名\n")
        new = pack_publish.preview(self.ws, "my-reading")
        item.update(version="0.2.0", source=str(new["path"]), sha256=new["sha256"])
        self.assertNotEqual(old, new["path"])
        catalog.write_text(json.dumps({"packs": [item]}))
        change = pack_catalog.check_update(receiver, "my-reading")
        pack_catalog.apply_update(receiver, "my-reading", expected=change["token"])
        result = packs.packs_by_id(receiver)["reading-log"]["custom_values"]
        self.assertEqual(result["desk-tab"], "新しい配布名")
        self.assertEqual(result["opening-tab"], "activity")

    def test_profile_cannot_include_executable_files(self):
        folder = self.save()
        (folder / "server.py").write_text("raise RuntimeError('test marker')")
        self.assertTrue(packs.packs_by_id(self.ws)["my-reading"]["error"])
        with self.assertRaisesRegex(ValueError, "壊れている"):
            packs.set_enabled(self.ws, "my-reading", True, confirm=True)
