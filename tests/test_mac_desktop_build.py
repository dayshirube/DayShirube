"""Mac アプリの本体（tools/mac_desktop/DayShirube.swift）が組み立てられる形か・署名の権限ファイルが読めるか"""
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
DESKTOP = ROOT / "tools" / "mac_desktop"


class MacDesktopTest(unittest.TestCase):
    def test_entitlements_are_a_plain_plist_with_the_microphone(self):
        data = plistlib.loads((DESKTOP / "DayShirube.entitlements").read_bytes())   # codesign は XML のコメントを読めないので、plist として読めることだけ確かめる
        self.assertIs(data["com.apple.security.device.audio-input"], True)

    @unittest.skipUnless(sys.platform == "darwin" and shutil.which("swiftc"), "swiftc のある Mac だけ")
    def test_swift_typechecks_for_the_lowest_supported_macos(self):
        import mac_app
        with tempfile.TemporaryDirectory() as tmp:
            r = subprocess.run(["swiftc", "-typecheck", "-swift-version", "5", "-target", f"arm64-apple-macos{mac_app.MIN_MACOS}",
                                "-module-cache-path", tmp, str(DESKTOP / "DayShirube.swift")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
