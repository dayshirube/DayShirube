"""Check that disk usage is added up, described and shown without exposing other folders."""
import datetime as dt
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pc_disk

GB = 1024 * 1024


class TestPcDisk(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name).resolve()
        self.home = self.base / "home"
        self.home.mkdir()
        patcher = patch("pc_disk.Path.home", return_value=self.home)
        patcher.start()
        self.addCleanup(patcher.stop)

    def put(self, path, kb):
        f = self.home / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(os.urandom(1024) * kb)

    def measured(self, keep=100):
        with patch("pc_disk.KEEP_KB", keep):
            return pc_disk.measure([self.home])

    def test_a_folder_is_the_sum_of_its_files_and_folders(self):
        self.put("a/b/c/d/e/deep.bin", 400)
        self.put("a/loose.bin", 200)
        self.put("small/x.bin", 20)
        (self.home / "link").symlink_to(self.home / "a")
        nodes = self.measured()["nodes"]
        self.assertAlmostEqual(nodes[str(self.home / "a")], 600, delta=60)
        self.assertAlmostEqual(nodes[str(self.home)], 620, delta=80)
        self.assertIn(str(self.home / "a/b/c/d/e"), nodes)
        self.assertNotIn(str(self.home / "small"), nodes)
        self.assertNotIn(str(self.home / "link"), nodes)

    def test_walking_without_du_gives_the_same_sizes(self):
        self.put("a/b/c/d/e/deep.bin", 400)
        self.put("a/b/c/f.bin", 300)
        with_du = self.measured()["nodes"]
        with patch("pc_disk.shutil.which", return_value=None):
            without = self.measured()["nodes"]
        self.assertEqual(set(with_du), set(without))
        for path, kb in with_du.items():
            self.assertAlmostEqual(kb, without[path], delta=60)

    def test_cloud_folders_are_not_opened(self):
        self.put("Library/CloudStorage/Drive/x.bin", 400)
        found = self.measured()
        self.assertEqual(found["skipped"], [str(self.home / "Library/CloudStorage")])
        self.assertNotIn(str(self.home / "Library/CloudStorage"), found["nodes"])

    def test_kinds(self):
        for path, expected in {
            "Library/Caches": ("cache", "redo"), ".tart/cache": ("cache", "redo"), ".tart/vms": ("vm", "app"),
            "Library/Group Containers/X.dev.orbstack": ("container", "app"), "work/web/node_modules": ("packages", "redo"),
            "work/web/.worktrees": ("worktree", "check"), "work/web/dist": ("build", "check"), "work/web": ("", ""),
        }.items():
            self.assertEqual(pc_disk.kind_of(str(self.home / path)), expected, path)
        self.assertEqual(pc_disk.kind_of("/private/var/db"), ("system", "system"))
        self.assertEqual(pc_disk.kind_of("/private/tmp"), ("temp", "check"))
        self.assertEqual(pc_disk.kind_of("/System/Volumes/Data/System/Library/AssetsV2/com_apple_MobileAsset_iOSSimulatorRuntime"), ("simulator", "app"))

    def test_system_data_is_named_the_usual_way(self):
        self.assertEqual(pc_disk.short("/System/Volumes/Data/System/Library/AssetsV2"), "/System/Library/AssetsV2")

    def test_largest_places_do_not_overlap(self):
        h = str(self.home)
        nodes = {h: 60 * GB, f"{h}/work": 40 * GB, f"{h}/work/one": 25 * GB, f"{h}/work/two": 14 * GB, f"{h}/work/one/bit": 2 * GB,
                 f"{h}/.cache": 12 * GB, f"{h}/.cache/models": 11 * GB, f"{h}/tiny": GB // 2,
                 "/private/tmp": 13 * GB, "/private/tmp/left": 12 * GB}
        self.assertEqual(pc_disk.hot(nodes, [h, "/private/tmp"]), [f"{h}/work/one", f"{h}/work/two", "/private/tmp", f"{h}/.cache"])

    def scan(self, disk, used):
        with patch("pc_disk.roots", return_value=[self.home]), patch("pc_disk.KEEP_KB", 100), \
             patch("pc_disk.usage", return_value={"total": 9000, "free": 9000 - used, "used": used}):
            disk.scan()

    def test_growth_is_compared_with_an_older_measurement(self):
        disk = pc_disk.Disk(self.base / "gen", self.base / "ws")
        self.assertNotIn("at", disk.view())
        self.put("a/x.bin", 300)
        self.scan(disk, 1000)
        self.assertIsNone(disk.view()["prev"])
        saved = json.loads(disk.file.read_text())
        saved["at"] = (dt.datetime.now().astimezone() - dt.timedelta(days=2)).isoformat()
        disk.file.write_text(json.dumps(saved))
        self.put("a/y.bin", 500)
        self.scan(disk, 1500)
        self.scan(disk, 1500)   # again right away: still compared with the one from two days ago
        view = disk.view(str(self.home))
        self.assertEqual(view["prev"], {"at": saved["at"], "used": 1000})
        self.assertAlmostEqual(view["folder"]["items"][0]["diff"], 500, delta=60)

    def test_only_measured_folders_can_be_seen_or_opened(self):
        disk = pc_disk.Disk(self.base / "gen", self.base / "ws")
        self.put("a/x.bin", 300)
        self.scan(disk, 1000)
        with patch("pc_disk.subprocess.run") as run:
            for path in ("/etc", str(self.home / "missing"), "../"):
                with self.assertRaises(ValueError):
                    disk.view(path)
                with self.assertRaises(ValueError):
                    disk.reveal(path)
            run.assert_not_called()

    def test_a_failure_ends_the_measurement(self):
        disk = pc_disk.Disk(self.base / "gen", self.base / "ws")
        disk.running = True
        with patch("pc_disk.measure", side_effect=RuntimeError("boom")):
            disk.scan()
        self.assertEqual((disk.running, disk.view()["failed"]), (False, "boom"))


if __name__ == "__main__":
    unittest.main()
