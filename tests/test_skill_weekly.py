"""Weekly checks can start after the last improvement was applied."""
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import skill_grow as grow
import skill_optimize as opt


class WeeklyChecks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        roots = patch.object(grow, "_roots", return_value={"user": self.ws / "skills-user"})
        roots.start()
        self.addCleanup(roots.stop)
        self.path = self.ws / "skills-user/sample/SKILL.md"
        self.path.parent.mkdir(parents=True)
        self.text = "---\nname: sample\ndescription: Summarize a meeting\n---\n# Notes\nList decisions.\n"
        self.path.write_text(self.text)
        self.key = opt.target("user", "sample")

    def switch(self, enabled):
        grow.action(self.ws, [], dict(action="optimize", scope="user", name="sample", enabled=enabled))

    def test_tidy_version_checks_locally_once_a_week(self):
        result = dict(state="adopted", after=3)
        now = time.time()
        opt.update(self.ws, self.key, checked=now, result=result)
        row, = opt.report(self.ws, [])["rows"]
        self.assertTrue(row["can_weekly"])
        self.assertFalse(row["plan"])
        self.switch(True)
        with patch.object(grow, "_ask_ai") as ask, patch.object(opt, "prepare", wraps=opt.prepare) as check:
            with patch("time.time", return_value=now + 7*86400 - 1):
                opt.schedule(self.ws, [])
            check.assert_not_called()
            with patch("time.time", return_value=now + 7*86400):
                opt.schedule(self.ws, [])
                opt.schedule(self.ws, [])
            check.assert_called_once()
            ask.assert_not_called()
        settings = opt.config(self.ws)
        self.assertNotIn("_daily", settings)
        self.assertEqual(settings[self.key]["result"], result)
        self.assertTrue(settings[self.key]["enabled"])
        self.assertEqual(self.path.read_text(), self.text)
        self.switch(False)
        self.assertFalse(opt.config(self.ws)[self.key]["enabled"])

    def test_changed_version_pauses_without_upload(self):
        self.switch(True)
        self.path.write_text(self.text + "Add a summary.\n")
        with patch.object(grow, "_ask_ai") as ask:
            opt.schedule(self.ws, [])
            ask.assert_not_called()
        entry = opt.config(self.ws)[self.key]
        self.assertFalse(entry["enabled"])
        self.assertEqual(entry["result"]["state"], "changed")

    def test_ineligible_skill_cannot_enroll(self):
        (self.path.parent / ".source.json").write_text("{}")
        row, = opt.report(self.ws, [])["rows"]
        self.assertFalse(row["can_weekly"])
        with self.assertRaises(ValueError):
            self.switch(True)
        self.assertNotIn(self.key, opt.config(self.ws))

    def test_new_review_flag_pauses_weekly_checks(self):
        self.switch(True)
        self.path.write_text(self.text + "[Notes](missing.md)\n")
        with patch.object(grow, "_ask_ai") as ask:
            opt.schedule(self.ws, [])
            ask.assert_not_called()
        self.assertFalse(opt.config(self.ws)[self.key]["enabled"])
