"""旅行を画面と CLI で共有するときの保存、競合、見積もりの境界。"""
from concurrent.futures import ThreadPoolExecutor
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import uuid

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))
import travel_plans as plans


class TravelPlanTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.ws = Path(self.temp.name)
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("installed_official: [travel-planner]\n")
        self.trip = {
            "id": str(uuid.uuid4()), "title": "港と鉄道の旅", "destination": "港町", "start": "",
            "days": 4, "travelers": 2, "budget": None, "currency": "EUR",
            "items": [
                {"id": "boat", "name": "港を連絡船で渡る", "kind": "move", "day": 1, "mode": "連絡船",
                 "time": "00:00", "amount": 0, "lat": 0, "lon": 0},
                {"id": "inn", "name": "駅前の宿", "kind": "stay", "day": 0, "amount": None},
            ],
        }

    def cli(self, *args, data=None):
        return subprocess.run(
            [sys.executable, str(APP / "tools/tasks.py"), "travel-plan", *args],
            cwd=self.ws, env={**os.environ, "BRIDGE_HOME": str(self.ws)}, capture_output=True, text=True,
            input=json.dumps(data) if data is not None else None, timeout=30,
        )

    def test_shared_cli_store_and_independent_trips(self):
        saved = self.cli("save", data={"trip": self.trip, "expected": 0})
        self.assertEqual(saved.returncode, 0, saved.stderr)
        result = json.loads(saved.stdout)
        self.assertEqual(result, plans.load(self.ws, self.trip["id"]))
        for field in ("amount", "lat", "lon"):
            self.assertEqual(result["trip"]["items"][0][field], 0)
            self.assertIsNone(result["trip"]["items"][1][field])
        self.assertEqual(plans.save(self.ws, {"trip": self.trip, "expected": 0}), result)
        other = {**self.trip, "id": str(uuid.uuid4()), "title": "温泉への旅", "cover": "new-city"}
        self.assertEqual(plans.save(self.ws, {"trip": other, "expected": 0})["trip"]["cover"], "new-city")
        self.assertEqual([r["title"] for r in plans.listing(self.ws)["trips"]], [other["title"], self.trip["title"]])
        state_file = self.ws / "data/packs.yaml"
        state_file.write_text("installed_official: []\n")
        with self.assertRaises(PermissionError):
            plans.load(self.ws, self.trip["id"])
        state_file.write_text("installed_official: [travel-planner]\n")
        loaded = self.cli("load", self.trip["id"])
        self.assertEqual(json.loads(loaded.stdout), result)

    def test_past_trip_and_reflection_survive_an_older_client(self):
        trip = {**self.trip, "collection": "past", "memory": "坂の上から港の灯りを眺めた。"}
        plans.save(self.ws, {"trip": trip, "expected": 0})
        plans.save(self.ws, {"trip": {**self.trip, "title": "港の散歩"}, "expected": 1})
        self.assertEqual(plans.listing(self.ws)["trips"][0]["collection"], "past")
        self.assertEqual(plans.load(self.ws, trip["id"])["trip"]["memory"], trip["memory"])
        with self.assertRaises(ValueError):
            plans.save(self.ws, {"trip": {**trip, "collection": "unknown"}, "expected": 2})

    def test_booking_and_prep_survive_an_older_client(self):
        booked = copy.deepcopy(self.trip)
        booked["items"][1].update(day=1, booking="booked", bookingRef="INN-42", cancelBy="2027-03-30")
        booked["prep"] = [{"id": "plug", "kind": "pack", "title": "変換プラグ", "done": True},
                          {"id": "ins", "kind": "todo", "title": "保険を決める", "due": "2027-03-20", "task": "MISC-3"}]
        saved = plans.save(self.ws, {"trip": booked, "expected": 0})["trip"]
        self.assertEqual(saved["prep"][1], {"id": "ins", "kind": "todo", "title": "保険を決める", "due": "2027-03-20",
                                            "done": False, "note": "", "task": "MISC-3"})
        older = copy.deepcopy(self.trip)
        older["items"][1]["day"] = 1
        kept = plans.save(self.ws, {"trip": older, "expected": 1})["trip"]
        self.assertEqual(kept["items"][1]["bookingRef"], "INN-42")
        self.assertEqual(len(kept["prep"]), 2)
        for broken in ({"booking": "maybe"}, {"cancelBy": "2027-02-30"}):
            bad = copy.deepcopy(booked)
            bad["items"][1].update(broken)
            with self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": bad, "expected": 2})
        for row in ({"id": "x", "kind": "gift", "title": "土産"}, {"id": "x", "kind": "todo", "title": ""},
                    {"id": "x", "kind": "todo", "title": "a", "done": "yes"}, {"id": "x", "kind": "todo", "title": "a", "task": "../x"}):
            with self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": {**booked, "prep": [row]}, "expected": 2})

    def test_end_time_and_move_survive_an_older_client(self):
        timed = copy.deepcopy(self.trip)
        timed["items"][0].update(time="09:00", end="10:30", moveMin=15, moveBy="徒歩")
        plans.save(self.ws, {"trip": timed, "expected": 0})
        kept = plans.save(self.ws, {"trip": self.trip, "expected": 1})["trip"]["items"][0]
        self.assertEqual((kept["end"], kept["moveMin"], kept["moveBy"]), ("10:30", 15, "徒歩"))
        for broken in ({"end": "25:00"}, {"moveMin": -5}, {"moveMin": 1.5}, {"moveMin": 2000}):
            bad = copy.deepcopy(timed)
            bad["items"][0].update(broken)
            with self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": bad, "expected": 2})

    def test_spend_log_validates_and_drops_links_to_removed_items(self):
        spent = copy.deepcopy(self.trip)
        spent["spend"] = [{"id": "lunch", "day": 1, "kind": "food", "title": "港の昼食", "amount": 12.5, "item": "boat"},
                          {"id": "card", "day": 0, "kind": "shop", "title": "交通カード", "amount": 3000, "priceCurrency": "JPY"}]
        saved = plans.save(self.ws, {"trip": spent, "expected": 0})["trip"]["spend"]
        self.assertEqual(saved[0], {"id": "lunch", "day": 1, "kind": "food", "title": "港の昼食", "amount": 12.5,
                                    "priceCurrency": None, "item": "boat", "note": "",
                                    "paidBy": "", "split": []})
        older = copy.deepcopy(self.trip)
        older["items"] = older["items"][1:]
        kept = plans.save(self.ws, {"trip": older, "expected": 1})["trip"]["spend"]
        self.assertEqual([row["item"] for row in kept], ["", ""], "消した予定への紐づけだけ外す")
        for row in ({"kind": "gift"}, {"amount": None}, {"amount": -1}, {"day": 9}, {"title": ""}, {"priceCurrency": "EUR"}):
            bad = copy.deepcopy(spent)
            bad["spend"][0].update(row)
            with self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": bad, "expected": 2})

    def test_members_payer_split_and_settlements(self):
        shared = copy.deepcopy(self.trip)
        shared["members"] = ["田中", "佐藤", "鈴木"]
        shared["spend"] = [{"id": "inn", "day": 1, "kind": "stay", "title": "宿", "amount": 300, "paidBy": "田中"},
                           {"id": "tea", "day": 1, "kind": "food", "title": "お茶", "amount": 20, "paidBy": "佐藤", "split": ["佐藤", "鈴木"]}]
        shared["settlements"] = [{"id": "s1", "from": "鈴木", "to": "田中", "amount": 50, "date": "2027-04-05"}]
        saved = plans.save(self.ws, {"trip": shared, "expected": 0})["trip"]
        self.assertEqual(saved["spend"][1]["split"], ["佐藤", "鈴木"])
        self.assertEqual(saved["settlements"][0]["priceCurrency"], None)
        kept = plans.save(self.ws, {"trip": self.trip, "expected": 1})["trip"]
        self.assertEqual(kept["members"], ["田中", "佐藤", "鈴木"], "知らない画面の保存でもメンバーを保つ")
        for change in ({"members": ["田中", "田中"]}, {"members": ["佐藤", "鈴木"]},
                       {"spend": [{"id": "x", "day": 1, "kind": "food", "title": "a", "amount": 1, "split": ["山田"]}]},
                       {"settlements": [{"id": "s", "from": "田中", "to": "田中", "amount": 1}]}):
            with self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": {**shared, **change}, "expected": 2})

    def test_concurrent_cli_saves_preserve_winner(self):
        plans.save(self.ws, {"trip": self.trip, "expected": 0})

        def save(title):
            return self.cli("save", data={"trip": {**self.trip, "title": title}, "expected": 1})

        with ThreadPoolExecutor(2) as workers:
            results = list(workers.map(save, ["船で渡る", "鉄道で渡る"]))
        self.assertCountEqual([r.returncode for r in results], [0, 1])
        winner = next(r for r in results if r.returncode == 0)
        loser = next(r for r in results if r.returncode == 1)
        self.assertIn("更新", loser.stderr)
        persisted = plans.load(self.ws, self.trip["id"])
        self.assertEqual(json.loads(winner.stdout), persisted)
        self.assertEqual(persisted["revision"], 2)

    def test_invalid_edits_cannot_replace_existing_plan(self):
        original = plans.save(self.ws, {"trip": self.trip, "expected": 0})
        variations = [
            ("days", True), ("start", "2027-02-29"), ("currency", "円"), ("id", "../data"),
            ("budget", -1), ("travelers", 0), ("cover", "../city"), ("fx", {"currency": "JPY", "rate": 1}),
            ("fx", {"currency": "EUR", "rate": 0, "date": "2024-03-01", "source": ""}),
            ("items", [{**self.trip["items"][0], "day": 5}]),
            ("items", [{**self.trip["items"][0], "lat": None}]),
            ("items", [{**self.trip["items"][0], "time": "24:61"}]),
            ("items", [{**self.trip["items"][0], "url": "javascript:confirm(1)"}]),
            ("items", [self.trip["items"][0]] * 2),
            ("guide", [{"id": "ref", "kind": "law", "title": "出典", "url": "file:///tmp/notes.md"}]),
        ]
        for field, value in variations:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": {**self.trip, field: value}, "expected": 1})
        self.assertEqual(plans.load(self.ws, self.trip["id"]), original)

    def test_dated_reference_guide_and_rate_roundtrip(self):
        trip = copy.deepcopy(self.trip)
        trip.update(start="2028-02-29", budget=150000, fx={
            "currency": "EUR", "rate": 161.2345, "date": "2026-11-30", "source": "https://example.org/rate"},
            guide=[{"id": "area", "kind": "law", "title": "立入時間", "note": "対象の区域を確認する",
                    "checked": "2026-11-29", "url": "https://example.org/area"}])
        plans.save(self.ws, {"trip": trip, "expected": 0})
        reloaded = plans.load(self.ws, trip["id"])["trip"]
        for key in ("start", "budget", "fx", "guide"):
            self.assertEqual(reloaded[key], trip[key])

    def test_cover_and_yen_prepaid_cost_survive_ai_edits(self):
        # 1×1の試験用JPEG。CLIの応答・一覧には出さず、画面用には全体を返す。
        jpeg = plans.PHOTO_PREFIX + (
            "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRof"
            "Hh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAAB"
            "AAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z")
        trip = copy.deepcopy(self.trip)
        trip["photo"] = {"image": jpeg, "alt": "川を望む風景", "source": "https://example.org/photo",
                         "credit": "自分で撮影", "licenseUrl": ""}
        trip["items"][1].update(priceCurrency="JPY", amount=12000)
        result = plans.save(self.ws, {"trip": trip, "expected": 0})
        row = plans.listing(self.ws)["trips"][0]
        self.assertTrue(row["hasPhoto"])
        self.assertNotIn("photo", row)
        cli = self.cli("load", trip["id"])
        self.assertEqual(cli.returncode, 0, cli.stderr)
        self.assertNotIn("base64", cli.stdout)
        ai = json.loads(cli.stdout)
        self.assertEqual(ai["photo"]["credit"], "自分で撮影")
        self.assertNotIn("photo", ai["trip"])
        self.assertNotIn("priceCurrency", ai["trip"]["items"][0])
        ai["trip"]["notes"] = "同行者に共有する"
        ack = self.cli("save", data={"trip": ai["trip"], "expected": ai["revision"]})
        self.assertEqual(ack.returncode, 0, ack.stderr)
        self.assertNotIn("base64", ack.stdout)
        retained = plans.load(self.ws, trip["id"])
        self.assertEqual(retained["trip"]["photo"], trip["photo"])
        self.assertEqual(retained["trip"]["items"][1]["priceCurrency"], "JPY")
        with self.assertRaises(ValueError):
            plans.save(self.ws, {"trip": {**ai["trip"], "photo": None}, "expected": result["revision"]})
        for image in ("data:text/html;base64,AAAA", plans.PHOTO_PREFIX + "not-valid-64!",
                      plans.PHOTO_PREFIX + "QUJD", plans.PHOTO_PREFIX + "A" * (124 * 1024)):
            with self.subTest(image=image[:35]), self.assertRaises(ValueError):
                plans.save(self.ws, {"trip": {**ai["trip"], "photo": {"image": image}}, "expected": retained["revision"]})
        self.assertEqual(plans.load(self.ws, trip["id"]), retained)
        plans.save(self.ws, {"trip": {**ai["trip"], "photo": None}, "expected": retained["revision"]})
        self.assertNotIn("hasPhoto", plans.listing(self.ws)["trips"][0])
        self.assertIsNone(plans.load(self.ws, trip["id"])["trip"]["photo"])


if __name__ == "__main__":
    unittest.main()
