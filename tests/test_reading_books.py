"""Book search: candidates from Open Library, and covers only from its hosts (nothing is sent)."""
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import reading_books

OPENLIBRARY = {"docs": [
    {"key": "/works/OL1W", "title": "Norwegian Wood", "author_name": ["村上春樹"], "isbn": ["0099448823", "9784061848931"],
     "cover_i": 42, "number_of_pages_median": 389, "first_publish_year": 1987, "publisher": ["講談社"]},
    {"key": "/works/OL2W", "title": "架空の随筆", "author_name": ["筆者"], "isbn": [], "number_of_pages_median": 0},
]}


class ReadingBooks(unittest.TestCase):
    def setUp(self):
        reading_books._cache.clear()
        reading_books._next_openlibrary = 0.0

    def test_isbn_and_names(self):
        self.assertEqual(reading_books.isbn_of("ISBN978-4-06-184893-1"), "9784061848931")
        self.assertEqual(reading_books.isbn_of("4-06-184893-x"), "406184893X")
        self.assertEqual(reading_books.isbn_of("12345"), "")

    def test_title_search_asks_open_library_only(self):
        with patch.object(reading_books, "_fetch", return_value=OPENLIBRARY) as calls:
            result = reading_books.search("ノルウェイの森")
            self.assertEqual(reading_books.search(" ノルウェイの森 "), result, "the same question is answered from the cache")
        self.assertEqual(calls.call_count, 1)
        self.assertTrue(calls.call_args.args[0].startswith("https://openlibrary.org/search.json?"))
        first, second = result["candidates"]
        self.assertEqual((first["title"], first["author"], first["publisher"], first["published"], first["totalPages"], first["isbn"]),
                         ("Norwegian Wood", "村上春樹", "講談社", "1987", 389, "9784061848931"))
        self.assertEqual(first["coverUrl"], "https://covers.openlibrary.org/b/id/42-M.jpg")
        self.assertEqual((second["title"], second["totalPages"], second["isbn"]), ("架空の随筆", None, ""))

    def test_nothing_found_is_not_offline(self):
        with patch.object(reading_books, "_fetch", return_value={"docs": []}):
            found = reading_books.search("978-4-06-184893-1")
        self.assertEqual((found["status"], found["candidates"]), ("ok", []))
        with patch.object(reading_books, "_fetch", side_effect=OSError("offline")) as calls:
            for _ in range(2):   # a failure is not cached
                self.assertEqual(reading_books.search("別の本"), {"status": "unavailable", "candidates": []})
        self.assertEqual(calls.call_count, 2)
        with self.assertRaises(ValueError):
            reading_books.search(" ")

    def test_cover_only_from_allowed_hosts_and_real_images(self):
        for url in ("http://covers.openlibrary.org/b/id/1-M.jpg", "https://example.com/a.jpg", "https://cover.openbd.jp/a.jpg"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                reading_books.fetch_cover(url)
        def opened(body, final="https://ia800505.us.archive.org/view"):
            response = MagicMock()
            response.__enter__.return_value = response
            response.geturl.return_value = final
            response.read.return_value = body
            return response
        jpeg = b"\xff\xd8\xff" + b"\0" * 400
        with patch.object(reading_books, "urlopen", return_value=opened(jpeg)):
            self.assertTrue(reading_books.fetch_cover("https://covers.openlibrary.org/b/id/1-M.jpg").startswith("data:image/jpeg;base64,"))
        for body, final in ((b"<html>" + b"\0" * 400, "https://covers.openlibrary.org/x"), (jpeg, "https://evil.example/x")):
            with self.subTest(final=final), patch.object(reading_books, "urlopen", return_value=opened(body, final)), self.assertRaises(ValueError):
                reading_books.fetch_cover("https://covers.openlibrary.org/b/id/1-M.jpg")


if __name__ == "__main__":
    unittest.main()
