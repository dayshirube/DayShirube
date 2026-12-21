"""Recordings stay until deleted by hand, unless the profile sets a number of days."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks  # noqa: E402


class RecordingsKeepTest(unittest.TestCase):
    def cleanup(self, preferences):
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(tasks, "REC_DIR", Path(tmp)), \
                mock.patch.object(tasks, "load_profile", lambda: {"preferences": preferences}):
            m = tasks.rec_start({"kind": "audio"})
            m.update(status="done", started="2020-01-01T09:00:00")
            tasks._rec_save_meta(m)
            return len(tasks.rec_cleanup()), len(tasks.rec_list()["recordings"])

    def test_kept_by_default_and_for_unreadable_values(self):
        for preferences in ({}, {"recordings_keep_days": 0}, {"recordings_keep_days": "x"}):
            self.assertEqual(self.cleanup(preferences), (0, 1), preferences)

    def test_deleted_after_the_days_in_the_profile(self):
        self.assertEqual(self.cleanup({"recordings_keep_days": 30}), (1, 0))


if __name__ == "__main__":
    unittest.main()
