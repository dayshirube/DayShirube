"""現地情報の新規保存、編集、旧形式、誤った確認日の扱い。"""
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import travel_plans


class TravelPlacesTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("installed_official: [travel-planner]\n")
        self.item = {"id": "boat", "name": "連絡船", "kind": "move", "day": 1}
        self.trip = {"id": str(uuid.uuid4()), "title": "湾を渡る旅", "days": 1, "currency": "JPY"}

    def save(self, revision, **info):
        return travel_plans.save(self.ws, {"expected": revision, "trip": {
            **self.trip, "items": [{**self.item, **info}]}})

    def test_existing_stop_can_gain_edit_and_clear_local_information(self):
        legacy = self.save(0)["trip"]["items"][0]
        self.assertNotIn("hoursChecked", legacy)
        data = {"address": "桟橋3番 → 駅前港", "hours": "平日 07:00〜19:00\n土曜は予約制",
                "closed": "日曜・荒天時", "hoursChecked": "2028-02-29", "url": "https://example.org/ferry",
                "hoursUrl": "https://example.org/timetable"}
        self.save(1, **data)
        actual = travel_plans.load(self.ws, self.trip["id"])["trip"]["items"][0]
        self.assertEqual({key: actual[key] for key in data}, data)
        updated = self.save(2, **{**data, "hours": "", "hoursChecked": ""})["trip"]["items"][0]
        self.assertEqual((updated["address"], updated["hours"], updated["hoursChecked"]), (data["address"], "", ""))

    def test_bad_field_values_do_not_replace_last_saved_information(self):
        saved = self.save(0, hours="09:00〜18:00")
        for field, invalid in (("address", "x" * 501), ("hours", 7), ("closed", "x" * 501),
                               ("hours", "x" * 1001), ("hoursChecked", "2027-02-29"), ("hoursUrl", "file:///tmp/local")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.save(1, **{field: invalid})
        self.assertEqual(travel_plans.load(self.ws, self.trip["id"]), saved)

    def test_older_client_keeps_information_by_item_id_after_reordering(self):
        details = {"address": "西桟橋", "hours": "朝から", "closed": "日曜", "hoursChecked": "2026-12-02",
                   "hoursUrl": "https://example.org/timetable"}
        harbor = {"id": "harbor", "kind": "sight", "name": "港"}
        trip = {**self.trip, "items": [{**self.item, **details}, {**harbor, "address": "東広場"}]}
        travel_plans.save(self.ws, {"trip": trip, "expected": 0})
        reordered = [harbor, {**self.item, "name": "高速船"}]
        edited = travel_plans.save(self.ws, {"trip": {**trip, "items": reordered}, "expected": 1})
        east, west = edited["trip"]["items"]
        self.assertEqual(east["address"], "東広場")
        self.assertEqual({key: west[key] for key in details}, details)
        explicit = self.save(2, address="", hours="", closed="", hoursChecked="", hoursUrl="")["trip"]["items"]
        self.assertEqual([item["id"] for item in explicit], ["boat"])
        self.assertTrue(all(explicit[0][key] == "" for key in details))
