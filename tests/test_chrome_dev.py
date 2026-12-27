"""DayShirube Dev uses a single opt-in host and exact extension identity."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import chrome_dev


class ChromeDevTest(unittest.TestCase):
    def test_registration_matches_manifest_and_leaves_other_hosts_alone(self):
        manifest = json.loads((ROOT / "chrome/passwords/manifest.json").read_text())
        digest = hashlib.sha256(base64.b64decode(manifest["key"])).hexdigest()[:32]
        identity = "".join(chr(97 + int(x, 16)) for x in digest)
        self.assertEqual(chrome_dev.CALLER, f"chrome-extension://{identity}/")
        self.assertIn(chrome_dev.CALLER, (ROOT / "tools/mac_desktop/ChromeBridge.swift").read_text())
        with tempfile.TemporaryDirectory() as folder:
            profile = Path(folder)
            exe = profile / "DayShirube Dev"
            with self.assertRaises(SystemExit):
                chrome_dev.register(exe, profile)
            exe.touch(mode=0o700)
            chrome_dev.register(exe, profile)
            target = profile / "NativeMessagingHosts" / (chrome_dev.HOST + ".json")
            self.assertEqual(json.loads(target.read_text())["allowed_origins"], [chrome_dev.CALLER])
            chrome_dev.register(exe, profile, remove=True)
            self.assertFalse(target.exists())
            target.write_text("{}")
            for remove in (True, False):
                with self.assertRaises(SystemExit):
                    chrome_dev.register(exe, profile, remove=remove)
                self.assertEqual(target.read_text(), "{}")

    def test_browse_registration_is_separate(self):
        manifest = json.loads((ROOT / "chrome/browse/manifest.json").read_text())
        digest = hashlib.sha256(base64.b64decode(manifest["key"])).hexdigest()[:32]
        identity = "".join(chr(97 + int(x, 16)) for x in digest)
        self.assertEqual(chrome_dev.BROWSE_CALLER, f"chrome-extension://{identity}/")
        self.assertNotEqual(chrome_dev.CALLER, chrome_dev.BROWSE_CALLER)
        self.assertIn(chrome_dev.BROWSE_CALLER, (ROOT / "tools/mac_desktop/ChromeBridge.swift").read_text())
        with tempfile.TemporaryDirectory() as folder:
            profile = Path(folder)
            exe = profile / "Dev"
            exe.touch(mode=0o700)
            chrome_dev.register(exe, profile, browse=True)
            target = profile / "NativeMessagingHosts" / (chrome_dev.BROWSE_HOST + ".json")
            self.assertEqual(json.loads(target.read_text())["allowed_origins"], [chrome_dev.BROWSE_CALLER])
            chrome_dev.register(exe, profile, browse=True, remove=True)
            self.assertFalse(target.exists())

    @unittest.skipUnless(sys.platform == "darwin", "macOS only")
    def test_native_host_rejects_other_callers_and_invalid_requests(self):
        with tempfile.TemporaryDirectory() as folder:
            exe = Path(folder) / "fixture"
            subprocess.run(["swiftc", "-D", "CHROME_FIXTURE", "tools/mac_desktop/ChromeBridge.swift",
                            "tests/ChromeFixture.swift", "-o", str(exe)], cwd=ROOT, check=True)
            for caller, data in [
                ("chrome-extension://other/", b""),
                (chrome_dev.CALLER, b"\xff" * 4),
                (chrome_dev.CALLER, b"\x01\x00\x00\x00?"),
            ]:
                result = subprocess.run([exe, caller], input=data, capture_output=True, timeout=5, check=True)
                self.assertEqual(result.stdout, b"")
