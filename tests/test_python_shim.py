"""AI の python3 を同梱の Python に向ける中継ファイル（tools/python_shim.py）。"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import python_shim  # noqa: E402


class PythonShimTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.patch = mock.patch.dict(os.environ, {"HOME": str(self.home)})
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def test_installs_only_without_python(self):
        msg = python_shim.ensure(sys.executable, has_python=lambda: "/opt/homebrew/bin/python3")
        self.assertIn("置きません", msg)
        self.assertFalse(python_shim.shim_path().exists())
        self.assertEqual(python_shim.command(), "python3")
        self.assertEqual(python_shim.path_file().read_text().strip(), sys.executable)   # 場所はいつも書く

        python_shim.ensure(sys.executable, has_python=lambda: None)
        self.assertTrue(python_shim.is_ours())
        self.assertEqual(python_shim.command(), str(python_shim.shim_path()))

    def test_shim_runs_recorded_python_and_follows_moves(self):
        python_shim.ensure(sys.executable, has_python=lambda: None)
        out = subprocess.run([str(python_shim.shim_path()), "-c", "import sys; print(sys.executable)"],
                             capture_output=True, text=True, env={"HOME": str(self.home), "PATH": "/usr/bin:/bin"})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(Path(out.stdout.strip()).resolve(), Path(sys.executable).resolve())
        python_shim.ensure("/nowhere/python3", has_python=lambda: "/x")   # アプリを動かした: 中継ファイルは残し、場所だけ更新
        self.assertTrue(python_shim.is_ours())
        self.assertEqual(python_shim.path_file().read_text().strip(), "/nowhere/python3")

    def test_never_overwrites_foreign_file(self):
        f = python_shim.shim_path()
        f.parent.mkdir(parents=True)
        f.write_text("#!/bin/sh\necho mine\n")
        msg = python_shim.ensure(sys.executable, has_python=lambda: None)
        self.assertIn("触りません", msg)
        self.assertEqual(f.read_text(), "#!/bin/sh\necho mine\n")
        self.assertEqual(python_shim.command(), "python3")


if __name__ == "__main__":
    unittest.main()
