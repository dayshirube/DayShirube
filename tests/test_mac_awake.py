"""Work that starts by itself waits until the Mac is really awake (tools/mac_awake.py)."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import mac_awake
import tasks


class FullWake(unittest.TestCase):
    def state(self, text, platform="darwin"):
        done = subprocess.CompletedProcess([], 0, stdout=text)
        with patch.object(mac_awake.sys, "platform", platform), patch.object(mac_awake.subprocess, "run", return_value=done):
            return mac_awake.full_wake()

    def test_dark_wake_has_no_graphics(self):
        self.assertTrue(self.state("Current System Capabilities are: CPU Graphics Audio Network \nCurrent Power State: 4\n"))
        self.assertFalse(self.state("Current System Capabilities are: CPU Network \nCurrent Power State: 4\n"))

    def test_unknown_counts_as_awake(self):
        self.assertTrue(self.state(""))
        self.assertTrue(self.state("CPU Network", platform="linux"))
        with patch.object(mac_awake.sys, "platform", "darwin"), patch.object(mac_awake.subprocess, "run", side_effect=OSError):
            self.assertTrue(mac_awake.full_wake())


class Settle(unittest.TestCase):
    def looks(self, rows, platform="darwin"):
        """rows: (clock, awake) -> what each look answers"""
        now = {}
        settled = mac_awake.Settled(lambda: now["awake"], lambda: now["t"])
        out = []
        with patch.object(mac_awake.sys, "platform", platform):
            for now["t"], now["awake"] in rows:
                out.append(settled())
        return out

    def test_starts_after_a_minute_awake(self):
        self.assertEqual(self.looks([(0, True), (0, True), (60, True), (120, True)]), [False, False, True, True])

    def test_short_wakes_never_start(self):
        self.assertEqual(self.looks([(0, False), (1000, True), (2000, True), (2060, False), (2120, True)]), [False] * 5)

    def test_sleep_after_a_start_counts_again(self):
        self.assertEqual(self.looks([(0, True), (60, True), (1000, True), (1060, True)]), [False, True, False, True])

    def test_other_systems_do_not_wait(self):
        self.assertEqual(self.looks([(0, True)], "linux"), [True])

    def test_routines_wait_for_it(self):
        with patch.object(tasks, "_ROUTINE_AWAKE", lambda: False), patch.object(tasks, "_routine_agent") as agent:
            self.assertFalse(tasks._routine_ready({}))
            agent.assert_not_called()


if __name__ == "__main__":
    unittest.main()
