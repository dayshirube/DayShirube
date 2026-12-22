"""旅先の候補：AI が写真ファイルと出典つきで保存し、画面は一覧と写真を別々に読む。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))
import travel_ideas as ideas
import image_convert


def bmp(path, width=640, height=420):
    # 横に色が変わる無圧縮の BMP（JPEG ではない写真として、縮小・変換の経路を通す）。
    row = bytearray()
    for x in range(width):
        row += bytes((x * 255 // width, 120, 255 - x * 255 // width))
    row += b"\0" * ((4 - len(row) % 4) % 4)
    pixels = bytes(row) * height
    header = struct.pack("<2sIHHI", b"BM", 54 + len(pixels), 0, 0, 54)
    info = struct.pack("<IiiHHIIiiII", 40, width, height, 1, 24, 0, len(pixels), 2835, 2835, 0, 0)
    path.write_bytes(header + info + pixels)


class TravelIdeasTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("installed_official: [travel-planner]\n")
        self.idea = {"id": str(uuid.uuid4()), "name": "ポルト", "country": "ポルトガル", "currency": "EUR", "days": 3,
                     "budget": 180000, "season": "5〜9月", "highlights": ["ドウロ川の夕景"],
                     "sources": [{"title": "観光局", "url": "https://example.org/porto"}], "checked": "2026-12-02"}

    def cli(self, *args, data=None):
        return subprocess.run([sys.executable, str(APP / "tools/tasks.py"), "travel-plan", *args], cwd=self.ws,
                              env={**os.environ, "BRIDGE_HOME": str(self.ws)}, capture_output=True, text=True,
                              input=json.dumps(data) if data is not None else None, timeout=60)

    @unittest.skipUnless(image_convert.available(), "写真の変換部品が要る")
    @outside_sandbox
    def test_cli_saves_photo_file_and_lists_without_image(self):
        bmp(self.ws / "porto.bmp")
        saved = self.cli("idea-save", data={"idea": self.idea, "expected": 0, "photoFile": str(self.ws / "porto.bmp"),
                                            "credit": "試験の撮影者 · CC BY 4.0", "source": "https://example.org/photo",
                                            "licenseUrl": "https://creativecommons.org/licenses/by/4.0/", "alt": "川沿いの街"})
        self.assertEqual(saved.returncode, 0, saved.stderr)
        listed = json.loads(self.cli("ideas").stdout)["ideas"]
        self.assertEqual([(r["name"], r["hasPhoto"], r["credit"]) for r in listed], [("ポルト", True, "試験の撮影者 · CC BY 4.0")])
        self.assertNotIn("base64", json.dumps(listed))
        picture = ideas.photo(self.ws, self.idea["id"])["photo"]
        self.assertTrue(picture["image"].startswith("data:image/jpeg;base64,/9j/"))
        self.assertEqual(picture["licenseUrl"], "https://creativecommons.org/licenses/by/4.0/")

    def test_revision_status_and_delete(self):
        first = ideas.save(self.ws, {"idea": self.idea, "expected": 0})["idea"]
        self.assertEqual((first["revision"], first["hasPhoto"]), (1, False))
        with self.assertRaises(ValueError):
            ideas.save(self.ws, {"idea": self.idea, "expected": 0})
        trip = str(uuid.uuid4())
        moved = ideas.save(self.ws, {"idea": {**self.idea, "trip": trip}, "expected": 1})["idea"]
        self.assertEqual(moved["trip"], trip)
        for broken in ({"name": ""}, {"currency": "eur"}, {"sources": [{"title": "x", "url": "ftp://x"}]},
                       {"status": "maybe"}, {"highlights": ["a"] * 9}, {"days": 0}):
            with self.assertRaises(ValueError):
                ideas.save(self.ws, {"idea": {**self.idea, **broken}, "expected": 2})
        deleted = self.cli("idea-delete", self.idea["id"], "2")
        self.assertEqual(deleted.returncode, 0, deleted.stderr)
        self.assertEqual(ideas.listing(self.ws)["ideas"], [])


if __name__ == "__main__":
    unittest.main()
