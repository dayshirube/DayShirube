import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import windows_installer


class BootstrapperSignatureTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.file = Path(directory.name) / windows_installer.BOOTSTRAPPER
        self.file.write_bytes(b"bootstrapper")

    def check(self, status, subject):
        with mock.patch.object(windows_installer, "_signature", return_value=(status, subject)):
            windows_installer._check_microsoft_signed(self.file)

    def test_accepts_valid_microsoft_signature(self):
        self.check("Valid", windows_installer.MICROSOFT_SIGNER)

    def test_rejects_unsigned_file(self):
        with self.assertRaises(ValueError):
            self.check("NotSigned", "")

    def test_rejects_invalid_signature(self):
        with self.assertRaises(ValueError):
            self.check("HashMismatch", windows_installer.MICROSOFT_SIGNER)

    def test_rejects_other_signer(self):
        with self.assertRaises(ValueError):
            self.check("Valid", "CN=Microsoft Corporation Example, O=Example, C=US")


class ChecksumFile(unittest.TestCase):
    def test_the_line_ends_with_lf_on_windows_too(self):
        def windows_write_text(path, text, encoding=None, **_):
            return path.write_bytes(text.replace("\n", "\r\n").encode(encoding))

        with tempfile.TemporaryDirectory() as d, mock.patch.object(Path, "write_text", windows_write_text):
            setup = Path(d) / "DayShirube-Setup.exe"
            setup.write_bytes(b"installer")
            line = windows_installer.checksum(setup).read_bytes()
        self.assertEqual(line, hashlib.sha256(b"installer").hexdigest().encode() + b"  DayShirube-Setup.exe\n")


if __name__ == "__main__":
    unittest.main()
