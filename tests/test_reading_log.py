"""読書日・しおり・抜き書き・間隔をあけた振り返り・表紙の保存と、別の画面や CLI との競合を確かめる。"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import tasks

PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\0" * 300).decode()


def day(offset=0):
    return (date.today() + timedelta(days=offset)).isoformat()


class ReadingLog(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.path = self.root / "data" / "reading-log.json"
        self.patch_root = patch.object(tasks, "ROOT", self.root)
        self.patch_root.start()
        self.addCleanup(self.patch_root.stop)
        self.today, self.yesterday = day(), day(-1)

    def change(self, action, **data):
        revision = tasks.reading_log_get()["revision"]
        return tasks.reading_log_save({"action": action, "revision": revision, **data})

    def book(self, key):
        return next(b for b in tasks.reading_log_get()["books"] if b["id"] == key)

    def test_book_session_finish_and_reread_survive_reopen(self):
        self.assertEqual(tasks.reading_log_get(), {"books": [], "goal": 3, "goalRev": 0, "revision": 0})
        self.assertFalse(self.path.exists())
        book = self.change("add", title="  夜の散歩  ", author="架空の筆者", intention="身近な木を覚える",
                           totalPages=120, color="ochre", isbn="978-4-00-000000-2", publisher="架空書房")["books"][0]
        self.assertEqual((book["status"], book["title"], book["color"], book["isbn"], book["finishes"]),
                         ("queued", "夜の散歩", "ochre", "9784000000002", []))
        key = book["id"]
        self.assertEqual(self.change("start", id=key)["books"][0]["sessions"], [])
        self.change("log", id=key, date=self.today, page=60, note="葉の形を比べる", next="第3章", minutes=15)
        self.change("log", id=key, date=self.yesterday, page=25)
        book = self.change("log", id=key, date=self.today, note="落ち葉を拾って確かめる")["books"][0]
        self.assertEqual([s["page"] for s in book["sessions"]], [25, 60, None])
        self.assertEqual([s["minutes"] for s in book["sessions"]], [None, 15, None])
        self.assertEqual((book["status"], book["page"]), ("reading", 60))
        self.assertEqual(book["sessions"][1]["recall"], {"step": 0, "due": day(1), "last": None})
        self.assertIsNone(book["sessions"][0]["recall"], "メモの無い回は振り返らない")
        self.assertEqual(self.change("log", id=key, date=self.yesterday, finished=True)["books"][0]["page"], 120)
        self.assertEqual(self.book(key)["finishes"], [self.yesterday])
        self.assertEqual(self.change("start", id=key)["books"][0]["status"], "reading")
        result = self.change("log", id=key, date=self.today, page=55)
        self.assertEqual(result["books"][0]["page"], 55)
        again = self.change("log", id=key, date=self.today, finished=True)["books"][0]
        self.assertEqual(again["finishes"], [self.yesterday, self.today], "再読の読了も残す")
        self.assertEqual(json.loads(self.path.read_text()), tasks.reading_log_get())

    def test_record_without_known_pages_and_edit_metadata(self):
        key = self.change("add", title="耳で聴く物語")["books"][0]["id"]
        book = self.change("log", id=key, date=self.yesterday)["books"][0]
        self.assertEqual((book["status"], book["page"], book["totalPages"]), ("reading", 0, None))
        self.change("edit", id=key, author="筆者", totalPages=60, color="slate",
                    pressReviews=[{"source": "架空新聞", "date": "2024-01-02", "link": "http://insecure"}])
        book = self.change("edit", id=key, author="", totalPages=None)["books"][0]
        self.assertEqual((book["title"], book["author"], book["totalPages"], book["color"]),
                         ("耳で聴く物語", "", None, "slate"))
        self.assertEqual(book["pressReviews"], [{"source": "架空新聞", "reviewer": "", "date": "2024-01-02", "link": ""}])
        self.change("log", id=key, date=self.today, finished=True)
        book = self.change("log", id=key, date=self.today, note="もう一度聴きたい")["books"][0]
        self.assertEqual((book["status"], len(book["sessions"]), book["finishes"]), ("finished", 3, [self.today]))
        self.assertEqual(self.change("goal", goal=5)["goal"], 5)
        self.assertTrue(self.change("pin", id=key, upNext=True)["books"][0]["upNext"])
        self.assertEqual(self.change("remove", id=key)["books"], [])

    def test_editing_an_earlier_note_keeps_progress_and_restarts_recall(self):
        key = self.change("add", title="歩く日に", totalPages=80)["books"][0]["id"]
        first = self.change("log", id=key, date=self.yesterday)["books"][0]["sessions"][0]
        original = self.change("log", id=key, date=self.today, finished=True)["books"][0]
        fields = {"id": key, "sessionId": first["id"]}
        updated = self.change("edit-note", **fields, note="  道を観察する  ", next="第2章")["books"][0]
        self.assertEqual(updated["sessions"][0]["note"], "道を観察する")
        self.assertEqual((updated["page"], updated["updatedAt"], updated["status"]),
                         (original["page"], original["updatedAt"], original["status"]))
        self.assertEqual(updated["sessions"][0]["recall"]["due"], day(1))
        same = self.change("edit-note", **fields, note="道を観察する ", next="第3章")["books"][0]["sessions"][0]
        self.assertEqual(same["recall"], updated["sessions"][0]["recall"])
        cleared = self.change("edit-note", **fields, note="")["books"][0]["sessions"][0]
        self.assertEqual((cleared["note"], cleared["recall"], cleared["next"]), ("", None, "第3章"))

    def test_recall_spaces_out_remembered_notes_and_repeats_forgotten_ones(self):
        key = self.change("add", title="間隔の本")["books"][0]["id"]
        session = self.change("log", id=key, date=self.yesterday, note="間をあけると残る")["books"][0]["sessions"][0]
        self.assertEqual(session["recall"]["due"], self.today)
        fields = {"id": key, "sessionId": session["id"]}
        recall = lambda: self.book(key)["sessions"][0]["recall"]
        self.change("recall", **fields, remembered=True)
        self.assertEqual(recall(), {"step": 1, "due": day(7), "last": self.today})
        self.change("recall", **fields, remembered=False)
        self.assertEqual(recall()["step"], 1, "まだ期日でない答えは数えない")
        for expected in (day(30), day(90), None):   # 最後まで思い出せたら、もう出さない
            state = json.loads(self.path.read_text())
            state["books"][0]["sessions"][0]["recall"]["due"] = self.today
            self.path.write_text(json.dumps(state), encoding="utf-8")
            self.change("recall", **fields, remembered=True)
            self.assertEqual(recall()["due"], expected)
        quote = self.change("quote", id=key, text="  余白に意味がある  ", page=12)["books"][0]["quotes"][0]
        self.assertEqual((quote["text"], quote["page"], quote["recall"]["due"]), ("余白に意味がある", 12, day(1)))
        state = json.loads(self.path.read_text())
        state["books"][0]["quotes"][0]["recall"]["due"] = self.today
        self.path.write_text(json.dumps(state), encoding="utf-8")
        self.change("recall", id=key, quoteId=quote["id"], remembered=False)
        self.assertEqual(self.book(key)["quotes"][0]["recall"], {"step": 0, "due": day(1), "last": self.today})
        edited = self.change("edit-quote", id=key, quoteId=quote["id"], text="余白にこそ意味がある", page=None)
        self.assertEqual(edited["books"][0]["quotes"][0]["page"], None)
        self.assertEqual(self.change("remove-quote", id=key, quoteId=quote["id"])["books"][0]["quotes"], [])

    def test_afterword_needs_a_finish_and_survives_rereading(self):
        key = self.change("add", title="夜の散歩")["books"][0]["id"]
        fields = {"id": key, "text": "寄り道にも理由があった。", "passage": "最後の橋"}
        with self.assertRaisesRegex(ValueError, "読了"):
            self.change("afterword", **fields)
        self.change("log", id=key, date=self.yesterday, finished=True)
        saved = self.change("afterword", **fields)["books"][0]
        self.assertEqual(saved["afterword"], {"text": fields["text"], "passage": fields["passage"], "updatedOn": self.today})
        self.change("start", id=key)
        revised = self.change("afterword", id=key, text="", passage="橋のあるページ")["books"][0]
        self.assertEqual((revised["status"], revised["afterword"]["passage"]), ("reading", "橋のあるページ"))
        for invalid in ({"passage": "x" * 1001}, {"text": "x" * 3001}, {"text": None}):
            with self.assertRaises(ValueError):
                self.change("afterword", **{**fields, **invalid})
        self.change("afterword", id=key, text="", passage="")
        self.assertNotIn("afterword", self.book(key))

    def test_legacy_shelf_is_read_in_the_new_shape(self):
        legacy = {"revision": 4, "goal": 3, "books": [
            {"id": "a", "title": "旧い本", "author": "", "status": "finished", "page": 0, "totalPages": None, "color": "pine",
             "intention": "", "createdAt": "2026-01-01T00:00:00.000+09:00", "updatedAt": "2026-01-01T00:00:00.000+09:00",
             "sessions": [{"id": "s", "date": "2026-01-02", "page": None, "note": "覚えた", "next": "", "reviewedOn": "2026-01-03"}]},
            {"id": "b", "title": "再読中", "author": "", "status": "reading", "page": 0, "totalPages": None, "color": "pine",
             "intention": "", "finishedOn": "2026-02-01", "createdAt": "x", "updatedAt": "x", "sessions": []}]}
        self.path.parent.mkdir(parents=True)
        self.path.write_text(json.dumps(legacy), encoding="utf-8")
        a, b = tasks.reading_log_get()["books"]
        self.assertEqual((a["finishes"], b["finishes"], a["quotes"], a["cover"]), ([None], ["2026-02-01"], [], 0))
        self.assertEqual(a["sessions"][0]["recall"], {"step": 1, "due": "2026-01-10", "last": "2026-01-03"})
        self.assertNotIn("reviewedOn", a["sessions"][0])
        self.assertEqual(self.change("afterword", id="a", text="十年後にもう一度。", passage="")["books"][0]["finishes"], [None])

    def test_covers_are_kept_beside_the_shelf(self):
        with patch("reading_books.fetch_cover", side_effect=ValueError("offline")):
            key = self.change("add", title="表紙の無い本", coverUrl="https://covers.openlibrary.org/b/id/1-M.jpg")["books"][0]["id"]
        self.assertEqual(self.book(key)["cover"], 0, "表紙が取れなくても本は登録する")
        self.change("cover", id=key, coverData=PNG)
        self.assertEqual((self.book(key)["cover"], tasks.reading_log_covers()["covers"][key]), (1, PNG))
        with patch("reading_books.fetch_cover", return_value=PNG):
            other = self.change("add", title="表紙のある本", coverUrl="https://cover.openbd.jp/x.jpg")["books"][1]
        self.assertEqual(other["cover"], 1)
        for bad in ("data:image/png;base64,AAAA", "data:image/gif;base64,R0lGOD", "x" * 10):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.change("cover", id=key, coverData=bad)
        self.change("cover", id=key, clear=True)
        self.change("remove", id=other["id"])
        self.assertEqual(tasks.reading_log_covers(), {"covers": {}})

    def test_stale_screens_only_conflict_on_the_same_book(self):
        a = self.change("add", title="一冊目")["books"][0]["id"]
        b = self.change("add", title="二冊目")["books"][1]["id"]
        old = tasks.reading_log_get()["revision"]
        self.change("edit", id=a, intention="AI が書き足した")
        save = lambda **data: tasks.reading_log_save({"revision": old, **data})
        save(action="edit", id=b, author="別の本の著者")
        save(action="log", id=a, date=self.today, note="追記は混ざらない")
        save(action="add", title="三冊目")
        save(action="quote", id=a, text="一節")
        with self.assertRaisesRegex(ValueError, "別の画面"):
            save(action="edit", id=a, title="古い画面の書名")
        self.change("goal", goal=6)
        with self.assertRaisesRegex(ValueError, "別の画面"):
            save(action="goal", goal=2)
        self.assertEqual(self.book(a)["title"], "一冊目")
        with self.assertRaises(ValueError):
            tasks.reading_log_save({"revision": old + 99, "action": "goal", "goal": 2})

    def test_invalid_requests_and_atomic_failure_leave_existing_entry(self):
        key = self.change("add", title="一冊", totalPages=90)["books"][0]["id"]
        state = self.change("log", id=key, date=self.yesterday, page=12)
        original = self.path.read_bytes()
        session = state["books"][0]["sessions"][0]["id"]
        invalid = [
            {"action": "add", "title": "   "}, {"action": "add", "title": "本", "color": []},
            {"action": "add", "title": "本", "isbn": "12345"},
            {"action": "add", "title": "本", "pressReviews": [{"source": ""}]},
            {"action": "edit", "id": key, "totalPages": 10},
            {"action": "goal", "goal": True}, {"action": "goal", "goal": 8},
            {"action": "log", "id": key, "date": "2025-02-29"},
            {"action": "log", "id": key, "date": day(1)},
            {"action": "log", "id": key, "date": self.today, "page": 91},
            {"action": "log", "id": key, "date": self.today, "page": -1},
            {"action": "log", "id": key, "date": self.today, "page": 3.25},
            {"action": "log", "id": key, "date": self.today, "minutes": 0},
            {"action": "log", "id": key, "date": self.today, "finished": 1},
            {"action": "log", "id": key, "date": self.today, "next": "続" * 1001},
            {"action": "edit-note", "id": key, "sessionId": "missing", "note": "追記"},
            {"action": "edit-note", "id": key, "sessionId": session, "note": "追記", "next": "続" * 1001},
            {"action": "recall", "id": key, "sessionId": session},
            {"action": "quote", "id": key, "text": " "}, {"action": "quote", "id": key, "text": "一節", "page": 91},
            {"action": "edit-quote", "id": key, "quoteId": "missing", "text": "一節"},
            {"action": "pin", "id": key, "upNext": "yes"}, {"action": "cover", "id": key},
            {"action": "remove", "id": "missing"},
        ]
        for data in invalid:
            with self.subTest(data=data), self.assertRaises(ValueError):
                tasks.reading_log_save({"revision": state["revision"], **data})
        with patch.object(Path, "replace", side_effect=OSError("disk full")), self.assertRaises(OSError):
            self.change("edit", id=key, title="変更")
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(list(self.path.parent.glob(".reading-*")), [])
        self.path.write_text("broken", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "読み込めません"):
            tasks.reading_log_save({"action": "add", "title": "本", "revision": 0})
        self.assertEqual(self.path.read_text(), "broken")

    def test_simultaneous_cli_adds_both_land(self):
        env = {**os.environ, "BRIDGE_HOME": str(self.root)}
        def add(title):
            return subprocess.run([sys.executable, str(TOOLS / "tasks.py"), "reading-log", "apply"],
                                  input=json.dumps({"revision": 0, "action": "add", "title": title}),
                                  capture_output=True, text=True, env=env, timeout=20)
        with ThreadPoolExecutor(max_workers=2) as worker:
            results = list(worker.map(add, ["一冊目", "二冊目"]))
        self.assertEqual([r.returncode for r in results], [0, 0], [r.stderr for r in results])
        state = tasks.reading_log_get()
        self.assertEqual((sorted(b["title"] for b in state["books"]), state["revision"]), (["一冊目", "二冊目"], 2))


if __name__ == "__main__":
    unittest.main()
