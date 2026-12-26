"""WSL: the distribution name for a systemd service, paths for the Windows browser. Any OS: meetings to report skip days off."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

CORE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(CORE / "tools"))
import drawio_png  # noqa: E402
import wsl_env  # noqa: E402


def answer(text):
    return mock.Mock(return_value=subprocess.CompletedProcess([], 0, stdout=text + "\n", stderr=""))


class Distro(unittest.TestCase):
    def test_reads_both_share_names(self):
        for root in (r"\\wsl.localhost\Ubuntu-24.04", "\\\\wsl$\\Ubuntu-24.04\\"):
            with mock.patch.object(wsl_env.subprocess, "run", answer(root)):
                self.assertEqual(wsl_env.distro(), "Ubuntu-24.04")

    def test_unknown_answer_or_no_wslpath(self):
        with mock.patch.object(wsl_env.subprocess, "run", answer("C:\\")):
            self.assertIsNone(wsl_env.distro())
        with mock.patch.object(wsl_env.subprocess, "run", side_effect=FileNotFoundError):
            self.assertIsNone(wsl_env.distro())

    def test_fills_in_only_what_is_missing(self):
        with mock.patch.object(wsl_env, "is_wsl", return_value=True), mock.patch.object(wsl_env, "distro", return_value="Debian"):
            with mock.patch.dict(os.environ, {"WSL_DISTRO_NAME": "Mine"}):
                wsl_env.ensure()
                self.assertEqual(os.environ["WSL_DISTRO_NAME"], "Mine")
            with mock.patch.dict(os.environ):
                os.environ.pop("WSL_DISTRO_NAME", None)
                wsl_env.ensure()
                self.assertEqual(os.environ["WSL_DISTRO_NAME"], "Debian")


class BrowserPaths(unittest.TestCase):
    EXE = "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"

    def test_windows_browser_from_wsl(self):
        with mock.patch.object(drawio_png.sys, "platform", "linux"):
            with mock.patch.object(drawio_png.subprocess, "run", answer(r"\\wsl.localhost\Ubuntu\tmp\図 1.html")):
                self.assertEqual(drawio_png.for_browser(self.EXE, Path("/tmp/図 1.html")),
                                 (r"\\wsl.localhost\Ubuntu\tmp\図 1.html", "file://wsl.localhost/Ubuntu/tmp/%E5%9B%B3%201.html"))
            with mock.patch.object(drawio_png.subprocess, "run", answer(r"C:\work\a.html")):
                self.assertEqual(drawio_png.for_browser(self.EXE, Path("/mnt/c/work/a.html"))[1], "file:///C:/work/a.html")

    def test_a_browser_inside_other_limits_does_not_add_its_own(self):
        for inside in (True, False):
            with mock.patch.object(drawio_png, "nested", return_value=inside):
                self.assertEqual("--no-sandbox" in drawio_png.headless("chrome", Path("/tmp/p")), inside)
        with mock.patch.object(drawio_png.sys, "platform", "linux"):
            self.assertFalse(drawio_png.nested())

    def test_native_browser_keeps_the_path(self):
        page = Path(tempfile.gettempdir()).resolve() / "a.html"
        self.assertEqual(drawio_png.for_browser("/usr/bin/chromium", page), (str(page), page.as_uri()))


class Reports(unittest.TestCase):
    def test_next_meeting_is_after_the_holidays(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "projects").mkdir(parents=True)
            (Path(tmp) / ".bridge").mkdir()
            (data / "people.yaml").write_text("people: []\n", encoding="utf-8")
            (data / "profile.yaml").write_text(
                "holidays: [2026-12-24, 2026-12-28, 2026-12-29, 2026-12-30, 2026-12-31, 2027-01-01, 2027-01-04]\n"
                "weekly_meetings:\n  thu:\n    - {time: '13:00-14:00', title: Sprint, report_to: [Alex]}\n"
                "schedule_exceptions:\n  - {date: 2026-12-29, time: '10:00-10:30', title: One-off, report_to: [Alex]}\n", encoding="utf-8")
            code = "import sys, datetime as dt; sys.path.insert(0, 'tools'); import tasks\n" \
                   "print([(r['meeting'], str(r['date']), str(r['since'])) for r in tasks.reports(dt.date(2026, 12, 25))])"
            r = subprocess.run([sys.executable, "-c", code], cwd=CORE, env={**os.environ, "BRIDGE_HOME": tmp},
                               capture_output=True, encoding="utf-8", timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(r.stdout.strip(), str([("One-off", "2026-12-29", "2026-12-18"), ("Sprint", "2027-01-07", "2026-12-17")]))


if __name__ == "__main__":
    unittest.main()
