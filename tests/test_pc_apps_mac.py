"""Check that every process counts for the app it works for in the load history."""
import os
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pc_apps_mac

WEBKIT = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent"


class System:
    """procs: {pid: (responsible pid, path, footprint in MB or None)}"""

    def __init__(self, procs):
        self.procs = {os.getpid(): (900, "/usr/bin/python3", None), **procs}

    def owner(self, pid):
        return self.procs.get(pid, (pid,))[0]

    def path(self, pid):
        return self.procs.get(pid, (0, ""))[1]

    def footprint(self, pid):
        return self.procs.get(pid, (0, "", None))[2]


def rows(*items):
    return [{"pid": pid, "cpu": cpu, "mem": mem, "n": name} for pid, cpu, mem, name in items]


class TestPcAppsMac(unittest.TestCase):
    def measure(self, procs, *items, **options):
        return pc_apps_mac.by_app(rows(*items), system=System(procs), **options)

    def test_web_pages_and_started_commands_count_for_their_app(self):
        out = self.measure({
            10: (10, "/Applications/Example.app/Contents/MacOS/Example", None),
            11: (10, WEBKIT, None), 12: (10, WEBKIT, None),
            13: (10, "/Users/example/.local/share/claude/versions/2.1.0", None),
        }, (10, 1, 100, "Example"), (11, 2, 3000, "com.apple.WebKit"), (12, 3, 1000, "com.apple.WebKit"), (13, 4, 500, "2.1.0"))
        self.assertEqual(out["rows"], [{"n": "Example", "v": 4600, "cpu": 10, "c": 4, "parts": [
            {"n": "WebKit.WebContent", "v": 4000, "c": 2}, {"n": "Claude Code", "v": 500, "c": 1}, {"n": "Example", "v": 100, "c": 1}]}])
        self.assertNotIn("rest", out)

    def test_a_server_without_an_app_is_dayshirube(self):
        python = "/opt/Python.framework/Versions/3/Resources/Python.app/Contents/MacOS/Python"
        out = self.measure({900: (900, python, None), 901: (900, "/opt/bin/node", None), 902: (902, python, None)},
                           (900, 0, 50, "Python"), (901, 0, 20, "node"), (902, 0, 10, "Python"))
        self.assertEqual([(r["n"], r["v"]) for r in out["rows"]], [("DayShirube", 70), ("Python", 10)])

    def test_a_server_started_from_an_app_stays_with_that_app(self):
        out = self.measure({900: (900, "/Applications/Terminal.app/Contents/MacOS/Terminal", None), 901: (900, "/bin/zsh", None)},
                           (901, 0, 5, "zsh"))
        self.assertEqual(out["rows"][0]["n"], "Terminal")

    def test_processes_of_macos_and_unknown_ones(self):
        out = self.measure({20: (20, "/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer", None)},
                           (0, 0, 30, "kernel_task"), (20, 0, 20, "WindowServer"), (21, 0, 10, "gone"))
        self.assertEqual([(r["n"], r["v"]) for r in out["rows"]], [("macOS", 50), ("gone", 10)])

    def test_small_apps_are_summed_but_busy_ones_are_named(self):
        out = self.measure({}, *((100 + i, 0, 1000 - i, f"app{i}") for i in range(10)), (200, 40, 1, "busy"))
        self.assertEqual(len(out["rows"]), pc_apps_mac.KEEP + 1)
        self.assertEqual(out["rows"][-1]["n"], "busy")
        self.assertEqual(out["rest"], {"apps": 2, "v": 1983, "cpu": 0})

    def test_rough_memory_is_read_again_where_allowed(self):
        out = self.measure({30: (30, "/opt/a", 700.0), 31: (31, "/opt/b", None)}, (30, 0, 100, "a"), (31, 0, 200, "b"), rough=True)
        self.assertEqual([(r["n"], r["v"]) for r in out["rows"]], [("a", 700), ("b", 200)])
        self.assertTrue(out["rough"])

    @unittest.skipUnless(sys.platform == "darwin", "macOS only")
    def test_macos_answers_for_this_process(self):
        system = pc_apps_mac._System()
        self.assertGreater(system.owner(os.getpid()), 0)
        self.assertIn("ython", system.path(os.getpid()))
        self.assertGreater(system.footprint(os.getpid()), 1)


if __name__ == "__main__":
    unittest.main()
