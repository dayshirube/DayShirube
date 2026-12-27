"""Rule-based draft of the timetable (tools/plan_draft.py and tools/parts/31_plan_draft.py)."""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plan_draft
import tasks

WED = dt.date(2026, 12, 9)
THU = dt.date(2026, 12, 10)
FRI = dt.date(2026, 12, 11)
MON = dt.date(2026, 12, 14)


def profile(**pref):
    base = {"fill_ratio": 0.75, "min_block_minutes": 30, "buffer_minutes": 10}
    base.update(pref)
    return {"work_hours": {"start": "09:00", "end": "17:30"}, "lunch": {"start": "12:00", "end": "13:00"},
            "weekly_meetings": {"thu": [{"time": "10:00-11:00", "title": "定例"}]}, "preferences": base}


def task(tid, **kw):
    t = {"id": tid, "title": f"{tid} の作業", "status": "todo", "priority": "mid", "next_action": f"{tid} の一手"}
    t.update(kw)
    return t


def projects(*tasks_, area=None, pid="work"):
    p = {"id": pid, "name": pid, "status": "active", "tasks": list(tasks_)}
    if area:
        p["area"] = area
    return [p]


class Workspace:
    """A temporary data folder with the tasks.py loaders patched."""

    def __init__(self, prof, projs, dailies=None):
        self.prof, self.projs, self.dailies = prof, projs, dailies or {}

    def __enter__(self):
        self.tmp = TemporaryDirectory()
        self.data = Path(self.tmp.name)
        (self.data / "daily").mkdir()
        for day, text in self.dailies.items():
            (self.data / "daily" / f"{day.isoformat()}.md").write_text(text, encoding="utf-8")
        self.patches = [patch.object(tasks, "GEN", self.data / ".bridge"),
                        patch.object(tasks, "DATA", self.data), patch.object(tasks, "load_profile", return_value=self.prof),
                        patch.object(tasks, "load_projects", return_value=self.projs), patch.object(tasks, "holidays", return_value=set()),
                        patch.object(tasks, "capacity", return_value={"rows": []}), patch.object(tasks, "local_off", return_value=False),
                        patch.object(tasks, "pcsync_on", return_value=False),
                        patch.object(tasks, "PLAN_DRAFT_STATE", self.data / "state.json")]
        for p in self.patches:
            p.start()
        return self

    def __exit__(self, *exc):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def text(self, day):
        f = self.data / "daily" / f"{day.isoformat()}.md"
        return f.read_text(encoding="utf-8") if f.exists() else None


class Layout(unittest.TestCase):
    def test_subtract_and_windows(self):
        self.assertEqual(plan_draft.subtract([(540, 1050)], [(600, 660), (720, 780)]), [(540, 600), (660, 720), (780, 1050)])
        self.assertEqual(plan_draft.parse_windows(["20:00-23:00", "x", "23:00-24:00", "22:00-21:00"]), [(1200, 1380), (1380, 1440)])

    def test_focus_period_uses_free_work_time(self):
        for focus, expected in [("午前", "09:00"), ("午後", "13:00"), ("", "09:00")]:
            plan = plan_draft.build(WED, ranked=[((1,), "top", task("T-1"), {})], carry_ids=[],
                                    work_spans=[(540, 720), (780, 1020)], window_spans=[], meetings=[],
                                    lunch=(720, 780), pref={"focus_time": focus}, personal_ids=set(),
                                    open_parent_ids=set(), week_start=MON)
            self.assertEqual(next(b["start"] for b in plan["blocks"] if b["task"]), expected)

    def test_need_minutes(self):
        self.assertEqual(plan_draft.need_minutes({"estimate_h": 1.5}, False), (90, False))
        self.assertEqual(plan_draft.need_minutes({"estimate_h": 8}, False), (120, False))
        self.assertEqual(plan_draft.need_minutes({}, False), (60, True))
        self.assertEqual(plan_draft.need_minutes({"estimate_h": 5}, True), (30, False))

    def test_status(self):
        self.assertEqual(plan_draft.status(None), "none")
        self.assertEqual(plan_draft.status("# x\n\n> 計画: 12/10 の棚卸で作成 / 朝の確認: 未\n"), "confirmed")
        self.assertEqual(plan_draft.status("# x\n\n> 計画: 仮（12/10 に作成。前日の棚卸で確定する）\n"), "tentative")
        draft = plan_draft.render(THU, {"goals": [], "blocks": [], "notes": []}, dt.datetime(2026, 12, 9, 19, 20))
        self.assertEqual(plan_draft.status(draft), "draft")
        edited = draft.replace("## 変更履歴\n\n", "## 変更履歴\n\n- 08:10 画面で「A」を移動（09:00-10:00 → 10:00-11:00）\n")
        self.assertEqual(plan_draft.status(edited), "draft-edited")


class Draft(unittest.TestCase):
    def test_respects_meetings_lunch_buffer_and_fill_ratio(self):
        ts = projects(task("A-1", estimate_h=2, due="2026-12-01"), task("A-2", status="doing"), task("A-3"), task("A-4"), task("A-5"),
                      task("A-6"), task("A-7"))
        with Workspace(profile(), ts) as ws:
            plan = tasks.plan_draft_build(THU, dt.datetime(2026, 12, 9, 19, 20))
        work = [b for b in plan["blocks"] if b["task"]]
        spans = [(plan_draft.hm(b["start"]), plan_draft.hm(b["end"])) for b in work]
        for s, e in spans:   # no task inside the meeting (with 10 min buffer) or lunch
            self.assertTrue(e <= 590 or s >= 670, (s, e))
            self.assertTrue(e <= 720 or s >= 780, (s, e))
        free = (590 - 540) + (720 - 670) + (1050 - 780)
        self.assertLessEqual(sum(e - s for s, e in spans), int(free * 0.75))
        self.assertEqual(work[0]["task"], "A-1")                      # overdue first
        self.assertEqual(work[0]["action"], "A-1 の一手")
        titles = [b["title"] for b in plan["blocks"]]
        self.assertIn("🗓 定例", titles)
        self.assertIn("昼休み", titles)
        self.assertTrue(plan["goals"][0].startswith("A-1 "))

    def test_carryover_comes_first_and_skips_done_waiting_inbox_and_parents(self):
        prev = "# 2026-12-09(水)\n\n## 時間割\n| 時間 | 内容 | タスク | 一手 |\n|---|---|---|---|\n" \
               "| 09:00-10:00 | 🎯 B | A-5 | - |\n| 10:00-11:00 | 🎯 C | A-6 | - |\n"
        ts = projects(task("A-1", due="2026-12-01"), task("A-5"), task("A-6", status="done"), task("A-7", status="waiting"),
                      task("A-8", inbox=True), task("A-9"), task("A-10", parent="A-9"))
        with Workspace(profile(), ts, {WED: prev}):
            plan = tasks.plan_draft_build(THU, dt.datetime(2026, 12, 9, 19, 20))
        ids = [b["task"] for b in plan["blocks"] if b["task"]]
        self.assertEqual(ids[0], "A-5")
        for skipped in ("A-6", "A-7", "A-8", "A-9"):
            self.assertNotIn(skipped, ids)
        self.assertIn("A-10", ids)
        self.assertTrue(any("未整理のタスク 1 件" in n for n in plan["notes"]))

    def test_windows_only_and_personal_tasks(self):
        prof = profile(plan_windows=["20:00-23:00"], plan_draft_in_work_hours=False)
        ts = projects(task("P-1"), area="personal", pid="personal") + projects(task("A-1"))
        with Workspace(prof, ts):
            plan = tasks.plan_draft_build(THU, dt.datetime(2026, 12, 9, 19, 20))
        work = [b for b in plan["blocks"] if b["task"]]
        self.assertTrue(work)
        self.assertTrue(all(plan_draft.hm(b["start"]) >= 20 * 60 for b in work))
        self.assertNotIn("昼休み", [b["title"] for b in plan["blocks"]])
        # Personal tasks never go into work hours
        with Workspace(profile(), projects(task("P-1"), area="personal", pid="personal")):
            plan = tasks.plan_draft_build(THU, dt.datetime(2026, 12, 9, 19, 20))
        self.assertEqual([b for b in plan["blocks"] if b["task"]], [])

    def test_today_only_plans_from_now(self):
        with Workspace(profile(), projects(task("A-1"), task("A-2"))):
            plan = tasks.plan_draft_build(THU, dt.datetime(2026, 12, 10, 14, 0))
        self.assertTrue(all(plan_draft.hm(b["start"]) >= 14 * 60 for b in plan["blocks"] if b["task"]))


class Writing(unittest.TestCase):
    def test_never_overwrites_confirmed_tentative_or_edited(self):
        confirmed = "# 2026-12-10(木)\n\n> 計画: 12/09 の棚卸で作成 / 朝の確認: 未\n\n## 時間割\n"
        tentative = "# 2026-12-10(木)\n\n> 計画: 仮（12/08 に作成。前日の棚卸で確定する）\n\n## 時間割\n"
        for text in (confirmed, tentative):
            with Workspace(profile(), projects(task("A-1")), {THU: text}) as ws:
                r = tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 19, 20))
                self.assertFalse(r["made"])
                self.assertEqual(ws.text(THU), text)

    def test_writes_parsable_draft_and_rewrites_untouched_draft_keeping_memo(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            r = tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 19, 20))
            self.assertTrue(r["made"])
            first = ws.text(THU)
            parsed = tasks.parse_daily(ws.data / "daily" / f"{THU.isoformat()}.md")
            self.assertIn("自動下書き", parsed["meta"])
            self.assertIn("仮", parsed["meta"])
            self.assertEqual(r["blocks"], len(parsed["blocks"]))
            (ws.data / "daily" / f"{THU.isoformat()}.md").write_text(first.replace("## メモ\n", "## メモ\n\n- 覚えておくこと\n"), encoding="utf-8")
            again = tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 21, 0))
            self.assertTrue(again["made"])
            self.assertIn("- 覚えておくこと", ws.text(THU))
            self.assertEqual(ws.text(THU).count("## メモ"), 1)

    def test_dry_run_writes_nothing(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            r = tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 19, 20), dry=True)
            self.assertFalse(r["made"])
            self.assertIn("自動下書き", r["text"])
            self.assertIsNone(ws.text(THU))


class Timing(unittest.TestCase):
    def test_evening_draft_after_review_plus_delay_and_only_once(self):
        prof = profile()   # review reminder 17:20 -> draft from 19:20
        with Workspace(prof, projects(task("A-1"))) as ws:
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 19, 19)), [])
            [r] = tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 19, 20))
            self.assertEqual((r["day"], r["why"], r["made"]), (THU.isoformat(), "evening", True))
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 19, 21)), [])
            (ws.data / "daily" / f"{THU.isoformat()}.md").unlink()   # deleted on purpose: not made again that night
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 20, 0)), [])

    def test_friday_drafts_monday_and_review_done_means_nothing(self):
        with Workspace(profile(), projects(task("A-1"))):
            [r] = tasks.plan_draft_tick(dt.datetime(2026, 12, 11, 20, 0))
            self.assertEqual(r["day"], MON.isoformat())
        done = {THU: "# 2026-12-10(木)\n\n> 計画: 12/09 の棚卸で作成 / 朝の確認: 未\n\n## 時間割\n"}
        with Workspace(profile(), projects(task("A-1")), done):
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 20, 0)), [])

    def test_morning_safety_net(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 10, 7, 59)), [])
            [r] = tasks.plan_draft_tick(dt.datetime(2026, 12, 10, 8, 0))
            self.assertEqual((r["day"], r["why"]), (THU.isoformat(), "morning"))
            self.assertIsNotNone(ws.text(THU))
        with Workspace(profile(), projects(task("A-1"))):   # weekends are left alone
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 12, 9, 0)), [])

    def test_switches(self):
        with Workspace(profile(plan_draft=False), projects(task("A-1"))):
            self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 20, 0)), [])
        with Workspace(profile(), projects(task("A-1"))):
            with patch.object(tasks, "local_off", return_value=True):
                self.assertEqual(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 20, 0)), [])
        with Workspace(profile(plan_draft_after_review_min=30), projects(task("A-1"))):
            self.assertEqual(len(tasks.plan_draft_tick(dt.datetime(2026, 12, 9, 17, 50))), 1)


class Confirm(unittest.TestCase):
    def test_confirm_today_marks_morning_done_and_can_be_undone(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            tasks.plan_draft_make(THU, dt.datetime(2026, 12, 10, 8, 0))
            draft = ws.text(THU)
            r = tasks.plan_draft_confirm(THU.isoformat(), dt.datetime(2026, 12, 10, 8, 30))
            meta = tasks.parse_daily(ws.data / "daily" / f"{THU.isoformat()}.md")["meta"]
            self.assertIn("朝の確認: 済", meta)
            self.assertNotIn("仮", meta)
            self.assertEqual(plan_draft.status(ws.text(THU)), "confirmed")   # never redrafted afterwards
            self.assertIn("画面で自動の下書きをこのまま確定", ws.text(THU))
            tasks.undo(r["undo"])
            self.assertEqual(ws.text(THU), draft)

    def test_confirm_later_day_keeps_morning_check_open_and_refuses_non_drafts(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 19, 20))
            tasks.plan_draft_confirm(THU.isoformat(), dt.datetime(2026, 12, 9, 21, 0))
            self.assertIn("朝の確認: 未", ws.text(THU))
            with self.assertRaises(ValueError):
                tasks.plan_draft_confirm(THU.isoformat(), dt.datetime(2026, 12, 9, 21, 5))
            with self.assertRaises(ValueError):
                tasks.plan_draft_confirm(FRI.isoformat(), dt.datetime(2026, 12, 9, 21, 5))


class MorningNotice(unittest.TestCase):
    def test_draft_morning_notice_says_it_is_a_rule_draft(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            tasks.plan_draft_make(THU, dt.datetime(2026, 12, 10, 8, 0))
            [e] = [e for e in tasks.plan_events(THU) if e["key"] == "morning"]
            self.assertIn("ルールで作った今日の下書き", e["title"])
            self.assertIn("このままでよい", e["body"])
        confirmed = "# 2026-12-10(木)\n\n> 計画: 12/09 の棚卸で作成 / 朝の確認: 未\n\n## 時間割\n| 時間 | 内容 | タスク | 一手 |\n|---|---|---|---|\n| 09:00-10:00 | 🎯 A | A-1 | - |\n"
        with Workspace(profile(), projects(task("A-1")), {THU: confirmed}):
            [e] = [e for e in tasks.plan_events(THU) if e["key"] == "morning"]
            self.assertEqual(e["title"], "おはようございます。今日の計画")

    def test_morning_ok_marks_review_plan_and_can_be_undone(self):
        text = "# 2026-12-10(木)\n\n> 計画: 12/09 の棚卸で作成 / 朝の確認: 未\n\n## 時間割\n| 時間 | 内容 | タスク | 一手 |\n|---|---|---|---|\n| 09:00-10:00 | 🎯 A | A-1 | - |\n\n## 変更履歴\n- 21:00 作成\n"
        with Workspace(profile(), projects(task("A-1")), {THU: text}) as ws:
            res = tasks.plan_morning_ok(THU.isoformat(), now=dt.datetime(2026, 12, 10, 8, 30))
            got = ws.text(THU)
            self.assertIn("> 計画: 12/09 の棚卸で作成 / 朝の確認: 済（変更なし・画面で）", got)
            self.assertIn("- 08:30 画面で朝の確認（変更なし）", got)
            with self.assertRaises(ValueError):
                tasks.plan_morning_ok(THU.isoformat(), now=dt.datetime(2026, 12, 10, 8, 31))   # already done
            tasks.undo(res["undo"])
            self.assertEqual(ws.text(THU), text)
            with self.assertRaises(ValueError):
                tasks.plan_morning_ok(FRI.isoformat(), now=dt.datetime(2026, 12, 10, 8, 30))   # not today

    def test_morning_ok_refuses_rule_drafts(self):
        with Workspace(profile(), projects(task("A-1"))) as ws:
            tasks.plan_draft_make(THU, dt.datetime(2026, 12, 10, 8, 0))
            with self.assertRaises(ValueError):
                tasks.plan_morning_ok(THU.isoformat(), now=dt.datetime(2026, 12, 10, 8, 30))

    def test_confirm_keeps_when_the_draft_was_made(self):
        import plan_health
        with Workspace(profile(), projects(task("A-1"))) as ws:
            tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 22, 0))
            tasks.plan_draft_confirm(THU.isoformat(), now=dt.datetime(2026, 12, 10, 8, 30))
            head = next(l for l in ws.text(THU).split("\n") if l.startswith("> 計画"))
            self.assertIn("12/9 22:00 に作成・12/10 08:30 に確定", head)
            self.assertEqual(plan_health.made_when(head, THU), "night")

    def test_morning_notice_counts_promised_overdue_only(self):
        late = [task("A-1", due="2026-12-01"), task("A-2", due="2026-12-02"), task("A-3", due="2026-12-01", due_type="target")]
        with Workspace(profile(), projects(*late)):
            [e] = [e for e in tasks.plan_events(THU) if e["key"] == "morning"]
            self.assertIn("期限超過 2件", e["body"])


if __name__ == "__main__":
    unittest.main()
