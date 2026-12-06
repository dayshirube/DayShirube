"""旅行の写真を一枚ずつ保存し、一覧やほかの旅行に本体を流さないことを確認。"""
import base64
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import travel_album as album
import travel_plans as plans


class AlbumTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("installed_official: [travel-planner]\n")
        self.trip = self.new_trip()
        self.jpeg = plans.PHOTO_PREFIX + (
            "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRof"
            "Hh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAAB"
            "AAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z")

    def new_trip(self):
        key = str(uuid.uuid4())
        plans.save(self.ws, {"trip": {"id": key, "title": "夏の旅", "days": 2, "currency": "JPY"}, "expected": 0})
        return key

    def entry(self, **changes):
        return {"trip": self.trip, "id": str(uuid.uuid4()), "expected": 0,
                "photo": {"image": self.jpeg, "thumbnail": self.jpeg, "place": "海辺", **changes}}

    def test_summary_images_and_per_trip_order(self):
        unsorted = [self.entry(), self.entry(date="2026-03-01"), self.entry(date="2025-12-31")]
        for request in unsorted:
            album.save(self.ws, request)
        ordered = [r["id"] for r in reversed(unsorted)]
        listed = album.listing(self.ws, self.trip)
        self.assertEqual(ordered, [r["id"] for r in listed["photos"]])
        self.assertNotIn("base64", json.dumps(listed))
        self.assertEqual(album.listing(self.ws, self.trip, summary=True), {"count": 3, "firstId": ordered[0]})
        self.assertEqual(album.load(self.ws, self.trip, ordered[0], thumbnail=True), {"image": self.jpeg})
        self.assertEqual(album.load(self.ws, self.trip, ordered[0])["photo"]["image"], self.jpeg)
        other = self.new_trip()
        self.assertEqual(album.listing(self.ws, other)["photos"], [])
        with self.assertRaises(ValueError):
            album.load(self.ws, other, ordered[0])
        with self.assertRaises(ValueError):
            album.save(self.ws, {**unsorted[0], "trip": str(uuid.uuid4())})

    def test_taken_time_and_itinerary_link_sort_and_survive_older_edits(self):
        late, early = self.entry(date="2026-03-01", time="14:05", item="pastry"), self.entry(date="2026-03-01", time="09:30")
        album.save(self.ws, late)
        album.save(self.ws, early)
        rows = album.listing(self.ws, self.trip)["photos"]
        self.assertEqual([r["time"] for r in rows], ["09:30", "14:05"], "同じ日は撮影時刻の順")
        older = {**late, "expected": 1, "photo": {"date": "2026-03-01", "place": "港", "note": ""}}
        kept = album.save(self.ws, older)["index"]
        self.assertEqual((kept["time"], kept["item"], kept["place"]), ("14:05", "pastry", "港"))
        for broken in ({"time": "9:30"}, {"time": "24:00"}, {"item": "../x"}, {"item": 3}):
            with self.assertRaises(ValueError):
                album.save(self.ws, self.entry(**broken))

    def test_metadata_conflicts_deletion_and_retry(self):
        row = self.entry()
        added = album.save(self.ws, row)
        self.assertEqual(album.save(self.ws, row), added)
        def update(note):
            try:
                return album.save(self.ws, {**row, "expected": 1, "photo": {"note": note}})
            except ValueError:
                return None
        with ThreadPoolExecutor(2) as pool:
            answers = list(pool.map(update, ["晴れ", "雨"]))
        self.assertEqual(sum(r is not None for r in answers), 1)
        current = album.load(self.ws, self.trip, row["id"])
        self.assertEqual(current["photo"]["image"], self.jpeg)
        self.assertEqual(current["revision"], 2)
        with self.assertRaises(ValueError):
            album.remove(self.ws, {**row, "expected": 1})
        for _ in range(2):
            self.assertTrue(album.remove(self.ws, {**row, "expected": 2})["deleted"])
        with self.assertRaises(ValueError):
            album.save(self.ws, row)
        self.assertEqual(album.listing(self.ws, self.trip, summary=True), {"count": 0, "firstId": None})
        for path in (self.ws / "data/pack-store/travel-planner").glob("group-album-*/*.json"):
            self.assertNotIn("base64", path.read_text())

    def test_images_use_independent_records_and_reject_bad_inputs(self):
        raw = base64.b64decode(self.jpeg.split(",")[1])
        comment = b"x" * 60000
        large = plans.PHOTO_PREFIX + base64.b64encode(raw[:2] + b"\xff\xfe" +
            (len(comment) + 2).to_bytes(2, "big") + comment + raw[2:]).decode()
        before = plans.load(self.ws, self.trip)
        for _ in range(4):
            album.save(self.ws, self.entry(image=large))
        self.assertEqual(plans.load(self.ws, self.trip), before)
        self.assertEqual(album.listing(self.ws, self.trip, summary=True)["count"], 4)
        for change in [{"thumbnail": large}, {"image": "data:text/html;base64,AAAA"}, {"date": "2025-02-32"}]:
            with self.subTest(fields=list(change)), self.assertRaises(ValueError):
                album.save(self.ws, self.entry(**change))


if __name__ == "__main__":
    unittest.main()
