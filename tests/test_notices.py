"""THIRD_PARTY_NOTICES.md names everything we ship, with the version we ship."""
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import notices  # noqa: E402


class LedgerTest(unittest.TestCase):
    def test_ledger_is_complete(self):
        self.assertEqual(notices.problems(), [], "fix THIRD_PARTY_NOTICES.md (python3 tools/notices.py)")

    def copy(self, tmp):
        core = Path(tmp)
        (core / "app/vendor").mkdir(parents=True)
        for f in (notices.LEDGER, "app/vendor/VENDOR.json"):
            shutil.copy2(CORE / f, core / f)
        return core

    def test_sync_changes_only_the_updated_library(self):
        with tempfile.TemporaryDirectory() as tmp:
            core = self.copy(tmp)
            file = core / "app/vendor/VENDOR.json"
            manifest = json.loads(file.read_text(encoding="utf-8"))
            old = manifest["@xterm/addon-fit"]["version"]
            manifest["@xterm/addon-fit"]["version"] = "99.1.2"
            file.write_text(json.dumps(manifest), encoding="utf-8")
            before = (core / notices.LEDGER).read_text(encoding="utf-8").split("\n")
            self.assertEqual(notices.sync({"@xterm/addon-fit": old}, core), ["@xterm/addon-fit"])
            after = (core / notices.LEDGER).read_text(encoding="utf-8").split("\n")
            changed = [(a, b) for a, b in zip(before, after) if a != b]
            self.assertEqual(len(changed), 1)
            self.assertEqual(changed[0][1], changed[0][0].replace(old, "99.1.2"))
            self.assertIn(manifest["@xterm/xterm"]["version"], changed[0][1])

    def test_unlisted_pack_files_are_found(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "packs/sample"
            (pack / "docs").mkdir(parents=True)
            (Path(tmp) / "app/assets").mkdir(parents=True)
            (pack / "map.js").write_text("// Source: Example (CC BY 4.0)\nconst A = 1;\n", encoding="utf-8")
            (pack / "app.js").write_text("const label = 'CC BY 4.0';\n", encoding="utf-8")
            for f in ("photo.webp", "docs/screen.png"):
                (pack / f).write_bytes(b"x")
            found = notices.bundled_files(Path(tmp))
            self.assertEqual(found, ["packs/sample/map.js", "packs/sample/photo.webp"])
            self.assertFalse(notices._named(found[0], "`packs/sample/`"))
            self.assertTrue(notices._named("packs/sample/assets/a.webp", "`packs/sample/assets/`"))


if __name__ == "__main__":
    unittest.main()
