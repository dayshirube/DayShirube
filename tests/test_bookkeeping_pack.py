"""Bundled accounting must not replace a user's working pack or its storage."""
import json
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import packs


class BundledBooks(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        self.state = self.ws / "data/packs.yaml"
        self.records = self.ws / "data/pack-store/bookkeeping/group-journal/2026-01.json"
        self.records.parent.mkdir(parents=True)
        self.contents = b'{"entries": []}\n'
        self.records.write_bytes(self.contents)

    def tearDown(self):
        self.assertEqual(self.records.read_bytes(), self.contents)

    def book(self):
        matches = [p for p in packs.list_packs(self.ws, check_updates=False) if p["id"] == "bookkeeping"]
        self.assertEqual(len(matches), 1)
        self.assertIsNone(packs.check_problem(matches[0]))
        return matches[0]

    def test_opt_in_and_sandbox(self):
        self.assertFalse(self.book()["enabled"])
        packs.initialize_workspace(self.ws)
        self.assertFalse(self.book()["enabled"])
        packs.set_enabled(self.ws, "bookkeeping", True)
        p = self.book()
        self.assertTrue(p["official"] and p["enabled"])
        self.assertFalse(p["server"] or p["remixable"] or p["forkable"])
        self.assertEqual(p["permissions"], ["records", "tasks"])
        self.assertEqual(p["own_skills"], ["bookkeeping"])
        self.assertEqual(packs.store(self.ws, "bookkeeping", group="journal", key="2026-01"), {"entries": []})
        html, _, policy = packs.frame_file(self.ws, "bookkeeping", "index.html")
        self.assertIn(b"../../pack-sdk.js", html)
        self.assertIn("sandbox allow-scripts", policy)
        self.assertIn("connect-src 'none'", policy)
        packs.set_enabled(self.ws, "bookkeeping", False)
        with self.assertRaises(PermissionError):
            packs.frame_file(self.ws, "bookkeeping", "index.html")
        packs.set_enabled(self.ws, "bookkeeping", True)
        self.assertTrue(self.book()["enabled"])

    def test_legacy_copy_keeps_its_own_permissions_and_state(self):
        local = self.ws / "packs/bookkeeping"
        local.mkdir(parents=True)
        manifest = (ROOT / "packs/bookkeeping/pack.yaml").read_text(encoding="utf-8")
        (local / "pack.yaml").write_text(manifest.replace("[records, tasks]", "[records]"), encoding="utf-8")
        (local / "index.html").write_text("local")
        for enabled in ([], ["bookkeeping"]):
            self.state.write_text(json.dumps({"installed_official": [], "enabled": enabled}))
            p = self.book()
            self.assertFalse(p["official"])
            self.assertEqual(p["enabled"], bool(enabled))
            self.assertEqual(p["permissions"], ["records"])
        self.assertEqual(packs.frame_file(self.ws, "bookkeeping", "index.html")[0][-5:], b"local")
        self.assertEqual(packs.bundle(self.ws, "scripts").count('packFrame({"pack": "bookkeeping"'), 1)

    def test_switching_a_legacy_copy_to_the_standard_pack_keeps_the_records(self):
        import pack_switch
        local = self.ws / "packs/bookkeeping"
        local.mkdir(parents=True)
        manifest = (ROOT / "packs/bookkeeping/pack.yaml").read_text(encoding="utf-8")
        (local / "pack.yaml").write_text(manifest.replace(f'version: "{pack_switch.standard_version("bookkeeping")}"', 'version: "0.1.0"'),
                                         encoding="utf-8")
        (local / "index.html").write_text("local")
        self.state.write_text(json.dumps({"installed_official": ["basics"], "enabled": ["bookkeeping"]}))
        p = self.book()
        self.assertFalse(p["official"])
        self.assertEqual(p["standard_version"], pack_switch.standard_version("bookkeeping"))

        pack_switch.switch(self.ws, "bookkeeping")
        p = self.book()
        self.assertTrue(p["official"] and p["enabled"])
        self.assertNotIn("standard_version", p)
        self.assertFalse(local.exists())
        self.assertEqual((packs.pack_path(packs.shelf_root(self.ws), "bookkeeping") / "index.html").read_text(), "local")
        self.assertNotEqual(packs.frame_file(self.ws, "bookkeeping", "index.html")[0][-5:], b"local")
        with self.assertRaises(ValueError):   # nothing left to switch
            pack_switch.switch(self.ws, "bookkeeping")

    @unittest.skipUnless(os.name == "posix", "The ledger CLI uses POSIX locking")
    def test_csv_without_workspace_skills(self):
        ledger = ROOT / "packs/bookkeeping/skills/bookkeeping/ledger.py"
        config = self.ws / "data/pack-store/bookkeeping.json"
        config.write_text(json.dumps({"rules": [{"match": "phone", "account": "通信費"}]}))
        statement = self.ws / "sample.csv"
        for reference in ("A", "B", "A"):
            statement.write_text(f"日付,出金,入金,摘要,取引ID\n2027-01-08,3000,,phone,{reference}\n", encoding="utf-8")
            subprocess.run([sys.executable, "-B", str(ledger), "bank", str(statement)],
                           cwd=self.ws, env={**os.environ, "BRIDGE_HOME": str(self.ws)},
                           check=True, capture_output=True, timeout=30)
        journal = self.records.with_name("2027-01.json")
        entries = json.loads(journal.read_text(encoding="utf-8"))["entries"]
        self.assertEqual([e["status"] for e in entries], ["pending", "pending"])

    def test_seal_reader_matches_server(self):
        self.assertEqual((ROOT / "packs/bookkeeping/skills/bookkeeping/journal_seal.py").read_bytes(),
                         (ROOT / "tools/journal_seal.py").read_bytes())
