"""パックの系譜（tools/pack_lineage.py）: 版の履歴・置き場の based_on・派生の公開範囲。"""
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
import pack_lineage  # noqa: E402
import packs  # noqa: E402


class PackLineage(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.ws = self.tmp / "ws"
        shutil.copytree(CORE / "template" / "workspace", self.ws)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_history_from_changelog(self):
        text = "# 変更履歴\n\n## 1.2.0 — 2026-12-05\n\n- 欄の順番を変えられる\n- 定番の操作をアイコンに\n\n## v1.1.0 (2026-12-02)\n- 初版\n## 0.9\n本文は読まない\n"
        self.assertEqual(pack_lineage.parse_history(text), [
            {"version": "1.2.0", "date": "2026-12-05", "notes": ["欄の順番を変えられる", "定番の操作をアイコンに"]},
            {"version": "1.1.0", "date": "2026-12-02", "notes": ["初版"]},
            {"version": "0.9", "date": "", "notes": []}])

    def test_every_official_pack_lists_its_current_version(self):
        for p in packs.list_packs(self.ws):
            if p["official"]:
                self.assertTrue(p["history"], p["id"])
                self.assertEqual(p["history"][0]["version"], p["version"], p["id"])
                self.assertEqual(p["sharing"], "open", p["id"])

    def test_catalog_entries_carry_lineage(self):
        url = "https://author.example.com/catalog.json"
        data = {"packs": [
            {"id": "warm-reading", "name": "あたたかい読書", "version": "1.0.0", "kind": "customization", "sharing": "open",
             "based_on": {"id": "reading-log", "source": "official", "version": "1.2.0", "mode": "values"},
             "history": [{"version": "1.0.0", "date": "2026-12-05", "notes": ["最初の版", 3]}, {"version": "../x"}]},
            {"id": "odd", "name": "形の違う元", "version": "1", "kind": "script",
             "based_on": {"id": "x", "source": "catalog", "catalog": "http://plain.example.com/c.json"}},
        ]}
        with mock.patch.object(pack_catalog, "_read", return_value=data):
            pack_catalog.set_catalogs(self.ws, [url])
            items = {x["id"]: x for x in pack_catalog.listing(self.ws)["packs"]}
        warm = items["warm-reading"]
        self.assertEqual(warm["based_on"], {"id": "reading-log", "source": "official", "mode": "values", "version": "1.2.0"})
        self.assertEqual(warm["sharing"], "open")
        self.assertEqual(warm["kind"], "customization")
        self.assertEqual(warm["history"], [{"version": "1.0.0", "date": "2026-12-05", "notes": ["最初の版"]}])
        self.assertIsNone(items["odd"]["based_on"])
        self.assertEqual(items["odd"]["sharing"], "personal")
        self.assertEqual(items["odd"]["kind"], "pack")

    def test_set_sharing_only_for_own_packs(self):
        d = packs.local_root(self.ws) / "my-pack"
        d.mkdir(parents=True)
        (d / "pack.yaml").write_text("id: my-pack\nname: 自分のパック\nversion: '1'\n", encoding="utf-8")
        self.assertEqual(packs.packs_by_id(self.ws)["my-pack"]["sharing"], "personal")
        pack_lineage.set_sharing(self.ws, "my-pack", "open")
        self.assertEqual(yaml.safe_load((d / "pack.yaml").read_text(encoding="utf-8"))["sharing"], "open")
        self.assertEqual(packs.packs_by_id(self.ws)["my-pack"]["sharing"], "open")
        with self.assertRaises(ValueError):
            pack_lineage.set_sharing(self.ws, "my-pack", "anyone")
        with self.assertRaises(ValueError):
            pack_lineage.set_sharing(self.ws, "reading-log", "personal")   # 公式は手元に無い
        (d / "pack.yaml").write_text("id: my-pack\nname: 受け取った\nversion: '1'\nsource: owner/repo\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "作者が決めます"):
            pack_lineage.set_sharing(self.ws, "my-pack", "open")

    def test_publish_check(self):
        pack_lineage.check_publish({}, True, "公式")
        pack_lineage.check_publish({"sharing": "open"}, False, "誰か")
        with self.assertRaisesRegex(ValueError, "許可していません"):
            pack_lineage.check_publish({}, False, "誰か")
        self.assertTrue(pack_lineage.official_catalog({"author": "DayShirube", "source": "dayshirube/packs/packs/hello"}))
        self.assertFalse(pack_lineage.official_catalog({"author": "DayShirube", "source": "someone/packs/hello"}))


if __name__ == "__main__":
    unittest.main()
