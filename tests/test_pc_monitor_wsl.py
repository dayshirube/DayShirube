"""Load history from inside WSL: one reader process stays open, and a full WSL is told apart from a full Windows."""
from pathlib import Path
import os
import stat
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pc_disk
import pc_monitor
import pc_monitor_wsl
from pc_monitor_wsl import Sampler

READER = """#!{python}
import sys
idle = total = 1000
for line in sys.stdin:
    idle, total = idle + 25, total + 100
    print(idle, total, 61, flush=True)
"""


@unittest.skipIf(sys.platform == "win32", "WSL is Linux")
class Reader(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.exe = Path(folder.name) / "reader"
        self.sampler = Sampler()
        self.addCleanup(self.sampler.close)
        popen = pc_monitor_wsl.subprocess.Popen
        self.start = Mock(side_effect=lambda args, **kw: popen(args, **{**kw, "cwd": None}))   # /mnt/c exists only in WSL
        mem = {"MemTotal": 4, "MemAvailable": 0.3, "SwapTotal": 1, "SwapFree": 0.75}
        for p in (patch.object(pc_monitor_wsl, "POWERSHELL", str(self.exe)), patch.object(pc_monitor_wsl.subprocess, "Popen", self.start),
                  patch.object(pc_monitor_wsl, "meminfo", return_value=mem), patch.object(pc_monitor_wsl.time, "sleep")):
            p.start()
            self.addCleanup(p.stop)

    def write(self, text):
        self.exe.write_text(text.format(python=sys.executable), encoding="utf-8")
        self.exe.chmod(self.exe.stat().st_mode | stat.S_IXUSR)

    def test_one_reader_answers_every_sample(self):
        self.write(READER)
        rows = [self.sampler.sample() for _ in range(3)]
        self.assertEqual([r["cpu"] for r in rows], [75, 75, 75])
        self.assertEqual((rows[0]["memory_pct"], rows[0]["wsl_pct"], rows[0]["pressure"], rows[0]["swap"]), (61, 92, "warn", 0.25))
        self.start.assert_called_once()

    def test_reader_ends_with_its_input(self):
        self.write(READER)
        self.sampler.sample()
        proc = self.sampler.proc
        self.sampler.close()
        self.assertEqual(proc.returncode, 0)

    def test_a_reader_that_ends_is_started_again(self):
        self.write("#!{python}\n")
        with self.assertRaises(OSError):
            self.sampler.sample()
        self.assertIsNone(self.sampler.proc)
        self.write(READER)
        self.assertEqual(self.sampler.sample()["cpu"], 75)

    def test_a_silent_reader_is_given_up(self):
        self.write("#!{python}\nimport sys\nsys.stdin.read()\n")
        with patch.object(pc_monitor_wsl, "START_SECONDS", 0.2), self.assertRaises(OSError):
            self.sampler.sample()
        self.assertIsNone(self.sampler.proc)


class History(unittest.TestCase):
    def monitor(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        with patch("pc_monitor.wsl_env.is_wsl", return_value=True):
            return pc_monitor.Monitor(Path(folder.name), Mock())

    def record(self, memory_pct, wsl_pct, cpu=10):
        monitor = self.monitor()
        with patch("pc_monitor.time.time", return_value=100):
            monitor.set_enabled(True)
        with patch.object(pc_monitor_wsl, "windows_processes", return_value={"top_mem": [{"n": "browser", "v": 9}], "top_cpu": []}):
            for at in (100, 130, 160):
                row = {"at": at, "cpu": cpu, "pressure": "warn", "swap": 0.5, "memory_pct": memory_pct, "wsl_pct": wsl_pct, "top_cpu": [], "top_mem": []}
                with patch("pc_monitor.sample", return_value=row):
                    monitor.tick()
        with patch("pc_monitor.time.time", return_value=200):
            return monitor, monitor.view(1)

    def test_full_wsl_names_linux_processes(self):
        row = lambda kb, name, args: f"{kb:>6} {name:<32} {args}\n"
        listing = Mock(stdout=row(2048, "python3", "python3 a.py") + row(1024, "2.1.355-abc", "/home/me/.claude/remote/ccd-cli/2.1.355-abc --verbose")
                       + row(1024, "python3", "python3 b.py"))
        with patch.object(pc_monitor_wsl.subprocess, "run", return_value=listing):
            monitor, view = self.record(memory_pct=60, wsl_pct=93)
        self.assertEqual(view["platform"], "wsl")
        self.assertEqual(view["samples"][-1], [160, 10, "warn", 0.5, 60, 93])
        event = view["events"][0]
        self.assertTrue(event["inside"])
        self.assertEqual(event["top_mem"], [{"n": "python3", "v": 3}, {"n": "Claude Code", "v": 1}])
        monitor.notify.assert_called_once()

    def test_full_windows_names_windows_processes(self):
        _, view = self.record(memory_pct=90, wsl_pct=95)
        self.assertFalse(view["events"][0]["inside"])
        self.assertEqual(view["events"][0]["top_mem"], [{"n": "browser", "v": 9}])

    def test_switching_off_ends_the_reader(self):
        with patch.object(pc_monitor_wsl, "processes", return_value={}):   # the real one runs the Linux ps
            monitor, _ = self.record(memory_pct=60, wsl_pct=50)
        monitor.set_enabled(False)
        with patch.object(pc_monitor_wsl, "close") as close:
            monitor.tick()
        close.assert_called_once()


class DiskPlace(unittest.TestCase):
    def test_the_page_says_that_it_looks_inside_wsl(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"WSL_DISTRO_NAME": "Debian"}):
            disk = pc_disk.Disk(Path(tmp) / "gen", Path(tmp) / "ws")
            for wsl, name in ((True, "Debian"), (False, None)):
                with patch("pc_disk.wsl_env.is_wsl", return_value=wsl):
                    self.assertEqual(disk.view()["wsl"], name)


if __name__ == "__main__":
    unittest.main()
