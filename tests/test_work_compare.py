"""Comparing chosen records: grounding, duplicates, limits and what the person can take back. No network."""
from __future__ import annotations

from datetime import datetime, timedelta
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch

from test_plan_draft import projects, task, tasks
import autonomy
import cloud_link
import work_ahead as work
import work_compare as compare
import work_office

MEMO = "# Decisions\n- The east shop trial starts on January 18.\n- Entry is free.\n"
FLYER = "# Flyer (in use)\nThe east shop trial\nStarts: January 20\nEntry: free\n"


class WorkCompare(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.docs = self.root / "docs"
        self.docs.mkdir()
        self.path = self.root / "work-ahead.json"
        self.now = datetime(2026, 11, 5, 9)
        self.write("memo.md", MEMO)
        self.write("flyer.md", FLYER)
        self.projects = projects(task("QA-1", title="Print the flyer"),
                                 task("QA-2", title="Fix the date on the flyer", status="doing"),
                                 task("QA-3", title="Correct the start date", status="done"),
                                 task("QA-4", title="Change the date", status="dropped"))
        self.projects[0]["_file"] = "qa.yaml"
        self.ledger = []
        self.enterContext(patch.multiple(
            tasks, GEN=self.root, DATA=self.root, load_projects=lambda: self.projects,
            load_profile=lambda: {}, holidays=lambda p: set(), load_ui=lambda: {"language": "en"},
            doc_editable=lambda p, folders=None: True, load_folders=lambda: []))
        self.enterContext(patch("decision_ledger.load", lambda data: self.ledger))
        self.agent = Mock()
        self.cloud = self.enterContext(patch.object(tasks, "_watch_over_cloud"))
        self.enterContext(patch("account.watch_projects", return_value=False))   # the real one would ask the gateway
        self.args = dict(kind="compare", project=self.edit()["groups"][0], agent="codex", at="09:00",
                         workdays=False, brief="Visitors join on the right day", sources=["memo.md", "flyer.md"])

    def write(self, name, text):
        (self.docs / name).write_text(text, encoding="utf-8")

    def edit(self, action="read", **kwargs):
        if action != "read" and "revision" not in kwargs:
            kwargs["revision"] = self.edit()["revision"]
        return work.editor(self.path, dict(action=action, **kwargs), tasks.work_ahead_snapshot(self.now),
                           self.now, False)

    def allow(self, **kwargs):
        req = {**self.args, **kwargs}
        return self.edit("allow", preview=self.edit("preview", **req)["preview"], **req)

    def tick(self, *replies, enabled=lambda: True, cloud=False):
        """replies answer the person's own AI, or DayShirube AI with cloud=True. The other one must stay silent."""
        self.agent.reset_mock()
        self.cloud.reset_mock()
        self.agent.side_effect = () if cloud else replies
        self.cloud.side_effect = [dict(answer=json.loads(r)) for r in replies] if cloud else ()
        return work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda agent: True,
                         enabled, run=self.agent, clock=lambda: self.now)

    @staticmethod
    def found(**fields):
        return json.dumps({"settled": {"source": 1, "quote": "starts on January 18"},
                           "stale": {"source": 2, "quote": "Starts: January 20"},
                           "title": "Change the start on the flyer to January 18",
                           "why": "The memo says January 18, the flyer January 20.", **fields})

    @staticmethod
    def check(verdict="new", number=None):
        return json.dumps(dict(verdict=verdict, task=number, reason="No task covers this correction."))

    def state(self):
        return self.edit()["jobs"][0]["state"]

    def test_new_work_needs_two_steps_and_changes_no_task(self):
        before = json.dumps(self.projects, default=str)
        self.allow()
        self.assertTrue(self.tick(self.found(), self.check()))
        self.assertEqual(self.agent.call_count, 2)
        result, = self.edit()["results"]
        self.assertTrue(result["valid"])
        self.assertEqual(result["compare"]["verdict"], "new")
        self.assertEqual(result["compare"]["stale"]["path"], "flyer.md")
        self.assertEqual(json.dumps(self.projects, default=str), before)
        self.assertFalse(self.tick())
        self.agent.assert_not_called()

    def test_only_the_stated_fields_are_sent(self):
        self.projects[0]["tasks"][0]["log"] = ["private note"]
        self.write("flyer.md", FLYER + "<!-- hidden -->See [map](https://example.invalid/x)\n")
        self.allow()
        self.agent.side_effect = None
        with patch.object(autonomy, "generate", side_effect=[self.found(), self.check()]) as model:
            work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda a: True, lambda: True,
                      clock=lambda: self.now)
        first, second = (c.args[1] for c in model.call_args_list)
        self.assertEqual(set(first), {"day", "goal", "records", "known"})
        self.assertNotIn("tasks", first)
        self.assertEqual({tuple(t) for t in second["tasks"]}, {("number", "title", "status")})
        for hidden in ("private note", "hidden", "example.invalid", "QA-1"):
            self.assertNotIn(hidden, str(model.call_args_list))

    def test_invented_or_misplaced_quotes_never_reach_the_person(self):
        self.allow()
        for bad in (self.found(stale={"source": 2, "quote": "Starts: January 25"}),
                    self.found(stale={"source": 1, "quote": "Entry is free."}),
                    self.found(stale={"source": 3, "quote": "Starts: January 20"}),
                    self.found(stale={"source": True, "quote": "Starts: January 20"}),
                    self.found(title="Open https://example.invalid"),
                    self.found(command="send"), "[]", "no"):
            self.assertFalse(self.tick(bad))
            self.assertEqual(self.agent.call_count, 1)
            self.assertEqual(self.state(), "failed")
            self.assertFalse(self.edit()["results"])
            self.now += timedelta(days=1)

    def test_all_clear_waits_for_a_changed_record(self):
        self.allow()
        self.assertFalse(self.tick('{"pick":null}'))
        self.assertEqual(self.state(), "skipped")
        self.now += timedelta(days=1)
        self.projects[0]["tasks"][0]["log"] = ["An unrelated edit"]
        self.assertFalse(self.tick())
        self.agent.assert_not_called()
        self.assertEqual(self.state(), "unchanged")
        self.write("flyer.md", FLYER + "Bring this flyer.\n")
        self.assertTrue(self.tick(self.found(), self.check()))

    def test_existing_and_refuted_work_is_listed_but_not_offered(self):
        self.allow()
        self.assertFalse(self.tick(self.found(), self.check("existing", 2)))
        view = self.edit()
        self.assertFalse(view["results"])
        entry, = view["compared"]
        self.assertEqual((entry["vote"], entry["compare"]["task"]["id"]), ("existing", "QA-2"))
        # The next day the same place is skipped without a second request, even with a longer quote.
        self.now += timedelta(days=1)
        longer = self.found(settled={"source": 1, "quote": "The east shop trial starts on January 18."})
        self.assertFalse(self.tick(longer))
        self.assertEqual(self.agent.call_count, 1)
        # A wrong link can be taken back and is then the person's to decide.
        self.edit("compare_undo", id=entry["id"])
        self.assertEqual(len(self.edit()["results"]), 1)

    def test_link_to_a_task_ends_when_that_task_closes(self):
        self.allow()
        self.tick(self.found(), self.check("existing", 2))
        self.projects[0]["tasks"][1]["status"] = "done"
        self.now += timedelta(days=1)
        self.write("flyer.md", FLYER + "\n")
        self.assertTrue(self.tick(self.found(), self.check("existing", 3)))
        # The number points at the task marked done, although the flyer still has the old date.
        result, = self.edit()["results"]
        self.assertEqual((result["compare"]["verdict"], result["compare"]["task"]["status"]), ("ask", "done"))

    def test_dropped_task_and_registered_title(self):
        job = Mock(source=dict(tasks=[dict(id="QA-4", title="Change the date", status="dropped"),
                                      dict(id="QA-5", title="ｆｉｘ the date!", status="todo")], partial=False))
        finding = dict(title="Fix the date", why="x")
        self.assertEqual(compare.parse_check(self.check("existing", 1), job, finding)["verdict"], "none")
        self.assertEqual(compare.parse_check(self.check("new"), job, finding)["verdict"], "existing")
        job.source.update(tasks=[], partial=True)
        self.assertEqual(compare.parse_check(self.check("new"), job, finding)["verdict"], "ask")
        for bad in (self.check("existing"), self.check("existing", 1), self.check("send")):
            with self.assertRaises(ValueError):
                compare.parse_check(bad, job, finding)

    def test_dismissed_place_stays_quiet_until_its_value_changes(self):
        self.allow()
        self.tick(self.found(), self.check())
        key = self.edit()["results"][0]["id"]
        with self.assertRaises(ValueError):
            self.edit("compare_vote", id=key, vote="accept")
        self.edit("compare_vote", id=key, vote="unneeded")
        self.assertFalse(self.edit()["results"])
        self.assertFalse(self.edit()["history"])
        self.assertFalse(self.edit()["profiles"])
        self.now += timedelta(days=1)
        self.assertFalse(self.tick(self.found()))
        self.write("flyer.md", FLYER.replace("20", "25"))
        self.now += timedelta(days=1)
        changed = self.found(stale={"source": 2, "quote": "Starts: January 25"})
        self.assertTrue(self.tick(changed, self.check()))

    def test_result_closes_when_a_quote_is_gone_or_the_task_exists(self):
        self.allow()
        self.tick(self.found(), self.check())
        self.write("memo.md", MEMO + "- Staff: 2\n")
        self.assertTrue(self.edit()["results"][0]["valid"])
        self.write("flyer.md", FLYER.replace("20", "18"))
        self.assertFalse(self.edit()["results"][0]["valid"])
        self.write("flyer.md", FLYER)
        self.projects[0]["tasks"].append(task("QA-9", title="Change the start on the flyer to January 18"))
        result = self.edit()["results"][0]
        self.assertTrue(result["added"])
        self.assertFalse(result["valid"])

    def test_change_or_stop_during_the_check_discards_the_result(self):
        self.allow()

        def edit_flyer(job):
            if "finding" in job.source:
                self.write("flyer.md", FLYER.replace("20", "18"))
                return self.check()
            return self.found()
        self.agent.side_effect = edit_flyer
        run = lambda: work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda a: True,
                                lambda: True, run=self.agent, clock=lambda: self.now)
        self.assertFalse(run())
        self.assertEqual(self.state(), "changed")
        self.write("flyer.md", FLYER)
        self.now += timedelta(days=1)
        self.agent.reset_mock()

        def stop(job):
            self.edit("stop", id=self.edit()["jobs"][0]["grant"])
            return self.found()
        self.agent.side_effect = stop
        self.assertFalse(run())
        self.agent.assert_called_once()
        self.assertFalse(self.edit()["results"])

    def test_scope_is_explicit(self):
        for bad in (dict(brief=" "), dict(sources=["memo.md"]), dict(sources=["memo.md", "memo.md"]),
                    dict(sources="memo.md"), dict(sources=None), dict(sources=[f"{i}.md" for i in range(6)])):
            with self.assertRaises(ValueError):
                self.edit("preview", **{**self.args, **bad})
        self.write("long.md", "a" * (compare.LIMIT + 1))
        self.write("key.md", "api_key = sk-ant-" + "a1B2" * 12)
        for name in ("long.md", "key.md", "missing.md", "../memo.md"):
            req = {**self.args, "sources": ["memo.md", name]}
            self.assertEqual(self.edit("preview", **req), {"unreadable": [name]})
        self.allow()
        with self.assertRaises(ValueError):
            self.allow(brief="Another goal")
        self.write("flyer.md", "api_key = sk-ant-" + "a1B2" * 12)
        self.assertEqual(self.state(), "changed")
        self.assertFalse(self.tick())
        self.agent.assert_not_called()

    def shop(self, **fields):
        """A registered work folder next to the workspace, with one document that disagrees."""
        root = Path(self.enterContext(TemporaryDirectory())).resolve() / "shop"
        (root / "plans").mkdir(parents=True)
        (root / "plans" / "poster.md").write_text(FLYER, encoding="utf-8")
        self.enterContext(patch.object(tasks, "load_folders", lambda: self.folders))
        self.folders = [dict(path=str(root), name="Shop", project=self.args["project"]["id"], **fields)]
        return root

    def test_a_document_of_a_work_folder_is_named_without_its_place(self):
        root = self.shop()
        poster = str(root / "plans" / "poster.md")
        listing = self.edit("compare_sources", project=self.args["project"])
        self.assertEqual(listing["folders"], [dict(path=str(root), name="Shop")])
        self.assertEqual(self.edit("compare_files", folder=str(root)),
                         dict(files=[dict(path=poster, label="plans/poster.md")], total=1))
        self.allow(sources=["memo.md", poster])
        with patch.object(autonomy, "generate", side_effect=[self.found(), self.check()]) as model:
            work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda a: True, lambda: True,
                      clock=lambda: self.now)
        self.assertEqual([r["name"] for r in model.call_args_list[0].args[1]["records"]], ["memo.md", "Shop/plans/poster.md"])
        self.assertNotIn(str(root), str(model.call_args_list))
        result, = self.edit()["results"]
        self.assertTrue(result["valid"])
        self.assertEqual((result["compare"]["stale"]["path"], result["labels"]), (poster, {poster: "Shop/plans/poster.md"}))
        # Correcting the document closes the finding.
        Path(poster).write_text(FLYER.replace("20", "18"), encoding="utf-8")
        self.assertFalse(self.edit()["results"][0]["valid"])

    def test_a_folder_that_is_no_longer_registered_is_not_read(self):
        root = self.shop()
        self.allow(sources=["memo.md", str(root / "plans" / "poster.md")])
        self.folders = []
        self.assertEqual(self.state(), "changed")
        self.assertFalse(self.tick())
        self.agent.assert_not_called()

    def test_only_visible_documents_of_registered_folders_can_be_picked(self):
        root = self.shop(exclude=["old"])
        body = "Starts: January 20"
        for name in (".hidden/a.md", "node_modules/a.md", "old/a.md", "AGENTS.md", "TASKS.md", ".env", "photo.png"):
            (root / name).parent.mkdir(exist_ok=True)
            (root / name).write_text(body, encoding="utf-8")
        outside = root.parent / "outside.md"
        outside.write_text(body, encoding="utf-8")
        (root / "link.md").symlink_to(outside)
        (root / "hard.md").hardlink_to(outside)
        listed = {f["label"] for f in self.edit("compare_files", folder=str(root))["files"]}
        self.assertLessEqual(listed, {"plans/poster.md", "hard.md"})
        for name in (".hidden/a.md", "node_modules/a.md", "old/a.md", "AGENTS.md", "TASKS.md", ".env", "photo.png",
                     "link.md", "hard.md", "../outside.md", "plans/../plans/poster.md", "missing.md"):
            path = f"{root}/{name}"
            req = {**self.args, "sources": ["memo.md", path]}
            self.assertEqual(self.edit("preview", **req), {"unreadable": [path]}, name)
        for folder in (str(root.parent), str(root / "plans"), "", None):
            with self.assertRaises(ValueError):
                self.edit("compare_files", folder=folder)

    def test_documents_kept_from_ai_and_private_folders_stay_out(self):
        root = self.shop()
        poster = root / "plans" / "poster.md"
        with patch.object(tasks, "_kept_from_ai", lambda: lambda p: Path(p) == poster):
            self.assertFalse(self.edit("compare_files", folder=str(root))["files"])
            req = {**self.args, "sources": ["memo.md", str(poster)]}
            self.assertEqual(self.edit("preview", **req), {"unreadable": [str(poster)]})
        for fields in (dict(role="資料"), dict(project="unknown")):
            self.folders = [{**self.folders[0], **fields}]
            self.assertFalse(self.edit("compare_sources", project=self.args["project"])["folders"])
            with self.assertRaises(ValueError):
                self.edit("compare_files", folder=str(root))

    def test_office_documents_of_a_work_folder_are_read_as_text(self):
        root = self.shop()
        sheet = root / "dates.xlsx"
        sheet.write_bytes(work_office.create(".xlsx", "Topic\tDate\nStart\tJanuary 20"))
        shown = self.edit("preview", **{**self.args, "sources": ["memo.md", str(sheet)]})["documents"][1]
        self.assertIn("January 20", shown["text"])

    def other_group(self):
        self.projects.append(dict(projects(task("WEST-1", title="West only"), pid="west")[0], _file="west.yaml"))
        return self.edit()["groups"][1]

    @patch("account.watch_projects", return_value=False)
    def test_free_and_paid_permissions_are_checked_before_consent(self, access):
        other = self.other_group()
        self.allow()
        access.assert_not_called()
        with self.assertRaisesRegex(ValueError, compare.PLAN_REQUIRED):
            self.edit("compare_sources", project=other)
        req = dict(self.args, project=other, agent=compare.CLOUD)
        with self.assertRaisesRegex(ValueError, compare.PLAN_REQUIRED):
            self.edit("preview", **req)
        access.return_value = True
        with self.assertRaisesRegex(ValueError, compare.DUPLICATE):
            self.allow(brief="Another goal")
        with self.assertRaisesRegex(ValueError, compare.CLOUD_ONLY):
            self.edit("preview", **dict(req, agent="claude"))
        self.assertEqual(self.edit("compare_sources", project=other)["agents"], [compare.CLOUD])
        preview = self.edit("preview", **req)
        self.assertEqual(preview["comparisons"], 2)
        access.return_value = False
        with self.assertRaisesRegex(ValueError, compare.PLAN_REQUIRED):
            self.edit("allow", preview=preview["preview"], **req)
        self.assertEqual(len(self.edit()["jobs"]), 1)

    @patch("account.watch_projects", return_value=True)
    def test_two_projects_keep_independent_records_and_findings(self, access):
        other = self.other_group()
        self.write("west.md", MEMO + "West only")
        self.allow()
        self.allow(project=other, agent=compare.CLOUD, sources=["west.md", "flyer.md"])
        self.assertTrue(self.tick(self.found(), self.check()))
        self.cloud.assert_not_called()
        self.assertTrue(self.tick(self.found(), self.check(), cloud=True))
        self.agent.assert_not_called()
        find, check = (c.args for c in self.cloud.call_args_list)
        self.assertEqual((find[0], check[0], find[2]), ("find", "check", check[2]))   # one turn for both requests
        self.assertEqual(set(find[1]), {"day", "goal", "language", "records", "known"})
        self.assertEqual(set(check[1]), {"day", "goal", "language", "records", "finding", "tasks"})
        self.assertEqual([r["name"] for r in check[1]["records"]], ["west.md", "flyer.md"])
        self.assertEqual(check[1]["tasks"], [dict(title="West only", status="todo")])
        self.assertEqual(len(self.edit()["results"]), 2)
        self.assertFalse(self.tick())
        self.agent.assert_not_called()
        self.cloud.assert_not_called()

    @patch("account.watch_projects", return_value=True)
    def test_a_plan_can_compare_the_first_project_too(self, access):
        self.assertEqual(self.edit("compare_sources", project=self.args["project"])["agents"], [*compare.OWN, compare.CLOUD])
        self.allow(agent=compare.CLOUD)
        with self.assertRaises(ValueError):
            self.edit("preview", **dict(self.args, kind="open", agent=compare.CLOUD))
        self.assertTrue(self.tick(self.found(), self.check(), cloud=True))
        access.return_value = False
        self.now += timedelta(days=1)
        self.edit("dismiss", id=self.edit()["results"][0]["id"])
        self.assertEqual(self.state(), "needsPlan")
        self.assertFalse(self.tick())

    @patch("account.watch_projects", return_value=True)
    def test_the_same_checks_apply_to_answers_from_the_cloud(self, access):
        self.allow(agent=compare.CLOUD)
        self.assertFalse(self.tick(self.found(stale={"source": 2, "quote": "Starts: January 25"}), cloud=True))
        self.assertEqual((self.cloud.call_count, self.state()), (1, "failed"))
        self.now += timedelta(days=1)
        with patch("time.sleep"):
            self.agent.reset_mock()
            self.cloud.side_effect = [cloud_link.Unavailable("busy"), dict(answer={"pick": None})]
            work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda agent: True, lambda: True,
                      run=self.agent, clock=lambda: self.now)
        self.assertEqual(self.state(), "skipped")
        self.agent.assert_not_called()

    @patch("account.watch_projects", return_value=True)
    def test_downgrade_pauses_extra_and_preserves_settings(self, access):
        other = self.other_group()
        self.allow()
        self.allow(project=other, agent=compare.CLOUD)
        access.side_effect = OSError("offline")
        self.assertEqual([j["state"] for j in self.edit()["jobs"]], ["scheduled", "needsPlan"])
        self.assertTrue(self.tick(self.found(), self.check()))
        self.assertFalse(self.tick())
        self.agent.assert_not_called()
        # It stays with DayShirube AI, and so with the plan, after the first one is gone.
        self.edit("stop", id=self.edit()["jobs"][0]["grant"])
        self.assertFalse(self.tick())
        access.side_effect = None
        self.assertTrue(self.tick(self.found(), self.check(), cloud=True))

    @patch("account.watch_projects", return_value=True)
    def test_an_extra_project_never_runs_on_the_persons_own_ai(self, access):
        """Settings made before DayShirube AI took this over wait until they are first or chosen again."""
        other = self.other_group()
        self.allow()
        self.allow(project=other, agent=compare.CLOUD)
        data = autonomy.read(self.path)
        list(data["rules"].values())[1]["agent"] = "claude"
        autonomy.save(self.path, data)
        self.assertEqual([j["state"] for j in self.edit()["jobs"]], ["scheduled", "needsPlan"])
        self.assertFalse(self.tick('{"pick":null}'))
        self.assertFalse(self.tick())
        self.agent.assert_not_called()

    @patch("account.watch_projects", return_value=True)
    def test_access_lost_during_extra_comparison_stops_the_second_request(self, access):
        other = self.other_group()
        self.allow()
        self.allow(project=other, agent=compare.CLOUD)
        self.tick('{"pick":null}')
        def lose_access(*_):
            access.return_value = False
            return dict(answer=json.loads(self.found()))
        self.cloud.side_effect = lose_access
        work.tick(self.path, tasks.worklog_lock, tasks.work_ahead_snapshot, lambda agent: True,
                  lambda: True, run=self.agent, clock=lambda: self.now)
        self.assertEqual(self.cloud.call_count, 1)
        self.assertFalse(self.edit()["results"])

    def test_a_workspace_without_dayshirube_ai_sends_nothing(self):
        with patch.object(tasks, "bridge_ai_enabled", return_value=False), patch("account.watch_projects") as access:
            self.assertFalse(compare.can_expand(tasks.work_ahead_snapshot(self.now)))
        access.assert_not_called()

    def test_decisions_in_force_are_a_record(self):
        self.ledger = [dict(id="D-2", date="2026-11-04", project="QA", text="The trial starts on January 18"),
                       dict(id="D-1", date="2026-11-01", project="elsewhere", text="Another project")]
        for row in self.ledger:
            row["project"] = self.args["project"]["id"] if row["id"] == "D-2" else "elsewhere"
        self.assertTrue(self.edit("compare_sources", project=self.args["project"])["decisions"])
        self.allow(sources=[compare.DECISIONS, "flyer.md"])
        self.assertTrue(self.tick(self.found(), self.check()))
        first = self.agent.call_args_list[0].args[0]
        self.assertNotIn("Another project", first.source["sources"][0]["text"])
        self.ledger[0]["dropped"] = "2026-11-05"
        self.assertFalse(self.edit()["results"][0]["valid"])
