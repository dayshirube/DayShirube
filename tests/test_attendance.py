"""勤怠パック: 出勤・休憩・退勤の実働、在席の状態、場所、休暇の申請と有給の残り（2年で失効・古い付与から引く）を確かめる。"""
from datetime import date, timedelta
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import tasks


class Attendance(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for target, value in ((tasks, "ROOT"),):
            p = patch.object(target, value, self.root)
            p.start()
            self.addCleanup(p.stop)
        p = patch.object(tasks, "load_profile", lambda: {"office_days": ["fri"], "holidays": ["2026-12-31"], "public_holidays": False})
        p.start()
        self.addCleanup(p.stop)
        self.today = date.today().isoformat()

    def save(self, action, **data):
        return tasks.attendance_save({"action": action, **data})

    def test_clock_in_break_out_and_worked_minutes(self):
        self.assertFalse((self.root / "data" / "attendance.json").exists())
        self.save("in", time="09:00")
        with self.assertRaisesRegex(ValueError, "もう出勤"):
            self.save("in", time="09:05")
        self.save("break", time="12:00")
        self.assertEqual(tasks.attendance_status(tasks.attendance_get(), self.today, "12:30"), "break")
        self.save("back", time="13:00")
        state = self.save("out", time="18:30")
        day = state["days"][self.today]
        self.assertEqual(tasks.attendance_worked(day), (510, 60))
        self.assertEqual(tasks.attendance_status(state, self.today, "19:00"), "off")
        # 退勤のあとにもう一度出勤すると、空いた時間は休憩になる
        state = self.save("in", time="20:00")
        self.assertEqual(state["days"][self.today]["breaks"][-1], {"start": "18:30", "end": "20:00"})
        self.assertEqual(tasks.attendance_worked(state["days"][self.today], "21:00"), (570, 150))

    def test_night_shift_crosses_midnight(self):
        self.assertEqual(tasks.attendance_worked({"in": "22:00", "out": "06:00", "breaks": [{"start": "02:00", "end": "03:00"}]}), (420, 60))

    def test_presence_and_place(self):
        state = self.save("in", time="09:00")
        self.assertIn(state["days"][self.today]["place"], ("home", "office"))
        state = self.save("status", status="meeting", note="定例")
        self.assertEqual(tasks.attendance_status(state, self.today, "10:00"), "meeting")
        self.assertEqual(state["presence"]["note"], "定例")
        # 休憩などの打刻で手動の状態は自動に戻る
        state = self.save("break", time="12:00")
        self.assertEqual(tasks.attendance_status(state, self.today, "12:10"), "break")
        state = self.save("place", place="out", placeNote="客先")
        self.assertEqual((state["days"][self.today]["place"], state["days"][self.today]["placeNote"]), ("out", "客先"))
        with self.assertRaisesRegex(ValueError, "場所"):
            self.save("place", place="moon")
        # 前の日の手動の状態は持ち越さない
        state["presence"] = {"status": "away", "date": "2000-01-01", "note": ""}
        self.assertEqual(tasks.attendance_status(state, self.today, "12:10"), "break")

    def test_edit_day_and_clear(self):
        state = self.save("day", date="2026-12-01", **{"in": "8:30", "out": "17:30"}, breaks=[{"start": "12:00", "end": "12:45"}], note="打刻忘れ")
        self.assertEqual(state["days"]["2026-12-01"]["in"], "08:30")
        self.assertEqual(tasks.attendance_worked(state["days"]["2026-12-01"]), (495, 45))
        with self.assertRaisesRegex(ValueError, "退勤だけ"):
            self.save("day", date="2026-12-01", out="17:00")
        state = self.save("day", date="2026-12-01", note="")
        self.assertNotIn("2026-12-01", state["days"])

    def test_leave_balance_fifo_and_expiry(self):
        self.save("grant-add", grantDate="2025-04-01", days=10)
        self.save("grant-add", grantDate="2026-04-01", days=11)
        # 12/28(月)〜2027/1/1(金): 12/31 は休日なので4日
        leave = self.save("leave-add", kind="paid", **{"from": "2026-12-28", "to": "2027-01-01"}, reason="帰省")["made"]
        self.assertEqual(tasks.attendance_leave_days(leave), 4)
        bal = tasks.attendance_balance(tasks.attendance_get(), "2026-12-02")
        self.assertEqual(bal["left"], 21)   # 下書きは引かない
        self.save("leave-set", id=leave["id"], status="requested")
        self.save("leave-add", kind="am", **{"from": "2026-12-10"}, status="approved")
        self.save("leave-add", kind="hourly", **{"from": "2026-12-11"}, hours=2, status="approved")
        bal = tasks.attendance_balance(tasks.attendance_get(), "2026-12-02")
        self.assertEqual((bal["left"], bal["pending"], bal["taken"]), (16.25, 4, 0.75))
        # 古い付与（2027-03-31 失効）から引く
        self.assertEqual(bal["expiring"], {"date": "2027-03-31", "days": 5.25})
        self.assertEqual(bal["year"], {"from": "2026-04-01", "used": 4.75})
        # 失効した後は新しい付与だけが残る
        self.assertEqual(tasks.attendance_balance(tasks.attendance_get(), "2027-04-01")["left"], 11)
        with self.assertRaisesRegex(ValueError, "時間休"):
            self.save("leave-add", kind="hourly", **{"from": "2026-12-11"}, hours=8)
        with self.assertRaisesRegex(ValueError, "営業日"):
            self.save("leave-add", kind="paid", **{"from": "2026-12-05", "to": "2026-12-06"})
        with self.assertRaisesRegex(ValueError, "営業日ではありません"):
            self.save("leave-add", kind="hourly", **{"from": "2026-12-05"}, hours=2)

    def test_summary_and_check(self):
        self.assertEqual(tasks.attendance_summary_lines(), [])
        self.save("grant-add", grantDate=(date.today() - timedelta(days=30)).isoformat(), days=10)
        self.save("in", time="09:00")
        leave_day = date.today() + timedelta(days=7)
        while not tasks.is_workday(leave_day, tasks.holidays(tasks.load_profile())):   # 7日後が土日・休日でも営業日に寄せる
            leave_day += timedelta(days=1)
        self.save("leave-add", kind="paid", **{"from": leave_day.isoformat()})
        self.save("day", date="2020-01-06", **{"in": "09:00"})
        lines = tasks.attendance_summary_lines()
        self.assertTrue(lines[0].startswith("勤怠: 今日 "), lines)
        self.assertIn("有給の残り 10日", lines[1])
        self.assertTrue(any("下書き" in line for line in lines), lines)
        errors, warnings = [], []
        tasks._attendance_check(errors, warnings)
        self.assertEqual(errors, [])
        self.assertTrue(any("2020-01-06" in w for w in warnings), warnings)

    def test_cli(self):
        env = {**os.environ, "BRIDGE_HOME": str(self.root)}
        run = lambda *a, **kw: subprocess.run([sys.executable, str(TOOLS / "tasks.py"), "attendance", *a],
                                              capture_output=True, text=True, env=env, timeout=30, **kw)
        r = run("in", "09:15", "--place", "office")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("出社", r.stdout)
        r = run("status", "focus", "--note", "資料作成")
        self.assertEqual(r.returncode, 0, r.stderr)
        r = run("show")
        shown = json.loads(r.stdout)
        self.assertEqual((shown["today"]["in"], shown["today"]["status"], shown["today"]["note"]), ("09:15", "focus", "資料作成"))
        r = run("out")
        self.assertEqual(r.returncode, 0, r.stderr)
        r = run("out")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("もう退勤", r.stderr)


if __name__ == "__main__":
    unittest.main()
