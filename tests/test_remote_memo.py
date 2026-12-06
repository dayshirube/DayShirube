"""スマホの入口（tools/remote.py）で通すメモの操作: 新しいメモの保存と、コメントの追加・返信・解決だけ。コメントの削除・メモの上書き・削除は通さない。"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import remote  # noqa: E402

ID = "2026-12-05_1403"


class RemoteMemo(unittest.TestCase):
    def ok(self, body):
        return remote._post_ok("/api/memo", body)

    def test_comment_ops(self):
        self.assertEqual(self.ok({"action": "comment", "id": ID, "op": "add", "text": "期限は？", "quote": "来月", "by": "自分"}),
                         {"action": "comment", "id": ID, "op": "add", "by": "自分", "text": "期限は？", "quote": "来月"})
        self.assertEqual(self.ok({"action": "comment", "id": ID, "op": "reply", "cid": "c1", "text": "はい"})["op"], "reply")
        self.assertEqual(self.ok({"action": "comment", "id": ID, "op": "resolve", "cid": "c1", "resolved": False})["resolved"], False)
        self.assertEqual(len(self.ok({"action": "comment", "id": ID, "op": "add", "text": "x" * 9000})["text"]), 4000)

    def test_refused(self):
        for bad in ({"action": "comment", "id": ID, "op": "delete", "cid": "c1"},
                    {"action": "comment", "id": "../x", "op": "add", "text": "x"},
                    {"action": "comment", "id": ID, "op": "add", "text": 3},
                    {"action": "comment", "id": ID, "op": "resolve", "cid": "c1", "resolved": "yes"},
                    {"action": "save", "id": ID, "text": "上書き"},
                    {"action": "delete", "id": ID},
                    {"action": "template", "name": "t", "text": "x"},
                    {"action": "move", "id": ID, "parent": ""}):
            self.assertIsNone(self.ok(bad), bad)

    def test_new_memo_still_ok(self):
        self.assertEqual(self.ok({"action": "save", "title": "t", "text": "本文"}), {"action": "save", "title": "t", "text": "本文"})


if __name__ == "__main__":
    unittest.main()
