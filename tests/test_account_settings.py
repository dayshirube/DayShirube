"""The name, work hours and look that fill in the setup of the next PC (tools/account_settings.py)."""
from pathlib import Path
import json
import sys
import unittest

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "tools"), str(Path(__file__).resolve().parent)]
import account_settings
import task_sync
import task_sync_desk as desk
import task_sync_gate as gate
import test_task_sync_gate as base

PROFILE = """work_hours:
  start: "08:30"
  end: "17:15"
lunch: {lunch}
every_weekday:
  - {{time: "09:00-09:15", title: 秘密の会議}}
preferences:
  focus_time: "午前"
"""
ALL = {"name": "田中", "work_start": "08:30", "work_end": "17:15", "lunch_start": "12:00", "lunch_end": "13:00", "focus_time": "午前",
       "language": "en", "skin": "skin-aurora", "accent": "", "accent_scope": "", "theme": "dark"}


class Settings(base.Workspace):
    def setUp(self):
        super().setUp()
        self.fill(self.a)

    def fill(self, root, name="田中", lunch='{start: "12:00", end: "13:00"}'):
        (root / "data/profile.yaml").write_text(PROFILE.format(lunch=lunch), encoding="utf-8")
        (root / "data/people.yaml").write_text(f"me:\n  name: {json.dumps(name, ensure_ascii=False)}\nmembers:\n  - name: 佐藤\n", encoding="utf-8")
        (root / "data/ui.yaml").write_text("skin: skin-aurora\ntheme: dark\naccent: ''\nlanguage: en\ntext_size: large\n", encoding="utf-8")

    def act(self, root, action):
        return desk.act(self.shared(root), {"action": "settings-" + action})

    def seen(self, root):
        return desk.there(self.shared(root))["settings"]

    def test_nothing_is_kept_until_asked(self):
        self.assertEqual(self.seen(self.a), {"can": True, "on": False, "values": None})
        self.assertEqual(self.cloud.writes, 0)

    def test_the_next_pc_sees_the_values_and_only_those(self):
        self.act(self.a, "keep")
        self.assertEqual(self.seen(self.b), {"can": True, "on": False, "values": ALL})
        self.assertTrue(self.seen(self.a)["on"])
        for private in ("秘密の会議", "佐藤", "large", str(self.a)):
            self.assertNotIn(private, self.cloud.text())

    def test_it_works_without_a_plan_while_the_tasks_do_not(self):
        self.cloud.active.clear()
        self.act(self.a, "keep")
        found = desk.there(self.shared(self.b))
        self.assertEqual((found["cloud"], found["settings"]["values"]), ("no_plan", ALL))
        self.act(self.a, "forget")
        self.assertIsNone(self.seen(self.b)["values"])

    def test_it_is_not_mistaken_for_a_project_or_something_newer(self):
        self.act(self.a, "keep")
        found = desk.there(self.shared(self.b))
        self.assertEqual((found["there"], found["newer"]), ([], 0))
        self.assertEqual(self.shared(self.a).names(), [])

    def test_a_change_here_is_sent_and_a_quiet_look_asks_nothing(self):
        self.act(self.a, "keep")
        self.asked.clear()
        account_settings.follow(self.shared(self.a))
        account_settings.follow(self.shared(self.b))
        self.assertEqual(self.asked, [])
        self.fill(self.a, name="田中 花", lunch="null")
        account_settings.follow(self.shared(self.a))
        self.assertEqual(self.seen(self.b)["values"], {**ALL, "name": "田中 花", "lunch_start": "", "lunch_end": ""})

    def test_turned_off_elsewhere_stays_off(self):
        self.act(self.a, "keep")
        self.act(self.b, "forget")
        self.fill(self.a, name="別の名前")
        account_settings.follow(self.shared(self.a))
        self.assertIsNone(self.seen(self.b)["values"])
        self.assertIsNone(account_settings.kept(self.a))

    def test_the_last_pc_to_keep_wins(self):
        self.act(self.a, "keep")
        self.fill(self.b, name="二台目")
        self.act(self.b, "keep")
        self.assertEqual(self.seen(self.a)["values"]["name"], "二台目")
        self.assertEqual(self.cloud.text().count('"kind": "settings"'), 1)

    def test_a_secret_and_a_broken_file_are_left_out(self):
        self.fill(self.a, name="ghp_" + "a1B2" * 9)
        (self.a / "data/ui.yaml").write_text("{", encoding="utf-8")
        self.act(self.a, "keep")
        values = self.seen(self.b)["values"]
        self.assertNotIn("ghp_", self.cloud.text())
        self.assertEqual((values.get("name"), values["work_start"]), (None, "08:30"))

    def test_only_expected_shapes_are_taken_from_outside(self):
        self.act(self.a, "keep")
        unit = next(iter(self.cloud.users["me"].values()))
        for name, value in (("name", "<img src=x>"), ("work_start", "25:00"), ("skin", "../x"), ("language", ["en"]), ("more", "x")):
            unit["tasks"]["@project"]["fields"][name] = {"v": value, "r": 1}
        self.assertEqual(set(ALL) - set(self.seen(self.b)["values"]), {"name", "work_start", "skin", "language"})

    def test_an_older_gateway_and_no_connection(self):
        self.cloud.kinds = {}
        self.assertFalse(self.seen(self.a)["can"])
        with self.assertRaises(task_sync.Refused):
            self.act(self.a, "keep")

        def down(_):
            raise gate.Offline("x")
        found = desk.there(gate.Shared(self.a, gate.Gate(down)))
        self.assertEqual((found["cloud"], found["settings"]["can"]), ("offline", False))


if __name__ == "__main__":
    unittest.main()
