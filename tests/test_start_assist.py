"""Setup suggestions, reminder preferences and the first timetable."""
import datetime as dt
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import yaml
from test_plan_draft import WED, THU, FRI, MON, Workspace, profile, projects, task, tasks
import onboarding_edit
import plan_draft
import start_insight


class Suggestions(unittest.TestCase):
    def test_preview_is_local_limited_and_skips_links(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "README.md").write_text("# Library\nBrowse books\nAPI_KEY=abc\n```\nignore\n```", encoding="utf8")
            (folder / "STATUS.yaml").write_text("summary: >-\n  Ready\nnext: Try it\n", encoding="utf8")
            (folder / "AGENTS.md").write_text("do not include", encoding="utf8")
            with patch.object(Path, "is_symlink", lambda p: p.name == "TASKS.md"):
                (folder / "TASKS.md").write_text("linked", encoding="utf8")
                info = start_insight.preview(folder)
            self.assertEqual(info["fields"], dict(name="Library", goal="Browse books", summary="Ready", task="Try it"))
            for marker in ("abc", "ignore", "do not include", "linked"):
                self.assertNotIn(marker, info["excerpt"])

    @patch("codex_setup.find_bin", return_value="codex")
    @patch("chat_suggest._codex", return_value='```json\n{"name":"Book","goal":null,"extra":"abc"}\n```')
    def test_reviewed_input_only(self, ask, find):
        for unsafe in ("", "password=hello", "a" * 4501, "me@example.com"):
            with self.assertRaises(ValueError):
                start_insight.suggest(None, "codex", unsafe, "ja")
        ask.assert_not_called()
        self.assertEqual(start_insight.suggest(None, "codex", "Reviewed", "en"), {"fields": {"name": "Book"}})
        self.assertTrue(ask.call_args.kwargs["isolated"])
        self.assertEqual(json.loads(ask.call_args.args[1]), {"documents": "Reviewed"})

    @patch("cloud_link.load", return_value={"url": "disabled"})
    @patch("cloud_link.ask_ai", return_value={"text": "not json"})
    @patch("chat_suggest._claude")
    def test_no_provider_fallback(self, claude, ask, load):
        with self.assertRaises(ValueError):
            start_insight.suggest(None, "bridge-ai", "Reviewed", "ja")
        self.assertEqual(ask.call_count, 1)
        claude.assert_not_called()

    def test_reminders_are_validated_before_any_write(self):
        with TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            shutil.copytree(Path(__file__).resolve().parents[1] / "template/workspace/data", data)
            req = dict(name="Example", work_start="10:00", work_end="17:00")
            prof = data / "profile.yaml"
            original = prof.read_bytes()
            for bad in ({"notify_minutes": 121}, {"notify_os": "yes"}, {"gcal_push": True}):
                with self.assertRaises(ValueError):
                    onboarding_edit.save_basics(data, dict(req, reminders=bad))
                self.assertEqual(prof.read_bytes(), original)
            reminders = dict(notify_os=True, notify_minutes=15, notify_meetings=True, notify_review=False)
            onboarding_edit.save_basics(data, dict(req, reminders=reminders))
            prefs = yaml.safe_load(prof.read_text(encoding="utf8"))["preferences"]
            self.assertEqual({k: prefs[k] for k in reminders}, reminders)


class FirstDay(unittest.TestCase):
    def setUp(self):
        self.ws = self.enterContext(Workspace(profile(), projects(task("WORK-1"), task("WORK-2"))))
        self.enterContext(patch.object(tasks, "GEN", self.ws.data / ".bridge"))
        tasks.start_save_state(request="setup", items=[{"task": "WORK-2"}])
        self.google = self.enterContext(patch("google_calendar.calendar_range", return_value={}))
        self.feeds = Mock(refreshing=False)
        self.feeds.view.return_value = {}
        self.now = dt.datetime.combine(WED, dt.time(8))
        original = tasks.start_day_offer
        self.enterContext(patch.object(tasks, "start_day_offer", lambda f, tz: original(f, tz, self.now)))

    def offer(self, **kw):
        return tasks.start_first_day(dict(request="setup", tz="Asia/Tokyo", **kw), self.feeds)

    def test_preview_accept_and_automatic_draft(self):
        self.feeds.view.return_value = {"days": {str(WED): [{"start": "09:00", "end": "10:30"}]}}
        self.google.return_value = {"days": {str(WED): [{"start": "10:30", "end": "11:00"},
                                                         {"busy": False, "start": None, "end": None}]}}
        plan = self.offer()
        self.assertIsNone(self.ws.text(WED))
        self.assertEqual((plan["blocks"][0]["task"], plan["blocks"][0]["start"]), ("WORK-2", "11:00"))
        self.assertTrue(self.offer(accept=plan["key"])["saved"])
        self.assertEqual(plan_draft.status(self.ws.text(WED)), "draft-edited")
        self.assertFalse(tasks.plan_draft_make(WED, self.now)["made"])
        self.assertEqual(tasks.start_state()["first_day"], str(WED))
        with self.assertRaises(ValueError):
            self.offer(accept=plan["key"])
        self.assertIsNone(self.ws.text(THU))

    def test_real_ics_cache_and_hidden_event_details(self):
        import ics_subscriptions
        data = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:test\r\n"
                "DTSTART:20261209T000000Z\r\nDTEND:20261209T020000Z\r\nSUMMARY:Private event\r\n"
                "END:VEVENT\r\nEND:VCALENDAR\r\n")
        self.feeds = ics_subscriptions.Subscriptions(tasks.GEN)
        with patch.object(ics_subscriptions, "download", return_value=data):
            self.feeds.change(dict(action="add", name="Team", url="https://example.test/calendar.ics"))
            result = self.offer()
            self.assertEqual(result["blocks"][0]["start"], "11:00")
            self.assertNotIn("Private event", str(result))
            self.offer(accept=result["key"])
            self.assertNotIn("Private event", self.ws.text(WED))

    def test_never_overwrite_a_new_diary(self):
        key = self.offer()["key"]
        (self.ws.data / "daily" / f"{WED}.md").write_text("existing", encoding="utf8")
        with self.assertRaises(ValueError):
            self.offer(accept=key)
        self.assertEqual(self.ws.text(WED), "existing")
        self.assertIsNone(self.ws.text(THU))

    def test_calendar_change_weekend_and_errors(self):
        key = self.offer()["key"]
        self.feeds.view.return_value = {"days": {str(d): [{"start": "", "end": ""}] for d in (WED, THU, FRI)}}
        with self.assertRaises(ValueError):
            self.offer(accept=key)
        self.assertEqual(self.offer()["date"], str(MON))
        self.feeds.refreshing = True
        with self.assertRaises(ValueError):
            self.offer()
        self.feeds.refreshing = False
        self.google.return_value = {"errors": ["offline"]}
        with self.assertRaises(ValueError):
            self.offer()
        self.assertIsNone(self.ws.text(WED))

    def test_no_past_work_or_guessing_other_tasks(self):
        self.now = self.now.replace(hour=14, minute=12)
        self.assertGreaterEqual(next(b for b in self.offer()["blocks"] if b["task"])["start"], "14:15")
        tasks.start_save_state(items=[{"task": "WORK-99"}])
        self.assertEqual(self.offer()["blocks"], [])
