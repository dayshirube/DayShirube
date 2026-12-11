"""AI bot の「控える」と朝のまとめ: 見送った件・反応のない件を出さない。状況が変わったら解く。反応のない bot は続けるかを聞く。"""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bot_quiet
import bots

DEF = "name: 見張り役\nicon: 🔭\nenabled: true\nwhen:\n  - at: \"08:30\"\nrole: |\n  見張る\n"


def run_with(rid, at="2026-12-07T08:30:00", *titles, summary="", reacted=False):
    r = {"id": rid, "bot": "watcher", "name": "見張り役", "icon": "🔭", "trigger": "時刻 08:30", "at": at,
         "state": "done", "summary": summary, "proposals": [{"title": t, "why": "", "state": "pending", "draft": "文面"} for t in titles]}
    if reacted:
        r["reacted"] = True
    return r


class Quiet(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data" / "bots").mkdir(parents=True)
        (self.ws / "data" / "bots" / "watcher.yaml").write_text(DEF, encoding="utf-8")
        self.marks = {"PROJ-9": "todo|2026-12-02|0"}
        self.b = bots.Bots(self.ws, task_mark=self.marks.get)

    def tearDown(self):
        self.tmp.cleanup()

    def test_key_by_task_id(self):
        a = bot_quiet.key_of({"title": "PROJ-9 を整理する", "draft": "x"})
        b = bot_quiet.key_of({"title": "完了にする", "command": ["set-status", "PROJ-9", "done"]})
        self.assertEqual(a, b)
        self.assertEqual(bot_quiet.key_of({"title": "未整理の学びを 章に"}), bot_quiet.key_of({"title": "未整理の学びを章に"}))

    def test_dismiss_then_filter_until_task_changes(self):
        self.b._save_inbox([run_with("r1", "2026-12-07T08:30:00", "PROJ-9 を整理する")])
        self.b.decide("r1", 0, False)
        props, n = self.b.quiet.filter("watcher", [{"title": "PROJ-9 を消す"}, {"title": "PROJ-2 を進める"}])
        self.assertEqual((n, [p["title"] for p in props]), (1, ["PROJ-2 を進める"]))
        self.marks["PROJ-9"] = "doing|2026-12-02|1"   # 状況が変わった: また出してよい
        props, n = self.b.quiet.filter("watcher", [{"title": "PROJ-9 を消す"}])
        self.assertEqual(n, 0)

    def test_dismiss_expires_after_days(self):
        q = self.b.quiet
        q.record("watcher", {"title": "週報を書く"}, "dismiss", dt.date(2026, 12, 1))
        self.assertEqual(len(q.active("watcher", dt.date(2026, 12, 7))), 1)
        self.assertEqual(q.active("watcher", dt.date(2026, 12, 8)), [])

    def test_never_stays(self):
        self.b._save_inbox([run_with("r1", "2026-12-07T08:30:00", "週報を書く")])
        self.b.decide("r1", 0, False, never=True)
        self.assertEqual(len(self.b.quiet.active("watcher", dt.date(2027, 6, 1))), 1)

    def test_same_case_once_per_run(self):
        props, n = self.b.quiet.filter("watcher", [{"title": "PROJ-9 を消す"}, {"title": "PROJ-9 の期限を決める"}])
        self.assertEqual((len(props), n), (1, 1))

    def test_expire_counts_ignored(self):
        q = self.b.quiet
        now = dt.datetime(2026, 12, 4, 9, 0)
        for i in range(bot_quiet.IGNORE_LIMIT):
            self.b._save_inbox([run_with(f"r{i}", "2026-12-01T08:30:00", "PROJ-9 を整理する")])
            self.assertEqual(self.b.expire(now), 1)
            self.assertEqual(self.b.inbox()[0]["proposals"][0]["state"], "expired")
            self.assertEqual(bool(q.active("watcher", now.date())), i == bot_quiet.IGNORE_LIMIT - 1)

    def test_not_expired_within_workdays(self):
        self.b._save_inbox([run_with("r1", "2026-12-04T08:30:00", "PROJ-9 を整理する")])   # 金曜 → 月曜は1営業日
        self.assertEqual(self.b.expire(dt.datetime(2026, 12, 7, 9, 0)), 0)

    def test_dismiss_run_records_all(self):
        self.b._save_inbox([run_with("r1", "2026-12-07T08:30:00", "PROJ-9 を整理する", "PROJ-2 を進める")])
        self.b.dismiss_run("r1")
        self.assertEqual({e["key"] for e in self.b.quiet.active("watcher")}, {"task:PROJ-9", "task:PROJ-2"})

    def test_prompt_gets_quiet_and_last_summary(self):
        self.b.claude = "claude"
        self.b._save_inbox([run_with("r1", "2026-12-07T08:30:00", "PROJ-9 を整理する", summary="期限超過は PROJ-9 だけ")])
        self.b.decide("r1", 0, False)
        prompt = self.b._argv(self.b.get("watcher"))[self.b._argv(self.b.get("watcher")).index("--append-system-prompt") + 1]
        self.assertIn("PROJ-9 を整理する", prompt)
        self.assertNotIn("期限超過は PROJ-9 だけ", prompt)   # 案を決めた = 反応あり。前回の結論は渡さない
        self.b._save_inbox([run_with("r2", "2026-12-08T08:30:00", summary="復習は Azure")])
        prompt = self.b._argv(self.b.get("watcher"))[self.b._argv(self.b.get("watcher")).index("--append-system-prompt") + 1]
        self.assertIn("復習は Azure", prompt)
        self.assertIn("変わりなし", prompt)


class Brief(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data" / "bots").mkdir(parents=True)
        (self.ws / "data" / "bots" / "watcher.yaml").write_text(DEF, encoding="utf-8")
        self.b = bots.Bots(self.ws)

    def tearDown(self):
        self.tmp.cleanup()

    def test_brief_limits_and_dedupes(self):
        self.b._save_inbox([run_with("r1", "2026-12-08T08:30:00", "PROJ-9 を整理する", "PROJ-2 を進める"),
                            run_with("r2", "2026-12-09T08:30:00", "PROJ-9 を消す", "PROJ-3 を進める", "PROJ-4 を進める")])
        items = self.b.brief(dt.datetime(2026, 12, 9, 9, 0))
        self.assertEqual([x["title"] for x in items], ["PROJ-9 を消す", "PROJ-3 を進める", "PROJ-4 を進める"])
        self.assertIn("bots decide r2 0", bots.text_brief(items))

    def test_summary_without_proposals(self):
        self.b._save_inbox([run_with("r1", "2026-12-09T08:30:00", summary="**今日の一手: 復習**\n詳しく"),
                            ])
        items = self.b.brief(dt.datetime(2026, 12, 9, 9, 0))
        self.assertEqual([(x["kind"], x["title"]) for x in items], [("summary", "今日の一手: 復習")])
        self.b._save_inbox([run_with("r2", "2026-12-09T10:30:00", summary="変わりなし")])
        self.assertEqual(self.b.brief(dt.datetime(2026, 12, 9, 11, 0)), [])

    def test_silent_bot_asked_once(self):
        runs = [run_with(f"r{i}", f"2026-12-0{i + 1}T08:30:00", summary="同じ") for i in range(bot_quiet.SILENT_RUNS)]
        self.b._save_inbox(runs)
        items = self.b.brief(dt.datetime(2026, 12, 9, 9, 0))
        self.assertEqual(items[0]["kind"], "silent")
        self.b.tune("watcher", "keep")
        self.assertFalse(any(x["kind"] == "silent" for x in self.b.brief(dt.datetime(2026, 12, 9, 9, 0))))
        self.b.tune("watcher", "off")
        self.assertFalse(self.b.get("watcher")["enabled"])

    def test_reaction_resets_silence(self):
        runs = [run_with(f"r{i}", f"2026-12-0{i + 1}T08:30:00", summary="同じ", reacted=(i == 3)) for i in range(bot_quiet.SILENT_RUNS)]
        self.b._save_inbox(runs)
        self.assertEqual(self.b.silent(self.b.get("watcher"), self.b.inbox()), 0)


if __name__ == "__main__":
    unittest.main()
