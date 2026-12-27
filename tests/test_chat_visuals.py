"""Saved panel views use workspace data, independent of chat and browser storage."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_visuals
import remote


class SavedViews(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "data"
        self.folder = self.data / "chat_visuals"

    def call(self, action, **kw):
        return chat_visuals.manage(self.data, dict(kw, action=action))

    def save(self, **kw):
        return self.call("save", title="  試算  ", **kw)["id"]

    def test_independent_copies(self):
        rows = [["名"], ["<i>"]]
        first = self.save(lang="table", rows=rows, src="discard")
        second = self.save(lang="map", src="{}", view=[35.2, 139, 11])
        self.assertNotEqual(first, second)
        items = self.call("list")["items"]
        self.assertEqual([x["id"] for x in items], [second, first])
        self.assertEqual(set(items[0]), {"id", "title", "saved", "lang"})
        self.assertEqual(items[0]["title"], "試算")
        self.assertEqual(self.call("get", id=second)["view"], [35.2, 139, 11])
        self.assertEqual(chat_visuals.manage(self.data.parent / "other", {"action": "list"}), {"items": []})
        self.call("delete", id=second)
        with self.assertRaises(FileNotFoundError):
            self.call("get", id=second)
        kept = self.call("get", id=first)
        self.assertEqual(kept["rows"], rows)
        self.assertNotIn("src", kept)

    def test_history_with_a_restored_branch(self):
        versions = [{"src": "a", "parent": None}, {"parent": 0}, {"src": "c", "parent": 0}]
        key = self.save(lang="csv", src="b", revision=1, versions=versions)
        stored = self.call("get", id=key)
        self.assertEqual(stored["versions"], versions)
        self.assertEqual(stored["revision"], 1)
        entry, = self.call("list")["items"]
        self.assertEqual(entry["count"], 3)
        self.assertNotIn("versions", entry)
        self.call("delete", id=key)
        self.assertEqual(self.call("list")["items"], [])

    def test_version_annotations(self):
        versions = [{"src": "a", "parent": None, "versionName": "Base"},
                    {"parent": 0, "versionName": "Option B", "changeReason": "Test\ncapacity"},
                    {"src": "c", "parent": 0, "changeReason": "Lower cost"}]
        key = self.save(lang="csv", src="b", revision=1, versions=versions)
        self.assertEqual(self.call("get", id=key)["versions"], versions)
        self.assertNotIn("Option B", str(self.call("list")))
        with mock.patch.object(chat_visuals.secrets_vault, "redact_record", return_value={}):
            with self.assertRaisesRegex(ValueError, "sensitive"):
                self.save(lang="csv", src="b", revision=1, versions=versions)
        for bad in ({"versionName": 3}, {"changeReason": []}, {"versionName": "a"*61},
                    {"changeReason": "x"*301}):
            for i in (0, 1):
                with self.assertRaises(ValueError):
                    self.save(lang="csv", src="b", revision=1,
                              versions=[{**v, **(bad if n == i else {})} for n, v in enumerate(versions)])

    def test_validate_every_revision(self):
        for change in ({"parent": 1}, {"parent": False}, {"parent": -1}, {"lang": "map"},
                       {"versions": []}, {"fields": [["password", "x"]]}):
            with self.assertRaises(ValueError):
                self.save(lang="widget", src="now", revision=0,
                          versions=[{}, {"parent": 0, "src": "before", **change}])
        for revision in (-1, 2, True, None):
            with self.assertRaises(ValueError):
                self.save(lang="csv", src="b", revision=revision, versions=[{}, {"parent": 0, "src": "a"}])
        with self.assertRaisesRegex(ValueError, "too_large"):
            self.save(lang="csv", src="b", revision=0,
                      versions=[{}, {"src": "x" * chat_visuals.MAX_BYTES, "parent": 0}])
        self.assertFalse(self.folder.exists())

    def test_reject_invalid_or_sensitive(self):
        for args in (dict(lang="secret", src="x"), dict(lang="table", rows=[[{}]]),
                     dict(lang="map", src="{}", view=[95, 10, 3]),
                     dict(lang="svg", src="x" * chat_visuals.MAX_BYTES)):
            with self.assertRaises(ValueError):
                self.save(**args)
        for field in (["text", "a"], ["password", ""], ["file", ""], ["range", "abc"],
                      ["checkbox", 1], ["select-one", "a"]):
            with self.assertRaises(ValueError):
                self.save(lang="widget", src="<input>", fields=[field])
        with mock.patch.object(chat_visuals.secrets_vault, "redact_record", return_value={}):
            with self.assertRaisesRegex(ValueError, "sensitive"):
                self.save(lang="csv", src="a,b")
        self.assertFalse(self.folder.exists())

    def test_skip_unreadable_and_block_links(self):
        key = self.save(lang="csv", src="a,b")
        real = self.folder / (key + ".json")
        link = "0" * 32
        (self.folder / (link + ".json")).symlink_to(real)
        (self.folder / ("1" * 32 + ".json")).write_text("{")
        self.assertEqual(len(self.call("list")["items"]), 1)
        for action in ("get", "delete"):
            for bad in (link, "../" + key, None):
                with self.assertRaises(ValueError):
                    self.call(action, id=bad)
        self.assertTrue(real.exists())
        self.assertFalse(remote.full_ok("POST", "/api/chat-visuals"))


if __name__ == "__main__":
    unittest.main()
