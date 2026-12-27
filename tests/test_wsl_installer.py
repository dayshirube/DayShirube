"""WSL desktop distribution tests. No network, real shortcuts or user workspaces."""

import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import wsl_installer
from wsl_desktop import install


class WslInstaller(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.base = self.home / "local"
        self.base.mkdir()
        self.config = self.home / ".config/bridge/home"
        self.config.parent.mkdir(parents=True)

    def test_distribution_has_only_install_files_and_correct_line_endings(self):
        path = wsl_installer.build(self.base)
        with ZipFile(path) as archive:
            files = {p.split("/", 1)[1]: archive.read(p) for p in archive.namelist()}
        self.assertEqual(
            set(files),
            {
                "Install-WSL.cmd",
                "install.sh",
                "install.py",
                "app.py",
                "launch",
                "README.txt",
                "requirements.txt",
                "LICENSE",
            },
        )
        self.assertIn(b"\r\n", files["Install-WSL.cmd"])
        for name in ("install.sh", "launch"):
            self.assertNotIn(b"\r", files[name])
        checksum = path.with_suffix(".zip.sha256").read_text()
        self.assertEqual(checksum, f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n")
        for line in files["requirements.txt"].decode().splitlines():
            if not line.startswith("#"):
                self.assertRegex(line, r"^[a-zA-Z0-9_]+==[\d.]+ --hash=sha256:[a-f0-9]{64}$")
        self.assertEqual(path.read_bytes(), wsl_installer.build(self.home).read_bytes())

    def test_refuse_unknown_workspace_and_missing_configured_folder(self):
        default = install.workspace(self.home)
        self.assertEqual(default, self.home / "DayShirube")
        default.mkdir()
        (default / "personal").touch()
        with self.assertRaises(ValueError):
            install.workspace(self.home)
        self.config.write_text(str(self.home / "absent"))
        with self.assertRaises(ValueError):
            install.workspace(self.home)

    @unittest.skipIf(sys.platform == "win32", "Linux workspace links")
    def test_existing_link_is_reused_without_cloning_or_relinking(self):
        ws = self.home / "Work area"
        root = self.home / "Existing core"
        (ws / "data").mkdir(parents=True)
        (ws / "data/profile.yaml").write_text("keep")
        self.config.write_text(str(ws))
        (root / "tools").mkdir(parents=True)
        (root / "tools/first_run.py").touch()
        (ws / "tools").symlink_to(root / "tools")
        with patch.object(install.subprocess, "run") as run:
            self.assertEqual(install.ensure_core(self.base, install.workspace(self.home)), root)
            run.assert_not_called()
        self.assertEqual((ws / "data/profile.yaml").read_text(), "keep")
        (root / "tools/first_run.py").unlink()
        with self.assertRaises(ValueError):
            install.ensure_core(self.base, ws)

    def test_reject_tag_mismatch_before_checkout(self):
        with (
            patch.object(install.subprocess, "run") as run,
            patch.object(install.subprocess, "check_output", return_value="unexpected"),
        ):
            with self.assertRaisesRegex(ValueError, "commit"):
                install.ensure_core(self.base, install.workspace(self.home))
            self.assertEqual(run.call_count, 1)
            self.assertIn("--no-checkout", run.call_args.args[0])
            self.assertFalse((self.base / "cores" / install.CORE_COMMIT).exists())

    @unittest.skipIf(sys.platform == "win32", "Linux activation links")
    def test_failed_shortcut_update_restores_previous_install(self):
        previous = self.base / "first"
        previous.mkdir()
        current = self.base / "desktop"
        current.symlink_to(previous)
        with patch.object(install, "shortcuts", side_effect=OSError), self.assertRaises(OSError):
            install.activate(self.base, self.base / "second", "Ubuntu")
        self.assertEqual(current.resolve(), previous)
        with self.assertRaises(ValueError):
            install.shortcuts(self.base, 'bad"name')


if __name__ == "__main__":
    unittest.main()
