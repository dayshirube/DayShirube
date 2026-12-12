"""Bookmarks and history of the right-panel Web (tools/web_library.py)."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import web_library as wl


class WebLibraryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.data, self.gen = root / "data", root / ".bridge"
        self.data.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def do(self, **req):
        return wl.change(self.data, self.gen, req)

    def test_bookmark_add_rename_remove(self):
        r = self.do(action="bookmark", url="https://example.com/a", title="  A  page ")
        self.assertEqual([(b["url"], b["title"]) for b in r["bookmarks"]], [("https://example.com/a", "A page")])
        r = self.do(action="bookmark", url="https://example.com/a", title="Renamed")
        self.assertEqual(len(r["bookmarks"]), 1)
        self.assertEqual(r["bookmarks"][0]["title"], "Renamed")
        self.assertIn("bookmarks:", (self.data / "bookmarks.yaml").read_text(encoding="utf-8"))
        r = self.do(action="unbookmark", url="https://example.com/a")
        self.assertEqual(r["bookmarks"], [])

    def test_history_dedupes_and_keeps_newest_first(self):
        self.do(action="visit", url="https://example.com/1", title="One")
        self.do(action="visit", url="https://example.com/2", title="Two")
        r = self.do(action="visit", url="https://example.com/1", title="")
        self.assertEqual([h["url"] for h in r["history"]], ["https://example.com/1", "https://example.com/2"])
        self.assertEqual(r["history"][0]["title"], "One")   # an empty title keeps the old one
        r = self.do(action="forget", url="https://example.com/2")
        self.assertEqual(len(r["history"]), 1)
        self.assertEqual(self.do(action="clear_history")["history"], [])

    def test_history_is_capped(self):
        for i in range(wl.MAX_HISTORY + 5):
            self.do(action="visit", url=f"https://example.com/{i}")
        self.assertEqual(len(wl.load_history(self.gen)), wl.MAX_HISTORY)

    def test_rejects_other_schemes_and_unknown_actions(self):
        for bad in ("javascript:alert(1)", "file:///etc/passwd", "https://user:pw@example.com/", "", None, "x" * 5000):
            with self.assertRaises(ValueError):
                self.do(action="bookmark", url=bad)
        with self.assertRaises(ValueError):
            self.do(action="drop_all")

    def test_hand_edited_file_is_read_safely(self):
        (self.data / "bookmarks.yaml").write_text("bookmarks:\n  - url: https://ok.example/\n  - url: ftp://no.example/\n  - just text\n", encoding="utf-8")
        self.assertEqual([b["url"] for b in wl.load_bookmarks(self.data)], ["https://ok.example/"])
        (self.data / "bookmarks.yaml").write_text("bookmarks: [", encoding="utf-8")
        self.assertEqual(wl.load_bookmarks(self.data), [])


if __name__ == "__main__":
    unittest.main()
