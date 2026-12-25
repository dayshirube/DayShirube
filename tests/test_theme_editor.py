"""設定の「見た目」で着せ替えを作る（tools/theme_editor.py）: 試し見・元にする着せ替え・保存して入れて選ぶ。"""
from pathlib import Path
import sys
import tempfile
import unittest

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import packs  # noqa: E402
import theme_editor  # noqa: E402

STD = {"version": 1,
       "light": {"page": "#f4f4f1", "surface": "#fcfcfb", "ink": "#0b0b0b", "accent": "#2a78d6"},
       "dark": {"page": "#0d0d0d", "surface": "#1a1a19", "ink": "#f0efec", "accent": "#3987e5"}}


class ThemeEditor(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "data" / "packs.yaml").write_text("installed_official: []\n", encoding="utf-8")
        (self.ws / "data" / "ui.yaml").write_text("accent: teal\n", encoding="utf-8")
        (self.ws / "AGENTS.md").write_text("# 入口\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def ui(self):
        return yaml.safe_load((self.ws / "data" / "ui.yaml").read_text(encoding="utf-8"))

    def test_preview_returns_css_only_when_checks_pass(self):
        r = theme_editor.preview(STD)
        self.assertIn("--page: #f4f4f1;", r["css"])
        self.assertEqual(r["errors"], [])
        bad = {**STD, "light": {**STD["light"], "ink": "#eeeeee"}}
        r = theme_editor.preview(bad)
        self.assertEqual(r["css"], "")
        self.assertTrue(r["errors"])

    def test_save_creates_installs_and_selects_then_edits_in_place(self):
        r = theme_editor.save(self.ws, {"name": "森の朝", "theme": {**STD, "texture": "dots", "junk": 1}})
        self.assertEqual(r["id"], "my-theme-1")
        p = {x["id"]: x for x in r["packs"]}["my-theme-1"]
        self.assertEqual((p["name"], p["kind"], p["enabled"], p["error"]), ("森の朝", "skin", True, None))
        self.assertEqual((self.ui()["skin"], self.ui()["accent"]), ("my-theme-1", "teal"))
        saved = yaml.safe_load((self.ws / "packs" / "my-theme-1" / "theme.yaml").read_text(encoding="utf-8"))
        self.assertNotIn("junk", saved, "知らない鍵は保存しない")
        self.assertEqual(saved["texture"], "dots")
        # 直す: 同じ id のまま、名前と色が変わる。別の着せ替えを選んでいても、直したものを選ぶ
        (self.ws / "data" / "ui.yaml").write_text("skin: ''\n", encoding="utf-8")
        loaded = theme_editor.load(self.ws, "my-theme-1")
        self.assertTrue(loaded["editable"])
        t = loaded["theme"]
        t["light"]["accent"] = "#2f7a4a"
        r = theme_editor.save(self.ws, {"id": "my-theme-1", "name": "森の昼", "theme": t})
        self.assertEqual(r["id"], "my-theme-1")
        self.assertEqual({x["id"]: x for x in r["packs"]}["my-theme-1"]["name"], "森の昼")
        self.assertIn("--accent: #2f7a4a;", packs.skin_css(self.ws, "my-theme-1"))
        self.assertEqual(self.ui()["skin"], "my-theme-1")
        self.assertEqual(theme_editor.save(self.ws, {"name": "もう一つ", "theme": STD})["id"], "my-theme-2")

    def test_official_skins_are_copied_not_edited(self):
        loaded = theme_editor.load(self.ws, "skin-aurora")
        self.assertFalse(loaded["editable"])
        self.assertEqual(loaded["theme"]["light"]["page"], "#ecf4f7")
        with self.assertRaisesRegex(ValueError, "直せる着せ替え"):
            theme_editor.save(self.ws, {"id": "skin-aurora", "name": "x", "theme": loaded["theme"]})
        with self.assertRaisesRegex(ValueError, "名前"):
            theme_editor.save(self.ws, {"name": " ", "theme": STD})
        with self.assertRaisesRegex(ValueError, "直してから"):
            theme_editor.save(self.ws, {"name": "x", "theme": {"version": 1}})
        with self.assertRaises(ValueError):
            theme_editor.load(self.ws, "calendar")


if __name__ == "__main__":
    unittest.main()
