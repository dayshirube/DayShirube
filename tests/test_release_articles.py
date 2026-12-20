"""Release note articles (app/releases/) and the GitHub release text made from them."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import release_articles  # noqa: E402


class ReleaseArticlesTest(unittest.TestCase):
    def test_current_version_has_articles(self):
        version = (CORE / "VERSION").read_text(encoding="utf-8").strip()
        self.assertEqual(release_articles.problems(version), [])

    def test_missing_article_and_version_are_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            words = {"title": "T", "summary": "S"}
            (root / "index.json").write_text(json.dumps([{"version": "1.0.0", "date": "2026-12-01", "ja": words, "en": words}]))
            for lang in release_articles.LANGUAGES:
                (root / lang).mkdir()
            (root / "en/1.0.0.md").write_text("Text\n\n![x](none.png)\n")
            found = "\n".join(release_articles.problems("1.1.0", root))
            for part in ("does not start with 1.1.0", "ja/1.0.0.md is missing", "no picture none.png"):
                self.assertIn(part, found)

    def test_long_articles_are_reported(self):
        lines = "\n".join(f"- Change {i}" for i in range(21))
        article = "Start\n\n" + "".join(f"## Highlight {i}\n\nText\n\n" for i in range(6)) + f"## Also new\n\n{lines}\n"
        found = "\n".join(release_articles.too_long(article, "en"))
        for part in ("6 highlights", '21 lines in "Also new"'):
            self.assertIn(part, found)
        self.assertIn("characters before the small changes", release_articles.too_long("あ" * 1501, "ja")[0])
        small = "Start\n\n## One\n\nText\n\n## Fixed\n\n" + "\n".join("- " + "x" * 200 for _ in range(20))
        self.assertEqual(release_articles.too_long(small, "en"), [])   # the folded lists do not count as text

    def test_github_text_fits_what_the_app_reads(self):
        import mac_update
        self.assertEqual(release_articles.MAX_GITHUB, mac_update.MAX_NOTES)

    def test_security_release_is_marked_for_the_app(self):
        import mac_update
        words = {"title": "T", "summary": "S"}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rows = [{"version": v, "date": "2026-12-01", "ja": words, "en": words} for v in ("1.0.2", "1.0.1", "1.0.0")]
            rows[1]["security"] = True
            for lang in release_articles.LANGUAGES:
                (root / lang).mkdir()
                for row in rows:
                    (root / lang / f"{row['version']}.md").write_text("Text\n")
            (root / "index.json").write_text(json.dumps(rows))
            self.assertEqual(release_articles.problems("1.0.2", root), [])
            text = release_articles.github_text("1.0.2", root)
            self.assertTrue(mac_update.fixes_security(text, "1.0.0"))
            self.assertFalse(mac_update.fixes_security(text, "1.0.1"))
            self.assertNotIn("dayshirube-security", release_articles.github_text("1.0.0", root))
            rows[1]["security"] = "yes"
            (root / "index.json").write_text(json.dumps(rows))
            self.assertIn("security", release_articles.problems("1.0.2", root)[0])

    def test_github_text_splits_by_language(self):
        english, japanese = release_articles.github_text("1.11.0").split("\n## 日本語\n")
        self.assertIn("Your AI can now point at the screen", english)
        self.assertIn("AI が、画面を指して話すように", japanese)
        for part in (english, japanese):
            self.assertNotIn("![", part)
            self.assertNotIn("\n## ", part)
            self.assertIn("SHA256SUMS", part.strip().split("\n\n")[-1])
            self.assertIn("/blob/v1.11.0/CHANGELOG.md", part.strip().split("\n\n")[-1])   # the app links to it by itself


if __name__ == "__main__":
    unittest.main()
