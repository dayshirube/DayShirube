"""The page shown when the browser leaves the app for an address that fails."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import lost_page  # noqa: E402


class LostPageTest(unittest.TestCase):
    def test_only_top_level_page_loads_get_the_page(self):
        html = "text/html,application/xhtml+xml,*/*;q=0.8"
        self.assertTrue(lost_page.wanted("GET", {"Accept": html, "Sec-Fetch-Dest": "document"}))
        self.assertTrue(lost_page.wanted("GET", {"Accept": html}))
        self.assertFalse(lost_page.wanted("GET", {"Accept": html, "Sec-Fetch-Dest": "iframe"}))
        self.assertFalse(lost_page.wanted("GET", {"Accept": "*/*"}))
        self.assertFalse(lost_page.wanted("POST", {"Accept": html}))
        self.assertFalse(lost_page.wanted("GET", {"Accept": html, "X-Focus": "1"}))
        self.assertFalse(lost_page.wanted("GET", {"Accept": html, "X-Bridge-Remote": "1"}))

    def test_page_has_a_way_back_and_escapes_the_reason(self):
        page = lost_page.render(400, "<script>x</script>", "ja").decode("utf-8")
        self.assertIn('href="/"', page)
        self.assertIn("DayShirube に戻る", page)
        self.assertNotIn("<script>x</script>", page)
        self.assertIn("&lt;script&gt;x&lt;/script&gt;", page)
        self.assertIn("Back to DayShirube", lost_page.render(404, "", "en").decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
