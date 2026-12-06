"""登録していない場所での会話: 始められる場所の確認・場所ごとのメモ・AI への案内・会話一覧のホームの判定（tools/parts/29_places.py）。"""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import tasks


class Places(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name).resolve()
        self.home = base / "me"
        self.ws = self.home / "ws"
        shutil.copytree(TOOLS.parent / "template" / "workspace", self.ws)
        self.place = self.home / "scratch" / "idea"
        self.place.mkdir(parents=True)
        self.registered = self.home / "work" / "demo"
        self.registered.mkdir(parents=True)
        (self.ws / "data" / "folders.yaml").write_text(
            f"folders:\n  - role: 作業\n    project: misc\n    path: {self.registered}\n", encoding="utf-8")
        for target, name, value in ((tasks, "ROOT", self.ws), (tasks, "DATA", self.ws / "data"),
                                    (tasks, "MEMO_DIR", self.ws / "data" / "memos"), (tasks, "GEN", self.ws / ".bridge"),
                                    (Path, "home", classmethod(lambda cls: self.home))):
            p = patch.object(target, name, value)
            p.start()
            self.addCleanup(p.stop)
        (self.ws / ".bridge").mkdir(exist_ok=True)

    def test_place_dir_accepts_home_folders_and_rejects_broad_or_outside(self):
        self.assertEqual(tasks.chat_place_dir(str(self.place)), self.place)
        with self.assertRaisesRegex(ValueError, "広すぎる"):
            tasks.chat_place_dir(str(self.home))
        with self.assertRaisesRegex(ValueError, "ホームの下"):
            tasks.chat_place_dir(self.tmp.name)
        with self.assertRaisesRegex(ValueError, "見つかりません"):
            tasks.chat_place_dir(str(self.home / "nothing"))
        with self.assertRaisesRegex(ValueError, "フルパス"):
            tasks.chat_place_dir("relative/dir")

    def test_under_home_does_not_depend_on_separator(self):
        self.assertTrue(tasks.under_home(self.place))
        self.assertTrue(tasks.under_home(self.home))
        self.assertFalse(tasks.under_home(self.tmp.name))
        self.assertFalse(tasks.under_home(str(self.home) + "-other"))   # 名前の頭が同じだけの別フォルダ

    def test_registered_and_guidance(self):
        self.assertTrue(tasks.place_registered(self.ws / "data"))
        self.assertTrue(tasks.place_registered(self.registered / "src"))
        self.assertFalse(tasks.place_registered(self.place))
        with patch.object(tasks, "load_profile", return_value={"preferences": {"auto_worklog": True}}):
            self.assertIn("place-log", tasks.place_guidance(self.place))
            self.assertEqual(tasks.place_guidance(self.registered), "")
        with patch.object(tasks, "load_profile", return_value={"preferences": {}}):
            self.assertEqual(tasks.place_guidance(self.place), "")

    def test_place_log_creates_one_memo_per_place_and_appends(self):
        first = tasks.place_log(str(self.place), "試作の方針を決めた")
        self.assertTrue(first["created"])
        second = tasks.place_log(str(self.place), "次は  画面を\n作る")
        self.assertFalse(second["created"])
        self.assertEqual(first["id"], second["id"])
        memo = tasks.read_memo(tasks._memo_path(first["id"]))
        self.assertEqual(memo["meta"]["place"], str(self.place))
        self.assertEqual(memo["meta"]["title"], "📍 idea の作業メモ")
        lines = [l for l in memo["body"].splitlines() if l.startswith("- ")]
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].endswith("試作の方針を決めた"))
        self.assertTrue(lines[1].endswith("次は 画面を 作る"))
        other = self.home / "scratch" / "other"
        other.mkdir()
        self.assertNotEqual(tasks.place_log(str(other), "別の場所")["id"], first["id"])
        with self.assertRaisesRegex(ValueError, "--log"):
            tasks.place_log(str(self.place), "  ")

    def test_chat_request_passes_place_only_when_given(self):
        with patch.object(tasks, "chat_start", return_value="job") as start:
            tasks.chat_start_request({"message": "試す", "cwd": str(self.place)})
            self.assertEqual(start.call_args.kwargs["place"], str(self.place))
            tasks.chat_start_request({"message": "試す", "project": "misc"})
            self.assertNotIn("place", start.call_args.kwargs)

if __name__ == "__main__":
    unittest.main()
