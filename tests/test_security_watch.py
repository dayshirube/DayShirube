import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import packs
import security_watch as watch


class SecurityWatchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        self.lock = threading.Lock()
        self.start = dt.datetime(2026, 12, 1, tzinfo=dt.timezone.utc)
        self.job = dict(id="monitor", assetId="portal", eco="PyPI", name="public-demo", version="1.0", hours=24, enabled=True, revision="r1")
        self.state = dict(schema=1, assets=[{"id": "portal"}], watches=[self.job], findings=[])
        folder = self.ws / "packs" / watch.PACK
        folder.mkdir(parents=True)
        self.manifest = folder / "pack.yaml"
        self.manifest.write_text("id: security-watch\npermissions: [network, records, osv-watch]\nnetwork: [https://api.osv.dev]\n")
        (self.ws / "data").mkdir()
        self.enabled = self.ws / "data" / "packs.yaml"
        self.enabled.write_text("enabled: [security-watch]\n")
        self.save()

    def save(self):
        packs.store(self.ws, watch.PACK, self.state, write=True)

    def tick(self, hours, rows, notes=()):
        lookup = Mock(return_value=(rows, list(notes)))
        written = watch.tick(self.ws, self.lock, now=self.start + dt.timedelta(hours=hours), lookup=lookup)
        return written, lookup.call_count

    def record(self):
        return packs.store(self.ws, watch.PACK, group=watch.GROUP, key="monitor")

    def test_schedule_retry_restart_and_unread_results(self):
        self.assertEqual(self.tick(0, {"A": {"id": "A"}}), (1, 1))
        first = self.record()["index"]
        self.assertEqual(first["next"], "2026-12-02T00:00:00.000Z")
        self.assertEqual(self.tick(23, {}), (0, 0))
        self.assertEqual(self.tick(24, {}, ["unavailable"]), (1, 1))
        failed = self.record()
        self.assertEqual(failed["index"]["status"], "failed")
        self.assertIsNone(failed["index"]["count"])
        self.assertEqual(failed["index"]["lastGood"], first["at"])
        self.assertEqual(failed["index"]["next"], "2026-12-02T01:00:00.000Z")
        self.assertIn("A", failed["pending"])
        self.assertEqual(self.tick(24.5, {}), (0, 0))
        self.assertEqual(self.tick(25, {"B": {"id": "B"}}, ["partial"]), (1, 1))
        self.assertEqual(self.record()["index"]["status"], "partial")
        self.assertEqual(set(self.record()["pending"]), {"A", "B"})
        self.job["appliedAt"] = self.record()["index"]["at"]
        self.state["findings"].append({"phase": "対応中"})
        self.save()
        # 再起動相当。止まっていた期間の全回数を連続照会しない。
        self.assertEqual(self.tick(24 * 10, {}), (1, 1))
        self.assertEqual(self.record()["pending"], {})
        self.assertEqual(self.record()["index"]["count"], 0)
        self.assertEqual(packs.store(self.ws, watch.PACK)["findings"], [{"phase": "対応中"}])
        self.assertEqual(self.tick(24 * 10, {}), (0, 0))
        self.job.update(revision="r2", hours=168)
        self.save()
        self.assertEqual(self.tick(241, {}), (1, 1))
        self.assertEqual(self.tick(241 + 167, {}), (0, 0))
        self.assertEqual(self.tick(241 + 168, {}), (1, 1))

    def test_cancellation_before_and_during_requests(self):
        self.state["watches"].append(dict(self.job, id="other"))
        self.save()
        def cancel(_):
            for j in self.state["watches"]:
                j.update(enabled=False, revision="cancelled")
            self.save()
            return {"A": {"id": "A"}}, []
        lookup = Mock(side_effect=cancel)
        self.assertEqual(watch.tick(self.ws, self.lock, now=self.start, lookup=lookup), 0)
        self.assertEqual(lookup.call_count, 1)
        self.assertIsNone(self.record())
        self.assertEqual(self.tick(1, {}), (0, 0))

    def test_only_enabled_pack_and_valid_exact_scope(self):
        for fields in ({"version": "^1"}, {"version": "1.x"}, {"name": "https://example.com/key"}, {"eco": "anything"},
                       {"assetId": "missing"}, {"assetId": []}, {"hours": 1}, {"enabled": False}, {"id": "../other"}):
            with self.subTest(fields=fields):
                self.state["watches"] = [dict(self.job, **fields)]
                self.save()
                self.assertEqual(self.tick(0, {}), (0, 0))
        self.state["watches"] = [self.job]
        self.save()
        self.manifest.write_text("id: security-watch\npermissions: [network, records]\nnetwork: [https://api.osv.dev]\n")
        self.assertEqual(self.tick(0, {}), (0, 0))
        self.enabled.write_text("enabled: []\n")
        self.assertEqual(self.tick(0, {}), (0, 0))

    def test_paginated_public_evidence_and_incomplete_response(self):
        vector = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"
        affected = {"package": {"name": "Public_Demo", "ecosystem": "PyPI"}, "severity": [{"type": "CVSS_V3", "score": vector}],
                    "database_specific": {"cwe_ids": ["CWE-400"]}, "ranges": [{"type": "ECOSYSTEM", "events": [{"fixed": "1.0.1"}]}]}
        page = {"vulns": [{"id": "DEMO-1", "summary": "advisory", "details": "excluded-prose", "affected": [
            affected, dict(affected, package={"name": "other", "ecosystem": "PyPI"})], "references": [
            {"type": "ADVISORY", "url": "https://example.org/notice"}]}, {"id": "OLD", "withdrawn": "2020-01-01"}], "next_page_token": "two"}
        fetch = Mock(side_effect=[page, {}])
        rows, notes = watch.query(self.job, fetch)
        self.assertEqual(notes, [])
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(fetch.call_args.args[0], {"package": {"name": "public-demo", "ecosystem": "PyPI"}, "version": "1.0", "page_token": "two"})
        self.assertEqual(set(rows), {"DEMO-1"})
        item = rows["DEMO-1"]
        self.assertNotIn("excluded-prose", json.dumps(item))
        self.assertEqual(len(item["affected"]), 1)
        self.assertEqual(item["affected"][0]["database_specific"]["cwe_ids"], ["CWE-400"])
        self.assertEqual(item["affected"][0]["severity"][0]["score"], vector)
        self.assertEqual(item["affected"][0]["ranges"][0]["events"], [{"fixed": "1.0.1"}])
        self.assertEqual(item["references"][0]["url"], "https://example.org/notice")
        for second_page in (page, {"vulns": None}, {"next_page_token": 0}):
            partial, notes = watch.query(self.job, Mock(side_effect=[page, second_page]))
            self.assertEqual(set(partial), {"DEMO-1"})
            self.assertTrue(notes)

    def test_oversize_does_not_displace_unread_evidence(self):
        self.tick(0, {"A": {"id": "A"}})
        self.tick(24, {"B": {"id": "B", "summary": "b" * packs.STORE_MAX}})
        record = self.record()
        self.assertEqual(set(record["pending"]), {"A"})
        self.assertEqual(record["index"]["status"], "failed")
        self.assertIn("保存上限", record["notes"][0])
