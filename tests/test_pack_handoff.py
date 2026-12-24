"""tools/pack_handoff.py: packs that left the app keep working from the workspace, without a connection."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_catalog  # noqa: E402
import pack_fork  # noqa: E402
import pack_handoff  # noqa: E402
import packs  # noqa: E402

SKIN = '{id: %s, name: Skin, description: A test skin, version: "1.0.0", kind: skin}\n'
SCREEN = ('{id: demo-lab, name: Lab, description: A test pack, version: "1.0.0", permissions: [records],'
          ' screens: [{route: demo-lab, title: Lab, file: index.html}]}\n')


class PackHandoff(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.app, self.ws = root / "app", root / "ws"
        for pid in ("demo-a", "demo-b"):
            d = self.app / "packs" / pid
            d.mkdir(parents=True)
            (d / "pack.yaml").write_text(SKIN % pid, encoding="utf-8")
            shutil.copy(CORE / "packs/skin-aurora/theme.yaml", d / "theme.yaml")
        lab = self.app / "packs/demo-lab"
        (lab / "skills/demo-lab").mkdir(parents=True)
        (lab / "pack.yaml").write_text(SCREEN, encoding="utf-8")
        (lab / "index.html").write_text("<!doctype html><title>Lab</title>", encoding="utf-8")
        (lab / "skills/demo-lab/SKILL.md").write_text("---\nname: demo-lab\ndescription: demo\n---\n", encoding="utf-8")
        (self.ws / "data/pack-store").mkdir(parents=True)
        (self.ws / "AGENTS.md").write_text("# Start\n", encoding="utf-8")
        for target in (mock.patch.object(packs, "APP", self.app),
                       mock.patch("urllib.request.urlopen", side_effect=AssertionError("no connection"))):
            target.start()
            self.addCleanup(target.stop)

    def state(self, **values):
        (self.ws / "data/packs.yaml").write_text(yaml.safe_dump(values), encoding="utf-8")

    def saved(self):
        return yaml.safe_load((self.ws / "data/packs.yaml").read_text(encoding="utf-8"))

    def move(self, *ids):
        for pid in ids:
            (self.app / "moved-packs").mkdir(exist_ok=True)
            (self.app / "packs" / pid).rename(self.app / "moved-packs" / pid)

    def pack(self, pid):
        return packs.packs_by_id(self.ws).get(pid)

    def test_nothing_happens_before_a_pack_moves(self):
        self.state(installed_official=["demo-a"])
        before = self.saved()
        self.assertEqual(pack_handoff.run(self.ws), [])
        self.assertEqual(self.saved(), before)
        self.assertFalse((self.ws / "packs").exists())

    def test_used_packs_keep_their_state_and_records(self):
        self.state(installed_official=["demo-a", "demo-b", "demo-lab"], paused=["demo-b"], enabled=[])
        packs._select_skin(self.ws, "demo-a")
        css = packs.skin_css(self.ws, "demo-a")
        records = self.ws / "data/pack-store/demo-lab.json"
        records.write_text('{"n": 1}', encoding="utf-8")
        self.move("demo-a", "demo-b", "demo-lab")
        self.assertEqual(pack_handoff.run(self.ws), ["demo-a", "demo-b", "demo-lab"])
        self.assertTrue(self.pack("demo-a")["enabled"] and self.pack("demo-lab")["enabled"])
        self.assertFalse(self.pack("demo-b")["enabled"])
        self.assertEqual([p["error"] for p in packs.list_packs(self.ws) if p["error"]], [])
        self.assertTrue(css)
        self.assertEqual(packs.skin_css(self.ws, "demo-a"), css)
        self.assertEqual(records.read_text(encoding="utf-8"), '{"n": 1}')
        self.assertEqual(self.saved()["installed_official"], [])
        self.assertTrue((self.ws / ".claude/skills/demo-lab/SKILL.md").is_file())
        self.assertEqual(pack_handoff.run(self.ws), [])   # once

    def test_copy_counts_as_added_from_the_official_catalog(self):
        self.state(installed_official=["demo-lab"])
        self.move("demo-lab")
        pack_handoff.run(self.ws)
        mine = self.pack("demo-lab")
        item = {"id": "demo-lab", "catalog_url": pack_catalog.OFFICIAL, "source": pack_handoff.SOURCE + "demo-lab"}
        self.assertTrue(pack_catalog._matches_origin(mine, item))
        self.assertIsNotNone(pack_catalog.pristine(self.ws / "packs/demo-lab"))

    def test_unused_packs_are_left_out(self):
        self.state(installed_official=[], enabled=[])
        self.move("demo-a", "demo-lab")
        self.assertEqual(pack_handoff.run(self.ws), [])
        self.assertFalse((self.ws / "packs").exists())

    def test_own_folder_is_never_replaced_or_turned_on(self):
        self.state(installed_official=["demo-lab"], enabled=[])
        own = self.ws / "packs/demo-lab"
        own.mkdir(parents=True)
        (own / "pack.yaml").write_text(SCREEN.replace("Lab,", "Mine,", 1), encoding="utf-8")
        (own / "index.html").write_text("mine", encoding="utf-8")
        self.move("demo-lab")
        self.assertEqual(pack_handoff.run(self.ws), [])
        self.assertEqual((own / "index.html").read_text(encoding="utf-8"), "mine")
        self.assertFalse(self.pack("demo-lab")["enabled"])

    def test_own_skin_over_a_moved_one_still_works(self):
        self.state(installed_official=[], enabled=["my-skin"])
        own = self.ws / "packs/my-skin"
        own.mkdir(parents=True)
        (own / "pack.yaml").write_text(yaml.safe_dump({
            "id": "my-skin", "name": "Mine", "description": "d", "version": "1.0.0", "kind": "skin",
            "based_on": {"id": "demo-a", "source": "official", "version": "1.0.0"}}), encoding="utf-8")
        (own / "theme.yaml").write_text('version: 1\nlight: {accent: "#884422"}\n', encoding="utf-8")
        css = packs.skin_css(self.ws, "my-skin")
        self.assertTrue(css)
        self.move("demo-a")
        self.assertEqual(packs.skin_css(self.ws, "my-skin"), css)   # even before the parent is handed over
        self.assertEqual(pack_handoff.run(self.ws), ["demo-a"])
        shutil.rmtree(self.app / "moved-packs")                      # and after the kept files are gone
        self.assertEqual(packs.skin_css(self.ws, "my-skin"), css)
        self.assertFalse(self.pack("demo-a")["enabled"])

    def test_older_workspace_keeps_only_the_skin_in_use(self):
        self.state(disabled=["demo-lab"])
        packs._select_skin(self.ws, "demo-b")
        self.move("demo-a", "demo-b", "demo-lab")
        self.assertEqual(pack_handoff.run(self.ws), ["demo-b"])
        self.assertTrue(self.pack("demo-b")["enabled"])

    def test_failed_copy_is_tried_again(self):
        self.state(installed_official=["demo-a"])
        self.move("demo-a")
        with mock.patch.object(pack_handoff, "_copy", side_effect=OSError("disk full")):
            self.assertEqual(pack_handoff.run(self.ws), [])
        self.assertEqual(self.saved()["installed_official"], ["demo-a"])
        self.assertEqual(pack_handoff.run(self.ws), ["demo-a"])


if __name__ == "__main__":
    unittest.main()
