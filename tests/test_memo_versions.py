"""メモ帳の版の履歴とコメント（tools/memo_versions.py と memo_action）: 自動保存は同じ版にまとめる・保存で版を閉じる・古いメモは元の版も残す・コメントの追加・返信・解決・削除・メモの削除で一緒に消す。"""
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
import memo_versions as mv  # noqa: E402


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


class MemoVersions(IsolatedMemoTest):
    def test_versions(self):
        a = save(title="計画", text="一版目", quiet=True)
        save(id=a["id"], title="計画", text="一版目の続き", quiet=True)   # 自動保存は同じ版に
        vs = mv.versions(tasks.MEMO_DIR, a["id"])
        self.assertEqual(len(vs), 1)
        self.assertEqual(mv.version(tasks.MEMO_DIR, a["id"], vs[0]["v"])["text"], "一版目の続き")
        save(id=a["id"], title="計画", text="一版目の続き")                # 保存（Ctrl+S）で版を閉じる。同じ本文なら版は増えない
        self.assertEqual(len(mv.versions(tasks.MEMO_DIR, a["id"])), 1)
        import time; time.sleep(1.1)
        save(id=a["id"], title="計画v2", text="二版目", quiet=True)          # 閉じた版のあとは新しい版
        vs = mv.versions(tasks.MEMO_DIR, a["id"])
        self.assertEqual([v["title"] for v in vs], ["計画v2", "計画"])
        with self.assertRaises(ValueError):
            mv.version(tasks.MEMO_DIR, a["id"], "../x")

    def test_old_memo_keeps_original(self):
        f = tasks.MEMO_DIR / "2020-01-01_0900.md"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("---\ncreated: 2020-01-01T09:00\nupdated: 2020-01-01T09:00\n---\n昔の本文\n", encoding="utf-8")
        save(id="2020-01-01_0900", text="新しい本文", quiet=True)
        vs = mv.versions(tasks.MEMO_DIR, "2020-01-01_0900")
        self.assertEqual([mv.version(tasks.MEMO_DIR, "2020-01-01_0900", v["v"])["text"] for v in vs], ["新しい本文", "昔の本文"])

    def test_comments(self):
        a = save(title="レビュー", text="ここは要確認です")
        c = lambda **kw: tasks.memo_action({"action": "comment", "id": a["id"], **kw})["comments"]
        cs = c(op="add", text="根拠は？", quote="要確認", by="田中さん")
        self.assertEqual(cs[0]["id"], "c1"); self.assertEqual(cs[0]["quote"], "要確認")
        c(op="add", text="全体に OK")
        cs = c(op="reply", cid="c1", text="資料を足します")
        self.assertEqual(cs[0]["replies"][0]["text"], "資料を足します")
        cs = c(op="resolve", cid="c1")
        self.assertTrue(cs[0]["resolved"])
        cs = c(op="resolve", cid="c1", resolved=False)
        self.assertNotIn("resolved", cs[0])
        with self.assertRaises(ValueError):
            c(op="add", text="  ")
        cs = c(op="delete", cid="c2")
        self.assertEqual([x["id"] for x in cs], ["c1"])
        self.assertEqual(mv.comments(tasks.MEMO_DIR, a["id"])[0]["by"], "田中さん")
        tasks.memo_action({"action": "delete", "id": a["id"]})   # メモを消すと版とコメントも消える
        self.assertEqual(mv.comments(tasks.MEMO_DIR, a["id"]), [])
        self.assertEqual(mv.versions(tasks.MEMO_DIR, a["id"]), [])
        self.assertFalse(any(m["id"] == a["id"] for m in tasks.list_memos()))


class MemoCommentCli(IsolatedMemoTest):
    def test_ai_comment(self):
        import io, contextlib
        a = save(title="案", text="## 方針\n\n- **来月**から移す\n")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(mv.cli([a["id"], "いつまでに？", "--quote", "来月から移す"], tasks.MEMO_DIR), 0)   # 記号を除けば本文にある
            self.assertEqual(mv.cli([a["id"], "結論を先に", "--quote", "書いていない文"], tasks.MEMO_DIR), 0)   # 無ければページへ
            self.assertEqual(mv.cli([a["id"], "--list"], tasks.MEMO_DIR), 0)
            self.assertEqual(mv.cli(["2000-01-01_0000", "x"], tasks.MEMO_DIR), 1)
        cs = mv.comments(tasks.MEMO_DIR, a["id"])
        self.assertEqual([(c["by"], c.get("quote", "")) for c in cs], [("AI", "来月から移す"), ("AI", "")])
        self.assertIn("ページへのコメントにしました", out.getvalue())
        self.assertEqual(tasks.read_memo(tasks.MEMO_DIR / f"{a['id']}.md")["body"].strip(), "## 方針\n\n- **来月**から移す", "本文は変えない")


if __name__ == "__main__":
    unittest.main()
