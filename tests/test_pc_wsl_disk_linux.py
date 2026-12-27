"""The C drive seen from WSL (pc_disk_windows, pc_disk) and the health of Linux (pc_linux)."""
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pc_disk
import pc_disk_windows
import pc_linux

GB = 1024 * 1024


class WindowsDriveTest(unittest.TestCase):
    def setUp(self):
        p = patch("pc_disk.wsl_env.is_wsl", return_value=True)
        p.start()
        self.addCleanup(p.stop)

    def read(self, text, progress=lambda a, b: None):
        with patch("pc_disk_windows.subprocess.Popen", return_value=Mock(stdout=io.StringIO(text))) as started:
            found = pc_disk_windows.measure(100, 1000, progress)
        self.assertNotIn("shell", started.call_args.kwargs)
        return found

    def test_folders_are_read(self):
        steps = []
        found = self.read("seen\t500\n60\tC:\\Users\\me\nseen\t5000\n70\tC:\\Users\n900\tC:\\\nend\t3\n", lambda a, b: steps.append((a, b)))
        self.assertEqual(found["nodes"], {"/mnt/c/Users/me": 60, "/mnt/c/Users": 70})
        self.assertEqual((found["roots"], found["denied"]), (["/mnt/c/Users"], 3))
        self.assertEqual(steps, [(500, 1000), (1000, 1000)])

    def test_an_unfinished_reading_is_an_error(self):
        with self.assertRaises(RuntimeError):
            self.read("70\tC:\\Users\n")

    def test_names_and_kinds(self):
        for path, name, kind in (
            ("/mnt/c/Users/me/AppData/Local/Docker", "C:/Users/me/AppData/Local/Docker", ("container", "app")),
            ("/mnt/c/Users/me/AppData/Local/wsl", "C:/Users/me/AppData/Local/wsl", ("vm", "app")),
            ("/mnt/c/$Recycle.Bin", "C:/$Recycle.Bin", ("trash", "check")),
            ("/mnt/c/Windows/WinSxS", "C:/Windows/WinSxS", ("system", "system")),
            ("/mnt/c/Users/me/Downloads", "C:/Users/me/Downloads", ("downloads", "check")),
        ):
            self.assertEqual(pc_disk.short(path), name)
            self.assertEqual(pc_disk.full(name), path)
            self.assertEqual(pc_disk.kind_of(path), kind, path)
        self.assertEqual(pc_disk.full("C:\\Users\\me"), "/mnt/c/Users/me")
        self.assertEqual(pc_disk.full("~/work"), str(Path.home() / "work"))

    def test_a_place_on_the_c_drive_can_be_kept(self):
        with tempfile.TemporaryDirectory() as t, patch.object(pc_disk.WindowsDisk, "usage", return_value={"total": 9 * GB, "free": GB, "used": 8 * GB}), \
             patch("pc_disk_windows.measure", return_value={"nodes": {"/mnt/c/Data": 5 * GB}, "roots": ["/mnt/c/Data"], "denied": 0, "skipped": []}):
            disk = pc_disk.WindowsDisk(Path(t), Path(t))
            disk.scan()
            self.assertEqual(disk.error, "")
            disk.keep("/mnt/c/Data", True)
            view = disk.view()
            self.assertEqual((view["drive"], view["hot"][0]["short"], view["hot"][0]["keep"]["own"]), ("c", "C:/Data", True))
            self.assertEqual(pc_disk.Disk(Path(t), Path(t)).size_of("/mnt/c/Data"), None, "the two disks are stored apart")


class LinuxTest(unittest.TestCase):
    def test_failed_services(self):
        with patch("pc_linux._run", side_effect=["a.service loaded failed failed A thing\n", None]):
            self.assertEqual(pc_linux.failed_services(), ["a.service"])
        with patch("pc_linux._run", return_value=None):
            self.assertIsNone(pc_linux.failed_services())

    def test_updates(self):
        text = "Listing...\nbash/noble-updates 5.2 amd64 [upgradable from: 5.1]\nssl/noble-updates,noble-security 3 amd64 [upgradable from: 2]\n"
        with patch("pc_linux._run", return_value=text):
            found = pc_linux.updates()
        self.assertEqual((found["count"], found["security"]), (2, 1))

    def test_ports(self):
        text = ('LISTEN 0 5 127.0.0.1:8765 0.0.0.0:* users:(("python3",pid=1,fd=4))\nLISTEN 0 5 [::1]:8765 [::]:*\n'
                'LISTEN 0 5 127.0.0.53%lo:53 0.0.0.0:*\nLISTEN 0 5 *:3000 *:* users:(("node",pid=2,fd=4))\n')
        with patch("pc_linux._run", return_value=text):
            self.assertEqual(pc_linux.ports(), [{"port": 53, "name": "", "open": False}, {"port": 3000, "name": "node", "open": True},
                                                {"port": 8765, "name": "python3", "open": False}])


if __name__ == "__main__":
    unittest.main()
