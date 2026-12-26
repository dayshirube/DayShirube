"""Exercise real macOS recognition separately from portable reader simulations."""
import shutil
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

from work_media_samples import make_media

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import work_media as media


def read(raw, ext=".pdf"):
    return media.extract(raw, ext, 8000, time.monotonic() + 25)


class MediaTests(TestCase):
    @skipUnless(sys.platform == "darwin" or shutil.which("pdftotext"), "Requires PDF extraction")
    def test_pdf_with_text_layer(self):
        fixture = Path(__file__).parent / "bridge_ai_eval" / "fixtures" / "docs" / "見積書.pdf"
        self.assertIn("Total: 71,720 JPY", read(fixture.read_bytes()))

    @skipUnless(sys.platform == "darwin", "Uses Apple Vision")
    def test_scan_and_images(self):
        with TemporaryDirectory() as folder:
            make_media(Path(folder))
            for p in Path(folder).iterdir():
                with self.subTest(p.name):
                    self.assertIn("2026", read(p.read_bytes(), p.suffix))
            with self.assertRaises(ValueError):
                read(b"%PDF-invalid")

    def test_portable_mixed_pdf(self):
        calls = []
        def run(args, **kwargs):
            calls.append((args[0], kwargs["input"]))
            data = {"pdftotext": b"Page one\f\fPage three\f", "pdftoppm": b"image",
                    "tesseract": b"jpn\neng" if "--list-langs" in args else b"Scanned page"}
            return subprocess.CompletedProcess(args, 0, data[args[0]])
        with patch.object(media.sys, "platform", "linux"), patch("shutil.which", side_effect=lambda x:x), \
                patch("subprocess.run", side_effect=run):
            self.assertEqual(read(b"%PDF-test"), "Page one\n\nScanned page\n\nPage three")
            self.assertEqual(calls[-1], ("tesseract", b"image"))

    def test_fail_closed(self):
        with patch.object(media.sys, "platform", "linux"), patch("shutil.which", return_value="tool"), \
                patch("subprocess.run") as run:
            for raw in (b"invalid", b"%PDF-" + b"x"*media.MAX_BYTES):
                with self.assertRaises(ValueError):
                    read(raw)
            run.assert_not_called()
            for out in (b"\f"*21, b"x"*8001, b""):
                run.return_value.stdout = out
                with self.assertRaises(ValueError):
                    read(b"%PDF-1")
            run.side_effect = subprocess.TimeoutExpired("tool", 1)
            with self.assertRaises(ValueError):
                read(b"%PDF-1")
        with patch("shutil.which", return_value=None), self.assertRaises(ValueError):
            read(b"%PDF-1")
