"""PC 間の同期: Mac・Linux・Windows のどれで書いたパスも、この PC のパスに読み替える（tools/pcsync.py の local_path）。"""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pcsync


class LocalPath(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "ws"
        (self.root / "data").mkdir(parents=True)
        self.home = Path(self.tmp.name) / "me"
        (self.home / "Developer" / "demo").mkdir(parents=True)
        p = patch.object(Path, "home", classmethod(lambda cls: self.home))
        p.start()
        self.addCleanup(p.stop)
        pcsync._MAP_CACHE.clear()
        self.want = str(self.home / "Developer" / "demo" / "a.md")

    def test_other_pc_homes_map_to_this_home(self):
        for written in ("/Users/you/Developer/demo/a.md",          # Mac
                        "/home/you/Developer/demo/a.md",           # Linux・WSL
                        r"C:\Users\you\Developer\demo\a.md",       # Windows
                        "C:/Users/you/Developer/demo/a.md",
                        "/mnt/c/Users/you/Developer/demo/a.md"):   # WSL から見た Windows
            with self.subTest(written=written):
                self.assertEqual(pcsync.local_path(written, self.root), self.want)

    def test_local_yaml_paths_and_unrelated_paths(self):
        (self.root / "data" / "local.yaml").write_text(
            "paths:\n  - {from: /Users/you/Work, to: " + str(self.home / "Developer") + "}\n", encoding="utf-8")
        self.assertEqual(pcsync.local_path("/Users/you/Work/demo/a.md", self.root), self.want)
        self.assertEqual(pcsync.local_path("/Users/you/Work", self.root), str(self.home / "Developer"))
        self.assertEqual(pcsync.local_path("/opt/shared/a.md", self.root), "/opt/shared/a.md")
        self.assertEqual(pcsync.local_path("", self.root), "")

    def test_existing_path_is_kept(self):
        here = str(self.home / "Developer" / "demo")
        self.assertEqual(pcsync.local_path(here, self.root), here)


if __name__ == "__main__":
    unittest.main()
