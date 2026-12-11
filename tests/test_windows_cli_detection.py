import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import agents
import claude_setup
import codex_setup


class WindowsCliDetectionTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.bin = self.home / "Custom Bin"
        self.local_app_data = self.home / "AppData" / "Local"
        self.app_data = self.home / "AppData" / "Roaming"
        environment = {
            "PATH": f'"{self.bin}"',
            "LOCALAPPDATA": str(self.local_app_data),
            "APPDATA": str(self.app_data),
        }
        for patch in (mock.patch.object(sys, "platform", "win32"),
                      mock.patch.object(Path, "home", return_value=self.home),
                      mock.patch.dict(os.environ, environment, clear=True)):
            patch.start()
            self.addCleanup(patch.stop)

    def executable(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
        path.chmod(0o755)
        return str(path)

    def test_detects_native_executables_in_path(self):
        codex = self.executable(self.bin / "codex.exe")
        agy = self.executable(self.bin / "agy.exe")
        self.assertEqual(codex_setup.find_bin(), codex)
        self.assertEqual(agents.Antigravity().bin(), agy)

    def test_detects_standard_install_locations_even_before_path_refresh(self):
        codex = self.executable(self.local_app_data / "Programs/OpenAI/Codex/bin/codex.exe")
        claude = self.executable(self.home / ".local/bin/claude.exe")
        agy = self.executable(self.local_app_data / "agy/bin/agy.exe")
        self.assertEqual(codex_setup.find_bin(), codex)
        self.assertEqual(claude_setup.find_bin(), claude)
        self.assertEqual(agents.Antigravity().bin(), agy)

    def test_uses_native_codex_from_npm_install(self):
        self.executable(self.app_data / "npm/codex.cmd")
        self.assertIsNone(codex_setup.find_bin())
        codex = self.executable(self.app_data /
                                "npm/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe")
        with mock.patch.object(codex_setup.platform, "machine", return_value="AMD64"):
            self.assertEqual(codex_setup.find_bin(), codex)

    def test_codex_keeps_an_unknown_login_distinct_from_sign_out(self):
        self.executable(self.bin / "codex.exe")
        cases = [((-1, "timed out"), "unknown"), ((1, "Not logged in"), "signed_out"), ((0, "Logged in"), "signed_in")]
        for response, expected in cases:
            with self.subTest(expected=expected), mock.patch.object(
                codex_setup, "_run", side_effect=[(0, "codex 1.0.0"), response]
            ):
                self.assertEqual(codex_setup.status()["auth_state"], expected)
