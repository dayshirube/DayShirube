"""Packs cannot reserve ordinary screen assets in unrelated chats."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import harness
import pack_lint
import packs


class PackProtectionRules(unittest.TestCase):
    def setUp(self):
        self.ws = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.pack = self.ws / "packs/sample"
        self.pack.mkdir(parents=True)
        for directory in ("data", ".claude", ".bridge"):
            (self.ws / directory).mkdir()
        self.file = self.pack / "harness.yaml"
        self.rule = {"dir": str(self.pack), "official": False, "id": "sample"}
        self.enterContext(patch.object(packs, "enabled_packs", return_value=[self.rule]))

    def test_pack_update_cannot_reserve_screen_files(self):
        self.file.write_text("never: [Check the report]\nprotect: [packs/sample/index.html, "
                             "packs/sample/app.js, style.CSS, ./packs/sample/UI.MJS, packs/sample/config.private.yaml]\n")
        for official in (True, False):
            self.rule["official"] = official
            rules = harness.load(self.ws)
            self.assertIn("Check the report", rules["never"])
            self.assertIn("packs/sample/config.private.yaml", rules["protect"])
            guard = harness.Protection(self.ws, rules["protect"])
            self.assertIsNone(guard.blocked("Bash", "cat $dynamic/index.html style.CSS app.js UI.MJS", self.ws))
            self.assertTrue(guard.blocked("Read", "data/secrets.private.yaml", self.ws))
            self.assertTrue(guard.blocked("Read", "packs/sample/config.private.yaml", self.ws))

    def test_explicit_protection_survives_update_and_rebuild(self):
        target = "packs/sample/index.html"
        own = self.ws / "data/harness.yaml"
        own.write_text(f"protect: [{target}]\n")
        self.file.write_text(f"protect: [{target}]\n")
        for name in ("AGENTS.md", "CLAUDE.md"):
            (self.ws / name).write_text("# Workspace\n")
        settings = self.ws / ".claude/settings.json"
        settings.write_text(json.dumps({"permissions": {"deny": ["Read(./personal.txt)"]}}))
        harness.build(self.ws)
        guard = harness.Protection(self.ws, harness.load(self.ws)["protect"])
        self.assertTrue(guard.blocked("Bash", "cat $dynamic/index.html", self.ws))
        self.assertIn(f"Read(./{target})", settings.read_text())
        own.write_text("{}\n")
        harness.build(self.ws)
        self.assertIn("Read(./personal.txt)", settings.read_text())
        for f in (settings, self.ws / "AGENTS.md", self.ws / "CLAUDE.md"):
            self.assertNotIn(target, f.read_text())
        self.assertEqual(harness.check(self.ws), [])

    def test_private_assets_and_stored_reports_remain_protected(self):
        keep = ["data/reports/annual.html", "packs/sample/keys.private.js", "packs/sample/.env.js"]
        protected, skipped = pack_lint.pack_protection_paths({"protect": [*keep, "app.htm", "page.cjs"]})
        self.assertEqual(protected, keep)
        self.assertEqual(skipped, ["app.htm", "page.cjs"])
        self.assertEqual(pack_lint.pack_protection_paths({"protect": "index.html"}), ([], ["index.html"]))

    def test_pack_author_gets_a_warning_only_for_protected_screen_assets(self):
        self.file.write_text("never: [Do not edit app.js]\nprotect: [packs/sample/notes.yaml]\n")
        self.assertEqual(pack_lint.ai_findings(self.pack), [])
        self.file.write_text("never: [Check the report]\nprotect:\n  - packs/sample/index.html\n")
        [warning] = pack_lint.ai_findings(self.pack)
        self.assertEqual((warning["file"], warning["level"]), ("harness.yaml", "warning"))
        self.assertIn("protect", warning["what"])
        self.assertEqual(pack_lint.ai_problems(self.pack), [])
