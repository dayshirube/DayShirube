"""終業前の棚卸の通知（plan_events の review）と、その設定を確かめる。"""
import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import settings
import tasks

WED = dt.date(2026, 12, 9)   # 水曜（勤務日）
FRI = dt.date(2026, 12, 11)
SAT = dt.date(2026, 12, 12)


def profile(**pref):
    return {"work_hours": {"start": "09:00", "end": "17:30"}, "preferences": pref}


class ReviewNudge(unittest.TestCase):
    def events(self, day, prof, daily=None):
        with TemporaryDirectory() as folder:
            data = Path(folder)
            (data / "daily").mkdir()
            if daily is not None:
                (data / "daily" / f"{day.isoformat()}.md").write_text(daily, encoding="utf-8")
            with patch.object(tasks, "DATA", data), patch.object(tasks, "load_profile", return_value=prof), \
                 patch.object(tasks, "holidays", return_value=set()), patch.object(tasks, "capacity", return_value={"rows": []}):
                return [e for e in tasks.plan_events(day) if e["key"] == "review"]

    def test_default_is_ten_minutes_before_work_end_with_next_workday(self):
        [e] = self.events(WED, profile())
        self.assertEqual(e["at"], 17 * 60 + 20)
        self.assertIn("12/10（木）", e["body"])
        [fri] = self.events(FRI, profile())
        self.assertIn("12/14（月）", fri["body"])   # 金曜は、週明けの計画

    def test_minutes_can_be_changed_and_bad_values_fall_back(self):
        self.assertEqual(self.events(WED, profile(review_notify_minutes=30))[0]["at"], 17 * 60)
        self.assertEqual(self.events(WED, profile(review_notify_minutes="x"))[0]["at"], 17 * 60 + 20)
        self.assertEqual(self.events(WED, profile(review_notify_minutes=500))[0]["at"], 17 * 60 + 20)

    def test_set_time_overrides_minutes_and_needs_no_work_end(self):
        [e] = self.events(WED, profile(review_notify_at="22:00", review_notify_minutes=30))
        self.assertEqual((e["at"], e["title"]), (22 * 60, "棚卸しますか？"))
        no_end = {"work_hours": {"start": "09:00"}, "preferences": {"review_notify_at": "21:30"}}
        self.assertEqual(self.events(WED, no_end)[0]["at"], 21 * 60 + 30)
        for bad in ("00:30", "25:00", "x", ""):   # その日のうちでなければ、終業の何分前に戻す
            self.assertEqual(self.events(WED, profile(review_notify_at=bad))[0]["at"], 17 * 60 + 20, bad)

    def test_not_sent_when_off_on_holidays_or_after_review(self):
        self.assertEqual(self.events(WED, profile(notify_review=False)), [])
        self.assertEqual(self.events(SAT, profile(), daily="# 12/12\n## 時間割\n"), [])
        done = "# 2026-12-09\n## 棚卸\n- 済んだこと\n"
        self.assertEqual(self.events(WED, profile(), daily=done), [])

    def test_settings_expose_switch_on_by_default_and_minutes(self):
        x = settings.prefs_overview({"preferences": {}}, {}, [])
        self.assertTrue(x["values"]["notify_review"])
        self.assertEqual(x["values"]["review_notify_minutes"], 10)
        with TemporaryDirectory() as folder:
            data = Path(folder)
            (data / "profile.yaml").write_text("preferences:\n  notify_os: true\n", encoding="utf-8")
            settings.save_pref(data, "review_notify_minutes", 15)
            settings.save_pref(data, "notify_review", False)
            settings.save_pref(data, "review_notify_at", "22:05")
            with self.assertRaises(ValueError):
                settings.save_pref(data, "review_notify_at", "01:00")
            text = (data / "profile.yaml").read_text(encoding="utf-8")
            self.assertIn("review_notify_minutes: 15", text)
            self.assertIn("notify_review: false", text)
            self.assertIn('review_notify_at: "22:05"', text)
            settings.save_pref(data, "review_notify_at", "")
            self.assertEqual(settings.prefs_overview(tasks.yaml.safe_load((data / "profile.yaml").read_text(encoding="utf-8")), {}, [])["values"]["review_notify_at"], "")


if __name__ == "__main__":
    unittest.main()
