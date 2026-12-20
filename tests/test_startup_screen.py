"""The startup mark is written out in three pages, because it has to show before any script or server is ready."""
import re
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))


def read(name):
    return (APP / name).read_text(encoding="utf-8")


class StartupScreen(unittest.TestCase):
    def test_the_mark_is_the_same_everywhere(self):
        marks = {name: re.sub(r"\s+", " ", re.search(r'<div class="startup".*?</div>\s*<script>.*?</script>', read(name), re.S).group(0))
                 for name in ("app/index.html", "app/m.html", "app/startup.html")}
        self.assertEqual(len(set(marks.values())), 1, "copy the change to all three pages")

    def test_it_needs_nothing_that_loads_later(self):
        page = read("app/startup.html")
        self.assertEqual(re.findall(r'(?:src|href)="([^"]+)"', page), ["startup.css"])
        self.assertNotIn("@import", read("app/startup.css"))
        html = read("app/index.html")
        self.assertLess(html.index('<script src="js/core/loading.js">'), html.index("<script defer"))

    def test_phone_and_dev_app_get_the_files(self):
        import remote
        self.assertIn("/startup.css", remote.ALLOW_GET)
        self.assertIn('"startup.html", "startup.css"', read("tools/dev_app.py"))
        self.assertIn("/bridge/app/startup.html", read("tools/mac_desktop/DayShirube.swift"))

    def test_windows_app_shows_the_same_page(self):
        source = read("tools/windows_desktop/StartupCover.cs")
        self.assertIn('"app", "startup.html"', source)
        self.assertIn('source / "StartupCover.cs"', read("tools/windows_app.py"))   # the compiler gets a fixed list of files
        css = read("app/startup.css")
        for color in re.findall(r"FromArgb\(0x(..), 0x(..), 0x(..)\)", source):   # no flash before the page is drawn
            self.assertIn("#" + "".join(color), css)
        self.assertIn('id="startup"', read("app/startup.html"))
        self.assertIn("getElementById('startup')", source)


if __name__ == "__main__":
    unittest.main()
