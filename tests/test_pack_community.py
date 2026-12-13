"""Pack exchange integration tests with independent users and a shared directory."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_community as community
import packs


class PackCommunity(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.folder = self.root / "shared"
        self.folder.mkdir()
        for user in ("one", "two"):
            ws = self.root / user
            shutil.copytree(CORE / "template/workspace", ws)
            (ws / "data/packs.yaml").write_text("installed_official: [reading-log]\ncatalogs: []\n")
        self.change = {"key": "desk-main", "part": "hide:queue", "value": True}
        self.post = dict(title="Use this at night", target="desk", kind="tip", body="Hide only the queue", changes=[self.change])

    def call(self, who, action, room="local", **args):
        return community.handle(self.root / who, dict(id="reading-log", action=action, room=room, **args))

    def test_exchange(self):
        self.call("one", "post", **self.post)
        board = self.call("one", "create", name="Librarian", path=str(self.folder))
        room = board["room"]
        self.assertFalse(board["topics"])
        self.call("two", "join", name="Reader", path=str(self.folder))
        topic = self.call("two", "post", room, **self.post)["created"]
        self.assertTrue(self.call("one", "summary")["counts"]["reading-log"]["unread"])
        with self.assertRaises(ValueError):
            self.call("two", "status", room, topic=topic, state="done", body="Not authorized")
        self.call("one", "reply", room, topic=topic, body="Could you try this?", changes=[self.change])
        self.call("two", "trial", room, topic=topic, on=True)
        self.call("one", "status", room, topic=topic, body="Updated", state="released", release=board["version"])
        row = self.call("two", "load")["topics"][0]
        self.assertTrue(row["unread"])
        self.assertEqual(len(row["entries"]), 2)
        params = dict(topic=topic, outcome="still", device="pc")
        with self.assertRaises(ValueError):
            self.call("two", "result", room, ref="a"*32, **params)
        self.call("two", "result", room, ref=row["releaseId"], **params)
        self.assertEqual(self.call("one", "load")["topics"][0]["state"], "working")
        with self.assertRaises(ValueError):
            self.call("one", "leave", "local")
        self.assertEqual(self.call("one", "leave", room)["topics"][0]["title"], self.post["title"])
        with self.assertRaises(ValueError):
            self.call("one", "post", room, **self.post)
        for path in self.folder.rglob("*.json"):
            self.assertNotIn(str(self.root), path.read_text())

    def test_selective_settings(self):
        sheet = self.call("one", "load")["sheet"]
        next_sheet = self.call("one", "apply", name="Evening", token=sheet["token"], changes=[self.change])["sheet"]
        self.assertEqual(next_sheet["values"]["desk-main"]["hidden"], ["queue"])
        self.assertEqual(next_sheet["values"]["desk-side"], sheet["values"]["desk-side"])
        with self.assertRaises(ValueError):
            self.call("one", "apply", name="Stale", token=sheet["token"], changes=[self.change])
        self.assertEqual(sheet, self.call("one", "undo", token=next_sheet["token"])["sheet"])

    def test_untrusted_changes(self):
        for item in [dict(key="name", part="choice", value="private"), dict(self.change, value="yes"),
                     dict(self.change, part="hide:bad"), dict(self.change, part="order", value=["queue"])]:
            with self.assertRaises(ValueError):
                self.call("one", "post", **dict(self.post, changes=[item]))
        self.assertFalse(self.call("one", "load")["topics"])

    def test_malformed_and_removed(self):
        board = self.call("one", "create", name="Reader", path=str(self.folder))
        topic = self.call("one", "post", board["room"], **self.post)["created"]
        root = next(self.folder.iterdir())
        (root / ("f"*32 + ".json")).write_text(json.dumps({"name": "bad"}))
        self.assertEqual(self.call("one", "load")["skipped"], 1)
        data = self.call("one", "remove", board["room"], topic=topic, ref=topic)
        self.assertFalse(data["topics"])

    def test_multiple_trials_preserve_other_settings(self):
        sheet = self.call("one", "load")["sheet"]
        initial = dict(key="opening-tab", part="choice", value="shelf")
        sheet = self.call("one", "apply", name="Shelf", token=sheet["token"], changes=[initial])["sheet"]
        for i in range(5):
            before = sheet
            sheet = self.call("one", "apply", name="Evening", token=sheet["token"],
                              changes=[dict(self.change, value=i % 2 == 0)])["sheet"]
            self.assertEqual(sheet["values"]["opening-tab"], "shelf")
            self.assertEqual(sheet["values"]["desk-main"]["hidden"], [] if i % 2 else ["queue"])
        self.assertEqual(self.call("one", "undo", token=sheet["token"])["sheet"], before)

    def test_withdrawal_and_result_isolation(self):
        topic = self.call("one", "post", **self.post)["created"]
        board = self.call("one", "load")
        ref = self.call("one", "status", topic=topic, body="Try", state="released", release=board["version"])["created"]
        self.call("one", "result", topic=topic, ref=ref, device="pc", outcome="ok")
        issue = self.call("one", "result", topic=topic, ref=ref, device="phone", outcome="still")
        self.assertEqual(sorted(issue["topics"][0]["results"].values()), ["ok", "still"])
        undone = self.call("one", "remove", topic=topic, ref=issue["created"])
        self.assertEqual(list(undone["topics"][0]["results"].values()), ["ok"])
        self.assertEqual(undone["topics"][0]["state"], "released")
        self.assertNotIn("releaseId", self.call("one", "remove", topic=topic, ref=ref)["topics"][0])

    def test_wrong_folder_and_mute(self):
        with self.assertRaises(ValueError):
            self.call("one", "create", path=str(self.root / "one"), name="No")
        room = self.call("one", "create", name="Host", path=str(self.folder))["room"]
        self.call("two", "join", name="Reader", path=str(self.folder))
        topic = self.call("two", "post", room, **self.post)["created"]
        self.call("one", "mute", room, topic=topic, on=True)
        self.assertFalse(self.call("one", "load")["topics"][0]["unread"])
        self.call("one", "mute", room, topic=topic, on=False)
        self.assertTrue(self.call("one", "load")["topics"][0]["unread"])
        next(self.folder.iterdir()).rename(self.folder / "moved")
        with self.assertRaises(ValueError):
            self.call("one", "post", room, **self.post)
        self.assertEqual(self.call("one", "leave", room)["room"], "local")

    def test_linked_folder(self):
        link = self.root / "link"
        link.symlink_to(self.folder, target_is_directory=True)
        room = self.call("one", "create", name="Host", path=str(link))["room"]
        board = self.call("two", "join", name="Reader", path=str(link))
        self.assertEqual((board["room"], board["path"]), (room, str(self.folder)))
        inside = self.root / "inside"
        inside.symlink_to(self.root / "one", target_is_directory=True)
        self.call("one", "leave", None)
        with self.assertRaises(ValueError):
            self.call("one", "create", name="No", path=str(inside))

    def test_group_keys_and_concurrent_edit(self):
        manifest = {"id": "library", "official": False, "author_id": "team"}
        self.assertEqual(community._key(manifest), community._key(dict(manifest, source_catalog="catalog")))
        self.assertNotEqual(community._key(manifest), community._key(dict(manifest, author_id="other")))
        topic = self.call("one", "post", **dict(self.post, changes=[]))["topics"][0]
        self.call("one", "reply", topic=topic["id"], body="Another detail")
        with self.assertRaises(ValueError):
            self.call("one", "status", topic=topic["id"], state="done", updated=topic["updated"], body="Fixed")
        self.assertEqual(self.call("one", "load")["topics"][0]["state"], "new")
