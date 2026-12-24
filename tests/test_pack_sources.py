"""Nothing is published without a source and terms that allow commercial use (tools/pack_sources.py)."""
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_propose  # noqa: E402
import pack_sources  # noqa: E402

GOOD = {"name": "Example", "license": "CC BY 4.0", "terms": "https://example.com/terms", "commercial": True}


class PackSources(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.pack = Path(tmp.name)

    def put(self, name, text="x"):
        file = self.pack / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")

    def found(self, *sources, **manifest):
        return "\n".join(pack_sources.problems(self.pack, {**manifest, **({"sources": list(sources)} if sources else {})}))

    def test_official_packs_say_where_everything_comes_from(self):
        for file in sorted(CORE.glob("packs/*/pack.yaml")):
            with self.subTest(pack=file.parent.name):
                self.assertEqual(pack_sources.problems(file.parent, yaml.safe_load(file.read_text(encoding="utf-8"))), [])

    def test_a_pack_of_its_own_code_needs_nothing(self):
        self.put("app.js", "const note = 'CC BY 4.0';")
        self.put("docs/screen.png")
        self.assertEqual(self.found(), "")

    def test_bundled_files_need_a_source(self):
        for name, text in (("photo.webp", "x"), ("vendor/lib.js", "x"), ("map.js", "// Example data (CC BY 4.0)"),
                           ("big.json", " " * (pack_sources.LARGE + 1))):
            self.put(name, text)
            with self.subTest(name=name):
                self.assertIn(name, self.found())
                self.assertEqual(self.found({**GOOD, "files": [name]}), "")
            (self.pack / name).unlink()

    def test_a_folder_covers_its_files_only(self):
        self.put("assets/a.png")
        self.put("assets2/b.png")
        found = self.found({"name": "Me", "own": True, "files": ["assets/"]})
        self.assertIn("assets2/b.png", found)
        self.assertNotIn("assets/a.png", found)

    def test_destinations_need_terms(self):
        network = ["https://api.example.com/v1"]
        self.assertIn("api.example.com", self.found(network=network))
        self.assertIn("api.example.com", self.found({**GOOD, "network": ["https://example.com"]}, network=network))
        self.assertEqual(self.found({**GOOD, "network": ["https://api.example.com"]}, network=network), "")
        self.assertIn("own", self.found({"name": "Me", "own": True, "network": network}, network=network))

    def test_commercial_use_must_be_confirmed(self):
        for change in ({"commercial": False}, {"commercial": "yes"}, {"license": "CC BY-NC 4.0"}, {"license": "非商用"},
                       {"terms": "http://example.com"}, {"terms": ""}, {"license": ""}, {"name": ""}):
            with self.subTest(change=change):
                self.assertNotEqual(self.found({**GOOD, **change}), "")
        for broken in ("CC BY", ["text"]):
            self.assertTrue(pack_sources.problems(self.pack, {"sources": broken}))

    def test_the_proposal_is_blocked_and_shows_the_terms(self):
        self.put("photo.webp")
        self.assertIn("photo.webp", "\n".join(pack_propose.problems(self.pack, {})))
        rows = "\n".join(pack_sources.table({"sources": [{**GOOD, "files": ["photo.webp"]}]}))
        self.assertIn("[CC BY 4.0](https://example.com/terms)", rows)


if __name__ == "__main__":
    unittest.main()
