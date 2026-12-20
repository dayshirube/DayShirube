"""The promise to customizations and packs (docs/extension-api.json): a release must not drop a name people already use.

When this fails: keep the old name working. If it really has to go, raise API_VERSION and API_MIN (tools/extensions.py,
app/js/core/extensions.js), update the list, and write how to fix a customization in changelog.d/.
"""
import json
from pathlib import Path
import re
import subprocess
import sys
import unittest

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import extensions  # noqa: E402

CONTRACT = "docs/extension-api.json"
LISTS = ("bridge", "util", "ui", "slots", "events", "api_ctx", "css_variables", "pack_frame", "pack_ui")


def read(path: str) -> str:
    return (CORE / path).read_text(encoding="utf-8")


def keys(source: str, start: str) -> set[str]:
    """Names at the first level of the object literal that begins after start."""
    i = source.index(start) + len(start)
    depth, parts, part = 0, [], ""
    tokens = re.compile(r"//[^\n]*|/\*.*?\*/|\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|/\^.*?\$/|.", re.S)
    while True:
        m = tokens.match(source, i)
        token, i = m.group(0), m.end()
        if token.startswith(("//", "/*")):
            continue
        if token in ("{", "(", "["):
            depth += 1
        elif token in ("}", ")", "]"):
            if not depth:
                break
            depth -= 1
            if not depth and token == "}":   # a method body may end without a comma
                part += "}"
        elif token == "," and not depth:
            parts.append(part)
            part = ""
        elif not depth:
            part += token
    parts.append(part)
    found = (re.match(r"\s*(?:(?:get|async)\s+)?([\w$]+)", p) for p in parts)
    return {m.group(1) for m in found if m}


class ExtensionContractTest(unittest.TestCase):
    def setUp(self):
        self.contract = json.loads(read(CONTRACT))
        self.js = read("app/js/core/extensions.js")

    def same(self, name: str, actual: set[str]):
        promised = set(self.contract[name])
        self.assertEqual(promised - actual, set(), f"{name}: customizations use these names, but they are gone")
        self.assertEqual(actual - promised, set(), f"{name}: add the new names to {CONTRACT} and docs/extensions.md")

    def test_versions_agree(self):
        shown = int(re.search(r"^const BRIDGE_API_VERSION = (\d+);", self.js, re.M).group(1))
        self.assertEqual({shown, self.contract["api_version"]}, {extensions.API_VERSION})
        self.assertLessEqual(extensions.API_MIN, extensions.API_VERSION)

    def test_screen_names(self):
        self.same("bridge", keys(self.js, "window.Bridge = Object.freeze({"))
        self.same("util", keys(self.js, "util: Object.freeze({"))
        self.same("ui", keys(self.js, "ui: Object.freeze({"))
        self.same("slots", set(re.findall(r'"([\w.]+)"', re.search(r"const EXT_SLOTS = \[(.*?)\]", self.js, re.S).group(1))))

    def test_slots_are_still_drawn(self):
        app = "\n".join(p.read_text(encoding="utf-8") for p in (CORE / "app/js").rglob("*.js") if p.name != "extensions.js")
        self.assertEqual([s for s in self.contract["slots"] if not re.search(rf'packSlot(List)?\("{re.escape(s)}"', app)], [])

    def test_events_are_still_sent(self):
        app = "\n".join(p.read_text(encoding="utf-8") for p in (CORE / "app/js").rglob("*.js"))
        self.assertEqual(set(re.findall(r'bridgeEmit\("(\w+)"', app)), set(self.contract["events"]))

    def test_css_variables(self):
        css = "\n".join(p.read_text(encoding="utf-8") for p in (CORE / "app").glob("*.css"))
        self.assertEqual([v for v in self.contract["css_variables"] if not re.search(rf"(?<![\w-]){v}\s*:", css)], [])

    def test_api_context(self):
        source = read("tools/extensions.py")
        self.same("api_ctx", set(re.findall(r'"(\w+)":', re.search(r"ctx = \{(\"workspace\".*?)\}", source, re.S).group(1))))

    def test_pack_names(self):
        self.same("pack_ui", keys(read("app/pack-ui.js"), "window.DSUI = Object.freeze({"))
        self.same("pack_frame", {f"DayShirube.{k}" for k in keys(read("app/pack-sdk.js"), "window.DayShirube = Object.freeze({")})

    def test_nothing_promised_in_the_last_release_is_gone(self):
        def git(*args):
            return subprocess.run(["git", "-C", str(CORE), *args], capture_output=True, text=True, encoding="utf-8")
        tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "--exclude", "*-*").stdout.strip()
        shipped = git("show", f"{tag}:{CONTRACT}") if tag else None
        if shipped is None or shipped.returncode:
            self.skipTest("no release with the list yet")
        old = json.loads(shipped.stdout)
        if self.contract["api_version"] > old["api_version"]:
            return
        gone = {k: sorted(set(old.get(k, [])) - set(self.contract[k])) for k in LISTS}
        self.assertEqual({k: v for k, v in gone.items() if v}, {}, f"promised in {tag}; raise the API version if they must go")


if __name__ == "__main__":
    unittest.main()
