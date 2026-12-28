"""The people screen: records of talks, edits of people.yaml, and the last minutes."""
import datetime as dt
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import people_edit  # noqa: E402
import people_index  # noqa: E402

TODAY = dt.date(2026, 12, 21)
PEOPLE = """# header comment
me: {name: "佐藤"}
orgs: {}

people:
  # the manager
  - name: "田中さん"
    team: "営業部"   # since April
    aliases: [Tanaka]
    handles:
      - "見積"
      - "契約"
    notes: |
      first line
      second line
    relation: "報告先"

  - name: "山本さん"
    role: "担当"
  - {"name": "鈴木さん", "relation": "同期"}
extra: 1
"""


class PeopleEditTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name)
        (self.data / "people.yaml").write_text(PEOPLE, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def text(self):
        return (self.data / "people.yaml").read_text(encoding="utf-8")

    def person(self, i):
        return yaml.safe_load(self.text())["people"][i]

    def test_update_touches_only_the_changed_lines(self):
        changed = people_edit.update_person(self.data, "田中さん", {"team": "企画部", "handles": ["見積"], "notes": "one", "circles": ["work"], "relation": "報告先"})
        self.assertEqual(set(changed), {"team", "handles", "notes", "circles"})
        self.assertEqual(self.person(0), {"name": "田中さん", "team": "企画部", "aliases": ["Tanaka"], "handles": ["見積"], "notes": "one", "relation": "報告先", "circles": ["work"]})
        for kept in ("# header comment", "# the manager", "# since April", "extra: 1", '  - {"name": "鈴木さん", "relation": "同期"}'):
            self.assertIn(kept, self.text())
        self.assertEqual(self.person(1), {"name": "山本さん", "role": "担当"})

    def test_unchanged_form_does_not_write(self):
        before = self.text()
        self.assertEqual(people_edit.update_person(self.data, "山本さん", {"role": "担当", "team": "", "handles": [], "circles": []}), [])
        self.assertEqual(self.text(), before)

    def test_update_one_line_person_and_hostile_text(self):
        people_edit.update_person(self.data, "鈴木さん", {"role": 'a: "b" # c\n- d', "relation": ""})
        self.assertEqual(self.person(2), {"name": "鈴木さん", "role": 'a: "b" # c - d'})

    def test_line_breaks_become_spaces_and_long_blanks_are_quick(self):
        for text, want in (("a \t\r\n\t b", "a b"), ("a\n\nb", "a  b"), ("\n a\tb \n", "a\tb"), ("a \r b", "a \r b")):
            self.assertEqual(people_edit.clean_fields({"role": text}), {"role": want})
        start = time.perf_counter()
        self.assertEqual(people_edit.clean_fields({"role": "\t" * 40000 + "a"}), {"role": "a"})
        self.assertLess(time.perf_counter() - start, 1)

    def test_add_person_and_refuse_duplicates(self):
        self.assertEqual(people_edit.add_person(self.data, {"name": "高橋さん", "circles": ["private", "bad"], "aliases": ["たか"]}), "高橋さん")
        self.assertEqual(self.person(3), {"name": "高橋さん", "circles": ["private"], "aliases": ["たか"]})
        for name in ("高橋さん", "Tanaka", "", "田中さん（営業）"):
            with self.assertRaises(ValueError):
                people_edit.add_person(self.data, {"name": name})

    def test_direct_managers_are_explicit_and_can_be_cleared(self):
        people_edit.add_person(self.data, {"name": "高橋さん", "managers": ["山本さん", "鈴木さん", "山本さん"]})
        self.assertEqual(self.person(3)["managers"], ["山本さん", "鈴木さん"])
        people_edit.update_person(self.data, "高橋さん", {"role": "部長"})
        self.assertEqual(self.person(3)["managers"], ["山本さん", "鈴木さん"])
        people_edit.update_person(self.data, "高橋さん", {"managers": []})
        self.assertNotIn("managers", self.person(3))
        self.assertNotIn("managers", self.person(0))

    def test_reject_unknown_self_and_transitive_manager_cycles_before_writing(self):
        people_edit.update_person(self.data, "田中さん", {"managers": ["山本さん", "鈴木さん"]})
        people_edit.update_person(self.data, "山本さん", {"managers": ["鈴木さん"]})
        before = self.text()
        for name in ("田中さん", "山本さん", "鈴木さん", "unknown", "Tanaka"):
            with self.assertRaises(ValueError):
                people_edit.update_person(self.data, "鈴木さん", {"managers": [name], "team": "invalid"})
        for name in ("unknown", "高橋さん"):
            with self.assertRaises(ValueError):
                people_edit.add_person(self.data, {"name": "高橋さん", "managers": [name]})
        self.assertEqual(self.text(), before)

    def test_add_to_the_empty_template(self):
        shutil.copy(CORE / "template" / "workspace" / "data" / "people.yaml", self.data / "people.yaml")
        people_edit.add_person(self.data, {"name": "田中さん", "relation": "同期"})
        self.assertEqual(self.person(0), {"name": "田中さん", "relation": "同期"})

    def test_talks_are_recorded_and_removed(self):
        a = people_edit.add_contact(self.data, {"who": ["田中", "鈴木さん"], "kind": "call", "note": "転職の話\n- x: 1", "date": "2026-12-20"}, TODAY)
        b = people_edit.add_contact(self.data, {"who": "Tanaka"}, TODAY)
        self.assertEqual(a["who"], ["田中さん", "鈴木さん"])
        self.assertEqual((b["who"], b["date"], b["kind"]), (["田中さん"], "2026-12-21", "other"))
        self.assertEqual(people_edit.load_contacts(self.data), [a, b])
        self.assertEqual(people_edit.remove_contact(self.data, a["id"]), a)
        self.assertEqual(people_edit.load_contacts(self.data), [b])

    def test_bad_talks_are_refused(self):
        for req in ({"who": ["知らない人"]}, {"who": []}, {"who": "田中さん", "date": "2026-12-22"}, {"who": "田中さん", "date": "x"}, {"who": "田中さん", "kind": "x"}, {"who": "田中さん", "note": "a" * 1001}):
            with self.assertRaises(ValueError):
                people_edit.add_contact(self.data, req, TODAY)
        self.assertFalse((self.data / "contacts.yaml").exists())


class LastMinutesTest(unittest.TestCase):
    def test_latest_meeting_the_person_was_in(self):
        with tempfile.TemporaryDirectory() as tmp:
            def minutes(date, title, body):
                p = Path(tmp) / f"{date}_{title}.md"
                p.write_text(f"# {title}\n\n{body}", encoding="utf-8")
                return {"date": date, "title": title, "path": str(p)}
            rows = [minutes("2026-12-10", "週次定例", "- 参加者は佐藤、田中さん\n\n## 決定事項\n- **A**案にする [出典：記録](/x/y.md) → WEB-1\n- なし\n\n## ToDo（佐藤）\n- [ ] 送る → WEB-2（急ぎ）\n- [x] 済んだ\n\n## 待ち・他の人のToDo\n- 返事\n\n### 決定事項\n- raw\n"),
                    minutes("2026-12-15", "別の会議", "田中さんの話が出た"),
                    minutes("2026-12-25", "田中さんと面談", "## 決定事項\n- later\n")]
            got = people_index.last_minutes(["田中さん"], rows, TODAY)
            self.assertEqual(got["date"], "2026-12-10")
            self.assertEqual(got["decisions"], [{"text": "A案にする", "tasks": ["WEB-1"]}])
            self.assertEqual(got["todos"], [{"text": "送る", "tasks": ["WEB-2"]}])
            self.assertEqual(got["waits"], [{"text": "返事", "tasks": []}])
            self.assertIsNone(people_index.last_minutes(["山本さん"], rows, TODAY))


if __name__ == "__main__":
    unittest.main()
