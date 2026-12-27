"""Windows desktop compatibility checks. Only temporary profiles and synthetic inputs are used."""
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import pc_disk
import pc_tidy
import voice
import windows_cli
import voice_setup


class WindowsCompatibility(unittest.TestCase):
    def test_skip_cloud_and_reparse_attributes(self):
        for flag in (stat.FILE_ATTRIBUTE_REPARSE_POINT, stat.FILE_ATTRIBUTE_OFFLINE, 0x40000, 0x400000):
            self.assertTrue(pc_disk.offline(SimpleNamespace(st_file_attributes=flag)))
        self.assertFalse(pc_disk.offline(SimpleNamespace(st_file_attributes=stat.FILE_ATTRIBUTE_NORMAL)))

    def test_windows_voice_never_signals_a_saved_pid(self):
        with patch.object(voice.os, "name", "nt"), patch.object(voice.os, "kill") as kill, patch.dict(voice._SRV, {}, clear=True):
            self.assertFalse(voice._alive(1234))
            voice.stop_server()
            kill.assert_not_called()

    def test_existing_windows_dictation_install_survives_upgrade(self):
        with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, PATH=""), \
                patch.object(voice_setup.platform, "system", return_value="Windows"), \
                patch.object(voice_setup, "HOME", Path(d)):
            legacy = Path(d) / "whisper-cpp-1.9.2-x64" / "whisper-cli.exe"
            legacy.parent.mkdir()
            legacy.touch()
            voice_setup.model_path().touch()
            self.assertTrue(voice_setup.status()["ready"])
            self.assertEqual(voice.cli(), str(legacy))
            current = voice_setup.tool_dir() / "whisper-cli.exe"
            current.parent.mkdir()
            current.touch()
            self.assertEqual(voice.cli(), str(current))

    @unittest.skipUnless(os.name == "nt", "requires Windows junctions")
    def test_disk_stays_inside_profile(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            home = base / "home"
            deep = home / "local" / "a" / "b" / "c"
            cloud = home / "Cloud"
            outside = base / "outside"
            for folder in (deep, cloud, outside):
                folder.mkdir(parents=True)
                (folder / "file").write_bytes(b"a" * 1024)
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(deep / "link"), str(outside)],
                           capture_output=True, check=True)
            with patch.object(Path, "home", return_value=home), patch.dict(os.environ, OneDrive=str(cloud).upper()):
                result = pc_disk.measure([home])
            self.assertEqual(result["nodes"][str(home)], 1)
            self.assertIn(str(cloud), result["skipped"])
            self.assertEqual(pc_tidy.check(str(deep))["unreadable"], 1)
            with self.assertRaises(OSError):
                pc_tidy.check(str(deep / "link"))

    @unittest.skipUnless(os.name == "nt", "requires Windows PowerShell")
    def test_resume_passes_literal_arguments_only_to_child(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d) / "a folder's ’ $(name) 日本語"
            root.mkdir()
            output = root / "result.json"
            script = root / "record.py"
            script.write_text('import json, os, sys\nfrom pathlib import Path\n'
                              'Path("result.json").write_text(json.dumps([sys.argv[1:], os.getcwd(), '
                              'os.environ["DS_TEST_HOME"], os.getenv("DS_TEST_REMOVE")]))', encoding="utf-8")
            args = ["-c", 'sqlite_home=' + json.dumps(str(root)), "resume", "test-session"]
            line = windows_cli.resume_command(root, sys.executable, [str(script), *args], {"DS_TEST_HOME": str(root)}, ["DS_TEST_REMOVE"])
            ps = Path(d) / "test.ps1"
            ps.write_text("$ErrorActionPreference='Stop'\n$env:DS_TEST_REMOVE='original'\n" + line +
                          "\nif ($env:DS_TEST_REMOVE -ne 'original') { throw 'Parent environment changed' }", encoding="utf-8-sig")
            subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps)], check=True, timeout=15)
            self.assertEqual(json.loads(output.read_text()), [args, str(root), str(root), None])


if __name__ == "__main__":
    unittest.main()
