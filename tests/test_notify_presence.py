"""The OS chat notification is skipped while this PC's screen is in front."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import notify_presence


class Presence(unittest.TestCase):
    def tearDown(self):
        notify_presence.report(False)

    def test_focus_then_blur(self):
        notify_presence.report(True)
        self.assertTrue(notify_presence.screen_active())
        notify_presence.report(False)
        self.assertFalse(notify_presence.screen_active())

    def test_report_expires_when_blur_is_lost(self):
        notify_presence.report(True)
        later = notify_presence._state["at"] + notify_presence.FRESH_SEC + 1
        with patch.object(notify_presence.time, "monotonic", return_value=later):
            self.assertFalse(notify_presence.screen_active())


if __name__ == "__main__":
    unittest.main()
