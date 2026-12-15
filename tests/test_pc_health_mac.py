"""macOS PC health (tools/pc_health_mac.py): when top is too slow, fall back to ps instead of showing a raw timeout."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import pc_health_mac

PS_OUTPUT = """    1   0.0  12288 /sbin/launchd
  500  80.0 524288 /Applications/Example.app/Contents/MacOS/Example
  501  20.0 262144 /Applications/Example.app/Contents/MacOS/Example
  502   1.0   1024 ps
"""


def _timeout(*args, **kwargs):
    raise subprocess.TimeoutExpired("top", 10)


class CpuFallbackTest(unittest.TestCase):
    def test_ps_rows_are_summed_per_process_name(self):
        with patch.object(pc_health_mac, "_read", return_value=PS_OUTPUT):
            out = pc_health_mac._cpu_ps(4)
        self.assertEqual(out["cpu"], 25.0)
        self.assertEqual(out["top_cpu"][0], {"n": "Example", "v": 25.0})
        self.assertEqual(out["top_mem"][0], {"n": "Example", "v": 768, "c": 2})
        self.assertNotIn("ps", [r["n"] for r in out["top_cpu"]])

    def test_top_timeout_falls_back_to_ps_with_a_note(self):
        with patch.object(pc_health_mac, "_cpu_top", _timeout), \
             patch.object(pc_health_mac, "_read", return_value=PS_OUTPUT):
            out = pc_health_mac._cpu(4)
        self.assertEqual(out["cpu"], 25.0)
        self.assertIn("簡易", out["_note"])

    def test_timeout_message_does_not_show_the_command(self):
        with patch.object(pc_health_mac, "_cpu_top", _timeout), patch.object(pc_health_mac, "_cpu_ps", _timeout), \
             patch.object(pc_health_mac, "_memory", return_value={}), patch.object(pc_health_mac, "_power", return_value={}), \
             patch.object(pc_health_mac, "_thermal", return_value={}), patch.object(pc_health_mac, "_disk_uptime", return_value={}), \
             patch("pc_ai.usage", return_value=None):
            errors = pc_health_mac.status()["errors"]
        self.assertEqual(len(errors), 1)
        self.assertIn("Mac が混んでいて", errors[0])
        self.assertNotIn("/usr/bin/top", errors[0])


if __name__ == "__main__":
    unittest.main()
