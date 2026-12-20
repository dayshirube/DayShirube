"""コード派生の信頼・差分確認・読書記録の置き換えを、一時ワークスペースで点検する。"""
from pathlib import Path
from datetime import date
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_code_fork
import packs
import pack_publish
import tasks


class CodeFork(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        self.app = root / "app"
        self.ws = root / "workspace"
        (self.ws / "data").mkdir(parents=True)
        self.official = self.app / "packs" / "reading-log"
        shutil.copytree(CORE / "packs" / "reading-log", self.official)
        self.change_file = "merge-sample.txt"
        (self.official / self.change_file).write_text("one\ncenter\nthree\n")
        patch_app = patch.object(packs, "APP", self.app)
        patch_app.start()
        self.addCleanup(patch_app.stop)
        patch_root = patch.object(tasks, "ROOT", self.ws)
        patch_root.start()
        self.addCleanup(patch_root.stop)
        patch_redeploy = patch.object(packs, "_redeploy")
        patch_redeploy.start()
        self.addCleanup(patch_redeploy.stop)
        packs._save_state(self.ws, {"installed_official": ["reading-log"], "enabled": []})
        self.fork = pack_code_fork.create(self.ws, "reading-log", "my-reading", "自分の本棚")

    def change_manifest(self, directory, **changes):
        file = directory / "pack.yaml"
        manifest = yaml.safe_load(file.read_text())
        file.write_text(yaml.safe_dump({**manifest, **changes}, allow_unicode=True, sort_keys=False))
        return manifest

    def test_reject_redirected_extension_folder(self):
        (self.ws / "extensions").symlink_to(self.official, target_is_directory=True)
        with self.assertRaises(ValueError):
            pack_code_fork.create(self.ws, "reading-log", "another-reader")
        self.assertFalse((self.ws / "packs/another-reader").exists())

    def test_only_the_creating_pc_can_activate_and_cannot_publish(self):
        self.assertFalse(packs.packs_by_id(self.ws)["my-reading"]["enabled"])
        with self.assertRaisesRegex(PermissionError, "確かめて"):
            packs.set_enabled(self.ws, "my-reading", True)
        with self.assertRaisesRegex(ValueError, "配布候補"):
            pack_publish.preview(self.ws, "my-reading")
        copied = self.ws.parent / "other-pc"
        shutil.copytree(self.ws / "data", copied / "data")
        shutil.copytree(self.fork, copied / "packs" / self.fork.name)
        with self.assertRaisesRegex(ValueError, "作成した PC"):
            packs.set_enabled(copied, "my-reading", True, confirm=True)
        with self.assertRaisesRegex(ValueError, "取り込めません"):
            packs.add(copied, str(self.fork))

    def test_only_one_runtime_and_same_reading_data(self):
        original = tasks.pack_hook("post", "/api/reading-log")
        first = original({"action": "add", "revision": 0, "title": "試験の本"})["books"][0]
        server = self.fork / "server.py"
        server.write_text(server.read_text().replace(
            'state = json.loads(raw)', 'state = json.loads(raw)\n        if query is not None:\n            state["from_fork"] = True', 1))
        packs.set_enabled(self.ws, "my-reading", True, confirm=True)
        current = tasks.pack_hook("get", "/api/reading-log")({})
        self.assertTrue(current["from_fork"])
        self.assertEqual(current["books"][0]["id"], first["id"])
        self.assertEqual(packs.packs_by_id(self.ws)["reading-log"]["replaced_by"], "my-reading")
        js = packs.bundle(self.ws, "scripts")
        self.assertIn("/* pack my-reading:", js)
        self.assertNotIn("/* pack reading-log:", js)
        tasks.pack_hook("post", "/api/reading-log")({"action": "log", "id": first["id"],
                                                    "revision": current["revision"], "page": 13,
                                                    "date": date.today().isoformat()})
        packs.set_enabled(self.ws, "reading-log", True)
        restored = tasks.pack_hook("get", "/api/reading-log")()
        self.assertNotIn("from_fork", restored)
        self.assertEqual(restored["books"][0]["page"], 13)
        self.assertFalse(packs.packs_by_id(self.ws)["my-reading"]["enabled"])

    def test_safe_mode_runs_the_official_code_instead_of_the_fork(self):
        packs.set_enabled(self.ws, "my-reading", True, confirm=True)
        for kind in ("scripts", "styles"):
            safe = packs.bundle(self.ws, kind, safe=True)
            self.assertNotIn("/* pack my-reading:", safe)
            self.assertIn("/* pack reading-log:", safe)
            self.assertIn("/* pack my-reading:", packs.bundle(self.ws, kind))

    def test_preview_merge_conflict_and_undo(self):
        base = packs.packs_by_id(self.ws)["my-reading"]["based_on"]["version"]
        own = self.fork / self.change_file
        source = self.official / self.change_file
        own.write_text("mine\ncenter\nthree\n")
        source.write_text("one\ncenter\nupstream\n")
        self.change_manifest(self.official, version="2.0.0")
        preview = pack_code_fork.rebase(self.ws, "my-reading")
        self.assertTrue(preview["available"])
        self.assertFalse(preview["conflicts"])
        self.assertIn("+upstream", preview["diffs"][self.change_file])
        self.assertIn("three", own.read_text())
        own.write_text("changed after preview\ncenter\nthree\n")
        with self.assertRaisesRegex(ValueError, "もう一度"):
            pack_code_fork.rebase(self.ws, "my-reading", apply=True, expected=preview["token"])
        own.write_text("mine\ncenter\nthree\n")
        result = pack_code_fork.rebase(self.ws, "my-reading", apply=True, expected=preview["token"])
        self.assertTrue(result["applied"])
        self.assertEqual(own.read_text(), "mine\ncenter\nupstream\n")
        self.assertFalse(pack_code_fork.rebase(self.ws, "my-reading")["available"])
        marker = packs.packs_by_id(self.ws)["my-reading"]["based_on"]
        self.assertEqual(marker["version"], "2.0.0")
        self.assertEqual(packs.packs_by_id(self.ws)["my-reading"]["version"], "0.1.0")
        source.write_text("competing\ncenter\nupstream\n")
        conflict = pack_code_fork.rebase(self.ws, "my-reading", apply=True)
        self.assertEqual(conflict["conflicts"], [self.change_file])
        self.assertEqual(own.read_text(), "mine\ncenter\nupstream\n")
        pack_code_fork.undo(self.ws, "my-reading")
        self.assertEqual(own.read_text(), "mine\ncenter\nthree\n")
        self.assertEqual(packs.packs_by_id(self.ws)["my-reading"]["based_on"]["version"], base)

    def test_update_with_new_access_pauses_fork_and_uses_original(self):
        packs.set_enabled(self.ws, "my-reading", True, confirm=True)
        self.change_manifest(self.official, network=["https://example.com"], optional_permissions=["tasks"])
        (self.official / "rules.md").write_text("A new instruction.\n")
        change = pack_code_fork.rebase(self.ws, "my-reading", apply=True)
        self.assertTrue(change["applied"])
        self.assertTrue(change["disable"])
        self.assertEqual(change["access"]["network"], ["https://example.com"])
        self.assertTrue(change["ai_changed"])
        records = packs.packs_by_id(self.ws)
        self.assertTrue(records["reading-log"]["enabled"])
        self.assertFalse(records["my-reading"]["enabled"])
        self.assertIn("https://openlibrary.org", records["my-reading"]["network"])
        self.assertIn("https://example.com", records["my-reading"]["network"])

    def test_resolutions_are_previewed_and_bound_to_the_final_approval(self):
        own = self.fork / self.change_file
        own.write_text("mine\ncenter\nthree\n")
        (self.official / self.change_file).write_text("upstream\ncenter\nthree\n")
        self.change_manifest(self.fork, description="自分の説明")
        self.change_manifest(self.official, description="元の新しい説明", version="2.0.0")
        preview = pack_code_fork.rebase(self.ws, "my-reading")
        file_key = "file:" + self.change_file
        self.assertEqual(preview["items"][0]["key"], file_key)
        self.assertEqual(preview["items"][0]["variants"]["base"]["text"], "one\ncenter\nthree\n")
        self.assertEqual(preview["items"][0]["variants"]["own"]["text"], own.read_text())
        source = preview["source_token"]
        choices = {file_key: {"pick": "custom", "text": "mine + upstream\ncenter\nthree\n"}}
        partial = pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source)
        self.assertEqual(partial["conflicts"], ["pack.yaml · description"])
        blocked = pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source,
                                       expected=partial["token"], apply=True)
        self.assertFalse(blocked["applied"])
        self.assertEqual(own.read_text(), "mine\ncenter\nthree\n")

        choices["field:description"] = {"pick": "custom", "text": "[unclosed"}
        with self.assertRaisesRegex(ValueError, "YAML の値"):
            pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source)
        choices["field:description"]["text"] = '"自分と元を合わせた説明"'
        review = pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source)
        self.assertEqual(review["conflicts"], [])
        self.assertIn("+mine + upstream", review["diffs"][self.change_file])
        with self.assertRaisesRegex(ValueError, "もう一度"):
            pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source,
                                  expected=preview["token"], apply=True)
        with self.assertRaisesRegex(ValueError, "この更新にない"):
            pack_code_fork.rebase(self.ws, "my-reading", source=source,
                                  choices={"file:../another-pack/server.py": {"pick": "upstream"}})
        source_file = self.official / self.change_file
        source_file.write_text("changed after review\n")
        with self.assertRaisesRegex(ValueError, "もう一度"):
            pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source,
                                  expected=review["token"], apply=True)
        source_file.write_text("upstream\ncenter\nthree\n")
        result = pack_code_fork.rebase(self.ws, "my-reading", choices=choices, source=source,
                                       expected=review["token"], apply=True)
        self.assertTrue(result["applied"])
        self.assertEqual(own.read_text(), "mine + upstream\ncenter\nthree\n")
        self.assertEqual(yaml.safe_load((self.fork / "pack.yaml").read_text())["description"], "自分と元を合わせた説明")
        pack_code_fork.undo(self.ws, "my-reading")
        self.assertEqual(own.read_text(), "mine\ncenter\nthree\n")

    def test_binary_conflicts_accept_either_existing_version(self):
        binary = "sample.bin"
        (self.fork / binary).write_bytes(b"own\0")
        (self.official / binary).write_bytes(b"upstream\0")
        preview = pack_code_fork.rebase(self.ws, "my-reading")
        item = preview["items"][0]
        self.assertTrue(item["variants"]["own"]["binary"])
        self.assertFalse(item["editable"])
        source = preview["source_token"]
        with self.assertRaisesRegex(ValueError, "テキスト案として"):
            pack_code_fork.rebase(self.ws, "my-reading", source=source,
                                  choices={item["key"]: {"pick": "custom", "text": "text"}})
        choices = {item["key"]: {"pick": "own"}}
        review = pack_code_fork.rebase(self.ws, "my-reading", source=source, choices=choices)
        pack_code_fork.rebase(self.ws, "my-reading", source=source, choices=choices,
                              expected=review["token"], apply=True)
        self.assertEqual((self.fork / binary).read_bytes(), b"own\0")
