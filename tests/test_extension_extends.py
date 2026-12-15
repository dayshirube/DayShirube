"""Extensions that add to a pack (extension.yaml extends): they run only while that pack is on."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import extensions  # noqa: E402
import packs  # noqa: E402

FIXTURE = CORE / "tests" / "fixtures" / "hello-pack"


class ExtendsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "AGENTS.md").write_text("# 入口\n", encoding="utf-8")
        shutil.copytree(FIXTURE, self.ws / "packs" / "hello-pack")
        d = self.ws / "extensions" / "hello-sync"
        d.mkdir(parents=True)
        (d / "main.js").write_text("", encoding="utf-8")
        (d / "extension.yaml").write_text("id: hello-sync\nname: あいさつの取り込み\nenabled: true\nextends: hello-pack\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def ext(self) -> dict:
        return next(x for x in packs.extension_items(self.ws) if x["id"] == "hello-sync")

    def test_waits_while_the_pack_is_off(self):
        x = self.ext()
        self.assertFalse(x["enabled"])
        self.assertTrue(x["own_enabled"])
        self.assertEqual([n["id"] for n in x["parent_off"]], ["hello-pack"])
        self.assertFalse(extensions._enabled(self.ws, "hello-sync"))   # its api.py is not called either
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        x = self.ext()
        self.assertTrue(x["enabled"])
        self.assertEqual(x["parent_off"], [])
        self.assertEqual(x["extends"], [{"id": "hello-pack", "name": packs.packs_by_id(self.ws)["hello-pack"]["name"]}])
        self.assertIn("への追加", packs.text(self.ws))

    def test_missing_pack_counts_as_off_and_own_switch_stays(self):
        p = self.ws / "extensions" / "hello-sync" / "extension.yaml"
        p.write_text(p.read_text(encoding="utf-8").replace("extends: hello-pack", "extends: [hello-pack, no-such-pack]"), encoding="utf-8")
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        x = self.ext()
        self.assertFalse(x["enabled"])
        self.assertEqual([n["id"] for n in x["parent_off"]], ["no-such-pack"])
        extensions.set_enabled(self.ws, "hello-sync", False)
        self.assertFalse(self.ext()["own_enabled"])


if __name__ == "__main__":
    unittest.main()
