"""Updates that keep the user's edits, and remixes that can be shared (tools/pack_remix.py, tools/pack_catalog.py)."""
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import developer_profile
import pack_bundle
import pack_catalog
import pack_fork
import pack_propose
import pack_publish
import pack_remix
import packs

ICON = "M4 5h16v10h-9l-5 4v-4H4z"
PAGE = "<!doctype html>\n<title>Notes</title>\n<h1>Title</h1>\n<p>middle</p>\n<p>more</p>\n<p>more</p>\n<p>end</p>\n"


class Remix(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        self.ws, self.shop = root / "workspace", root / "shop"
        (self.ws / "data").mkdir(parents=True)
        for target in (patch.object(packs, "_redeploy"),
                       patch.object(developer_profile, "read", return_value={"id": "tanaka-dev", "author": "Tanaka", "pack_icon": ""})):
            target.start()
            self.addCleanup(target.stop)
        self.pack = self.shop / "notes"
        self.release("1.0.0", PAGE)
        self.catalog = str(self.shop / "catalog.json")
        packs._save_state(self.ws, {"installed_official": [], "enabled": [], "catalogs": [self.catalog]})
        pack_catalog.add_from_catalog(self.ws, "notes")
        packs.set_enabled(self.ws, "notes", True, confirm=True)
        self.mine = self.ws / "packs/notes"

    def release(self, version, page, sharing="open", **fields):
        (self.pack / "skills/notes").mkdir(parents=True, exist_ok=True)
        manifest = {"id": "notes", "name": "Notes", "description": "d", "version": version, "icon": ICON, "author": "Sato",
                    "author_id": "sato-dev", "sharing": sharing, "screens": [{"route": "notes", "title": "Notes", "file": "index.html"}],
                    "permissions": [], **fields}
        (self.pack / "pack.yaml").write_text(yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8")
        (self.pack / "index.html").write_text(page, encoding="utf-8")
        (self.pack / "CHANGELOG.md").write_text(f"## {version} — 2026-12-17\n- change\n", encoding="utf-8")
        (self.pack / "skills/notes/SKILL.md").write_text(
            "---\nname: notes\ndescription: Keep notes\n---\n\nRead `data/pack-store/notes.json`. The word notes stays.\n", encoding="utf-8")
        (self.shop / "catalog.json").write_text(json.dumps({"name": "shop", "packs": [
            {**{k: v for k, v in manifest.items() if k != "screens"}, "source": str(self.pack), "sha256": packs.tree_hash(self.pack)}]}), encoding="utf-8")

    def edit(self, folder, old, new):
        page = folder / "index.html"
        page.write_text(page.read_text().replace(old, new))

    # ---- updates ----

    def test_untouched_pack_is_simply_replaced(self):
        self.release("1.1.0", PAGE.replace("end", "END"))
        change = pack_catalog.check_update(self.ws, "notes")
        self.assertIs(change["edited"], False)
        self.assertTrue(pack_catalog.apply_update(self.ws, "notes", expected=change["token"])["updated"])
        self.assertIn("END", (self.mine / "index.html").read_text())
        self.assertFalse((self.mine / ".prev").exists())

    def test_edits_survive_an_update_and_can_be_undone(self):
        self.edit(self.mine, "Title", "My title")
        self.release("1.1.0", PAGE.replace("end", "END"))
        change = pack_catalog.check_update(self.ws, "notes")
        self.assertIs(change["edited"], True)
        with self.assertRaisesRegex(ValueError, "手元で直して"):
            pack_catalog.apply_update(self.ws, "notes")
        result = pack_remix.merge_any(self.ws, "notes", apply=True, expected=change["merge"]["token"])
        self.assertTrue(result["applied"])
        page = (self.mine / "index.html").read_text()
        self.assertIn("My title", page)
        self.assertIn("END", page)
        record = packs.packs_by_id(self.ws)["notes"]
        self.assertEqual((record["version"], record["enabled"], record["can_undo"]), ("1.1.0", True, True))
        self.assertTrue(pack_catalog.check_update(self.ws, "notes")["same"])   # edited, but nothing new to take
        pack_remix.undo_any(self.ws, "notes")
        self.assertEqual(packs.packs_by_id(self.ws)["notes"]["version"], "1.0.0")
        self.assertIn("My title", (self.mine / "index.html").read_text())

    def test_same_line_asks_which_version_to_keep(self):
        self.edit(self.mine, "Title", "My title")
        self.release("1.1.0", PAGE.replace("Title", "Their title"))
        review = pack_remix.merge_any(self.ws, "notes")
        self.assertEqual(review["conflicts"], ["index.html"])
        self.assertFalse(pack_remix.merge_any(self.ws, "notes", apply=True)["applied"])
        self.assertIn("My title", (self.mine / "index.html").read_text())
        choices = {"file:index.html": {"pick": "own"}}
        chosen = pack_remix.merge_any(self.ws, "notes", source=review["source_token"], choices=choices)
        pack_remix.merge_any(self.ws, "notes", apply=True, expected=chosen["token"], source=review["source_token"], choices=choices)
        self.assertIn("My title", (self.mine / "index.html").read_text())
        self.assertEqual(packs.packs_by_id(self.ws)["notes"]["version"], "1.1.0")

    def test_pack_added_before_copies_were_kept_leaves_the_old_version_behind(self):
        import shutil
        shutil.rmtree(self.mine / ".base")
        self.edit(self.mine, "Title", "My title")
        self.release("1.1.0", PAGE)
        change = pack_catalog.check_update(self.ws, "notes")
        self.assertIsNone(change["edited"])
        pack_catalog.apply_update(self.ws, "notes", expected=change["token"])
        self.assertNotIn("My title", (self.mine / "index.html").read_text())
        pack_remix.undo_any(self.ws, "notes")
        self.assertIn("My title", (self.mine / "index.html").read_text())

    def test_more_permissions_turn_an_edited_pack_off(self):
        self.edit(self.mine, "Title", "My title")
        self.release("1.1.0", PAGE, permissions=["tasks"])
        review = pack_remix.merge_any(self.ws, "notes")
        self.assertTrue(review["disable"])
        pack_remix.merge_any(self.ws, "notes", apply=True, expected=review["token"])
        self.assertFalse(packs.packs_by_id(self.ws)["notes"]["enabled"])

    # ---- remixes ----

    def test_remix_is_an_independent_copy_with_its_records(self):
        self.edit(self.mine, "Title", "My title")
        packs.store(self.ws, "notes", {"a": 1}, write=True)
        made = pack_remix.create(self.ws, "notes", "My notes")
        self.assertEqual((made["id"], made["enabled"], made["records"]), ("tanaka-dev-notes", True, True))
        known = packs.packs_by_id(self.ws)
        record, parent = known[made["id"]], known["notes"]
        self.assertIsNone(record["error"])
        self.assertTrue(record["enabled"])
        self.assertFalse(parent["enabled"])
        self.assertEqual((record["author"], record["source"], record["screens"][0]["route"], record["own_skills"]),
                         ("Tanaka", "", made["id"], [made["id"]]))
        self.assertEqual((record["based_on"]["name"], record["based_on"]["author"], record["based_on"]["version"]), ("Notes", "Sato", "1.0.0"))
        self.assertEqual(record["screens"][0]["title"], "My notes")   # it was the original's name
        folder = Path(record["dir"])
        self.assertIn("My title", (folder / "index.html").read_text())
        skill = (folder / "skills" / made["id"] / "SKILL.md").read_text()
        self.assertIn("name: tanaka-dev-notes\n", skill)
        self.assertIn("data/pack-store/tanaka-dev-notes.json", skill)
        self.assertIn("The word notes stays.", skill)
        packs.store(self.ws, made["id"], {"a": 2}, write=True)
        self.assertEqual(json.loads((self.ws / "data/pack-store/notes.json").read_text()), {"a": 1})
        self.assertEqual(pack_remix.create(self.ws, made["id"], "Again")["id"], "tanaka-dev-tanaka-dev-notes")

    def test_remix_takes_the_originals_update(self):
        made = pack_remix.create(self.ws, "notes", "My notes")
        folder = self.ws / "packs" / made["id"]
        self.assertFalse(pack_remix.merge_any(self.ws, made["id"])["available"])
        self.edit(folder, "Title", "My title")
        self.release("1.1.0", PAGE.replace("end", "END"))
        review = pack_remix.merge_any(self.ws, made["id"])   # the original installed here is still 1.0.0
        self.assertEqual((review["available"], review["conflicts"], review["changed"]), (True, [], ["index.html", "pack.yaml"]))
        pack_remix.merge_any(self.ws, made["id"], apply=True, expected=review["token"])
        page = (folder / "index.html").read_text()
        self.assertTrue("My title" in page and "END" in page)
        record = packs.packs_by_id(self.ws)[made["id"]]
        self.assertEqual((record["name"], record["version"], record["author_id"], record["based_on"]["version"], record["enabled"]),
                         ("My notes", "0.1.0", "tanaka-dev", "1.1.0", True))
        pack_remix.undo_any(self.ws, made["id"])
        self.assertEqual(packs.packs_by_id(self.ws)[made["id"]]["based_on"]["version"], "1.0.0")

    def test_remix_outlives_the_original(self):
        made = pack_remix.create(self.ws, "notes")
        packs.uninstall(self.ws, "notes")
        record = packs.packs_by_id(self.ws)[made["id"]]
        self.assertIsNone(record["error"])
        self.assertEqual(record["based_on"]["name"], "Notes")

    def test_open_remix_can_be_published_and_received_elsewhere(self):
        made = pack_remix.create(self.ws, "notes", "My notes")
        with patch.object(pack_fork, "catalog_address", return_value=True):
            candidate = pack_publish.preview(self.ws, made["id"])
        based = yaml.safe_load((candidate["path"] / "pack.yaml").read_text())["based_on"]
        self.assertEqual((based["mode"], based["id"], based["author"]), ("remix", "notes", "Sato"))
        self.assertFalse({"sha256", "sharing"} & based.keys())
        self.assertFalse(any(f.startswith((".base", ".prev")) for f in candidate["files"]))
        _, data = pack_bundle.export(self.ws, made["id"])
        other = self.ws.parent / "other"
        (other / "data").mkdir(parents=True)
        received = pack_bundle.import_bytes(other, data)
        self.assertIsNone(received["error"])
        self.assertEqual((received["based_on"]["name"], received["based_on"]["mergeable"]), ("Notes", False))

    def test_author_id_chosen_later_is_filled_in_when_proposing_or_exporting(self):
        with patch.object(developer_profile, "read", return_value={}):
            made = pack_remix.create(self.ws, "notes", "My notes")
            self.assertEqual(made["id"], "my-notes")
            _, unsigned = pack_bundle.export(self.ws, made["id"])
        manifest = self.ws / "packs/my-notes/pack.yaml"
        load = lambda: yaml.safe_load(manifest.read_text())
        blank = manifest.read_text()
        self.assertFalse(load()["author_id"])
        with (patch.object(pack_propose, "status", return_value={"gh": True, "login": ""}),
              patch.object(pack_fork, "catalog_address", return_value=True)):
            report = pack_propose.check(self.ws, made["id"])
        self.assertFalse([x for x in report["problems"] if "author_id" in x or "開発者 ID" in x])
        self.assertEqual((report["author"], load()["author"], load()["author_id"]), ("Tanaka", "Tanaka", "tanaka-dev"))
        self.assertEqual((load()["based_on"]["author"], load()["name"]), ("Sato", "My notes"))
        manifest.write_text(blank)
        pack_bundle.export(self.ws, made["id"])
        self.assertEqual(load()["author_id"], "tanaka-dev")

        # An ID already there stays, and so does the author the user wrote
        manifest.write_text(yaml.safe_dump({**load(), "author_id": "other-dev"}))
        self.assertFalse(pack_remix.sign(self.ws, made["id"]))
        manifest.write_text(yaml.safe_dump({**load(), "author_id": "", "author": "Pen name"}))
        self.assertTrue(pack_remix.sign(self.ws, made["id"]))
        self.assertEqual((load()["author"], load()["author_id"]), ("Pen name", "tanaka-dev"))

        # A remix received from someone who left the author out is not this user's, even if the file carries a .base
        other = self.ws.parent / "other"
        (other / "data").mkdir(parents=True)
        packed = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(unsigned)) as was, zipfile.ZipFile(packed, "w") as z:
            for name in was.namelist():
                body = was.read(name)
                if name == pack_bundle.MANIFEST:   # a file made by hand may come without the hash
                    body = json.dumps({**json.loads(body), "sha256": ""})
                z.writestr(name, body)
            z.writestr("my-notes/.base/pack.yaml", blank)
        pack_bundle.import_bytes(other, packed.getvalue())
        self.assertFalse((other / "packs/my-notes/.base").exists())
        self.assertFalse(pack_remix.sign(other, "my-notes"))
        self.assertFalse(yaml.safe_load((other / "packs/my-notes/pack.yaml").read_text())["author_id"])

        # Nor is an ordinary pack without an author, or the received original
        self.assertFalse(pack_remix.sign(self.ws, "notes"))

    def test_personal_original_keeps_the_remix_private(self):
        self.release("1.0.1", PAGE, sharing="personal")
        pack_catalog.apply_update(self.ws, "notes")
        made = pack_remix.create(self.ws, "notes")
        self.assertFalse(made["publishable"])
        with self.assertRaisesRegex(ValueError, "許可していません"):
            pack_publish.preview(self.ws, made["id"])
        with self.assertRaisesRegex(ValueError, "許可していません"):
            pack_bundle.export(self.ws, made["id"])

    def test_author_chooses_the_sharing_before_proposing(self):
        packs.new_pack(self.ws, "fresh", "Fresh")
        manifest = self.ws / "packs/fresh/pack.yaml"
        fields = yaml.safe_load(manifest.read_text())
        self.assertNotIn("sharing", fields)
        manifest.write_text(yaml.safe_dump({**fields, "icon": ICON}))
        with patch.object(pack_propose, "status", return_value={"gh": True, "login": ""}):
            self.assertEqual(pack_propose.check(self.ws, "fresh")["sharing"], "")
            manifest.write_text(yaml.safe_dump({**fields, "icon": ICON, "sharing": "open"}))
            self.assertEqual(pack_propose.check(self.ws, "fresh")["sharing"], "open")


if __name__ == "__main__":
    unittest.main()
