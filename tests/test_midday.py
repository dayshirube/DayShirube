"""Midday re-plan (tools/midday.py and tools/parts/46_midday.py)."""
import contextlib
import datetime as dt
import io
from pathlib import Path
import random
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import midday
import plan_draft
import tasks
from test_plan_draft import THU, FRI, WED, Workspace, profile, projects, task

NOON = dt.datetime.combine(THU, dt.time(12, 20))
PLAN = """# 2026-12-10(木)

> 計画: 12/09 の棚卸で作成 / 朝の確認: 済（変更なし）

## 今日のゴール
1. A-1 を終える

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-10:00 | 🎯 見積 | A-1 | 数字 |
| 10:00-11:00 | 🗓 定例 | - | - |
| 11:00-12:00 | 🎯 資料 | A-2 | 骨子 |
| 12:00-13:00 | 昼休み | - | - |
| 13:00-14:30 | 🎯 設計 | A-3 | 図 |
| 14:30-15:00 | 🗓 相談 | - | - |
| 15:00-17:00 | 🎯 調査 | A-4 | 一覧 |
| 17:15-17:30 | 📝 棚卸と翌日の計画（/review） | - | - |

## ⚠ 注意
- なし

## 変更履歴
- 08:50 画面で「調査」を移動（14:00-15:00 → 15:00-17:00）

## メモ
残すメモ

## 棚卸
（終業時 /review で記入）
"""


def work():
    return projects(task("A-1"), task("A-2", due="2026-12-11"), task("A-3"), task("A-4", due="2026-12-10"), task("A-9"))


class Rules(unittest.TestCase):
    def test_interrupts(self):
        self.assertEqual(midday.parse_interrupts(["60:trouble", "15"]), [{"min": 60, "kind": "trouble"}, {"min": 15, "kind": "other"}])
        changed = midday.parse_interrupts(["60:meeting-change", "30:hours-change"])
        self.assertIn("割り込み 60分・会議の変更 / 割り込み 30分・勤務時間の変更", midday.change_line(NOON, changed, [], []))
        for bad in ("0:trouble", "x:trouble", "30:A社", "999:other", "²:other"):
            with self.assertRaises(ValueError):
                midday.parse_interrupts([bad])

    def test_running_row_is_cut_at_now(self):
        stay, again = midday.split([{"start": "11:30", "end": "13:00", "title": "🎯 x", "task": "A-1"}], 740)
        self.assertEqual((stay[0]["end"], again[0]["end"]), ("12:20", "13:00"))

    def test_change_line_round_trip(self):
        line = midday.change_line(NOON, [{"min": 60, "kind": "trouble"}], ["A-1"], ["A-3", "B2-4"])
        self.assertEqual(midday.sent_ids([line[2:]]), ["A-3", "B2-4"])   # the finished task is not a moved one
        self.assertEqual(midday.sent_ids([midday.change_line(NOON, [], ["A-1"], [])[2:], "12:00 画面で「明日へ: A-7」"]), [])

    def test_nothing_overlaps_or_disappears(self):
        rnd = random.Random(7)
        for _ in range(400):
            spans, cur = [], 780
            while cur < 1050:
                end = min(1050, cur + rnd.randrange(10, 130, 5))
                spans.append((cur, end, rnd.choice(["work", "work", "window"])))
                cur = end + rnd.randrange(5, 60, 5)
            items = [{"id": f"A-{i}", "title": "t", "need": rnd.randrange(5, 200, 5), "personal": rnd.random() < .2,
                      "due": rnd.choice([None, WED, THU, FRI, dt.date(2026, 12, 20)])} for i in range(rnd.randrange(0, 8))]
            r = midday.layout(items, spans, day=THU, nxt=FRI, fill=.75, min_block=30)
            rows = sorted((midday.hm(b["start"]), midday.hm(b["end"])) for b in r["blocks"])
            self.assertTrue(all(a[1] <= b[0] for a, b in zip(rows, rows[1:])))
            self.assertTrue(all(any(s <= a and b <= e for s, e, _ in spans) for a, b in rows))
            sent = {x["id"]: x["left"] for x in r["sent"]}
            for it in items:
                self.assertEqual(r["placed"].get(it["id"], 0) + sent.get(it["id"], 0), it["need"])
            if not any(midday.urgency(i["due"], THU, FRI) == 0 for i in items):
                self.assertLessEqual(sum(b - a for a, b in rows), int(sum(e - s for s, e, _ in spans) * .75) + midday.SCRAP)


    def test_short_remainder_is_finished_today(self):
        item = {"id": "A-1", "title": "t", "need": 90, "due": None}
        r = midday.layout([item], [(780, 890, "work")], day=THU, nxt=FRI, fill=.75, min_block=30)
        self.assertEqual((r["placed"], r["sent"]), ({"A-1": 90}, []))


class Replan(unittest.TestCase):
    def setUp(self):
        self.ws = Workspace(profile(), work(), {THU: PLAN})
        self.ws.__enter__()
        self.addCleanup(self.ws.__exit__)
        (self.ws.data / "p.yaml").write_text("a: 1\n", encoding="utf-8")
        for name, value in (("PROJECTS", self.ws.data), ("_task_and_project", lambda i: ({"_file": "p.yaml"}, {}))):
            p = patch.object(tasks, name, value)
            p.start()
            self.addCleanup(p.stop)

    def test_due_work_first_and_meetings_stay(self):
        r = tasks.midday_build(["A-1"], {}, midday.parse_interrupts(["60:trouble"]), NOON)
        self.assertEqual(r["blocks"][0]["task"], "A-4")   # due today
        self.assertNotIn("A-1", [b["task"] for b in r["blocks"]])
        self.assertEqual(r["unsaid"], ["A-2"])
        self.assertIn("A-3", [x["id"] for x in r["sent"]])
        self.assertEqual({x["id"]: x["risk"] for x in r["sent"]}["A-3"], "")
        for b in r["blocks"]:   # 14:30-15:00 meeting with a 10 minute buffer, and the review at the end
            s, e = midday.hm(b["start"]), midday.hm(b["end"])
            self.assertTrue(780 <= s and (e <= 860 or 910 <= s) and e <= 1035, b)
        self.assertEqual(self.ws.text(THU), PLAN)   # a proposal writes nothing

    def test_apply_keeps_the_rest_of_the_file(self):
        with patch.object(tasks, "set_status", return_value={}) as st:
            r = tasks.midday_apply(["A-1"], {"A-2": 30}, midday.parse_interrupts(["60:trouble"]), NOON)
        st.assert_called_once_with("A-1", "done", note=midday.MARK)
        text = self.ws.text(THU)
        for keep in ("| 09:00-10:00 | 🎯 見積 | A-1 | 数字 |", "| 14:30-15:00 | 🗓 相談 | - | - |", "残すメモ", "画面で「調査」を移動", "1. A-1 を終える"):
            self.assertIn(keep, text)
        self.assertIn("12:20 昼に組み直し（割り込み 60分・障害・不具合 / 済み: A-1 / 明日へ:", text)
        self.assertEqual(sum(l.startswith("| ") and l[2].isdigit() for l in text.splitlines()), len(r["rows"]))
        carried = tasks._carry_ids(FRI, {"A-1"})
        self.assertEqual(carried[:2], ["A-4", "A-2"])   # tomorrow: nearest due date first, and what was moved is there
        self.assertLessEqual({x["id"] for x in r["sent"]}, set(carried))

    def test_waiting_task_leaves_the_plan(self):
        r = tasks.midday_build([], {}, [], NOON, {"A-4": "田中さん"})
        self.assertNotIn("A-4", [b["task"] for b in r["blocks"]] + [x["id"] for x in r["sent"]] + r["unsaid"])
        with patch.object(tasks, "set_status", return_value={}) as st:
            tasks.midday_apply([], {}, [], NOON, {"A-4": "田中さん"})
        st.assert_called_once_with("A-4", "waiting", note=midday.MARK, waiting_for="田中さん")
        for args in ((["A-4"], {}), ([], {"A-4": 30})):   # waiting and finished or left at once
            with self.assertRaises(ValueError):
                tasks.midday_build(*args, [], NOON, {"A-4": ""})

    def test_moved_work_still_counts_as_planned(self):
        now = lambda: next(x for x in tasks.plan_health(FRI, 1)["rows"])["planned"]
        before = set(now())
        with patch.object(tasks, "set_status", return_value={}):
            tasks.midday_apply(["A-1"], {}, [], NOON)
        self.assertEqual(set(now()), before)

    def test_failure_restores_everything(self):
        with patch.object(tasks, "set_status", side_effect=RuntimeError("x")), self.assertRaises(RuntimeError):
            tasks.midday_apply(["A-1"], {}, [], NOON)
        self.assertEqual(self.ws.text(THU), PLAN)

    def test_errors(self):
        for args in ((["Z-1"], {}), (["A-1"], {"A-1": 30}), ([], {"A-2": 0})):
            with self.assertRaises(ValueError):
                tasks.midday_build(*args, [], NOON)
        with self.assertRaises(ValueError):
            tasks.midday_build([], {}, [], NOON + dt.timedelta(days=1))   # no plan that day
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(tasks.midday_cli(["--left", "A-2"]), 1)
            self.assertEqual(tasks.midday_cli(["--bogus"]), 1)

    def test_accepted_draft_is_not_drafted_again(self):
        plan = {"goals": [], "blocks": [{"start": "13:00", "end": "14:00", "title": "🎯 設計", "task": "A-3"}], "notes": []}
        text = plan_draft.render(THU, plan, dt.datetime(2026, 12, 9, 19, 20))
        (self.ws.data / "daily" / f"{THU}.md").write_text(text, encoding="utf-8")
        tasks.midday_apply([], {}, [], NOON)
        self.assertEqual(plan_draft.status(self.ws.text(THU)), "confirmed")
        self.assertEqual(tasks.plan_health(FRI, 1)["rows"][0]["made"], "night")


if __name__ == "__main__":
    unittest.main()
