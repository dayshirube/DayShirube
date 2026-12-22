"""Japan's public holidays as days off (tools/public_holidays.py)."""
import datetime as dt
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import public_holidays
import settings
import tasks
import yaml

NEW_YEAR = dt.date(2027, 1, 1)
OWN = dt.date(2026, 12, 30)

# The calendar's own copy of the rules, run without a browser: the dates and names it gives for each year
CALENDAR = """
const window = globalThis; window.fieldMenu = { say: (x) => x, locale: () => "ja-JP", add() {} };
%s
const out = {};
for (let d = new Date(2006, 0, 1); d.getFullYear() < 2101; d.setDate(d.getDate() + 1)) {
  const name = window.holidayName(new Date(d));
  if (name) out[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`] = name;
}
process.stdout.write(JSON.stringify(out));
"""


class PublicHolidaysTest(unittest.TestCase):
    def year(self, year):
        return [f"{d:%m-%d}" for d in sorted(public_holidays.days(year, year))]

    def test_published_years(self):
        # As announced by the Cabinet Office
        self.assertEqual(self.year(2026), ["01-01", "01-12", "02-11", "02-23", "03-20", "04-29", "05-03", "05-04", "05-05", "05-06",
                                           "07-20", "08-11", "09-21", "09-22", "09-23", "10-12", "11-03", "11-23"])
        self.assertEqual(self.year(2027), ["01-01", "01-11", "02-11", "02-23", "03-21", "03-22", "04-29", "05-03", "05-04", "05-05",
                                           "07-19", "08-11", "09-20", "09-23", "10-11", "11-03", "11-23"])

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_the_calendar_shows_the_same_days(self):
        script = CALENDAR % (ROOT / "app/js/core/date-menu.js").read_text(encoding="utf-8")
        run = subprocess.run(["node", "-"], input=script, capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads(run.stdout), {d.isoformat(): public_holidays.name(d) for d in public_holidays.days()})

    def test_off_and_on(self):
        for profile, language, expected in (({}, "ja", True), ({}, "en", False), ({"public_holidays": True}, "en", True),
                                            ({"public_holidays": False}, "ja", False)):
            with self.subTest(profile=profile, language=language), patch.object(tasks, "load_ui", return_value={"language": language}):
                days = tasks.holidays({**profile, "holidays": [OWN]})
                self.assertIn(OWN, days)
                self.assertEqual(NEW_YEAR in days, expected)
                self.assertEqual(tasks.is_workday(NEW_YEAR, days), not expected)
                shown = tasks._screen_holidays({**profile, "holidays": [OWN]})
                self.assertIn("2026-12-30", shown)
                self.assertEqual(f"{dt.date.today().year}-01-01" in shown, expected)

    def test_settings_write_one_line(self):
        with TemporaryDirectory() as folder:
            data = Path(folder)
            (data / "profile.yaml").write_text("holidays: []   # days off\n", encoding="utf-8")
            req = {"name": "田中", "work_start": "09:00", "work_end": "17:30"}
            settings.save_profile(data, req)
            read = lambda: yaml.safe_load((data / "profile.yaml").read_text(encoding="utf-8"))
            self.assertNotIn("public_holidays", read())
            for value in (False, True):
                settings.save_profile(data, {**req, "public_holidays": value})
                self.assertIs(read()["public_holidays"], value)
            self.assertIn("# days off", (data / "profile.yaml").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
