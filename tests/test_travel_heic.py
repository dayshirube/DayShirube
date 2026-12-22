"""ブラウザで開けない iPhone の HEIC を JPEG に変換する。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import base64
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))
import travel_heic
import image_convert

JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRof"
    "Hh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAAB"
    "AAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z")


class TravelHeicTest(unittest.TestCase):
    @unittest.skipUnless(image_convert.available(), "画像変換の部品が要る")
    @outside_sandbox
    def test_real_heic_becomes_jpeg(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "in.jpg", Path(tmp) / "out.heic"
            src.write_bytes(JPEG)
            sips = shutil.which("sips") if sys.platform == "darwin" else None
            args = [sips, "-s", "format", "heic", str(src), "--out", str(out)] if sips else [
                image_convert._magick(), "-size", "64x64", "gradient:red-blue", str(out),
            ]
            result = subprocess.run(args, capture_output=True, timeout=30)
            if not sips and (result.returncode or not out.is_file() or not out.stat().st_size):
                self.skipTest("HEIC テストデータを作るエンコーダーが要る")
            self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
            result = travel_heic.convert({"data": base64.b64encode(out.read_bytes()).decode()})
        self.assertTrue(result["image"].startswith("data:image/jpeg;base64,/9j/"))

    def test_rejects_other_files_and_unsupported_pcs(self):
        for data in ("***", base64.b64encode(JPEG).decode(), None):
            with self.assertRaises(ValueError):
                travel_heic.convert({"data": data})
        heif = b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"\x00" * 16
        with mock.patch.object(image_convert, "available", return_value=False):
            with self.assertRaisesRegex(ValueError, "JPEG に書き出して"):
                travel_heic.convert({"data": base64.b64encode(heif).decode()})
        with mock.patch.object(travel_heic, "MAX_BYTES", 10):
            with self.assertRaisesRegex(ValueError, "大きすぎ"):
                travel_heic.convert({"data": base64.b64encode(heif).decode()})


if __name__ == "__main__":
    unittest.main()
