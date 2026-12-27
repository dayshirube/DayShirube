"""Autonomous preparation using the real calendar and draft store, no model traffic."""
import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch

from test_plan_draft import projects, task, tasks
import meeting_ahead as ahead

ANSWER = json.dumps({"ideas": [{"index": 1, "question": "Who can use this?"},
                               {"index": 0, "question": "How do I filter?"}]})


class Ahead(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.path = self.root / "meeting-ahead.json"
        self.now = dt.datetime(2026, 11, 5, 14)
        self.event = dict(title="Review", time="15:00-15:10")
        self.profile = {"weekly_meetings": {"thu": [self.event]}}
        self.projects = projects(task("QA-1", title="Search", status="done", last_touched=self.now.date()),
                                 task("QA-2", title="Filter", status="done", last_touched=self.now.date()),
                                 task("QA-3")) + projects(task("QA-4"), area="personal", pid="home")
        for p in self.projects:
            p["_file"] = p["id"] + ".yaml"
        self.enterContext(patch.multiple(tasks, DATA=self.root, GEN=self.root, load_profile=lambda:self.profile,
                                         load_projects=lambda:self.projects, holidays=lambda p:[],
                                         _daily_blocks=lambda d:[], load_ui=lambda:{"language":"en"}))
        self.ai = Mock(return_value=ANSWER)

    def view(self, **req):
        view = tasks.meeting_snapshot({"action":"read"}, self.now)
        body = dict(action="read", revision=view["revision"], localRevision=ahead.prep.stamp(ahead.read(self.path)))
        body.update(req)
        return ahead.configure(self.path, body, view, self.now)

    def schedule(self, **args):
        event = self.view()["events"][0]
        request = dict(action="schedule", key=event["key"], version=event["version"], project="work",
                       weekly=False, minutes=3, minimum=3, lead=120, agent="codex")
        request.update(args)
        return self.view(**request)

    def tick(self, *, enabled=True, ready=True):
        return ahead.tick(self.path, tasks.worklog_lock, tasks.meeting_snapshot, lambda a:ready,
                          lambda:enabled, run=self.ai, clock=lambda:self.now)

    def test_opt_in_time_stop_and_dedup(self):
        self.assertFalse(self.tick())
        self.schedule(weekly=True, lead=30)
        self.assertFalse(self.tick())
        self.now += dt.timedelta(minutes=30)
        self.assertFalse(self.tick(enabled=False))
        self.assertFalse(self.tick(ready=False))
        self.ai.assert_not_called()
        self.ai.side_effect = lambda *a: self.assertFalse(self.tick()) or ANSWER
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())
        view = self.view()
        entry, = view["entries"]
        self.assertTrue(entry["valid"])
        self.assertEqual(entry["status"], "pending")
        self.assertEqual(entry["suggestion"]["questions"]["QA-1"], "Who can use this?")
        self.assertEqual([v["questions"] for v in entry["variants"]], [7, 4])
        self.assertEqual(view["jobs"][0]["status"], "prepared")
        self.now += dt.timedelta(days=7)
        self.assertFalse(self.tick())
        for t in self.projects[0]["tasks"][:2]:
            t["last_touched"] = self.now.date()
        self.assertTrue(self.tick())
        self.assertEqual(self.ai.call_count, 2)

    def test_worker_and_backup(self):
        from contextlib import nullcontext
        self.schedule()
        tick = ahead.tick
        def step(*args):
            return tick(*args, run=self.ai, clock=lambda:self.now)
        with patch("time.sleep", side_effect=[None, None, StopIteration]), patch.object(ahead, "tick", step), \
                patch.object(tasks, "net_quiet", return_value=False), patch.object(tasks, "local_off", return_value=False), \
                patch.object(tasks, "_routine_ready", return_value=True), patch.object(tasks, "backup") as backup:
            with self.assertRaises(StopIteration):
                tasks.meeting_ahead_loop(nullcontext())
            backup.assert_called_once()
        self.ai.assert_called_once()
        self.assertEqual(self.view()["entries"][0]["status"], "pending")

    def test_revoke_before_reply(self):
        rule, = self.schedule()["jobs"]
        def stop(*args):
            self.view(action="cancel_schedule", series=rule["series"])
            return ANSWER
        self.ai.side_effect = stop
        self.assertFalse(self.tick())
        self.assertFalse(self.view()["entries"])
        self.assertFalse(self.view()["jobs"])
        with self.assertRaises(ValueError):
            self.schedule()

    def test_newer_input_and_manual_edits_win(self):
        self.schedule()
        def edit(*args):
            self.projects[0]["tasks"][0]["title"] = "Renamed"
            return ANSWER
        self.ai.side_effect = edit
        self.assertFalse(self.tick())
        self.assertEqual(self.view()["jobs"][0]["status"], "changed")
        self.assertFalse(self.view()["entries"])

    def test_manual_draft_blocks_model(self):
        v = self.schedule()
        e = v["events"][0]
        tasks.meeting_snapshot(dict(action="prepare", revision=v["revision"], key=e["key"], version=e["version"],
                                    refs=v["rows"][:1], base=2, extra=2, minimum=1), self.now)
        self.assertFalse(self.tick())
        self.ai.assert_not_called()
        self.assertNotIn("suggestion", self.view()["entries"][0])

    def test_invalid_scope_and_changed_event(self):
        for args in [dict(project="home"), dict(minutes=10), dict(localRevision="old"), dict(agent="auto"),
                     dict(weekly=1), dict(lead=2)]:
            with self.assertRaises(ValueError):
                self.schedule(**args)
        self.schedule()
        self.event["time"] = "15:00-15:11"
        self.assertFalse(self.tick())
        self.ai.assert_not_called()

    def test_invalid_answer_does_not_retry(self):
        self.schedule()
        self.ai.return_value = '{"ideas":[{"index":4,"question":"Which?"}]}'
        self.assertFalse(self.tick())
        self.assertFalse(self.tick())
        self.assertEqual(self.view()["jobs"][0]["status"], "failed")
        self.assertEqual(self.view()["entries"], [])
        self.ai.assert_called_once()

    def test_account_gate_and_minimal_payload(self):
        v = self.schedule()
        for agent in ("claude", "codex"):
            with patch("secrets_vault.agent_env",return_value={}), patch(agent+"_setup.find_bin",return_value="fake"), \
                    patch("codex_connection.billing",return_value="api") as billing, \
                    patch("claude_billing.auth_status",return_value=None) as auth, \
                    patch("chat_suggest._"+agent,return_value=ANSWER) as runner:
                args = (agent, v["events"][0], v["rows"], "en")
                self.assertIsNone(ahead.generate(*args))
                runner.assert_not_called()
                billing.return_value = "subscription"
                auth.return_value = {"loggedIn":True, "authMethod":"claude.ai"}
                self.assertEqual(ahead.generate(*args), ANSWER)
                self.assertEqual(json.loads(runner.call_args.args[1]), {"meeting":"Review", "titles":["Search","Filter"]})
