"""Reporting a pack (tools/pack_flag.py, docs/pack-safety.md ④): only what identifies the pack, never local paths."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_flag  # noqa: E402
import packs  # noqa: E402

FIXTURE = CORE / "tests" / "fixtures" / "hello-pack"


class PackFlagTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "AGENTS.md").write_text("# 入口\n", encoding="utf-8")
        self.dir = self.ws / "packs" / "hello-pack"
        shutil.copytree(FIXTURE, self.dir)

    def tearDown(self):
        self.tmp.cleanup()

    def manifest(self, **fields):
        m = yaml.safe_load((self.dir / "pack.yaml").read_text(encoding="utf-8"))
        m.update(fields)
        (self.dir / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")

    def test_catalog_pack_reports_its_catalog_and_hash(self):
        url = "https://raw.githubusercontent.com/dayshirube/packs/main/catalog.json"
        self.manifest(version="1.2.0", source="dayshirube/packs/packs/hello-pack", source_catalog=url, source_sha256="ab" * 32)
        item = pack_flag.info(self.ws, "hello-pack")
        self.assertEqual(item["version"], "1.2.0")
        self.assertEqual(item["sha256"], "ab" * 32)
        self.assertEqual(item["source"], f"一覧 {url}")
        self.assertFalse(item["enabled"])

    def test_file_pack_hides_the_local_path(self):
        self.manifest(source=str(self.ws / "Downloads" / "hello.dspack"))
        item = pack_flag.info(self.ws, "hello-pack")
        self.assertEqual(item["source"], "ファイル")
        self.assertNotIn(str(self.ws), str(item))
        self.assertEqual(item["sha256"], packs.tree_hash(self.dir))

    def test_github_pack_keeps_the_repository_url(self):
        self.manifest(source="https://github.com/someone/packs/tree/HEAD/hello-pack")
        self.assertEqual(pack_flag.info(self.ws, "hello-pack")["source"], "https://github.com/someone/packs/tree/HEAD/hello-pack")

    def test_own_and_official_packs_are_not_reported(self):
        with self.assertRaises(ValueError):
            pack_flag.info(self.ws, "hello-pack")   # made here: no source
        official = next(p["id"] for p in packs.list_packs(self.ws) if p["official"])
        with self.assertRaises(ValueError):
            pack_flag.info(self.ws, official)


if __name__ == "__main__":
    unittest.main()
