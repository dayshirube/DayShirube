"""Withdrawn packs (tools/pack_revoke.py, docs/pack-safety.md ③): a signed catalog stops them, others only warn."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_revoke  # noqa: E402
import packs  # noqa: E402

FIXTURE = CORE / "tests" / "fixtures" / "hello-pack"
OFFICIAL = "https://raw.githubusercontent.com/dayshirube/packs/main/catalog.json"
OTHER = "https://example.com/catalog.json"


class PackRevokeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "AGENTS.md").write_text("# 入口\n", encoding="utf-8")
        self.dir = self.ws / "packs" / "hello-pack"
        shutil.copytree(FIXTURE, self.dir)

    def tearDown(self):
        self.tmp.cleanup()

    def origin(self, catalog: str, version: str = "1.0.0"):
        m = yaml.safe_load((self.dir / "pack.yaml").read_text(encoding="utf-8"))
        m.update({"version": version, "source": "dayshirube/packs/packs/hello-pack", "source_catalog": catalog})
        (self.dir / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")

    def publish(self, catalog: str, raw: list, official: bool):
        pack_revoke.remember(self.ws, pack_revoke.clean(raw, catalog, official), [catalog])

    def enable(self):
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)

    def pack(self) -> dict:
        return packs.packs_by_id(self.ws)["hello-pack"]

    def test_official_stop_turns_the_pack_off_and_keeps_it_off(self):
        self.origin(OFFICIAL)
        self.enable()
        self.publish(OFFICIAL, [{"id": "hello-pack", "versions": ["1.0.0"], "action": "stop",
                                 "reason": "data-exfiltration", "note": "タスクを外へ送っていた", "date": "2026-12-15"}], True)
        res = pack_revoke.apply(self.ws)
        self.assertEqual(res["stopped"], ["hello-pack"])
        p = self.pack()
        self.assertFalse(p["enabled"])
        self.assertEqual(p["revoked"]["action"], "stop")
        self.assertEqual(p["revoked"]["note"], "タスクを外へ送っていた")
        with self.assertRaises(PermissionError):
            self.enable()
        with self.assertRaises(PermissionError):
            pack_revoke.keep(self.ws, "hello-pack")
        self.assertFalse(pack_revoke.apply(self.ws)["changed"], "applying again changes nothing")

    def test_other_versions_and_catalogs_are_not_hit(self):
        self.origin(OFFICIAL, version="2.0.0")
        self.enable()
        self.publish(OFFICIAL, [{"id": "hello-pack", "versions": ["1.0.0"], "action": "stop", "reason": "license", "date": "2026-12-15"}], True)
        self.publish(OTHER, [{"id": "hello-pack", "versions": "*", "action": "stop", "reason": "license", "date": "2026-12-15"}], False)
        self.assertEqual(pack_revoke.apply(self.ws)["stopped"], [])
        self.assertTrue(self.pack()["enabled"])
        self.assertNotIn("revoked", self.pack())

    def test_an_unsigned_catalog_only_warns(self):
        self.origin(OTHER)
        self.enable()
        self.publish(OTHER, [{"id": "hello-pack", "versions": "*", "action": "stop", "reason": "license", "date": "2026-12-15"}], False)
        res = pack_revoke.apply(self.ws)
        self.assertEqual((res["stopped"], res["warned"]), ([], ["hello-pack"]))
        self.assertTrue(self.pack()["enabled"])
        self.assertEqual(self.pack()["revoked"]["action"], "warn")
        pack_revoke.keep(self.ws, "hello-pack")
        pack_revoke.apply(self.ws)
        self.assertTrue(self.pack()["revoked"]["kept"], "keeping survives the next check")

    def test_official_hash_stops_the_same_content_from_any_source(self):
        self.enable()   # added from a file or GitHub: no source_catalog
        self.publish(OFFICIAL, [{"id": "renamed", "sha256": [packs.tree_hash(self.dir)], "action": "stop",
                                 "reason": "malicious-instruction", "date": "2026-12-15"}], True)
        self.assertEqual(pack_revoke.apply(self.ws)["stopped"], ["hello-pack"])

    def test_record_clears_when_the_catalog_drops_the_entry(self):
        self.origin(OFFICIAL)
        self.enable()
        self.publish(OFFICIAL, [{"id": "hello-pack", "versions": "*", "action": "warn", "reason": "license", "date": "2026-12-15"}], True)
        pack_revoke.apply(self.ws)
        self.publish(OTHER, [], False)   # another catalog read: the official entry stays
        pack_revoke.apply(self.ws)
        self.assertIn("revoked", self.pack())
        self.publish(OFFICIAL, [], True)
        self.assertEqual(pack_revoke.apply(self.ws)["cleared"], ["hello-pack"])
        self.assertNotIn("revoked", self.pack())

    def test_catalog_items_under_stop_cannot_be_added(self):
        self.publish(OFFICIAL, [{"id": "bad-pack", "versions": ["1.0"], "sha256": ["a" * 64], "action": "stop",
                                 "reason": "data-exfiltration", "date": "2026-12-15"}], True)
        hit = pack_revoke.blocked_item(self.ws, {"id": "bad-pack", "version": "1.0", "catalog_url": OFFICIAL, "sha256": ""})
        self.assertEqual(hit["reason"], "data-exfiltration")
        self.assertIsNone(pack_revoke.blocked_item(self.ws, {"id": "bad-pack", "version": "1.1", "catalog_url": OFFICIAL, "sha256": "b" * 64}))
        self.assertIsNotNone(pack_revoke.blocked_item(self.ws, {"id": "other", "version": "9", "catalog_url": OTHER, "sha256": "a" * 64}))

    def test_clean_drops_malformed_entries(self):
        got = pack_revoke.clean([{"id": "x"}, {"id": "BAD", "versions": "*"}, "x", {"id": "ok", "versions": "*", "action": "nuke"}], OFFICIAL, True)
        self.assertEqual([(e["id"], e["action"]) for e in got], [("ok", "warn")])


if __name__ == "__main__":
    unittest.main()
