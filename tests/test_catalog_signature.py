"""署名済みの一覧とオフラインの控えを同じ条件で検証する。"""
import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import catalog_signature
import pack_catalog


class SignedCatalog(unittest.TestCase):
    def test_fetch_cache_and_reject_modified_catalog(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ws = root / "workspace"
            official = {"packs": [{"id": "demo", "source": "dayshirube/packs/packs/demo",
                                   "ref": "a" * 40, "sha256": "c" * 64}]}
            key = root / "private.pem"
            subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:3072",
                            "-out", key], check=True, capture_output=True)
            subprocess.run(["openssl", "pkey", "-in", key, "-pubout", "-out", root/"official.pem"], check=True)
            sig = catalog_signature.openssl("dgst", "-sha256", "-sign", key, data=catalog_signature.message(official))
            signed = base64.b64encode(sig.stdout)
            (root/"catalog.json.sig").write_text("")
            with patch.object(catalog_signature, "TRUST", root), patch.object(pack_catalog, "_read", return_value=official), \
                    patch.object(pack_catalog, "_read_bytes", return_value=signed):
                self.assertTrue(pack_catalog.listing(ws)["catalogs"][0]["verified"])
                self.assertTrue(pack_catalog.listing(ws, refresh=False)["catalogs"][0]["verified"])
                verified = json.loads(json.dumps(official))
                official["packs"][0]["version"] = "changed"
                # 署名の無い新しい一覧は使わず、前回確かめた一覧を出す
                got = pack_catalog.listing(ws)
                self.assertEqual([x["version"] for x in got["packs"]], [""])
                self.assertIn("署名の確認待ち", got["catalogs"][0]["notice"])
                self.assertIsNone(got["catalogs"][0]["error"])
                current = {"id": "demo", "source": "dayshirube/packs/packs/demo"}
                entry = pack_catalog._update_entry(got, current)
                self.assertEqual((entry["ref"], entry["sha256"]), ("a" * 40, "c" * 64))
                # 控えが無ければ止める（エラーではなくお知らせ）
                fresh = root / "fresh"
                got = pack_catalog.listing(fresh)
                self.assertEqual(got["packs"], [])
                self.assertIn("止めています", got["catalogs"][0]["notice"])
                with self.assertRaises(ValueError):
                    pack_catalog._update_entry(got, current)
                self.assertEqual(json.loads((ws/".bridge/pack-catalog.json").read_text())["raw"][pack_catalog.OFFICIAL], verified)
                cache = ws/".bridge/pack-catalog.json"
                doc = json.loads(cache.read_text())
                doc["raw"][pack_catalog.OFFICIAL] = official
                cache.write_text(json.dumps(doc))
                self.assertEqual(pack_catalog.listing(ws, refresh=False)["packs"], [])


class CatalogSerial(unittest.TestCase):
    """A signed catalog older than one seen before is refused (no rollback to before a revocation)."""

    def test_older_signed_catalog_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ws = root / "workspace"
            key = root / "private.pem"
            subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:3072",
                            "-out", key], check=True, capture_output=True)
            subprocess.run(["openssl", "pkey", "-in", key, "-pubout", "-out", root/"official.pem"], check=True)
            (root/"catalog.json.sig").write_text("")

            def signed(cat):
                sig = catalog_signature.openssl("dgst", "-sha256", "-sign", key, data=catalog_signature.message(cat))
                return base64.b64encode(sig.stdout)

            def entry(version):
                return {"id": "demo", "version": version, "source": "dayshirube/packs/packs/demo", "ref": "a" * 40, "sha256": "c" * 64}

            old = {"serial": 1, "packs": [entry("1.0.0")]}
            new = {"serial": 2, "packs": [entry("1.0.1")], "revoked": [{"id": "demo", "versions": ["1.0.0"], "action": "stop",
                                                                      "reason": "data-exfiltration", "date": "2026-12-15"}]}

            def listing(cat):
                with patch.object(catalog_signature, "TRUST", root), patch.object(pack_catalog, "_read", return_value=cat), \
                        patch.object(pack_catalog, "_read_bytes", return_value=signed(cat)):
                    return pack_catalog.listing(ws)

            self.assertEqual([x["version"] for x in listing(old)["packs"]], ["1.0.0"])
            self.assertEqual([x["version"] for x in listing(new)["packs"]], ["1.0.1"])
            got = listing(old)   # properly signed, but older than serial 2
            self.assertEqual([x["version"] for x in got["packs"]], ["1.0.1"])
            self.assertIn("古い", got["catalogs"][0]["notice"])
            self.assertEqual(json.loads((ws/".bridge/pack-catalog.json").read_text())["official_serial"], 2)
            # Without the newer copy, nothing is shown rather than the older catalog
            cache = ws/".bridge/pack-catalog.json"
            doc = json.loads(cache.read_text())
            doc["raw"] = {}
            cache.write_text(json.dumps(doc))
            got = listing(old)
            self.assertEqual(got["packs"], [])
            self.assertFalse(got["catalogs"][0].get("verified"))
            # A catalog without a number (before serials) still works on a fresh install
            fresh = {"packs": [entry("0.9.0")]}
            ws = root / "fresh"
            self.assertEqual([x["version"] for x in listing(fresh)["packs"]], ["0.9.0"])
