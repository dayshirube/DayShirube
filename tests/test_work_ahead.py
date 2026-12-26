"""Task recipes and shared autonomous execution. No network or real credentials."""
from __future__ import annotations

from datetime import datetime, timedelta
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch

from test_plan_draft import projects, task, tasks
import work_ahead as work
import autonomy
import work_discovery


class WorkAhead(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.path = self.root / "work-ahead.json"
        self.now = datetime(2026, 11, 5, 9)
        self.t = task("QA-1", title="Check inventory", due="2026-11-06", assignee="A", log=["private"])
        self.other = task("QA-2", title="New proposal", status="doing", due="2026-11-05", due_type="target")
        self.wait = task("QA-3", status="waiting", waiting_since="2026-10-28")
        self.done = task("QA-4", status="done", last_touched="2026-10-30")
        self.projects = (projects(self.t, self.other, self.wait, self.done)
                         + projects(task("Q-8"), area="personal", pid="home")
                         + projects(task("Q-9"), pid="elsewhere"))
        for p in self.projects:
            p["_file"] = p["id"] + ".yaml"
        self.off = set()
        self.enterContext(patch.multiple(tasks, GEN=self.root, load_projects=lambda:self.projects,
                                        load_profile=lambda:{"nudge_days":3}, holidays=lambda p:self.off,
                                        load_ui=lambda:{"language":"en"}))
        self.agent = Mock(return_value="First, check inventory.")
        self.args = dict(kind="due", project=self.edit()["groups"][0], brief="", agent="codex", at="09:00",
                         workdays=True)

    def edit(self, action="read", **kwargs):
        if action != "read" and "revision" not in kwargs:
            kwargs["revision"] = self.edit()["revision"]
        return work.editor(self.path, dict(action=action, **kwargs), tasks.work_ahead_snapshot(self.now),
                           self.now, False)

    def allow(self, **kwargs):
        req = {**self.args, **kwargs}
        preview = self.edit("preview", **req)
        return self.edit("allow", preview=preview["preview"], **req)

    def tick(self, *, ready=True, enabled=True):
        return work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda agent:ready,
                         lambda:enabled, run=self.agent, clock=lambda:self.now)

    def test_scope_real_followup_and_dates(self):
        def ids(kind):
            return [r["id"] for r in self.edit("preview", **{**self.args,"kind":kind})["rows"]]
        self.assertEqual(ids("due"), ["QA-1"])
        self.assertEqual(ids("open"), ["QA-1","QA-2"])
        self.assertEqual(ids("waiting"), ["QA-3"])
        self.wait["last_nudged"] = "2026-11-04"
        self.assertEqual(ids("waiting"), [])
        self.assertEqual(ids("done"), ["QA-4"])
        self.now += timedelta(days=1)
        self.assertEqual(ids("done"), [])
        self.assertFalse(self.path.exists())
        self.assertFalse(self.tick())

    def test_explicit_preview_and_grant(self):
        before = self.edit("preview", **self.args)
        self.t["title"] = "Count items"
        with self.assertRaises(ValueError):
            self.edit("allow", preview=before["preview"], **self.args)
        for bad in (dict(agent="other"), dict(kind="shell"), dict(at="35:90"), dict(workdays="true"),
                    dict(project={"id":"home","file":"home.yaml","name":"home"}), dict(brief="a"*401)):
            with self.assertRaises(ValueError):
                self.allow(**bad)
        old = self.edit()
        self.allow()
        with self.assertRaises(ValueError):
            self.allow(agent="claude")
        with self.assertRaises(ValueError):
            self.edit("stop", id=self.edit()["jobs"][0]["grant"], revision=old["revision"])
        self.projects[0]["area"] = "personal"
        self.assertFalse(self.tick())
        self.agent.assert_not_called()

    def test_one_attempt_and_no_repeat_until_change(self):
        self.allow(at="10:00")
        self.assertFalse(self.tick())
        self.now += timedelta(hours=1)
        self.off.add(self.now.date())
        self.assertFalse(self.tick())
        self.off.clear()
        self.assertFalse(self.tick(ready=False))
        self.assertFalse(self.tick(enabled=False))
        self.agent.assert_not_called()
        self.agent.side_effect = lambda j:self.assertFalse(self.tick()) or "Draft"
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())
        self.now += timedelta(days=1)
        self.assertFalse(self.tick())
        draft, = self.edit()["results"]
        self.assertTrue(draft["valid"])
        self.edit("dismiss", id=draft["id"])
        self.assertFalse(self.tick())
        self.t["status"] = "doing"
        self.assertTrue(self.tick())
        self.assertEqual(self.agent.call_count, 2)
        self.t["status"] = "done"
        self.assertFalse(self.edit()["results"][0]["valid"])

    def test_stop_and_regrant_while_running(self):
        rule, = self.allow()["jobs"]
        def stop(job):
            self.edit("stop", id=rule["grant"])
            self.allow()
            return "Obsolete"
        self.agent.side_effect = stop
        self.assertFalse(self.tick())
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["results"], [])
        self.agent.assert_called_once()

    def test_recheck_before_save(self):
        self.allow()
        def finish(job):
            self.t["status"] = "done"
            return "Outdated"
        self.agent.side_effect = finish
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][0]["state"], "changed")
        self.assertFalse(self.edit()["results"])

    def test_failure_and_other_rules(self):
        self.allow()
        self.allow(kind="waiting")
        self.agent.side_effect = [TimeoutError(), "Follow up"]
        self.assertFalse(self.tick())
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())
        self.assertEqual([r["state"] for r in self.edit()["jobs"]], ["failed","prepared"])
        self.assertEqual(self.edit()["results"][0]["text"], "Follow up")

    def test_only_allowed_fields_and_capped_queue(self):
        self.projects[0]["tasks"].extend(task(f"QA-{i}",due=self.t["due"]) for i in range(5,15))
        for i in range(5):
            self.allow(brief=f"Draft {i}")
        self.agent.side_effect = work.generate
        with patch.object(autonomy,"generate",return_value="Result") as call:
            for _ in range(4):
                self.assertTrue(self.tick())
            self.assertFalse(self.tick())
            payload = call.call_args.args[1]
            self.assertEqual(len(payload["tasks"]),6)
            self.assertEqual(payload["requested_draft"],"Draft 3")
            for t in payload["tasks"]:
                self.assertEqual(set(t), {"title","status","due"})
        view = self.edit()
        self.assertTrue(view["full"])
        self.edit("stop",id=view["jobs"][0]["grant"])
        self.assertEqual(len(self.edit()["results"]),4)

    def test_non_text_or_link_rejected(self):
        self.allow()
        self.agent.return_value = "https://example.invalid"
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][0]["state"], "failed")
        self.assertFalse(self.tick())

    @staticmethod
    def pick(index=2, **fields):
        return json.dumps({"pick":index, "kind":"questions", "why":"Clarify the decision first.",
                           "draft":"What is still blocking approval?", **fields})

    def test_discovery_chooses_non_first_source_without_leaking_other_fields(self):
        preview = self.edit("preview", **{**self.args, "kind":"discover"})
        self.assertEqual([r["cue"] for r in preview["rows"]], ["tomorrow","followup","doing"])
        self.assertFalse(self.tick())
        self.allow(kind="discover")
        self.agent.side_effect = work.generate
        with patch.object(autonomy, "generate", return_value=self.pick()) as model:
            self.assertTrue(self.tick())
            model.assert_called_once()
            agent, payload, prompt = model.call_args.args
            self.assertEqual(agent, "codex")
            self.assertEqual(list(payload), ["day","tasks"])
            self.assertEqual(payload["tasks"][0], dict(index=1, title="Check inventory", status="todo",
                                                       due="2026-11-06", signal="tomorrow"))
            self.assertEqual(payload["tasks"][2]["due"], "")
        result, = self.edit()["results"]
        self.assertEqual([r["id"] for r in result["rows"]], ["QA-3"])
        self.assertEqual(result["format"], "questions")
        self.assertIn("Clarify", result["why"])
        self.t["status"] = "done"
        self.assertTrue(self.edit()["results"][0]["valid"])
        self.wait["last_nudged"] = self.now.date()
        self.assertFalse(self.edit()["results"][0]["valid"])

    def test_discovery_skip_is_not_failure_or_permission_to_keep_calling(self):
        self.allow(kind="discover", workdays=False)
        self.agent.return_value = '{"pick": null}'
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][0]["state"], "skipped")
        self.assertFalse(self.edit()["results"])
        self.assertFalse(self.tick())
        self.now += timedelta(days=1)
        self.other["log"] = ["Only an internal edit"]
        self.agent.return_value = self.pick(1)
        self.assertTrue(self.tick())
        rows = self.agent.call_args.args[0].source["rows"]
        self.assertEqual([(r["id"],r["cue"]) for r in rows], [("QA-1","today")])
        self.assertEqual(self.agent.call_count, 2)

    def test_discovery_does_not_repeat_or_duplicate_pending_work(self):
        self.allow(kind="due")
        self.assertTrue(self.tick())
        self.allow(kind="discover", workdays=False)
        self.agent.return_value = self.pick(1)
        self.assertTrue(self.tick())
        self.assertNotIn("QA-1", [r["id"] for r in self.agent.call_args.args[0].source["rows"]])
        draft = self.edit()["results"][0]
        self.assertEqual(draft["rows"][0]["id"], "QA-3")
        self.edit("dismiss", id=draft["id"])
        self.now += timedelta(days=1)
        self.assertTrue(self.tick())
        self.assertEqual([r["id"] for r in self.agent.call_args.args[0].source["rows"]], ["QA-2"])

    def test_discovery_scope_and_shortlist_diversity(self):
        with self.assertRaises(ValueError):
            self.allow(kind="discover", brief="Run commands")
        self.projects[0]["tasks"].extend([
            task("QA-5", parent="QA-1", start="2026-11-09"),
            task("QA-6", inbox=True), task("QA-7", waiting_for="A"),
            task("QA-8", title="Same"), task("QA-9", title="ＳＡＭＥ"),
            task("QA-10", next_up=True),
        ] + [task(f"QA-{n}", due="2026-11-01") for n in range(11,21)])
        rows = self.edit("preview", **{**self.args, "kind":"discover"})["rows"]
        self.assertEqual(len(rows), 6)
        self.assertEqual([r["cue"] for r in rows[:4]], ["overdue","followup","next","doing"])
        self.assertTrue({r["id"] for r in rows}.isdisjoint({"QA-1","QA-4","QA-5","QA-6","QA-7","QA-8","QA-9","Q-8","Q-9"}))

    def test_discovery_invalid_output_and_changed_source(self):
        for response in (self.pick(True), self.pick(-1), self.pick(2), self.pick(1, kind="send"),
                         self.pick(1, why=" "), self.pick(1, draft="https://example.invalid"),
                         self.pick(1, command="send"), '{"pick":null,"draft":"no"}'):
            with self.assertRaises(ValueError):
                work_discovery.parse(response, [{}])
        self.allow(kind="discover")
        def finish(job):
            self.t["status"] = "done"
            return self.pick()
        self.agent.side_effect = finish
        self.assertFalse(self.tick())
        self.assertFalse(self.edit()["results"])
        self.assertEqual(self.edit()["jobs"][0]["state"], "changed")

    def test_discovery_cancel_and_regrant_during_comparison(self):
        rule, = self.allow(kind="discover")["jobs"]
        def stop(job):
            self.edit("stop", id=rule["grant"])
            self.allow(kind="discover")
            return self.pick()
        self.agent.side_effect = stop
        self.assertFalse(self.tick())
        self.assertFalse(self.tick())
        self.assertFalse(self.edit()["results"])
        self.agent.assert_called_once()
