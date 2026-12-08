"""PyYAML の版とハッシュの固定（tools/requirements-pyyaml.txt）。"""
import re
import sys
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import mac_app  # noqa: E402


class PyyamlPinTest(unittest.TestCase):
    def test_version_and_hashes_are_pinned(self):
        ver, hashes = mac_app.pinned("pyyaml")
        self.assertRegex(ver, r"^\d+\.\d+\.\d+$")
        self.assertGreater(len(hashes), 10)   # 各 OS・Python の版の wheel 分
        text = (TOOLS / "requirements-pyyaml.txt").read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r"^\s*--hash=", text, re.M)), len(hashes))

    def test_windows_bundle_uses_same_pin(self):
        import windows_app
        ver, hashes = mac_app.pinned("pyyaml")
        self.assertTrue(windows_app.YAML_WHEEL.startswith(f"pyyaml-{ver}-"))
        self.assertTrue(windows_app.YAML_URL.endswith("/" + windows_app.YAML_WHEEL))
        self.assertIn(windows_app.YAML_SHA256, hashes)

    def test_first_run_installs_with_hashes(self):
        src = (TOOLS / "first_run.py").read_text(encoding="utf-8")
        self.assertIn('"--require-hashes"', src)
        self.assertIn("PYYAML_REQ", src)
        self.assertNotRegex(src, r'str\(PYLIB\), "pyyaml"\]')   # 版を指定しない入れ方に戻さない


if __name__ == "__main__":
    unittest.main()
