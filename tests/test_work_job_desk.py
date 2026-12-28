"""Work handed over from a task on the screen: run, stop, use the result, take it back (tools/work_job_desk.py)."""
from pathlib import Path
import sys
import threading
import time
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import account
import cloud_link
import tasks
import work_job
import work_job_desk as wd
import work_now
from test_work_job import Base, EDIT, PASS, PLAN, REPAIR, found, made

CONF = {"url": "https://gateway.example", "token": "k"}
PLAN_MD = "data/docs/plan.md"


class Screen(Base):
    def setUp(self):
        super().setUp()
        self.answers, self.hold = [], {}
        self.addCleanup(self.settle)
        for p in (patch.object(tasks, "ROOT", self.ws), patch.object(cloud_link, "load", return_value=CONF),
                  patch.object(cloud_link, "_post", side_effect=self.post), patch.object(account, "work_jobs", return_value=True),
                  patch.object(tasks, "_task_and_project", return_value=({}, {})), patch.object(tasks, "work_log", side_effect=self.log),
                  patch.object(tasks, "docs_invalidate")):
            p.start()
            self.addCleanup(p.stop)
        self.logged = []

    def log(self, task, req):
        self.logged.append((task, req["log"]))

    def post(self, url, body, **kwargs):
        if body["stage"] in self.hold:
            self.hold[body["stage"]].wait(5)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return {**answer, "turn": {"steps": 3, "cost_microusd": 5000}}

    def settle(self):
        for event in self.hold.values():
            event.set()
        end = time.monotonic() + 5
        while any(t.name == "work-job" for t in threading.enumerate()) and time.monotonic() < end:
            time.sleep(.01)

    def act(self, action, **req):
        return tasks.work_job_act({"action": action, "task": "WEB-1", **req})

    def hand(self, *answers, kind="edit", **req):
        self.answers[:] = answers
        job = self.act("start", goal="開始日を直して", kind=kind, agree=True, **req)["id"]
        if not self.hold:
            self.settle()
        return job

    def row(self):
        return tasks.work_job_status("WEB-1")["jobs"][0]

    def text(self, name=PLAN_MD):
        return (self.ws / name).read_text(encoding="utf-8")

    def refused(self, text, action, **req):
        with self.assertRaisesRegex(ValueError, text):
            self.act(action, **req)

    def test_a_result_is_used_and_taken_back(self):
        job = self.hand(found(), made(edits=[EDIT]), PASS)
        row = self.row()
        self.assertEqual((row["state"], row["kind"], row["applied"], row["moved"]), ("done", "edit", None, []))
        self.assertIn("+- 開始日: 1月18日", row["changes"][0]["lines"])
        self.assertEqual(row["sources"], ["data/memos/a.md", PLAN_MD])
        self.assertEqual(self.text(), PLAN)
        used = self.act("apply", id=job)["jobs"][0]
        self.assertEqual((bool(used["applied"]), used["files"]), (True, [PLAN_MD]))
        self.assertIn("1月18日", self.text())
        self.refused("もう反映", "apply", id=job)
        back = self.act("take_back", id=job)["jobs"][0]
        self.assertEqual((back["applied"], bool(back["taken_back"])), (None, True))
        self.assertEqual(self.text(), PLAN)
        self.act("apply", id=job)      # a change of mind is fine
        self.assertEqual([t for t, _ in self.logged], ["WEB-1"] * 3)
        self.assertIn("a.md", self.logged[0][1])
        self.act("dismiss", id=job)
        self.assertEqual(tasks.work_job_status("WEB-1")["jobs"], [])

    def test_line_ends_and_permissions_stay(self):
        f = self.put(PLAN_MD, PLAN.replace("\n", "\r\n"))
        f.chmod(0o640)
        job = self.hand(found(), made(edits=[EDIT]), PASS)
        self.act("apply", id=job)
        self.assertEqual(f.read_bytes(), PLAN.replace("20日", "18日").replace("\n", "\r\n").encode())
        if sys.platform != "win32":
            self.assertEqual(f.stat().st_mode & 0o777, 0o640)

    def test_a_new_document_never_replaces_one(self):
        self.put("data/docs/連絡 A B.md", "前からある\n")
        job = self.hand(found(edit=()), made(draft="# 連絡 A/B\n\n本文"), PASS, kind="new")
        self.assertEqual(self.row()["changes"], [])
        used = self.act("apply", id=job)["jobs"][0]
        self.assertEqual(used["files"], ["data/docs/連絡 A B 2.md"])
        self.assertIn("本文", self.text(used["files"][0]))
        self.act("take_back", id=job)
        self.assertFalse((self.ws / used["files"][0]).exists())
        self.assertEqual(self.text("data/docs/連絡 A B.md"), "前からある\n")
        self.assertIn("本文", self.row()["draft"])

    def test_somebody_elses_edit_is_never_overwritten(self):
        job = self.hand(found(), made(edits=[EDIT]), PASS)
        self.put(PLAN_MD, PLAN + "追記\n")
        self.assertEqual(self.row()["moved"], [PLAN_MD])
        self.refused("変わりました", "apply", id=job)
        self.assertEqual(self.text(), PLAN + "追記\n")
        self.put(PLAN_MD, PLAN)
        self.act("apply", id=job)
        self.put(PLAN_MD, "書き直した\n")
        self.refused("戻せません", "take_back", id=job)
        self.assertEqual(self.text(), "書き直した\n")

    def test_all_or_nothing(self):
        self.put("data/docs/b.md", "開始日: 1月20日\n")
        job = self.hand(found(edit=(PLAN_MD, "data/docs/b.md")), made(edits=[EDIT, {**EDIT, "id": "data/docs/b.md"}]), PASS)
        put, seen = wd._put, []

        def second_fails(f, body):
            seen.append(f)
            if len(seen) == 2:
                raise OSError("disk full")
            put(f, body)
        with patch.object(wd, "_put", side_effect=second_fails), self.assertRaises(OSError):
            self.act("apply", id=job)
        self.assertEqual((self.text(), self.text("data/docs/b.md")), (PLAN, "開始日: 1月20日\n"))
        self.assertIsNone(self.row()["applied"])

    def test_an_unchecked_copy_cannot_be_used(self):
        job = self.hand(found(), made(edits=[EDIT]), {**REPAIR, "verdict": "handback"})
        self.assertEqual(self.row()["state"], "handback")
        self.refused("合格していない", "apply", id=job)
        self.refused("見つかりません", "apply", id="../x")

    def enqueue(self, title="費用を直して"):
        return self.act("start", goal=title, kind="edit", enqueue=True)["id"]

    def test_queue_runs_once_in_order(self):
        self.hold["find"] = threading.Event()
        first = self.hand(found(), made(edits=[EDIT]), PASS, found(), made(outcome="nothing", message="不要"))
        other = self.enqueue()
        self.refused("同じ依頼", "start", goal="費用を直して", kind="edit", enqueue=True)
        self.assertEqual([j["state"] for j in tasks.work_job_status("WEB-1")["jobs"]], ["running", "queued"])
        self.settle()
        records = {r["id"]:r for r in work_job.records(self.ws)}
        self.assertEqual(records[first]["progress"], ["find", "make", "check"])
        self.assertEqual(records[first]["targets"], [PLAN_MD])
        self.assertEqual(records[first]["inspections"][0]["verdict"], "pass")
        self.assertEqual(records[other]["state"], "nothing")
        self.assertEqual(self.answers, [])
        self.assertEqual(self.text(), PLAN)
        self.act("apply", id=first)
        self.refused("やり直せません", "start", goal="やり直し", kind="edit", instead=first)

    def test_handback_pauses_and_resume_claims_once(self):
        self.hold["find"] = threading.Event()
        self.hand(found(files=[], edit=[], missing="日付が不明"))
        second = self.enqueue()
        third = self.enqueue("別の仕事")
        self.settle()
        self.assertEqual(wd._get(self.ws, second)["state"], "queued")
        self.refused("先頭", "resume", id=third)
        self.act("stop", id=third)
        self.answers[:] = [found(), made(edits=[EDIT]), PASS]
        self.act("resume", id=second)
        self.settle()
        self.assertEqual(wd._get(self.ws, second)["state"], "done")
        self.assertEqual(wd._get(self.ws, third)["state"], "stopped")
        self.refused("先頭", "resume", id=second)

    def test_account_switch_holds_queue(self):
        self.hold["find"] = threading.Event()
        self.hand(found(files=[], edit=[]))
        pending = self.enqueue()
        self.settle()
        with patch.object(cloud_link, "load", return_value={**CONF, "token":"other"}):
            self.refused("依頼したアカウント", "resume", id=pending)
        self.assertEqual(wd._get(self.ws, pending)["state"], "queued")

    def test_quota_and_retry_limit(self):
        self.hold["find"] = threading.Event()
        job = self.hand(RuntimeError("残高不足"))
        pending = self.enqueue()
        self.settle()
        self.assertEqual(wd._get(self.ws, job)["message"], "残高不足")
        self.assertEqual(wd._get(self.ws, pending)["state"], "queued")
        for _ in range(wd.MAX_RETRIES):
            job = self.hand(OSError(), instead=job)
            self.settle()
        self.assertEqual(self.row()["retries_left"], 0)
        self.refused("上限", "start", goal="再開", kind="edit", instead=job)

    def test_stopping_throws_the_answer_away(self):
        self.hold["make"] = threading.Event()
        job = self.hand(found(), made(edits=[EDIT]), PASS)
        while self.row()["stage"] != "make":
            time.sleep(.01)
        now = work_now.snapshot(self.ws / ".bridge", time.time(), jobs=tasks.work_job_running())["active"]
        self.assertEqual([(r["kind"], r["id"], r["task"], r["stage"]) for r in now], [("job", job, "WEB-1", "make")])
        self.refused("いま1件", "start", goal="別の仕事", kind="edit")
        self.refused("動いている間", "dismiss", id=job)
        self.assertEqual(self.act("stop", id=job)["jobs"][0]["state"], "stopped")
        self.assertEqual(tasks.work_job_running(), [])
        self.act("dismiss", id=job)
        self.settle()
        record = work_job.records(self.ws)[0]
        self.assertEqual((record["state"], bool(record["dismissed"]), record["cost_microusd"]), ("stopped", True, 5000))
        self.assertFalse((work_job.home(self.ws) / job / "copies").exists())

    def test_a_job_cut_off_by_a_restart_is_not_shown_as_running(self):
        (work_job.home(self.ws) / "20261227-100000-aaaa").mkdir(parents=True)
        work_job.save(self.ws, {"id": "20261227-100000-aaaa", "goal": "g", "at": "2026-12-27T10:00:00", "state": "running", "task": "WEB-1"})
        self.assertEqual(self.row()["state"], "failed")
        self.assertIn("終了したため", self.row()["message"])

    def test_nothing_starts_before_the_first_agreement(self):
        self.refused("はじめに", "start", goal="直して", kind="edit")
        self.assertEqual(work_job.records(self.ws), [])
        self.assertFalse(tasks.work_job_status("WEB-1")["agreed"])
        self.hand(found(), made(outcome="nothing", message="もう直っています"))
        self.assertTrue(tasks.work_job_status("WEB-1")["agreed"])
        self.assertEqual(self.row()["message"], "もう直っています")

    def test_a_bad_request_leaves_the_place_free(self):
        with patch.object(tasks, "_task_and_project", side_effect=KeyError("WEB-1")):
            self.refused("見つかりません", "start", goal="直して", kind="edit", agree=True)
        self.refused("文字で書いて", "start", goal=" ", kind="edit", agree=True)
        self.refused("種類", "start", goal="直して", kind="x", agree=True)
        first = self.hand(found(), made(outcome="handback", message="決定が見つかりません"))
        second = self.hand(OSError("no route"), instead=first)
        self.assertEqual([j["id"] for j in tasks.work_job_status("WEB-1")["jobs"]], [second])
        self.assertIn("つながらない", self.row()["message"])

    def test_the_way_in_follows_the_account(self):
        account.clear()
        self.addCleanup(account.clear)
        patch.stopall()
        for me, want in (({"work_jobs": True}, True), ({"watch_projects": True}, False), ({}, False), (OSError(), False),
                         (PermissionError(), False)):
            account.clear()
            with patch.object(cloud_link, "load", return_value=CONF), patch.object(cloud_link, "me", side_effect=[me]):
                self.assertIs(account.work_jobs(self.ws), want)
                self.assertIs(account.work_jobs(self.ws), want)      # asked once
        with patch.object(cloud_link, "load", return_value=None):
            self.assertIs(account.work_jobs(self.ws), False)


del Base
if __name__ == "__main__":
    import unittest
    unittest.main()
