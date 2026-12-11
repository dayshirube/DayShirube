"""Overdue triage and promise/target due dates (tools/overdue.py, tools/parts/32_overdue.py)."""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import decide
import overdue
import plan_draft
import tasks
import yaml

THU = dt.date(2026, 12, 10)


def task(tid, **kw):
    t = {"id": tid, "title": f"{tid} の作業", "status": "todo", "priority": "mid", "next_action": "一手", "due": "2026-12-01"}
    t.update(kw)
    return t


def one(t, touched=THU - dt.timedelta(days=1), today=THU):
    res = overdue.items([({"short": "仕事"}, t, touched)], today=today, hol=set())
    return res["items"][0] if res["items"] else None


class Dates(unittest.TestCase):
    def test_choices(self):
        d = overdue.dates(THU, set())
        self.assertEqual(d, {"today": "2026-12-10", "tomorrow": "2026-12-11", "friday": "2026-12-11",
                             "monday": "2026-12-14", "nudge": "2026-12-15"})

    def test_friday_on_friday_is_next_week(self):
        self.assertEqual(overdue.dates(dt.date(2026, 12, 11), set())["friday"], "2026-12-18")

    def test_friday_holiday_moves_back(self):
        self.assertEqual(overdue.dates(dt.date(2026, 12, 8), {dt.date(2026, 12, 11)})["friday"], "2026-12-10")


class Rules(unittest.TestCase):
    def test_waiting_is_nudged(self):
        self.assertEqual(one(task("A-1", status="waiting"))["suggest"]["choice"], "nudge")

    def test_doing_and_fresh_is_today(self):
        self.assertEqual(one(task("A-1", status="doing"))["suggest"]["choice"], "today")

    def test_postponed_twice_loses_date(self):
        log = [{"date": "2026-11-20", "note": "[画面] 期限 2026-11-20 → 2026-11-25"},
               {"date": "2026-11-25", "note": "[画面] 期限 2026-11-25 → 2026-12-01、見積 1h → 2h"},
               {"date": "2026-11-26", "note": "[画面] 期限 2026-12-01 → 2026-11-30"}]   # moved earlier: not a postponement
        x = one(task("A-1", log=log))
        self.assertEqual(x["postponed"], 2)
        self.assertEqual(x["suggest"]["choice"], "none")

    def test_untouched_loses_date(self):
        self.assertEqual(one(task("A-1"), touched=dt.date(2026, 11, 30))["suggest"]["choice"], "none")
        self.assertEqual(one(task("A-1"), touched=None)["suggest"]["choice"], "none")

    def test_deliver_to_is_today(self):
        self.assertEqual(one(task("A-1", deliver_to=["田中さん"]))["suggest"]["choice"], "today")

    def test_high_priority_two_slots(self):
        rows = [({}, task(f"A-{i}", priority="high"), THU) for i in range(3)]
        got = [x["suggest"]["choice"] for x in overdue.items(rows, today=THU, hol=set())["items"]]
        self.assertEqual(sorted(got), ["friday", "tomorrow", "tomorrow"])

    def test_default_is_friday(self):
        self.assertEqual(one(task("A-1"))["suggest"]["choice"], "friday")

    def test_skips_future_and_finished(self):
        self.assertIsNone(one(task("A-1", due="2026-12-10")))
        self.assertIsNone(one(task("A-1", status="done")))

    def test_promise_before_target(self):
        rows = [({}, task("A-1", due_type="target", due="2026-11-01"), THU), ({}, task("A-2"), THU)]
        res = overdue.items(rows, today=THU, hol=set())
        self.assertEqual([x["id"] for x in res["items"]], ["A-2", "A-1"])
        self.assertEqual((res["promise"], res["target"]), (1, 1))

    def test_validate(self):
        self.assertEqual(overdue.validate([{"id": "A-1", "action": "none", "due": "2026-12-11"}]),
                         [{"id": "A-1", "action": "none", "due": None, "target": None}])
        for bad in ([], [{"id": "A-1", "action": "date"}], [{"id": "A-1", "action": "zap"}],
                    [{"id": "A-1", "action": "done"}, {"id": "A-1", "action": "done"}]):
            with self.assertRaises(ValueError):
                overdue.validate(bad)


class TargetIsNotOverdue(unittest.TestCase):
    def test_rank(self):
        p = {"tasks": [task("A-1", due_type="target"), task("A-2")]}
        rows = decide.rank_tasks([p], THU, lambda t: False)
        self.assertEqual([(r[2]["id"], r[0][0], r[1]) for r in rows], [("A-2", 0, "期限超過"), ("A-1", 3, "目安を過ぎた")])

    def test_plan_draft_caps_overdue(self):
        p = {"tasks": [task(f"A-{i}", estimate_h=0.5) for i in range(4)] + [task("B-1", due=None, estimate_h=0.5)]}
        ranked = decide.rank_tasks([p], THU, lambda t: False)
        plan = plan_draft.build(THU, ranked=ranked, carry_ids=["A-3"], work_spans=[(540, 1020)], window_spans=[], meetings=[],
                                lunch=None, pref={}, personal_ids=set(), open_parent_ids=set(), week_start=THU, overdue=4)
        ids = {b["task"] for b in plan["blocks"] if b["task"]}
        self.assertEqual(ids, {"A-3", "A-0", "A-1", "B-1"})   # the carried-over one plus 2 more overdue
        self.assertTrue(any("振り分ける" in n for n in plan["notes"]))


PROJECT = """id: work
name: 仕事
status: active
tasks:
  - id: W-1
    title: 資料を作る
    status: todo
    priority: mid
    due: 2026-12-01
    next_action: 下書き
    waiting_for: ""
    last_touched: 2026-12-09
  - id: W-2
    title: 返事を待つ
    status: waiting
    priority: mid
    due: 2026-12-02
    next_action: 返事を待つ
    waiting_for: "回答"
    last_touched: 2026-12-09
"""
OTHER = """id: home
name: 家
status: active
tasks:
  - id: H-1
    title: 片づけ
    status: todo
    priority: low
    due: 2026-12-03
    next_action: 箱を出す
    waiting_for: ""
    last_touched: 2026-11-01
"""


class Apply(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        root = Path(self.tmp.name)
        self.projects = root / "projects"
        self.projects.mkdir()
        (self.projects / "work.yaml").write_text(PROJECT, encoding="utf-8")
        (self.projects / "home.yaml").write_text(OTHER, encoding="utf-8")
        self.before = {p.name: p.read_text(encoding="utf-8") for p in self.projects.iterdir()}
        self.patches = [patch.object(tasks, "PROJECTS", self.projects), patch.object(tasks, "check", return_value=0),
                        patch.object(tasks, "holidays", return_value=set()), patch.object(tasks, "load_profile", return_value={})]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def task(self, tid):
        return next(t for p in tasks.load_projects() for t in p["tasks"] if t["id"] == tid)

    def test_list(self):
        res = tasks.overdue_list(THU)
        self.assertEqual({x["id"]: x["suggest"]["choice"] for x in res["items"]}, {"W-1": "friday", "W-2": "nudge", "H-1": "none"})

    def test_apply_and_undo_all(self):
        res = tasks.overdue_apply([
            {"id": "W-1", "action": "date", "due": "2026-12-11", "target": True},
            {"id": "W-2", "action": "nudge", "due": "2026-12-15"},
            {"id": "H-1", "action": "dropped"},
        ])
        self.assertEqual(res["done"], ["W-1", "W-2", "H-1"])
        w1 = self.task("W-1")
        self.assertEqual((str(w1["due"]), w1["due_type"]), ("2026-12-11", "target"))
        self.assertIn("期限 2026-12-01 → 2026-12-11、期限を目安に", w1["log"][-1]["note"])
        w2 = self.task("W-2")
        self.assertEqual((str(w2["due"]), str(w2["last_nudged"])), ("2026-12-15", dt.date.today().isoformat()))
        self.assertEqual(self.task("H-1")["status"], "dropped")
        self.assertFalse([k for k in tasks._UNDO if not k.startswith("triage:") and k.split(":")[0] in ("W-1", "W-2", "H-1")])
        tasks.undo(res["undo"])
        self.assertEqual({p.name: p.read_text(encoding="utf-8") for p in self.projects.iterdir()}, self.before)

    def test_cli_words(self):
        res = tasks.overdue_list(THU)
        ops = tasks.overdue_ops(["W-1=2026-12-18:target", "W-2", "H-1=keep"], res)
        self.assertEqual(ops, [{"id": "W-1", "target": True, "action": "date", "due": "2026-12-18"},
                               {"id": "W-2", "target": None, "action": "nudge", "due": res["dates"]["nudge"]}])
        for bad in (["X-9=today"], ["W-1=today:soft"], ["W-1=someday"]):
            with self.assertRaises(ValueError):
                tasks.overdue_ops(bad, res)

    def test_failure_rolls_back(self):
        with self.assertRaises(Exception):
            tasks.overdue_apply([{"id": "W-1", "action": "none"}, {"id": "H-1", "action": "nudge", "due": "2026-12-15"}])
        self.assertEqual({p.name: p.read_text(encoding="utf-8") for p in self.projects.iterdir()}, self.before)

    def test_target_off_and_check(self):
        tasks.update_task("W-1", {"due_type": "target"})
        self.assertEqual(self.task("W-1")["due_type"], "target")
        tasks.update_task("W-1", {"due_type": None})
        self.assertNotIn("due_type", self.task("W-1"))
        self.assertIn("期限を約束に", self.task("W-1")["log"][-1]["note"])


if __name__ == "__main__":
    unittest.main()


class RemoteGate(unittest.TestCase):
    """Phones with limited access may triage, but only with well-formed items (tools/remote.py _post_ok)."""

    def test_triage_allowed_and_normalized(self):
        import remote
        ok = remote._post_ok("/api/task", {"action": "triage", "items": [{"id": "A-1", "action": "date", "due": "2026-12-11", "extra": 1}]})
        self.assertEqual(ok, {"action": "triage", "items": [{"id": "A-1", "action": "date", "due": "2026-12-11", "target": None}]})

    def test_triage_rejected(self):
        import remote
        for body in ({"action": "triage", "items": []},
                     {"action": "triage", "items": [{"id": "A-1", "action": "zap"}]},
                     {"action": "triage", "items": [{"id": "../x", "action": "done"}]},
                     {"action": "triage", "items": [{"id": "A-1", "action": "done"}], "fields": {}},
                     {"action": "triage", "items": "A-1"}):
            self.assertIsNone(remote._post_ok("/api/task", body))
