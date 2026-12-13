"""メモ帳のページの階層と [[リンク]]（tools/parts/14_memo_minutes.py）: 親の検査・循環の禁止・タイトル変更でリンクを直す・削除で子を上へ・一覧の parent と links。"""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
_tmp = tempfile.TemporaryDirectory()
WS = Path(_tmp.name)
os.environ["BRIDGE_HOME"] = str(WS)
sys.path.insert(0, str(CORE / "tools"))
(WS / "data/projects").mkdir(parents=True)
(WS / "data/profile.yaml").write_text("{}\n", encoding="utf-8")
import tasks  # noqa: E402


class IsolatedMemoTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        memo_dir = Path(temp.name) / "memos"
        for key, value in {"MEMO_DIR": memo_dir, "MEMO_TPL_DIR": memo_dir / "templates", "MEMO_IMG_DIR": memo_dir / "img"}.items():
            patcher = patch.object(tasks, key, value)
            patcher.start()
            self.addCleanup(patcher.stop)


def save(**kw):
    return tasks.memo_action({"action": "save", **kw})


class MemoPages(IsolatedMemoTest):
    def test_parent_links_relink_delete(self):
        a = save(title="設計", text="# 設計\n\n子は [[詳細]] と [[詳細|こちら]]。`[[コード]]` は数えない")
        b = save(title="詳細", text="中身", parent=a["id"])
        c = save(title="もっと詳細", text="孫", parent=b["id"])
        by = {m["id"]: m for m in tasks.list_memos()}
        self.assertEqual(by[b["id"]]["parent"], a["id"])
        self.assertEqual(by[a["id"]]["links"], ["詳細"])
        self.assertEqual(by[a["id"]]["parent"], "")

        with self.assertRaises(ValueError):   # 自分の孫を親にはできない
            save(id=a["id"], title="設計", text="x", parent=c["id"])
        with self.assertRaises(ValueError):
            save(id=a["id"], title="設計", text="x", parent=a["id"])
        with self.assertRaises(ValueError):
            save(title="t", text="x", parent="2000-01-01_0000")

        r = save(id=b["id"], title="詳細設計", text="中身")   # parent を送らなければ親は変えない
        self.assertEqual(r["relinked"], [a["id"]])
        body = tasks.read_memo(tasks._memo_path(a["id"]))["body"]
        self.assertIn("[[詳細設計]]", body)
        self.assertIn("[[詳細設計|こちら]]", body)
        self.assertEqual(tasks.read_memo(tasks._memo_path(b["id"]))["meta"]["parent"], a["id"])

        save(id=c["id"], title="もっと詳細", text="孫", parent="")   # いちばん上へ
        self.assertNotIn("parent", tasks.read_memo(tasks._memo_path(c["id"]))["meta"])
        save(id=c["id"], title="もっと詳細", text="孫", parent=b["id"])

        body_before = tasks.read_memo(tasks._memo_path(c["id"]))["body"]   # 一覧のドラッグ: 親だけ変える
        tasks.memo_action({"action": "move", "id": c["id"], "parent": ""})
        self.assertNotIn("parent", tasks.read_memo(tasks._memo_path(c["id"]))["meta"])
        self.assertEqual(tasks.read_memo(tasks._memo_path(c["id"]))["body"], body_before)
        with self.assertRaises(ValueError):
            tasks.memo_action({"action": "move", "id": a["id"], "parent": b["id"]})   # 子の下へは移せない
        tasks.memo_action({"action": "move", "id": c["id"], "parent": b["id"]})
        tasks.memo_action({"action": "delete", "id": b["id"]})   # 子は消したページの親の下へ
        self.assertEqual(tasks.read_memo(tasks._memo_path(c["id"]))["meta"]["parent"], a["id"])


class MemoTemplates(IsolatedMemoTest):
    def test_save_list_delete(self):
        r = tasks.memo_action({"action": "template", "name": "定例/議事録?", "text": "## 議題\n- \n"})
        self.assertEqual(r["templates"], [{"name": "定例議事録", "text": "## 議題\n- \n"}])   # ファイル名に使えない文字は除く
        self.assertEqual(tasks.memo_templates()[0]["name"], "定例議事録")
        self.assertFalse(any(m["title"] == "定例議事録" for m in tasks.list_memos()))   # メモの一覧には出ない
        with self.assertRaises(ValueError):
            tasks.memo_action({"action": "template", "name": " / ", "text": "x"})
        r = tasks.memo_action({"action": "template", "name": "定例議事録", "text": ""})
        self.assertEqual(r["templates"], [])


if __name__ == "__main__":
    unittest.main()
