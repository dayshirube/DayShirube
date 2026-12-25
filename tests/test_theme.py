"""着せ替えを値だけで書く形（tools/theme.py）: 点検・足りない色の補い・CSS の生成。作る人の文字列は CSS に入らない。"""
from pathlib import Path
import sys
import unittest

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import theme  # noqa: E402


def sample(**over):
    t = {"version": 1,
         "light": {"page": "#f4f4f1", "surface": "#fcfcfb", "ink": "#0b0b0b", "accent": "#2a78d6"},
         "dark": {"page": "#0d0d0d", "surface": "#1a1a19", "ink": "#f0efec", "accent": "#3987e5"}}
    t.update(over)
    return t


class Theme(unittest.TestCase):
    def test_minimal_theme_fills_missing_colors(self):
        t, errors, warnings = theme.check(sample())
        self.assertEqual((errors, warnings), ([], []))
        light = t["modes"]["light"]
        for k in ("surface-2", "ink-2", "ink-3", "line"):
            self.assertRegex(light[k], r"^#[0-9a-f]{6}$")
        self.assertEqual((t["radius"], t["shadow"], t["texture"], t["font"], t["glass"]), ("standard", "standard", "none", "standard", True))

    def test_sample_pack_passes(self):
        t, errors, warnings = theme.load(CORE / "packs" / "skin-aurora" / "theme.yaml")
        self.assertEqual((errors, warnings), ([], []))
        css = theme.css(t, "skin-aurora")
        self.assertIn("--page: #ecf4f7;", css)
        self.assertIn(':root[data-theme="dark"]', css)
        self.assertIn("--r: 20px;", css)

    def test_required_modes_and_colors(self):
        _, errors, _ = theme.check({"version": 1, "light": {"page": "#ffffff"}})
        self.assertTrue(any("dark" in e for e in errors))
        self.assertTrue(any("light.ink" in e for e in errors))
        self.assertTrue(theme.check(sample(version=2))[1], "version must be 1")

    def test_only_colors_and_known_words_reach_css(self):
        bad = sample(texture="url(https://example.com/x.png)", font="Comic Sans; } body { display:none",
                     shape={"radius": "0px"}, extra="x")
        bad["light"] = {**bad["light"], "accent": "red; background: url(https://example.com)", "}evil": "#000000"}
        t, errors, warnings = theme.check(bad)
        self.assertTrue(any("light.accent" in e for e in errors))
        self.assertTrue(any("texture" in e for e in errors))
        self.assertTrue(any("font" in e for e in errors))
        self.assertTrue(any("shape.radius" in e for e in errors))
        self.assertTrue(any("extra" in w for w in warnings) and any("}evil" in w for w in warnings))
        # 点検を通らない形は配らない。通った形の CSS にも、外への読み込みや任意のセレクタは出ない
        css = theme.css(theme.check(sample(texture="dots"))[0], "x")
        self.assertNotIn("url(", css)
        self.assertNotIn("display", css)
        self.assertEqual({line.split(" ")[0] for line in css.splitlines() if line and not line.startswith("/*")},
                         {":root", "@media", ":root[data-theme=\"dark\"]", "body", ".sidebar", ".topbar"})

    def test_aurora_uses_the_shared_sky_in_both_modes(self):
        t, errors, warnings = theme.load(CORE / "packs" / "skin-aurora" / "theme.yaml")
        self.assertEqual((errors, warnings), ([], []))
        css = theme.css(t, "skin-aurora")
        self.assertIn("--skin-texture: var(--aurora-day)", css)
        self.assertIn("--skin-texture: var(--aurora-night)", css)

    def test_readability(self):
        low = sample()
        low["light"] = {**low["light"], "ink": "#bbbbbb"}
        _, errors, _ = theme.check(low)
        self.assertTrue(any("light: 文字（ink）" in e for e in errors))
        pale = sample()
        pale["dark"] = {**pale["dark"], "accent": "#ffeecc"}
        _, errors, warnings = theme.check(pale)
        self.assertEqual(errors, [])
        self.assertTrue(any("dark: 差し色" in w for w in warnings), "ボタンの見やすさは警告")
        self.assertAlmostEqual(theme.contrast("#000000", "#ffffff"), 21.0)

    def test_choices(self):
        t, errors, _ = theme.check(sample(shape={"radius": "large", "shadow": "none"}, texture="grain", font="serif", glass=False))
        self.assertEqual(errors, [])
        css = theme.css(t)
        self.assertIn("--r-lg: 28px;", css)
        self.assertIn("--shadow: 0 0 #0000;", css)
        self.assertIn("Mincho", css)
        self.assertIn(".sidebar { background: var(--skin-texture), var(--surface-2); }", css)


if __name__ == "__main__":
    unittest.main()
