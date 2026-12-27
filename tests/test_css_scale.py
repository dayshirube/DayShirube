"""Text sizes and corner radii stay on the shared steps (docs/development/frontend.md)."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
PACKS = ROOT / "packs"
TEXT = {10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36}
RADIUS = {6, 10, 16, 22, 999}   # 4px and below are thin bars and marks, not corners
PX = re.compile(r"(?<![\w.#-])(\d*\.?\d+)px")
FONT = re.compile(r"(?<![\w-])font(?:-size)?\s*:\s*([^;}]+)")
CORNER = re.compile(r"border(?:-[a-z]+)*-radius\s*:\s*([^;}]+)")
# Text that grows with the "text size" setting is screen text, also when a script writes it
SCRIPT_TEXT = re.compile(r"font(?:-size)?:[^;\"'`]*?calc\((\d*\.?\d+)px \* var\(--fs")


DISPLAY = 44   # a pack may set one clock, weight or cover title this large or larger


def strays(css, display=False):
    """(line, property, value) of each size that is not on a step."""
    css = re.sub(r"/\*.*?\*/", lambda m: "\n" * m[0].count("\n"), css, flags=re.S)
    found = []
    for name, rule, ok in (("font-size", FONT, lambda v: v in TEXT or (display and v >= DISPLAY)), ("border-radius", CORNER, lambda v: v <= 4 or v in RADIUS)):
        for m in rule.finditer(css):
            found += [(css.count("\n", 0, m.start()) + 1, name, v) for v in map(float, PX.findall(m[1])) if not ok(v)]
    return found


class ScaleTest(unittest.TestCase):
    def test_finds_strays_only(self):
        self.assertEqual(strays("a { font-size: calc(12.5px * var(--fs, 1)); }\nb { border-radius: 16px 16px 4px 12px }"),
                         [(1, "font-size", 12.5), (2, "border-radius", 12.0)])
        self.assertEqual(strays("/* font-size: 9px */ a { font: 600 13px/1.5 inherit; border-radius: 3px; font-size: .92em; width: 15px }"), [])

    def test_large_display_text_only_in_packs(self):
        css = "b { font-size: clamp(36px, 6vw, 58px) }"
        self.assertEqual(strays(css), [(1, "font-size", 58.0)])
        self.assertEqual(strays(css, display=True), [])

    def check(self, styles, scripts, display=False):
        found = [f"{path.relative_to(ROOT)}:{line} {name}: {value:g}px" for path in sorted(styles)
                 for line, name, value in strays(path.read_text(encoding="utf-8"), display)]
        for path in sorted(scripts):
            text = path.read_text(encoding="utf-8")
            found += [f"{path.relative_to(ROOT)}:{text.count(chr(10), 0, m.start()) + 1} font-size: {m[1]}px"
                      for m in SCRIPT_TEXT.finditer(text) if float(m[1]) not in TEXT]
        self.assertEqual(found, [], f"Use a step: text {sorted(TEXT)}, corners {sorted(RADIUS)}")

    def test_app_uses_the_steps(self):
        self.check(APP.glob("*.css"), [p for p in (APP / "js").rglob("*.js") if "locales" not in p.parts])

    def test_bundled_packs_use_the_steps(self):
        self.check(PACKS.rglob("*.css"), PACKS.rglob("*.js"), display=True)


if __name__ == "__main__":
    unittest.main()
