"""パックの点検の助言（tools/pack_lint.py）: 文字の大きさを px のまま書いた所を知らせる。"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_lint  # noqa: E402


class PxFontTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, rel, text):
        f = self.d / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8")

    def test_finds_px_in_css_and_style_blocks(self):
        self.write("a.css", ".x { font-size: 13px; }\n.y { font: 600 12px/1.4 var(--font); }\n.z { padding: 12px; }\n")
        self.write("index.html", "<p style=\"font-size:9px\">本文</p>\n<style>\n.t { font-size: 14px }\n</style>\n")
        got = pack_lint.px_font_warnings(self.d)
        self.assertEqual(len(got), 2)
        self.assertIn("a.css", got[0]); self.assertIn("2 行", got[0]); self.assertIn("1・2 行目", got[0])
        self.assertIn("index.html", got[1]); self.assertIn("1 行", got[1]); self.assertIn("3 行目", got[1])   # <style> の外は見ない

    def test_scaled_fixed_and_docs_are_quiet(self):
        self.write("a.css", ".x { font-size: calc(13px * var(--fs, 1)); }\n.y { font: 600 calc(12px * var(--fs, 1))/1.4 var(--font); }\n"
                            ".p { font-size: 10px; } /* 印刷用 fs-fixed */\n.e { font-size: .9em; font: inherit; }\n"
                            ".l { font: 600 calc(12px * var(--fs, 1))/18px var(--font); }\n")   # 行の高さの px は見ない
        self.write("docs/shot.html", "<style>.x{font-size:12px}</style>")
        self.assertEqual(pack_lint.px_font_warnings(self.d), [])


if __name__ == "__main__":
    unittest.main()
