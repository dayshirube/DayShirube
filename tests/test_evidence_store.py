"""Ensure generic pack writes cannot erase or forge retained evidence."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import packs


class EvidenceStoreTest(unittest.TestCase):
    def test_evidence_is_read_only_from_screen(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(
                packs, "enabled_packs", return_value=[dict(id="bookkeeping", permissions=["records"])]):
            ws = Path(tmp)
            path = ws / "data/pack-store/bookkeeping/group-evidence/2027-01.json"
            path.parent.mkdir(parents=True)
            old = {"items": [{"id": "example", "retain_until": "2035-03-15"}]}
            path.write_text(json.dumps(old))
            args = dict(group="evidence", key="2027-01")
            self.assertEqual(packs.store(ws, "bookkeeping", **args), old)
            for value in (None, {}, {"items": []}):
                with self.assertRaises(PermissionError):
                    packs.store(ws, "bookkeeping", value, True, **args)
            self.assertEqual(json.loads(path.read_text()), old)
