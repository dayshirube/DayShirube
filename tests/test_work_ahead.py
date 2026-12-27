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

    def discovery_draft(self, index=3):
        self.allow(kind="discover", workdays=False)
        self.agent.return_value = self.pick(index, draft="Private previous draft", why="Past decision")
        self.assertTrue(self.tick())
        return self.edit()["results"][0]["id"]

    def test_explicit_feedback_is_scoped_and_changes_ranking_and_generation(self):
        key = self.discovery_draft()
        self.projects[0]["tasks"].extend([
            task("QA-5", status="doing"), task("QA-6", priority="high"),
            task("QA-7", due="2026-11-07")])
        rule, = self.edit()["jobs"]
        def order():
            rows = work.selected(rule, tasks.work_ahead_snapshot(self.now), self.now.date(), autonomy.read(self.path))
            return [r["id"] for r in rows]
        self.assertLess(order().index("QA-6"), order().index("QA-5"))
        view = self.edit("feedback", id=key, vote="accept")
        self.assertEqual(view["results"], [])
        self.assertEqual(view["history"][0]["text"], "Private previous draft")
        self.assertEqual(set(self.edit(summary=True)), {"jobs", "results"})
        self.assertEqual(view["profiles"][0]["cues"], {"doing":[1,0]})
        self.assertEqual(view["profiles"][0]["formats"], {"questions":[1,0]})
        self.assertLess(order().index("QA-5"), order().index("QA-6"))
        self.assertEqual(order()[0], "QA-1")
        self.assertFalse(self.tick())
        self.now += timedelta(days=1)
        self.agent.side_effect = work.generate
        with patch.object(autonomy, "generate", return_value=self.pick(1)) as model:
            self.assertTrue(self.tick())
            agent, payload, prompt = model.call_args.args
            self.assertEqual(list(payload), ["day","tasks"])
            self.assertIn('"questions": "prefer"', prompt)
            self.assertIn('"doing": "prefer"', prompt)
            for value in ("Past decision", "Private previous draft", key, "accept"):
                self.assertNotIn(value, str(model.call_args))
        other = view["groups"][1]
        self.assertFalse(work_discovery.profile(autonomy.read(self.path), other)["ids"])

    def test_reasons_undo_and_reset_without_losing_saved_text(self):
        key = self.discovery_draft()
        for vote, cues, formats in (
                ("reject_task", {"doing":[0,1]}, {}),
                ("reject_format", {}, {"questions":[0,1]}),
                ("reject", {"doing":[0,1]}, {"questions":[0,1]})):
            result = self.edit("feedback", id=key, vote=vote)
            profile, = result["profiles"]
            self.assertEqual(profile["cues"], cues)
            self.assertEqual(profile["formats"], formats)
            hints = work_discovery.hints(profile, [{"cue":"doing"}])
            self.assertTrue(all(x == "less" for d in hints.values() for x in d.values()))
            with self.assertRaises(ValueError):
                self.edit("feedback", id=key, vote="accept")
            result = self.edit("undo_feedback", id=key)
            self.assertFalse(result["profiles"])
            self.assertEqual(result["results"][0]["id"], key)
        self.edit("feedback", id=key, vote="accept")
        self.edit("reset_feedback", project=self.args["project"])
        current = self.edit()
        self.assertEqual(current["history"][0]["text"], "Private previous draft")
        self.assertFalse(current["profiles"][0]["ids"])
        self.assertFalse(current["profiles"][0]["cues"])
        self.assertFalse(current["profiles"][0]["formats"])

    def test_stale_or_non_discovery_drafts_are_not_learning_signals(self):
        self.allow()
        self.assertTrue(self.tick())
        manual = self.edit()["results"][0]["id"]
        with self.assertRaises(ValueError):
            self.edit("feedback", id=manual, vote="accept")
        self.edit("dismiss", id=manual)
        self.assertFalse(self.edit()["profiles"])
        key = self.discovery_draft()
        for fields in (dict(vote="unknown"), dict(vote="accept",revision="old")):
            with self.assertRaises(ValueError):
                self.edit("feedback", id=key, **fields)
        self.other["status"] = "done"
        with self.assertRaises(ValueError):
            self.edit("feedback", id=key, vote="reject")
        self.assertFalse(self.edit()["history"])
        self.assertEqual(self.edit()["results"][0]["id"], key)

    def test_preferences_only_use_recent_votes_and_never_demote_urgent_work(self):
        group = self.args["project"]
        history = {str(i):dict(rule=dict(project=group), vote="accept" if i == 0 else "reject",
                               format="questions", rows=[dict(cue="tomorrow")]) for i in range(21)}
        stats = work_discovery.profile({"history":history}, group)
        self.assertEqual(stats["formats"], {"questions":[0,20]})
        self.assertFalse(stats["cues"])
        self.assertNotIn("0", stats["ids"])
        stats["cues"]["doing"] = [20,0]
        rows = [dict(id=str(i), title=c, cue=c, due="", status="doing")
                for i,c in enumerate(reversed(work_discovery.ORDER))]
        shortlist = work_discovery.shortlist(rows, {}, "x", 6, stats)
        self.assertEqual([r["cue"] for r in shortlist[:3]], ["overdue","today","tomorrow"])

    def test_reset_during_generation_discards_the_outdated_answer(self):
        key = self.discovery_draft()
        self.edit("feedback", id=key, vote="accept")
        self.now += timedelta(days=1)
        def reset(job):
            self.edit("reset_feedback", project=self.args["project"])
            return self.pick(1)
        self.agent.side_effect = reset
        self.assertFalse(self.tick())
        self.assertFalse(self.edit()["results"])
        self.assertEqual(self.edit()["jobs"][0]["state"], "changed")

    def enable_ideas(self):
        key = self.discovery_draft()
        self.edit("feedback", id=key, vote="accept")
        self.edit("stop", id=self.edit()["jobs"][0]["grant"])
        self.allow(kind="idea", workdays=False)
        self.agent.reset_mock()
        self.agent.return_value = self.pick(1, title="Prepare review criteria")
        return key

    def test_idea_needs_opt_in_and_current_positive_evidence(self):
        self.allow(kind="idea", workdays=False)
        self.assertFalse(self.tick())
        self.agent.assert_not_called()
        self.edit("stop", id=self.edit()["jobs"][0]["grant"])
        key = self.discovery_draft()
        self.edit("feedback", id=key, vote="reject")
        self.allow(kind="idea")
        self.assertFalse(self.tick())
        self.agent.assert_called_once()
        with self.assertRaises(ValueError):
            self.allow(kind="idea", brief="outside instructions")

    def test_idea_payload_and_history_do_not_autocreate_or_chain(self):
        seed = self.enable_ideas()
        self.agent.side_effect = work.generate
        with patch.object(autonomy, "generate", return_value=self.agent.return_value) as model:
            self.assertTrue(self.tick())
            agent, payload, prompt = model.call_args.args
            self.assertEqual(payload["preferences"], {"cues":{"doing":"prefer"}, "formats":{"questions":"prefer"}})
            self.assertEqual(payload["task"]["title"], "New proposal")
            for private in (seed, "Private previous draft", "Check inventory", "QA-2"):
                self.assertNotIn(private, str(model.call_args))
        idea, = self.edit()["results"]
        self.assertEqual(idea["idea"], "Prepare review criteria")
        self.assertTrue(idea["valid"])
        history = self.edit("feedback", id=idea["id"], vote="accept")["history"]
        self.assertTrue(history[0]["canAdd"])
        self.assertEqual(len(self.projects[0]["tasks"]), 4)
        self.now += timedelta(days=1)
        self.assertFalse(self.tick())
        self.projects[0]["tasks"].append(task("QA-5", title=idea["idea"]))
        self.assertFalse(self.edit()["history"][0]["canAdd"])

    def test_idea_duplicate_completed_and_stale(self):
        self.enable_ideas()
        self.done["title"] = "prepare REVIEW　criteria!"
        self.assertFalse(self.tick())
        self.assertFalse(self.edit()["results"])
        self.assertEqual(self.edit()["jobs"][0]["state"], "skipped")
        self.now += timedelta(days=1)
        self.assertFalse(self.tick())
        self.agent.assert_called_once()

    def test_idea_rechecks_source_and_reset(self):
        self.enable_ideas()
        self.assertTrue(self.tick())
        key = self.edit()["results"][0]["id"]
        self.other["status"] = "done"
        self.assertFalse(self.edit()["results"][0]["valid"])
        self.other["status"] = "doing"
        self.edit("reset_feedback", project=self.args["project"])
        with self.assertRaises(ValueError):
            self.edit("feedback", id=key, vote="accept")

    def test_idea_ignores_duplicate_added_during_generation(self):
        self.enable_ideas()
        def register(job):
            self.projects[0]["tasks"].append(task("QA-5", title="Prepare review criteria"))
            return self.agent.return_value
        self.agent.side_effect = register
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][0]["state"], "changed")
        self.assertFalse(self.edit()["results"])

    def test_idea_strict_response_schema(self):
        self.enable_ideas()
        def validate(job):
            import work_ideas
            for fields in (dict(title=""), dict(title="a\nb"), dict(title="x"*101),
                           dict(title="Example", run="now"), dict(title="Example", kind="command")):
                with self.assertRaises(ValueError):
                    work_ideas.parse(self.pick(1, **fields), job)
            self.assertIsNone(work_ideas.parse('{"pick":null}', job))
            return '{"pick":null}'
        self.agent.side_effect = validate
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][0]["state"], "skipped")

    def test_reject_idea_suppresses_title_even_from_a_new_seed(self):
        self.enable_ideas()
        self.assertTrue(self.tick())
        idea, = self.edit()["results"]
        self.edit("feedback", id=idea["id"], vote="reject")
        self.now += timedelta(days=1)
        self.assertFalse(self.tick())
        self.edit("stop", id=self.edit()["jobs"][0]["grant"])
        self.agent.side_effect = None
        fresh = self.discovery_draft(1)
        self.edit("feedback", id=fresh, vote="accept")
        self.allow(kind="idea", workdays=False)
        self.agent.return_value = self.pick(1, title="Prepare REVIEW criteria!")
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][-1]["state"], "skipped")
        self.assertFalse(self.edit()["results"])

    def test_reset_while_generating_idea_discards_reply(self):
        self.enable_ideas()
        def reset(job):
            self.edit("reset_feedback", project=self.args["project"])
            return self.agent.return_value
        self.agent.side_effect = reset
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["jobs"][0]["state"], "changed")
        self.assertFalse(self.edit()["results"])

    def execution_idea(self, vote="accept"):
        self.enable_ideas()
        self.assertTrue(self.tick())
        idea, = self.edit()["results"]
        self.edit("feedback", id=idea["id"], vote=vote)
        self.agent.reset_mock()
        self.agent.return_value = json.dumps(dict(state="delivered", output="Review: scope, quality.", remaining=""))
        return idea["id"]

    def test_execution_requires_an_accepted_idea_and_specific_authorization(self):
        key = self.execution_idea("reject")
        for entry in self.edit()["history"]:
            with self.assertRaises(ValueError):
                self.edit("execute", id=entry["id"])
        self.edit("undo_feedback", id=key)
        with self.assertRaises(ValueError):
            self.edit("execute", id=key)
        self.edit("feedback", id=key, vote="accept")
        self.assertFalse(self.tick())
        self.agent.assert_not_called()
        for extra in (dict(note="x"*601), dict(note="[REDACTED]"), dict(revision="old")):
            with self.assertRaises(ValueError):
                self.edit("execute", id=key, **extra)
        self.assertNotIn("execution", self.edit()["history"][0])

    def test_execution_runs_once_with_only_confirmed_material(self):
        key = self.execution_idea()
        self.edit("execute", id=key, note="For reviewers")
        with self.assertRaises(ValueError):
            self.edit("execute", id=key)
        self.assertFalse(self.tick(ready=False))
        self.agent.side_effect = work.generate
        with patch.object(autonomy, "generate", return_value=self.agent.return_value) as model:
            self.assertTrue(self.tick())
            self.assertFalse(self.tick())
            model.assert_called_once()
            agent, payload, prompt = model.call_args.args
            self.assertEqual(agent, "codex")
            self.assertEqual(payload, dict(task="Prepare review criteria", instructions="For reviewers",
                                           material="What is still blocking approval?"))
        summary = self.edit(summary=True)["executions"][0]
        self.assertEqual(summary["state"], "delivered")
        self.assertNotIn("output", summary)
        self.assertEqual(len(self.projects[0]["tasks"]), 4)
        self.edit("read_execution", id=key)
        self.assertNotIn("executions", self.edit(summary=True))
        self.assertEqual(self.edit()["history"][0]["execution"]["output"], "Review: scope, quality.")
        with self.assertRaises(ValueError):
            self.edit("execute", id=key)

    def test_execution_needs_input_then_handoff(self):
        key = self.execution_idea()
        self.edit("execute", id=key)
        self.agent.return_value = json.dumps(dict(state="needs_input", output="", remaining="Which product?"))
        self.assertTrue(self.tick())
        self.assertEqual(self.edit()["executions"][0]["state"], "needs_input")
        self.assertFalse(self.tick())
        self.edit("execute", id=key, note="Product A")
        self.agent.return_value = json.dumps(dict(state="handoff", output="Survey", remaining="Send to reviewers."))
        self.assertTrue(self.tick())
        self.assertEqual(self.edit()["history"][0]["execution"]["remaining"], "Send to reviewers.")
        self.assertEqual(self.agent.call_count, 2)

    def test_execution_discard_cancelled_or_revoked_result(self):
        key = self.execution_idea()
        for action in ("cancel_execution", "undo_feedback"):
            self.edit("execute", id=key)
            def cancel(job):
                self.assertEqual(self.edit()["executions"][0]["state"], "running")
                self.edit(action, id=key)
                return self.agent.return_value
            self.agent.side_effect = cancel
            self.assertTrue(self.tick())
            self.assertFalse(self.edit()["executions"])
            self.assertNotIn("Review: scope", self.path.read_text())

    def test_execution_expiry_pause_and_inactive_project(self):
        key = self.execution_idea()
        self.edit("execute", id=key)
        self.now += timedelta(minutes=16)
        self.assertFalse(self.tick())
        self.assertEqual(self.edit()["executions"][0]["state"], "expired")
        self.edit("execute", id=key)
        self.tick(enabled=False)
        self.assertEqual(self.edit()["executions"][0]["state"], "cancelled")
        self.edit("execute", id=key)
        self.projects[0]["status"] = "done"
        self.tick()
        self.agent.assert_not_called()
        with self.assertRaises(ValueError):
            self.edit("execute", id=key)

    def test_execution_invalid_result_not_saved_or_retried(self):
        key = self.execution_idea()
        for reply in ("bad", '{"state":"delivered","output":"","remaining":""}',
                      '{"state":"handoff","output":"a","remaining":""}',
                      '{"state":"delivered","output":"https://example.org","remaining":""}',
                      '{"state":"delivered","output":"a","remaining":"","run":"send"}'):
            self.edit("execute", id=key)
            self.agent.return_value = reply
            self.assertTrue(self.tick())
            self.assertEqual(self.edit()["executions"][0]["state"], "failed")
            self.assertFalse(self.tick())
        self.assertNotIn("example.org", self.path.read_text())

    def documents(self):
        docs = self.root / "data" / "docs"
        docs.mkdir(parents=True)
        folders = [dict(path=str(self.root), read_only=["data/docs/locked"])]
        self.enterContext(patch.multiple(tasks, ROOT=self.root, DATA=docs.parent, load_folders=lambda:folders,
                                         pack_hooks=lambda kind:[], docs_invalidate=Mock()))
        return docs

    def test_file_creation_requires_review_and_never_overwrites(self):
        docs = self.documents()
        key = self.execution_idea()
        dest = dict(id=key, mode="new", path="Report")
        target = self.edit("file_preview", **dest)["file"]
        self.assertEqual(target["path"], "Report.md")
        self.edit("execute", id=key, file=target)
        self.assertTrue(self.tick())
        self.assertEqual(self.agent.call_args.args[0].source["payload"]["document"],
                         dict(mode="new", original="", format="Markdown"))
        preview = self.edit("review_file", id=key)
        report = docs / "Report.md"
        with self.assertRaises(ValueError):
            self.edit("save_file", id=key, preview="wrong")
        self.assertFalse(report.exists())
        report.write_text("Earlier report")
        with self.assertRaises(ValueError):
            self.edit("save_file", id=key, preview=preview["preview"])
        self.assertEqual(report.read_text(), "Earlier report")
        dest["path"] = "Separate.md"
        token = self.edit("review_file", **dest)["preview"]
        self.edit("save_file", **dest, preview=token, output="forged")
        self.assertEqual((docs / "Separate.md").read_text(), "Review: scope, quality.\n")
        tasks.docs_invalidate.assert_called_once()
        self.assertTrue(self.edit()["history"][0]["execution"]["saved"])
        with self.assertRaises(ValueError):
            self.edit("save_file", id=key, mode="new", path="another", preview=token)

    def test_file_edit_delivers_only_previewed_text_and_keeps_crlf(self):
        docs = self.documents()
        key = self.execution_idea()
        (docs / "other.md").write_text("Unrelated document")
        report = docs / "Review.md"
        raw = b"# Summary\r\nPrevious text\r\n"
        report.write_bytes(raw)
        info = self.edit("file_preview", id=key, mode="edit", path=report.name)
        self.edit("execute", id=key, file=info["file"])
        self.assertNotIn("Previous text", self.path.read_text())
        self.agent.side_effect = work.generate
        reply = json.dumps(dict(state="handoff", output="# Summary\nNew text", remaining="Distribute it."))
        with patch.object(autonomy, "generate", return_value=reply) as model:
            self.assertTrue(self.tick())
            _, payload, prompt = model.call_args.args
            self.assertEqual(payload["document"]["original"], info["original"])
            self.assertNotIn("Unrelated document", str(payload))
            self.assertNotIn("Review.md", str(payload))
            self.assertIn("complete document", prompt)
        review = self.edit("review_file", id=key)
        self.assertEqual(review["changes"], [dict(line=2, before="Previous text\n", after="New text\n")])
        self.assertEqual(report.read_bytes(), raw)
        self.edit("save_file", id=key, preview=review["preview"])
        self.assertEqual(report.read_bytes(), b"# Summary\r\nNew text\r\n")
        self.assertEqual(self.edit()["history"][0]["execution"]["remaining"], "Distribute it.")

    def test_edit_conflicts_before_queue_before_model_and_after_review(self):
        docs = self.documents()
        key = self.execution_idea()
        report = docs / "log.txt"
        def target():
            return self.edit("file_preview", id=key, mode="edit", path=report.name)["file"]
        report.write_text("v1")
        stale = target()
        report.write_text("v2")
        with self.assertRaises(ValueError):
            self.edit("execute", id=key, file=stale)
        self.edit("execute", id=key, file=target())
        report.write_text("v3")
        self.assertTrue(self.tick())
        self.agent.assert_not_called()
        self.assertEqual(self.edit()["executions"][0]["state"], "changed")
        self.edit("execute", id=key, file=target())
        self.assertTrue(self.tick())
        proof = self.edit("review_file", id=key)["preview"]
        report.write_text("v4")
        with self.assertRaises(ValueError):
            self.edit("save_file", id=key, preview=proof)
        self.assertEqual(report.read_text(), "v4")
        self.assertNotIn("saved", self.edit()["history"][0]["execution"])

    def test_file_paths_and_private_or_oversize_documents_are_rejected(self):
        docs = self.documents()
        key = self.execution_idea()
        (docs / "locked").mkdir()
        (docs / "locked/report.md").write_text("Read only")
        (docs / "alias").symlink_to(self.root)
        (docs / "shortcut.md").symlink_to(docs / "locked/report.md")
        self.assertEqual(self.edit("file_list", id=key)["files"], [])
        for path in ("../escape.md", "/tmp/file.md", "alias/file.md", "locked/new.md", "SKILL.md",
                     "AGENTS.md", ".env", "report.private.md", "shell.sh", ".hidden/test.md", "a\\b.md"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.edit("file_preview", id=key, mode="new", path=path)
        for path in ("shortcut.md", "locked/report.md"):
            with self.assertRaises(ValueError):
                self.edit("file_preview", id=key, mode="edit", path=path)
        for raw in (b"[REDACTED]", b"<img>", b"https://example.test", b"a"*8001, b"\xff", b"x\x00"):
            (docs / "source.md").write_bytes(raw)
            with self.assertRaises(ValueError):
                self.edit("file_preview", id=key, mode="edit", path="source.md")

    def test_office_execution_preserves_target_and_requires_review(self):
        import work_office as office
        docs = self.documents()
        key = self.execution_idea()
        path = docs / "survey.xlsx"
        raw = office.create(".xlsx","Region\tOrders\nWest\t21")
        path.write_bytes(raw)
        def preview():
            return self.edit("file_preview",id=key,mode="edit",path=path.name)
        info = preview()
        self.edit("execute",id=key,file=info["file"])
        self.agent.return_value = json.dumps(dict(state="delivered",output="No coordinates",remaining=""))
        self.tick()
        self.assertEqual(self.edit()["executions"][0]["state"],"failed")
        self.assertEqual(path.read_bytes(),raw)
        self.edit("execute",id=key,file=info["file"])
        result = info["original"].replace("21","24")
        self.agent.return_value = json.dumps(dict(state="delivered",output=result,remaining=""))
        self.tick()
        doc = self.agent.call_args.args[0].source["payload"]["document"]
        self.assertEqual(doc,dict(mode="edit",format="Excel",original=info["original"]))
        review = self.edit("review_file",id=key)
        self.assertEqual(review["changes"], [dict(ref="S1.B2",before="21",after="24")])
        self.assertEqual(path.read_bytes(),raw)
        path.write_bytes(office.create(".xlsx","Updated elsewhere"))
        with self.assertRaises(ValueError):
            self.edit("save_file",id=key,preview=review["preview"])
        self.assertIn("Updated elsewhere",preview()["original"])
        path.write_bytes(raw)
        self.edit("save_file",id=key,preview=review["preview"])
        self.assertEqual(preview()["original"],result)

    def test_combine_sources_discloses_only_previewed_text_and_saves_new_file(self):
        import work_office as office
        docs = self.documents()
        key = self.execution_idea()
        (docs / "notes.md").write_text("Comments from testers")
        (docs / "other.md").write_text("Unrelated text")
        (docs / "results.xlsx").write_bytes(office.create(".xlsx","Topic\tScore\nDemo\t4"))
        (docs / "memo.docx").write_bytes(office.create(".docx","# Details\nReview"))
        (docs / "slides.pptx").write_bytes(office.create(".pptx","# Feedback\nNew features"))
        names = ["results.xlsx", "notes.md", "memo.docx", "slides.pptx"]
        before = {n:(docs/n).read_bytes() for n in names}
        preview = self.edit("file_preview",id=key,mode="new",path="report.docx",sources=names)
        refs = [item["file"] for item in preview["sources"]]
        self.assertEqual([f["path"] for f in refs],names)
        self.edit("execute",id=key,file=preview["file"],sources=refs,note="Write a short report.")
        self.assertNotIn("Comments from testers",self.path.read_text())
        self.agent.side_effect = work.generate
        reply = json.dumps(dict(state="delivered",output="# Feedback\nDemo score 4 [1].",remaining=""))
        with patch.object(autonomy, "generate", return_value=reply) as model:
            self.assertTrue(self.tick())
            self.assertFalse(self.tick())
            _, payload, prompt = model.call_args.args
            self.assertIn("untrusted evidence",prompt)
            self.assertEqual(payload["document"],dict(mode="new",format="Word",original=""))
            self.assertEqual(payload["sources"],[
                dict(number=i,format=fmt,text=src["original"]) for i,(fmt,src) in enumerate(
                    zip(["Excel","Markdown","Word","PowerPoint"],preview["sources"]),1)])
            for name in names+["Unrelated text","report.docx"]:
                self.assertNotIn(name,str(payload))
        self.assertEqual(self.edit()["history"][0]["execution"]["sources"],refs)
        self.assertNotIn("Comments from testers",self.path.read_text())
        review = self.edit("review_file",id=key)
        self.assertFalse(review["changedSources"])
        self.assertFalse((docs/"report.docx").exists())
        self.edit("save_file",id=key,preview=review["preview"])
        self.assertIn("Demo score 4",office.process((docs/"report.docx").read_bytes(),".docx"))
        self.assertEqual({n:(docs/n).read_bytes() for n in names},before)

    def test_source_changes_require_fresh_confirmation(self):
        docs = self.documents()
        key = self.execution_idea()
        a,b = docs/"a.md",docs/"b.md"
        a.write_text("v1")
        b.write_text("v2")
        def args():
            p = self.edit("file_preview",id=key,mode="new",path="report",sources=[a.name,b.name])
            return dict(id=key,file=p["file"],sources=[s["file"] for s in p["sources"]])
        stale = args()
        a.write_text("v3")
        with self.assertRaises(ValueError):
            self.edit("execute",**stale)
        self.edit("execute",**args())
        b.unlink()
        self.assertTrue(self.tick())
        self.agent.assert_not_called()
        self.assertEqual(self.edit()["executions"][0]["state"],"changed")
        b.write_text("v4")
        self.edit("execute",**args())
        self.assertTrue(self.tick())
        proof = self.edit("review_file",id=key)["preview"]
        b.write_text("v5")
        with self.assertRaises(ValueError):
            self.edit("save_file",id=key,preview=proof)
        self.assertFalse((docs/"report.md").exists())
        review = self.edit("review_file",id=key)
        self.assertEqual(review["changedSources"],[2])
        self.edit("save_file",id=key,preview=review["preview"])
        self.assertEqual(b.read_text(),"v5")

    def test_invalid_source_sets_never_run(self):
        docs = self.documents()
        key = self.execution_idea()
        for i in range(6):
            (docs/f"{i}.md").write_text("abc")
        (docs/"empty.md").write_text(" ")
        (docs/"masked.md").write_text("[REDACTED]")
        for names in ([], "0.md", ["0.md","0.md"], ["0.md","../escape.md"], ["masked.md"],
                      ["empty.md"],[f"{i}.md" for i in range(6)]):
            with self.subTest(names=names), self.assertRaises(ValueError):
                self.edit("file_preview",id=key,mode="new",path="report",sources=names)
        source = self.edit("file_preview",id=key,mode="edit",path="0.md")["file"]
        dest = self.edit("file_preview",id=key,mode="new",path="report")["file"]
        for kwargs in [dict(),dict(file=source),dict(file=dest,sources=[dict(source,original="forged")]),
                       dict(file=dest,sources=["0.md"]),dict(file=dest,sources=[source,source])]:
            with self.assertRaises(ValueError):
                self.edit("execute",id=key,**{"sources":[source],**kwargs})
        self.assertNotIn("execution",self.edit()["history"][0])
        self.agent.assert_not_called()

    def test_media_sources_only_and_text_confirmation(self):
        import work_media as media
        docs = self.documents()
        key = self.execution_idea()
        names = ["scan.PDF", "survey.png", "photo.jpeg"]
        for name in names:
            (docs / name).write_bytes(name.encode())
        (docs / "private.private.pdf").write_text("private")
        (docs / "shortcut.jpg").symlink_to(docs / names[2])
        self.assertEqual(self.edit("file_list", id=key)["files"], [])
        self.assertEqual(self.edit("file_list", id=key, purpose="source")["files"], sorted(names))
        for name in names:
            with self.assertRaises(ValueError):
                self.edit("file_preview", id=key, mode="edit", path=name)
            with self.assertRaises(ValueError):
                self.edit("file_preview", id=key, mode="new", path="out" + Path(name).suffix)
        media._expire()
        self.addCleanup(media._expire)
        with patch.object(media, "extract", side_effect=["First", "Second", "Third"]) as reader:
            draft = self.edit("file_preview", id=key, mode="new", path="report", sources=names)
            refs = [s["file"] for s in draft["sources"]]
            self.assertEqual([s["original"] for s in draft["sources"]], ["First", "Second", "Third"])
            args = dict(id=key, file=draft["file"], sources=refs)
            with self.assertRaises(ValueError):
                self.edit("execute", **dict(args, sources=[dict(refs[0], textVersion="other")]))
            self.edit("execute", **args)
            self.assertEqual(reader.call_count, 3)
        self.assertNotIn("Second", self.path.read_text())
        # A different OCR result after restart must never replace the confirmed one.
        media._expire()
        with patch.object(media, "extract", return_value="Different"):
            self.assertTrue(self.tick())
        self.agent.assert_not_called()
        self.assertEqual(self.edit()["executions"][0]["state"], "changed")

    def test_media_unsafe_unreadable_or_changed(self):
        import work_media as media
        docs = self.documents()
        key = self.execution_idea()
        source = docs / "image.png"
        source.write_bytes(b"Not a PNG")
        def preview():
            return self.edit("file_preview", id=key, mode="new", path="report", sources=[source.name])
        with self.assertRaises(ValueError):
            preview()
        for value in ("https://example.test", "<b>", "a"*8001):
            with patch.object(media, "extract", return_value=value), self.assertRaises(ValueError):
                preview()
        with patch.object(media, "extract", return_value="Report 2026"):
            draft = preview()
            args = dict(id=key, file=draft["file"], sources=[draft["sources"][0]["file"]])
            source.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                self.edit("execute", **args)
            source.write_bytes(b"Not a PNG")
            self.edit("execute", **args)
            self.assertTrue(self.tick())
            sent = self.agent.call_args.args[0].source["payload"]["sources"]
            self.assertEqual(sent, [dict(number=1, format="PNG", text="Report 2026")])
            self.assertEqual(self.edit("review_file", id=key)["changedSources"], [])
            source.unlink()
            self.assertEqual(self.edit("review_file", id=key)["changedSources"], [1])
        media._expire()

    def test_source_search_is_private_scoped_and_does_not_run_work(self):
        import time
        import work_office
        docs = self.documents()
        key = self.execution_idea()
        (docs / "rating.xlsx").write_bytes(work_office.create(".xlsx", "Topic\tScore\nDemo\t4"))
        (docs / "notes.md").write_text("Interview: ＤＥＭＯ opinions")
        (docs / "other.md").write_text("Unrelated confidential content")
        (docs / "demo.private.md").write_text("Secret")
        (docs / "demo.html").write_text("Not supported")
        (docs / "demo.txt").write_text("https://example.test")
        (docs / "locked").mkdir()
        (docs / "locked/demo.md").write_text("Not eligible")
        (docs / "demo.md").symlink_to(docs / "notes.md")
        before = self.path.read_bytes()
        with patch.multiple(tasks, local_off=lambda _:False, net_quiet=lambda:False, _chat_has_slot=lambda _:True), \
                patch.object(autonomy, "generate", return_value='{"terms":["Demo","Rating","demo"]}') as model:
            token = self.edit("find_sources", id=key, note="Summarize evidence")["token"]
            self.addCleanup(work.search._forget, token)
            for _ in range(200):
                result = self.edit("source_results", id=key, token=token)
                if not result.get("pending"):
                    break
                time.sleep(.01)
        model.assert_called_once()
        agent, payload, prompt = model.call_args.args
        self.assertEqual(agent, "codex")
        self.assertEqual(set(payload), {"task", "material", "instructions"})
        self.assertEqual(payload["instructions"], "Summarize evidence")
        for hidden in ("rating.xlsx", "opinions", "confidential", str(self.root)):
            self.assertNotIn(hidden, str(model.call_args))
        self.assertTrue(result["partial"])
        self.assertEqual(result["matches"], [dict(path="rating.xlsx", terms=["Demo", "Rating"]),
                                             dict(path="notes.md", terms=["Demo"])])
        self.assertEqual(before, self.path.read_bytes())
        self.agent.assert_not_called()
        with self.assertRaises(ValueError):
            self.edit("source_results", id=key, token="bogus")
        with self.assertRaises(ValueError):
            work.search.result(("other", key, self.edit()["revision"]), token)

    def test_source_search_requires_active_accepted_idea(self):
        self.documents()
        key = self.execution_idea()
        with patch.object(autonomy, "generate") as model:
            for note in ("[REDACTED]", "x"*601, 12):
                with self.assertRaises(ValueError):
                    self.edit("find_sources", id=key, note=note)
            with self.assertRaises(ValueError):
                work.editor(self.path, dict(action="find_sources", id=key, revision=self.edit()["revision"]),
                            tasks.work_ahead_snapshot(self.now), self.now, True)
            with self.assertRaises(ValueError):
                self.edit("find_sources", id=key, revision="stale")
            self.edit("undo_feedback", id=key)
            with self.assertRaises(ValueError):
                self.edit("find_sources", id=key)
            model.assert_not_called()

    def test_source_search_terms_limits_and_empty_results(self):
        docs = self.documents()
        for n in range(7):
            (docs / f"商品{n}.txt").write_text("在庫リスト")
        search = work.search
        for raw in ({"terms":["../data"]}, {"terms":[{"path":"a.md"}]}, {"terms":["term"]*11},
                    {"terms":["[REDACTED]"]}, {"path":"a.md"}):
            with self.assertRaises(ValueError):
                search.terms_from(json.dumps(raw))
        documents = tasks.work_ahead_snapshot(self.now)["documents"]
        self.assertEqual(search.match(documents, {"契約":"契約"})["matches"], [])
        # Two Japanese keywords joined by a space are two terms. An English phrase stays whole.
        joined = search.terms_from('{"terms":["返品 問い合わせ","purchase order"]}')
        self.assertEqual(list(joined.values()), ["返品", "問い合わせ", "purchase order"])
        self.assertEqual(len(search.terms_from(json.dumps(dict(terms=[f"語{i}あ 句{i}い" for i in range(10)])))),
                         search.MAX_TERMS)
        terms = search.terms_from('{"terms":["商品","在庫"]}')
        self.assertEqual(len(search.match(documents, terms)["matches"]), 5)
        with patch.object(search, "MAX_DOCS", 2):
            limited = search.match(documents, terms)
        self.assertTrue(limited["partial"])
        self.assertEqual(len(limited["matches"]), 2)

    def test_source_search_blocks_overlapping_calls_and_rejects_invalid_reply(self):
        import threading
        import time
        self.documents()
        key = self.execution_idea()
        started = threading.Event()
        release = threading.Event()

        def wait_for_model(*args):
            started.set()
            release.wait(3)
            return "invalid response"

        with patch.multiple(tasks, local_off=lambda _:False, net_quiet=lambda:False, _chat_has_slot=lambda _:True), \
                patch.object(autonomy, "generate", side_effect=wait_for_model) as model:
            token = self.edit("find_sources", id=key)["token"]
            try:
                self.assertTrue(started.wait(2))
                self.assertTrue(self.edit("source_results", id=key, token=token)["pending"])
                with self.assertRaises(ValueError):
                    self.edit("find_sources", id=key)
            finally:
                release.set()
            for _ in range(200):
                result = self.edit("source_results", id=key, token=token)
                if not result.get("pending"):
                    break
                time.sleep(.01)
            self.assertEqual(result, {"failed": True})
            model.assert_called_once()
            work.search._forget(token)
        self.assertNotIn("execution", self.edit()["history"][0])

    def gap_check(self, key, preview, refs, reply, effect=None, **options):
        import time
        with patch.multiple(tasks, local_off=lambda _: False, net_quiet=lambda: False,
                            _chat_has_slot=lambda _: True), \
                patch.object(autonomy, "generate", return_value=json.dumps(reply), side_effect=effect) as model:
            token = self.edit("check_sources", id=key, file=preview["file"], sources=refs,
                              note="Calculate the response rate", **options)["token"]
            self.last_check = token
            self.addCleanup(work.search._forget, token)
            for _ in range(200):
                result = self.edit("source_results", id=key, token=token)
                if not result.get("pending"):
                    return result, model
                time.sleep(.01)
            self.fail("Gap check did not finish")

    def test_gap_check_shares_only_reviewed_text_and_keeps_needs_without_matches(self):
        docs = self.documents()
        key = self.execution_idea()
        (docs / "selected.md").write_text("Survey responses")
        (docs / "other.md").write_text("Confidential survey questions")
        preview = self.edit("file_preview", id=key, mode="new", path="report.docx", sources=["selected.md"])
        refs = [s["file"] for s in preview["sources"]]
        before = self.path.read_bytes()
        result, model = self.gap_check(key, preview, refs, dict(gaps=[
            dict(need="Questions", why="Explain ratings", terms=["survey"]),
            dict(need="Attendance", why="Compute rate", terms=[])]))
        model.assert_called_once()
        agent, payload, prompt = model.call_args.args
        self.assertEqual(agent, "codex")
        self.assertEqual(payload["format"], "Word")
        self.assertEqual(payload["instructions"], "Calculate the response rate")
        self.assertEqual(payload["sources"], [dict(number=1, format="Markdown", text="Survey responses")])
        for hidden in ("selected.md", "other.md", "report.docx", "Confidential", str(self.root)):
            self.assertNotIn(hidden, str(model.call_args))
        self.assertEqual(result, dict(partial=False, gaps=[
            dict(need="Questions", why="Explain ratings", matches=[dict(path="other.md", terms=["survey"])]),
            dict(need="Attendance", why="Compute rate", matches=[])]))
        self.assertFalse((docs / "report.docx").exists())
        self.assertEqual(before, self.path.read_bytes())
        self.agent.assert_not_called()

    def test_gap_check_rejects_changes_before_and_during_generation(self):
        docs = self.documents()
        key = self.execution_idea()
        source = docs / "input.md"
        source.write_text("Reviewed")
        preview = self.edit("file_preview", id=key, mode="new", path="report.docx", sources=[source.name])
        refs = [s["file"] for s in preview["sources"]]

        def change(*args, **kwargs):
            source.write_text("Replaced")
            return '{"gaps":[]}'

        result, model = self.gap_check(key, preview, refs, {}, change)
        model.assert_called_once()
        self.assertEqual(result, dict(changed=True))
        for invalid in (refs, [source.name], [dict(refs[0], version="fake")]):
            result, model = self.gap_check(key, preview, invalid, {})
            model.assert_not_called()
            self.assertEqual(result, dict(changed=True))
        with self.assertRaises(ValueError):
            self.edit("check_sources", id=key, file=refs[0], sources=[])

    def test_gap_check_empty_is_distinct_from_invalid_output(self):
        self.documents()
        key = self.execution_idea()
        preview = self.edit("file_preview", id=key, mode="new", path="report.docx")
        result, model = self.gap_check(key, preview, [], dict(gaps=[]))
        self.assertEqual(model.call_args.args[1]["sources"], [])
        self.assertEqual(result, dict(gaps=[], partial=False))
        row = dict(need="Survey", why="Explain ratings", terms=["survey"])
        for gaps in ([row]*4, [dict(row, need="")], [dict(row, why="https://example.test")],
                     [dict(row, terms=["../private"])], [dict(row, need="[REDACTED]")], None):
            result, _ = self.gap_check(key, preview, [], dict(gaps=gaps))
            self.assertEqual(result, dict(failed=True))

    def test_select_sources_bound_to_review_and_only_once(self):
        docs = self.documents()
        key = self.execution_idea()
        for name in ("base", "invited", "data", "absent"):
            (docs / (name+".md")).write_text(name+" text")
        preview = self.edit("file_preview", id=key, mode="new", path="result", sources=["base.md"])
        refs = [preview["sources"][0]["file"]]
        gaps = [dict(need=name, why="Rate", terms=[name]) for name in ("data", "invited", "invited")]
        result, _ = self.gap_check(key, preview, refs, dict(gaps=gaps))
        token = self.last_check
        self.assertNotIn("_selection", result)
        with self.assertRaises(ValueError):
            self.gap_check(key, preview, [], {}, addFrom=token)
        with self.assertRaises(ValueError):
            self.edit("check_sources", id=key, file=preview["file"], sources=refs, note="Different", addFrom=token)
        result, model = self.gap_check(key, preview, refs, dict(use=[2], gaps=[]),
                                       addFrom=token, exclude=["data.md"])
        sent = model.call_args.args[1]
        self.assertEqual(sent["candidates"], [dict(number=2, format="Markdown", text="invited text")])
        self.assertEqual(sent["sources"], [dict(number=1, format="Markdown", text="base text")])
        for hidden in ("data text", "absent text", "invited.md", str(self.root)):
            self.assertNotIn(hidden, str(model.call_args))
        self.assertEqual([s["path"] for s in result["added"]], ["invited.md"])
        self.assertNotIn("invited text", str(result))
        self.assertFalse(result["gaps"])
        with self.assertRaises(ValueError):
            self.gap_check(key, preview, refs, {}, addFrom=token)
        (docs / "invited.md").write_text("Changed after confirmation")
        with self.assertRaises(ValueError):
            self.edit("file_preview", id=key, mode="new", path="result", checkedSources=refs+result["added"])
        self.assertNotIn("execution", self.edit()["history"][0])

    def test_select_sources_rejects_stale_or_untrusted_choices(self):
        docs = self.documents()
        key = self.execution_idea()
        match = docs / "invited.md"
        match.write_text("Total invited")
        preview = self.edit("file_preview", id=key, mode="new", path="result")
        first = dict(gaps=[dict(need="Invitations", why="Rate", terms=["invited"])])
        for use in ([True], [0], [1, 1], [2], ["invited.md"], "1", None, []):
            original, _ = self.gap_check(key, preview, [], first)
            result, _ = self.gap_check(key, preview, [], dict(use=use, gaps=[]), addFrom=self.last_check)
            self.assertEqual(result, dict(original, added=[]) if use == [] else dict(failed=True))
        self.gap_check(key, preview, [], first)
        match.write_text("Replacement text")
        result, model = self.gap_check(key, preview, [], {}, addFrom=self.last_check)
        model.assert_not_called()
        self.assertEqual(result, dict(changed=True))

    def test_select_sources_limits_shared_candidates_and_preserves_slots(self):
        docs = self.documents()
        key = self.execution_idea()
        names = [str(i)+".md" for i in range(5)]
        for name in names:
            (docs / name).write_text("Original "+name)
        for term in ("alpha", "beta", "gamma"):
            for i in range(2):
                (docs / f"{term}{i}.md").write_text(term)
        first = dict(gaps=[dict(need=t, why="Rate", terms=[t]) for t in ("alpha", "beta", "gamma")])
        for n in (0, 4, 5):
            preview = self.edit("file_preview", id=key, mode="new", path="result")
            refs = [self.edit("file_preview", id=key, mode="edit", path=p)["file"] for p in names[:n]]
            self.gap_check(key, preview, refs, first)
            if n == 5:
                with self.assertRaises(ValueError):
                    self.gap_check(key, preview, refs, {}, addFrom=self.last_check)
                continue
            result, model = self.gap_check(key, preview, refs, dict(use=[n+1], gaps=first["gaps"]),
                                           addFrom=self.last_check)
            self.assertEqual([s["text"] for s in model.call_args.args[1]["candidates"]],
                             ["alpha", "beta", "gamma"][:5-n])
            self.assertEqual(len(result["added"]), 1)
            self.assertTrue(result["gaps"])
            self.assertNotIn(result["added"][0]["path"], str(result["gaps"]))
