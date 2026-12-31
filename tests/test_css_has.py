"""Selectors that make every change of the page expensive (docs/development/frontend.md).

What follows :has() names a class, an id or an attribute.

With a tag or "> *" at the end, any change anywhere makes the browser look at every element of that kind again, and a
sibling search (:has(~ …)) at every earlier row. With a long conversation open, that was most of the time of each frame."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = [*sorted((ROOT / "app").glob("*.css")), *sorted((ROOT / "packs").rglob("*.css"))]
HAS = re.compile(r":has\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)")


def rules(css):
    css = re.sub(r"/\*.*?\*/", lambda m: "\n" * m[0].count("\n"), css, flags=re.S)
    for m in re.finditer(r"([^{};]+)\{", css):
        if not m[1].strip().startswith("@"):
            yield css.count("\n", 0, m.start(1) + len(m[1]) - len(m[1].lstrip())) + 1, m[1]


RULES = {p: [r for r in rules(p.read_text(encoding="utf-8")) if ":has(" in r[1] or ":nth-last-child(" in r[1]] for p in FILES}


def split(selector):
    """The selectors of a list, not split inside brackets."""
    out, depth = [""], 0
    for c in selector:
        depth += (c in "([") - (c in ")]")
        if c == "," and not depth:
            out.append("")
        else:
            out[-1] += c
    return out


def heavy(selector):
    """Whether the element the rule is for, after a :has() on another one, is known by its tag only."""
    m = list(HAS.finditer(selector)) if ":has(" in selector else []
    if not m:
        return False
    rest = selector[m[-1].end():]
    depth, cut = 0, None
    for i, c in enumerate(rest):
        depth += (c in "([") - (c in ")]")
        if c in " >+~" and not depth and rest[i:].strip():
            cut = i
    if cut is None:
        return False
    last = re.sub(r"::?(?:not|nth-[\w-]+)\((?:[^()]|\([^()]*\))*\)|::?(?!is\b|where\b)[\w-]+", "", rest[cut:].strip(" >+~"))
    return not re.search(r"[.#\[]", last)


def unnamed(selector):
    """Whether neither side of the last + or ~ has a class, an id or an attribute (a <br> is rare enough)."""
    parts, depth = [""], 0
    for c in re.sub(r"\s*([>+~])\s*", r"\1", selector.strip()):
        depth += (c in "([") - (c in ")]")
        if c in " >+~" and not depth:
            parts += [c, ""]
        else:
            parts[-1] += c
    return len(parts) > 2 and parts[-2] in "+~" and parts[-3] != "br" and not re.search(r"[.#\[]", parts[-3] + parts[-1])


class HasTest(unittest.TestCase):
    def test_tells_heavy_from_light(self):
        for s in ("body:has(.x) > *", ".a:has(.b) > b", ".a:has(> .b) > .c > :not(h3)", ".a:has(.b) .c span:nth-child(1)"):
            self.assertTrue(heavy(s), s)
        for s in (".a:has(.b)", ".a:has(.b)::before", ".a:has(.b) .c", ".a:has(.b) > :where(.c, .d)", ".a:has(.b) .c:hover", ".a .b:has(> :only-child:not(.c))"):
            self.assertFalse(heavy(s), s)

    def test_styles(self):
        found = [f"{p.relative_to(ROOT)}:{line} {s.strip()}" for p in FILES for line, sel in RULES[p] for s in split(sel) if heavy(s)]
        self.assertEqual(found, [], "End with a class, or hand the value down as a variable")

    def test_tells_unnamed_neighbours(self):
        for s in ("* + *", ".a > div + div", ".a li+li::before", ".a input:checked + span", ".a input:focus ~ b", ".a :is(th, td) + :is(th, td)", ".a h1:first-child + h2"):
            self.assertTrue(unnamed(s), s)
        for s in (".a + .b", ".a + span", "input + .b", ".a input:where([type]):checked + span", ".a br + em", ".a > li:where(:not(:first-child))"):
            self.assertFalse(unnamed(s), s)

    def test_neighbours_have_a_name(self):
        """With `li + li` or `input:checked + span` anywhere, one new row in the chat restyles half of the conversation."""
        found = [f"{p.relative_to(ROOT)}:{line} {s.strip()}" for p in FILES for line, sel in rules(p.read_text(encoding="utf-8")) for s in split(sel) if unnamed(s)]
        self.assertEqual(found, [], "Use li:where(:not(:first-child)), or input:where([type]):checked + span")

    def test_rows_of_the_chat_do_not_look_ahead(self):
        found = [f"{p.name}:{line} {s.strip()}" for p in FILES for line, sel in RULES[p] for s in split(sel)
                 if ".chat-msg" in s and re.search(r":has\(\s*[~+]|:nth-last-child\([^)]* of ", s) and ".chat-inline-image" not in s]
        self.assertEqual(found, [], "chat-live-row.js marks these rows (.older, .answered)")


if __name__ == "__main__":
    unittest.main()
