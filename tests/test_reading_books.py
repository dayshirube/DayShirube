"""本探し: Open Library の候補を openBD の日本語の書誌で補い、表紙は許可した取得先の画像だけを取り込む（通信はしない）。"""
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
OPENBD = [{
    "summary": {"title": "ノルウェイの森 : 上", "publisher": "講談社", "pubdate": "198709", "cover": "https://example.com/x.jpg"},
    "onix": {"DescriptiveDetail": {"Contributor": [{"PersonName": {"content": "村上, 春樹, 1949-"}}],
                                   "Extent": [{"ExtentType": "11", "ExtentValue": "302"}]}},
    "hanmoto": {"reviews": [{"source": "架空新聞", "reviewer": "評者", "appearance": "1987-10-01", "link": "http://insecure"}]},
}]


class ReadingBooks(unittest.TestCase):
    def setUp(self):
        reading_books._cache.clear()
        reading_books._next_openlibrary = 0.0

    def test_isbn_and_names(self):
        self.assertEqual(reading_books.isbn_of("ISBN978-4-06-184893-1"), "9784061848931")
        self.assertEqual(reading_books.isbn_of("4-06-184893-x"), "406184893X")
        self.assertEqual(reading_books.isbn_of("12345"), "")
        self.assertEqual(reading_books._person("岸見, 一郎, 1956-"), "岸見一郎")
        self.assertEqual(reading_books._person("Clear, James"), "James Clear")

    def test_title_search_prefers_japanese_bibliography(self):
        def fetch(url, **_):
            return OPENBD if "openbd" in url else OPENLIBRARY
        with patch.object(reading_books, "_fetch", side_effect=fetch) as calls:
            result = reading_books.search("ノルウェイの森")
            self.assertEqual(reading_books.search(" ノルウェイの森 "), result, "同じ問い合わせは控えから返す")
        self.assertEqual(calls.call_count, 2)
        first, second = result["candidates"]
        self.assertEqual((first["title"], first["author"], first["publisher"], first["published"], first["totalPages"], first["isbn"]),
                         ("ノルウェイの森", "村上春樹", "講談社", "1987-09", 302, "9784061848931"))
        self.assertEqual(first["coverUrl"], "https://covers.openlibrary.org/b/id/42-M.jpg", "許可していない表紙の URL は使わない")
        self.assertEqual(first["pressReviews"], [{"source": "架空新聞", "reviewer": "評者", "date": "1987-10-01", "link": ""}])
        self.assertEqual((second["title"], second["totalPages"], second["isbn"]), ("架空の随筆", None, ""))

    def test_isbn_found_only_in_openbd_and_offline(self):
        def fetch(url, **_):
            return OPENBD if "openbd" in url else {"docs": []}
        with patch.object(reading_books, "_fetch", side_effect=fetch):
            result = reading_books.search("978-4-06-184893-1")
        self.assertEqual([c["title"] for c in result["candidates"]], ["ノルウェイの森"])
        with patch.object(reading_books, "_fetch", side_effect=OSError("offline")):
            self.assertEqual(reading_books.search("別の本"), {"status": "unavailable", "candidates": []})
        with self.assertRaises(ValueError):
            reading_books.search(" ")

    def test_cover_only_from_allowed_hosts_and_real_images(self):
        for url in ("http://covers.openlibrary.org/b/id/1-M.jpg", "https://example.com/a.jpg"):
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
