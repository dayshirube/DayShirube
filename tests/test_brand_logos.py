"""Logos are copied one by one, with their own terms, and only from the checked package."""
import io
import json
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import brand_logos  # noqa: E402
import drawio  # noqa: E402

ICONS = [
    {"title": "Docker", "hex": "2496ED", "source": "https://example.com/docker", "guidelines": "https://example.com/rules"},
    {"title": "Node.js", "hex": "5FA04E", "source": "https://example.com/node", "license": {"type": "MIT"}, "aliases": {"aka": ["Node"]}},
    {"title": "Bad", "slug": "../bad", "hex": "000000", "source": "x"},
]


class BrandLogos(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        package = self.dir / "p.tgz"
        with tarfile.open(package, "w:gz") as tf:
            files = {"data/simple-icons.json": json.dumps(ICONS)}
            files |= {f"icons/{n}.svg": f'<svg role="img" viewBox="0 0 24 24"><title>{n}</title></svg>' for n in ("docker", "nodedotjs")}
            for name, text in files.items():
                info = tarfile.TarInfo(f"package/{name}")
                info.size = len(text.encode())
                tf.addfile(info, io.BytesIO(text.encode()))
        patcher = patch.object(brand_logos, "CACHE", package)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_add_writes_color_and_terms(self):
        added, missing = brand_logos.add(["docker", "node", "nope", "../bad"], self.dir / "assets")
        self.assertEqual([a["name"] for a in added], ["brand/docker", "brand/nodedotjs"])
        self.assertEqual(missing, ["nope", "../bad"])
        self.assertIn('fill="#2496ED"', (self.dir / "assets/brand/docker.svg").read_text())
        notes = json.loads((self.dir / "assets/brand/SOURCES.json").read_text())
        self.assertEqual(notes["nodedotjs"]["license"], "MIT")
        self.assertEqual(notes["docker"]["guidelines"], "https://example.com/rules")
        self.assertEqual([a["name"] for a in drawio.asset_list([self.dir / "assets"])], ["brand/docker", "brand/nodedotjs"])

    def test_own_file_is_kept(self):
        file = self.dir / "assets/brand/docker.svg"
        file.parent.mkdir(parents=True)
        file.write_text("mine")
        brand_logos.add(["docker"], self.dir / "assets")
        self.assertEqual(file.read_text(), "mine")

    def test_another_package_is_refused(self):
        with patch.object(brand_logos, "CACHE", self.dir / "none/p.tgz"), \
                patch.object(brand_logos.urllib.request, "urlopen", return_value=io.BytesIO(b"changed")):
            with self.assertRaisesRegex(ValueError, "一致しません"):
                brand_logos.search("docker")
            self.assertFalse(brand_logos.CACHE.exists())


if __name__ == "__main__":
    unittest.main()
