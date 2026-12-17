"""A catalog download that is cut off midway must not be parsed as if it were complete."""
import io
import json
import sys
import tempfile
import unittest
from http.client import IncompleteRead
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_catalog

URL = "https://example.com/catalog.json"
FULL = json.dumps({"name": "Example", "packs": [{"id": "sample-pack", "name": "Sample", "version": "1.0.0"}]}).encode()


class Reply(io.BytesIO):
    def __init__(self, body, size=None):
        super().__init__(body)
        self.headers = {} if size is None else {"Content-Length": str(size)}


class Broken(Reply):
    def read(self, *_):
        raise IncompleteRead(b"{")


def cut():
    return Reply(FULL[:30], len(FULL))


class CatalogDownloadTest(unittest.TestCase):
    def fetch(self, *replies):
        return patch.object(pack_catalog.urllib.request, "urlopen", side_effect=list(replies))

    def test_retries_once_after_a_cut(self):
        for first in (cut(), Broken(b"")):
            with self.subTest(type(first).__name__), self.fetch(first, Reply(FULL, len(FULL))) as send:
                self.assertEqual(pack_catalog._read_bytes(URL), FULL)
                self.assertEqual(send.call_count, 2)

    def test_second_cut_is_a_connection_error(self):
        with self.fetch(cut(), cut()), self.assertRaises(ConnectionError):
            pack_catalog._read_bytes(URL)

    def test_body_without_length_is_accepted(self):
        with self.fetch(Reply(FULL)) as send:
            self.assertEqual(pack_catalog._read_bytes(URL), FULL)
            self.assertEqual(send.call_count, 1)

    def test_too_large_is_not_reported_as_a_cut(self):
        with self.fetch(Reply(b"x" * 50, 50)) as send, self.assertRaises(ValueError):
            pack_catalog._read_bytes(URL, 10)
        self.assertEqual(send.call_count, 1)

    def test_listing_falls_back_to_the_saved_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "data").mkdir()
            (ws / "data" / "packs.yaml").write_text(f"catalogs:\n  - {URL}\n", encoding="utf-8")
            with self.fetch(Reply(FULL, len(FULL))):
                self.assertFalse(pack_catalog.listing(ws)["cached"])
            with self.fetch(cut(), cut()):
                again = pack_catalog.listing(ws)
            self.assertTrue(again["cached"])
            self.assertEqual([p["id"] for p in again["packs"]], ["sample-pack"])
            self.assertIn("前回の一覧", again["catalogs"][0]["error"])


if __name__ == "__main__":
    unittest.main()
