"""服・組み合わせ・写真の一貫性を、画面と同じ操作で確かめる。"""
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import wardrobe_store as closet


JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRof"
    "Hh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAAB"
    "AAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z")


def photo(raw):
    return "data:image/jpeg;base64," + base64.b64encode(raw).decode()


class Wardrobe(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name).resolve()
        self.folder = self.ws / "data" / "wardrobe"

    def apply(self, action, **data):
        return closet.save(self.ws, {"action": action, "revision": closet.load(self.ws)["revision"], **data})

    def test_inventory_purchase_and_look_lifecycle(self):
        self.assertEqual(closet.load(self.ws), {"revision": 0, "items": [], "looks": [], "photos": {}})
        self.assertFalse(self.folder.exists())
        top = self.apply("item.save", name=" 白いシャツ ", color="#FFFEFD", category="top", shape="long",
                         status="wishlist", brand="服のアトリエ", store="街のお店", note="羽織ってみたい")["items"][0]
        self.assertEqual((top["color"], top["name"]), ("#fffefd", "白いシャツ"))
        purchased = self.apply("item.save", id=top["id"], status="owned", purchasedOn="2026-11-25")["items"][0]
        self.assertEqual(purchased["brand"], top["brand"])
        self.assertEqual(purchased["shape"], "long")
        skirt = self.apply("item.save", name="スカート", category="bottom", shape="skirt")["items"][-1]
        ids = [top["id"], skirt["id"]]
        look = self.apply("look.save", name="週末の散歩", itemIds=ids)["looks"][0]
        self.assertEqual(look["itemIds"], ids)
        look = self.apply("look.save", id=look["id"], name="晴れの日")["looks"][0]
        self.assertEqual(look["name"], "晴れの日")
        with self.assertRaisesRegex(ValueError, "同じ種類"):
            self.apply("item.save", id=skirt["id"], category="top")
        with self.assertRaisesRegex(ValueError, "ワンピース"):
            self.apply("item.save", id=skirt["id"], category="dress")
        self.assertEqual(self.apply("item.remove", id=top["id"])["looks"][0]["itemIds"], [skirt["id"]])
        self.assertEqual(self.apply("item.remove", id=skirt["id"])["looks"], [])

    def test_photo_metadata_and_reference_cleanup(self):
        # APP1 metadata from the input never reaches the stored image.
        exif = b"Exif\0\0private-location"
        stamped = JPEG[:2] + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif + JPEG[2:]
        garment = self.apply("item.save", name="シャツ", photoData=photo(stamped))["items"][0]
        key = garment["photo"]
        self.assertNotIn(exif, closet.image(self.ws, key))
        self.assertEqual(self.apply("photo.set", angle="front", photoData=photo(JPEG))["photos"]["front"], key)
        self.apply("photo.set", angle="back", photoData=photo(JPEG))
        self.apply("item.save", id=garment["id"], photoData="")
        self.apply("photo.set", angle="back", photoData="")
        self.assertTrue(closet.image(self.ws, key))
        # 台帳の置換前にプロセスが止まり、前回の写真だけが残った場合も回収する。
        orphan = self.folder / "media" / ("0" * 64 + ".private.jpg")
        orphan.write_bytes(JPEG)
        self.assertNotIn("base64", (self.folder / closet.LEDGER).read_text())
        self.assertEqual((self.folder / ".gitignore").read_text(), "*\n")
        self.assertEqual(self.apply("photo.set", angle="front", photoData="")["photos"], {})
        self.assertEqual(list((self.folder / "media").iterdir()), [])
        for invalid in [key, "../arbitrary", [], "0" * 64]:
            with self.subTest(invalid=invalid), self.assertRaises(FileNotFoundError):
                closet.image(self.ws, invalid)

    def test_invalid_records_and_broken_images_do_not_modify_state(self):
        state = self.apply("item.save", name="シャツ")
        requests = [
            ("item.save", {"name": " "}), ("item.save", {"name": "服", "category": []}),
            ("item.save", {"name": "服", "purchasedOn": "2026-02-31"}),
            ("item.save", {"name": "服", "category": "outer", "shape": "trousers"}),
            ("item.save", {"name": "服", "color": "red"}), ("look.save", {"name": "朝", "itemIds": []}),
            ("look.save", {"name": "朝", "itemIds": [state["items"][0]["id"]] * 2}),
            ("look.save", {"name": "朝", "itemIds": ["unknown"]}),
            ("photo.set", {"angle": "side", "photoData": photo(JPEG)}), ("photo.set", {"angle": "front"}),
        ]
        size_offset = JPEG.index(b"\xff\xc0") + 5
        huge = JPEG[:size_offset] + b"\xff\xff" + JPEG[size_offset + 2:]
        for invalid in [photo(huge), photo(JPEG[:-1]), photo(JPEG + b"oops"), photo(b"not an image"),
                        photo(b"\xff\xd8\xff\xd9"), "data:image/svg+xml;base64,AAAA", None]:
            requests.append(("photo.set", {"angle": "front", "photoData": invalid}))
        for action, args in requests:
            with self.subTest(action=action, fields=list(args)), self.assertRaises(ValueError):
                self.apply(action, **args)
        self.assertEqual(closet.load(self.ws), state)
        self.assertFalse((self.folder / "media").exists())

    def test_concurrent_writes_and_interrupted_save(self):
        def save_one(n):
            try:
                closet.save(self.ws, {"revision": 0, "action": "item.save", "name": str(n)})
                return True
            except ValueError:
                return False
        with ThreadPoolExecutor(max_workers=5) as pool:
            self.assertEqual(list(pool.map(save_one, range(5))).count(True), 1)
        original = closet.load(self.ws)
        save_atomic = closet._atomic
        def failed_write(path, data):
            if path.name == closet.LEDGER:
                raise OSError("台帳を保存できません")
            save_atomic(path, data)
        with patch.object(closet, "_atomic", side_effect=failed_write), self.assertRaises(OSError):
            self.apply("photo.set", angle="front", photoData=photo(JPEG))
        self.assertEqual(closet.load(self.ws), original)
        self.assertFalse(list((self.folder / "media").glob("*.jpg")))
        (self.folder / closet.LEDGER).write_text("{")
        with self.assertRaisesRegex(ValueError, "台帳"):
            self.apply("item.save", name="服")

    def test_linked_media_directory_cannot_redirect_writes_or_cleanup(self):
        self.folder.mkdir(parents=True)
        elsewhere = self.ws / "elsewhere"
        elsewhere.mkdir()
        marker = elsewhere / ("0" * 64 + ".private.jpg")
        marker.write_bytes(b"keep")
        (self.folder / "media").symlink_to(elsewhere, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "保存先"):
            self.apply("photo.set", angle="front", photoData=photo(JPEG))
        self.assertEqual(list(elsewhere.iterdir()), [marker])
        self.assertFalse((self.folder / closet.LEDGER).exists())

    def test_cli_shared_state_without_photo_keys(self):
        (self.ws / "data").mkdir()
        (self.ws / "data" / "packs.yaml").write_text("installed_official: [wardrobe]\n")
        item = self.apply("item.save", name="上着", photoData=photo(JPEG))["items"][0]
        self.apply("photo.set", angle="left", photoData=photo(JPEG))
        def cli(op, body=None):
            return subprocess.run([sys.executable, str(TOOLS / "tasks.py"), "wardrobe", op],
                                  cwd=self.ws, env={**os.environ, "BRIDGE_HOME": str(self.ws)},
                                  input=json.dumps(body) if body else None, capture_output=True, text=True)
        result = cli("list")
        self.assertEqual(result.returncode, 0, result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary["items"][0]["hasPhoto"])
        self.assertEqual(summary["photoAngles"], ["left"])
        self.assertNotIn(item["photo"], result.stdout)
        result = cli("apply", {"revision": summary["revision"], "action": "item.save", "id": item["id"], "store": "街の店"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(closet.load(self.ws)["items"][0]["store"], "街の店")
        result = cli("apply", {"revision": summary["revision"], "action": "item.remove", "id": item["id"]})
        self.assertNotEqual(result.returncode, 0)

if __name__ == "__main__":
    unittest.main()
