"""Windows and the release ZIP: find a version that has the file for this PC, and only point at its release page."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import first_run  # noqa: E402
import update_notice  # noqa: E402


def release(version, *files, **fields):
    return {"tag_name": f"v{version}", "assets": [{"name": f, "state": "uploaded", "size": 4} for f in files], **fields}


class UpdateNoticeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.core = Path(tmp.name)
        (self.core / "VERSION").write_text("1.7.3\n")
        (self.core / "HASHES.json").write_text("{}")

    def test_passes_over_releases_without_a_file_for_this_pc(self):
        rows = [release("1.9.0", "DayShirube-1.9.0.dmg"), release("1.7.9", update_notice.SETUP),
                release("1.8.0", "DayShirube-1.8.0.dmg", update_notice.SETUP, body="New\n<!-- dayshirube-security: 1.7.5 -->"),
                release("2.0.0", update_notice.SETUP, prerelease=True), "broken"]
        found = update_notice.newest_release(rows, "1.7.3", update_notice.SETUP)
        self.assertEqual((found.version, found.security, found.notes), ("1.8.0", True, "New"))
        self.assertIsNone(update_notice.newest_release(rows, "1.8.0", update_notice.SETUP))
        self.assertIsNone(update_notice.newest_release(rows, "1.7.3", update_notice.ZIP))
        rows.append(release("1.8.1", "DayShirube-1.8.1.zip"))
        self.assertEqual(update_notice.newest_release(rows, "1.7.3", update_notice.ZIP).version, "1.8.1")

    def test_git_checkout_hears_about_security_updates_only(self):
        (self.core / "HASHES.json").unlink()
        (self.core / ".git").mkdir()
        notice = update_notice.Notice.for_server(self.core)
        self.assertEqual(notice.status()["command"], f"git -C {self.core} pull")
        for body, phase in (("New", "current"), ("New <!-- dayshirube-security: 1.7.3 -->", "current"),
                            ("New <!-- dayshirube-security: 1.7.5 -->", "available")):
            found = update_notice.newest_release([release("1.8.0", "DayShirube-1.8.0.dmg", body=body)], "1.7.3", None)
            with patch.object(update_notice, "latest_release", return_value=found):
                notice._check()
            self.assertEqual(notice.status()["phase"], phase)
            self.assertEqual(notice.status()["version"], "1.8.0" if phase == "available" else None)
        self.assertIn("'", update_notice.pull_command(Path("/my apps/bridge")))
        self.assertRaises(ValueError, notice.apply, "1.8.0")

    def test_only_released_copies_are_told(self):
        make = update_notice.Notice.for_server
        with patch.object(update_notice.sys, "platform", "win32"):
            self.assertEqual(make(self.core).asset, update_notice.SETUP)
        with patch.object(update_notice.sys, "platform", "linux"):
            self.assertEqual(make(self.core).asset, update_notice.ZIP)
        with patch.object(update_notice.sys, "platform", "darwin"), patch.object(first_run, "APP_CORE", self.core):
            self.assertIsNone(make(self.core))   # the Mac app updates itself
        (self.core / "HASHES.json").unlink()
        self.assertIsNone(make(self.core))

    def test_status_points_at_the_release_page_and_cannot_install(self):
        notice = update_notice.Notice("1.7.3", update_notice.SETUP)
        found = update_notice.newest_release([release("1.8.0", update_notice.SETUP)], "1.7.3", update_notice.SETUP)
        with patch.object(update_notice, "latest_release", return_value=found):
            notice._check()
        state = notice.status()
        self.assertEqual((state["phase"], state["version"], state["setup"]), ("available", "1.8.0", True))
        self.assertEqual(state["page"], "https://github.com/dayshirube/DayShirube/releases/tag/v1.8.0")
        for act in (notice.apply, notice.restore):
            self.assertRaises(ValueError, act, "1.8.0")
        with patch.object(update_notice, "latest_release", side_effect=OSError), self.assertLogs(update_notice.LOG):
            notice._check()
            self.assertEqual(notice.status()["phase"], "available")   # offline does not hide what was found
            notice.release = None
            notice._check()
        self.assertEqual((notice.status()["phase"], notice.status()["page"]), ("error", None))

    def test_a_restart_takes_over_the_last_result(self):
        cache = self.core / ".bridge" / "update-check.json"

        def start(current="1.7.3"):
            return update_notice.Notice(current, update_notice.SETUP, cache=cache)
        self.assertEqual(start()._load(), 0)
        found = update_notice.newest_release([release("1.8.0", update_notice.SETUP, body="New")], "1.7.3", update_notice.SETUP)
        with patch.object(update_notice, "latest_release", return_value=found):
            start()._check()
        again = start()
        self.assertGreater(again._load(), update_notice.RETRY)
        self.assertEqual((again.status()["phase"], again.status()["notes"]), ("available", "New"))
        self.assertEqual(start("1.8.0")._load(), 0)      # updated since
        with patch.object(update_notice, "latest_release", side_effect=OSError), self.assertLogs(update_notice.LOG):
            again._check()
        self.assertLessEqual(start()._load(), update_notice.RETRY)
        with patch.object(update_notice.time, "time", return_value=update_notice.time.time() + 86400):
            self.assertEqual(start()._load(), 0)
        cache.write_text("broken")
        self.assertEqual(start()._load(), 0)


if __name__ == "__main__":
    unittest.main()
